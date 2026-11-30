import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  calculateLivePoints,
  getLiveFormat,
  type LiveAdvanceInput,
  indexSecondLegs,
  isLiveFixtureSelected,
  predictedAdvancer,
  tablePredictionStage,
  withLiveScoringDefaults,
  type LiveScoringConfig,
  type SecondLegContext,
} from '@tournament-predictor/shared';
import { db } from '../db/client';
import {
  liveCompetitionMembers,
  liveCompetitions,
  liveFixtures,
  livePlayers,
  livePredictions,
  liveScorerPredictions,
  liveStandings,
  liveTablePredictions,
  liveTournaments,
} from '../db/liveSchema';
import { calculateScorerPoints, liveScorerPositions } from './scorerScoring';
import { calculateTablePoints, isTableStageComplete } from './tableScoring';
import { notifyLiveCompetitions } from './liveEvents';
import { scoreAllLiveBonusQuestions } from './bonusScoring';
import { EMPTY_SELECTION_INDEX, loadSelectionIndex, loadSelectionIndexes } from './selections';
import { recalculateBonusRoundsForCompetition } from './bonusRoundScoring';

// ── Scoring trigger ───────────────────────────────────────────────────────────
//
// Applies shared/src/live/scoring.ts to stored predictions and keeps the denormalised
// totals on live_competition_members in step.
//
// Unlike the manual tournament type — where scoring runs inline inside
// PATCH /api/matches/:id when an admin types a result — this is driven by the sync tick,
// because results arrive from the provider rather than from a request.
//
// See docs/LIVE_TOURNAMENTS_PLAN.md §9.

const CHUNK_SIZE = 200;

async function chunked<T>(rows: T[], fn: (chunk: T[]) => Promise<void>): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    await fn(rows.slice(i, i + CHUNK_SIZE));
  }
}

/**
 * Every second leg of a two-legged tie on these tournaments, with its first leg's result
 * and who actually went through — what the team-through point is scored against.
 *
 * Read per tournament rather than per fixture: a second leg needs its first leg, which is
 * usually not among the fixtures being scored. A season has a few dozen knockout fixtures,
 * so this is a small read.
 */
export async function loadSecondLegContexts(tournamentIds: string[]): Promise<Map<string, SecondLegContext>> {
  const out = new Map<string, SecondLegContext>();
  if (tournamentIds.length === 0) return out;

  const tournaments = await db
    .select({ id: liveTournaments.id, format: liveTournaments.format })
    .from(liveTournaments)
    .where(inArray(liveTournaments.id, tournamentIds));

  for (const tournament of tournaments) {
    const legs = await db
      .select({
        id: liveFixtures.id,
        stageKey: liveFixtures.stageKey,
        tieKey: liveFixtures.tieKey,
        legNumber: liveFixtures.legNumber,
        homeTeamId: liveFixtures.homeTeamId,
        awayTeamId: liveFixtures.awayTeamId,
        status: liveFixtures.status,
        normalTimeHome: liveFixtures.normalTimeHome,
        normalTimeAway: liveFixtures.normalTimeAway,
        extraTimeHome: liveFixtures.extraTimeHome,
        extraTimeAway: liveFixtures.extraTimeAway,
        penaltiesHome: liveFixtures.penaltiesHome,
        penaltiesAway: liveFixtures.penaltiesAway,
        winner: liveFixtures.winner,
        advancingTeamOverride: liveFixtures.advancingTeamOverride,
      })
      .from(liveFixtures)
      .where(and(eq(liveFixtures.liveTournamentId, tournament.id), isNotNull(liveFixtures.tieKey)));
    for (const [id, context] of indexSecondLegs(getLiveFormat(tournament.format), legs)) {
      out.set(id, context);
    }
  }
  return out;
}

/** The team-through half of scoring one prediction; null on anything but a second leg. */
function advanceInputFor(
  context: SecondLegContext | undefined,
  fixture: { homeTeamId: string | null; awayTeamId: string | null },
  prediction: { homeScore: number; awayScore: number; advancingTeamId: string | null },
): LiveAdvanceInput | null {
  if (!context) return null;
  return {
    predictedTeamId: predictedAdvancer({
      carried: context.carried,
      homeScore: prediction.homeScore,
      awayScore: prediction.awayScore,
      homeTeamId: fixture.homeTeamId,
      awayTeamId: fixture.awayTeamId,
      pickedTeamId: prediction.advancingTeamId,
    }),
    actualTeamId: context.actualAdvancerId,
  };
}

export interface ScoreFixturesResult {
  /** Predictions whose points were written. */
  scoredPredictions: number;
  /** Competitions whose leaderboards moved, for the SSE push. */
  affectedCompetitionIds: string[];
}

/**
 * Recompute totals for the given competitions from their predictions.
 *
 * Done as one UPDATE ... FROM (SELECT ... SUM ...) per competition rather than a read,
 * sum and write-back loop, so a member's totals cannot drift if two ticks overlap.
 * Members with no scored predictions are reset to zero rather than left stale, which is
 * what makes a recalculation after a scoring-config change correct.
 */
export async function recomputeLiveMemberTotals(competitionIds: string[]): Promise<void> {
  if (competitionIds.length === 0) return;

  await chunked(competitionIds, async chunk => {
    // Four independent sources — per-fixture predictions, the table prediction, the
    // top-scorer ranking and the bonus questions — so each is summed in its own subquery
    // and joined. Doing it in one join would multiply the rows of each source by the rows
    // of the others.
    await db.execute(sql`
      UPDATE live_competition_members AS m
      SET correct_outcome_points = COALESCE(f.outcome, 0),
          correct_goal_difference_points = COALESCE(f.gd, 0),
          exact_score_points = COALESCE(f.exact, 0),
          multiplier_bonus_points = COALESCE(f.multiplier_bonus, 0),
          advancing_team_points = COALESCE(f.advancing_team, 0),
          table_points = COALESCE(tp.table_points, 0),
          scorer_points = COALESCE(sp.scorer_points, 0),
          bonus_points = COALESCE(bq.bonus_points, 0),
          bonus_round_points = COALESCE(brp.bonus_round_points, 0),
          total_points = COALESCE(f.total, 0)
                       + COALESCE(tp.table_points, 0)
                       + COALESCE(sp.scorer_points, 0)
                       + COALESCE(bq.bonus_points, 0)
                       + COALESCE(brp.bonus_round_points, 0)
      FROM live_competition_members m2
      LEFT JOIN LATERAL (
        SELECT SUM(p.correct_outcome_points)         AS outcome,
               SUM(p.correct_goal_difference_points) AS gd,
               SUM(p.exact_score_points)             AS exact,
               SUM(p.multiplier_bonus_points)        AS multiplier_bonus,
               SUM(p.advancing_team_points)          AS advancing_team,
               -- Already includes the bonus, so the total needs no separate term for it.
               SUM(p.points)                         AS total
        FROM live_predictions p
        WHERE p.live_competition_id = m2.live_competition_id
          AND p.user_id = m2.user_id
          AND p.points IS NOT NULL
      ) AS f ON TRUE
      LEFT JOIN LATERAL (
        SELECT SUM(tpr.points) AS table_points
        FROM live_table_predictions tpr
        WHERE tpr.live_competition_id = m2.live_competition_id
          AND tpr.user_id = m2.user_id
          AND tpr.points IS NOT NULL
      ) AS tp ON TRUE
      LEFT JOIN LATERAL (
        SELECT SUM(spr.points) AS scorer_points
        FROM live_scorer_predictions spr
        WHERE spr.live_competition_id = m2.live_competition_id
          AND spr.user_id = m2.user_id
          AND spr.points IS NOT NULL
      ) AS sp ON TRUE
      LEFT JOIN LATERAL (
        SELECT SUM(ba.points) AS bonus_points
        FROM live_bonus_answers ba
        WHERE ba.live_competition_id = m2.live_competition_id
          AND ba.user_id = m2.user_id
          AND ba.points IS NOT NULL
      ) AS bq ON TRUE
      LEFT JOIN LATERAL (
        -- Bonus rounds count only once they are visible to everyone. A test-only round's
        -- points stay out of the total; the leaderboard adds them for test accounts.
        SELECT SUM(p.points) AS bonus_round_points
        FROM live_bonus_round_predictions p
        JOIN live_bonus_round_fixtures rf ON rf.id = p.bonus_fixture_id
        JOIN live_bonus_rounds r ON r.id = rf.bonus_round_id
        WHERE p.live_competition_id = m2.live_competition_id
          AND p.user_id = m2.user_id
          AND p.points IS NOT NULL
          AND r.visibility = 'everyone'
      ) AS brp ON TRUE
      WHERE m.id = m2.id
        AND m2.live_competition_id IN ${chunk}
    `);
  });
}

/**
 * Score every prediction against the given fixtures.
 *
 * Called from the sync tick with the fixtures that just transitioned into `finished`.
 * Safe to re-run: points are recomputed from scratch rather than accumulated.
 */
export async function scoreFixtures(fixtureIds: string[]): Promise<ScoreFixturesResult> {
  const result: ScoreFixturesResult = { scoredPredictions: 0, affectedCompetitionIds: [] };
  if (fixtureIds.length === 0) return result;

  const allFixtures = await db
    .select({
      id: liveFixtures.id,
      liveTournamentId: liveFixtures.liveTournamentId,
      stageKey: liveFixtures.stageKey,
      matchday: liveFixtures.matchday,
      status: liveFixtures.status,
      normalTimeHome: liveFixtures.normalTimeHome,
      normalTimeAway: liveFixtures.normalTimeAway,
      multiplier: liveFixtures.multiplier,
      homeTeamId: liveFixtures.homeTeamId,
      awayTeamId: liveFixtures.awayTeamId,
    })
    .from(liveFixtures)
    .where(inArray(liveFixtures.id, fixtureIds));
  if (allFixtures.length === 0) return result;

  // A fixture the admin left out of its gameweek's selected matches is not part of the
  // game, so it awards nothing however it finished.
  const selectionsByTournament = await loadSelectionIndexes([
    ...new Set(allFixtures.map(f => f.liveTournamentId)),
  ]);
  const fixtures = allFixtures.filter(f => {
    const selections = selectionsByTournament.get(f.liveTournamentId) ?? EMPTY_SELECTION_INDEX;
    return isLiveFixtureSelected(f, selections);
  });
  if (fixtures.length === 0) return result;

  // Scoring config lives per competition, so group the work by competition.
  const tournamentIds = [...new Set(fixtures.map(f => f.liveTournamentId))];
  const competitions = await db
    .select({
      id: liveCompetitions.id,
      liveTournamentId: liveCompetitions.liveTournamentId,
      scoringConfig: liveCompetitions.scoringConfig,
    })
    .from(liveCompetitions)
    .where(inArray(liveCompetitions.liveTournamentId, tournamentIds));
  if (competitions.length === 0) return result;

  const fixtureById = new Map(fixtures.map(f => [f.id, f]));
  const secondLegs = await loadSecondLegContexts(tournamentIds);
  const affected = new Set<string>();

  for (const competition of competitions) {
    const config: LiveScoringConfig = withLiveScoringDefaults(competition.scoringConfig);
    const relevantFixtureIds = fixtures
      .filter(f => f.liveTournamentId === competition.liveTournamentId)
      .map(f => f.id);

    const predictions = await db
      .select({
        id: livePredictions.id,
        liveFixtureId: livePredictions.liveFixtureId,
        homeScore: livePredictions.homeScore,
        awayScore: livePredictions.awayScore,
        advancingTeamId: livePredictions.advancingTeamId,
      })
      .from(livePredictions)
      .where(
        and(
          eq(livePredictions.liveCompetitionId, competition.id),
          inArray(livePredictions.liveFixtureId, relevantFixtureIds),
        ),
      );
    if (predictions.length === 0) continue;

    for (const prediction of predictions) {
      const fixture = fixtureById.get(prediction.liveFixtureId);
      if (!fixture) continue;

      const points = calculateLivePoints(
        { homeScore: prediction.homeScore, awayScore: prediction.awayScore },
        fixture,
        config,
        advanceInputFor(secondLegs.get(fixture.id), fixture, prediction),
      );

      await db
        .update(livePredictions)
        .set({
          points: points.points,
          correctOutcomePoints: points.correctOutcomePoints,
          correctGoalDifferencePoints: points.correctGoalDifferencePoints,
          exactScorePoints: points.exactScorePoints,
          advancingTeamPoints: points.advancingTeamPoints,
          multiplierBonusPoints: points.multiplierBonusPoints,
          updatedAt: new Date(),
        })
        .where(eq(livePredictions.id, prediction.id));

      result.scoredPredictions++;
    }

    affected.add(competition.id);
  }

  result.affectedCompetitionIds = [...affected];
  await recomputeLiveMemberTotals(result.affectedCompetitionIds);
  return result;
}

/**
 * Score the table predictions for every competition on a tournament, if — and only if —
 * the table stage has actually finished.
 *
 * Called after each sync. Cheap to re-run: it bails immediately unless every fixture in
 * the stage has reached a terminal state, which for a league season is once a year.
 */
export async function scoreTablePredictions(tournamentId: string): Promise<ScoreFixturesResult> {
  const result: ScoreFixturesResult = { scoredPredictions: 0, affectedCompetitionIds: [] };

  const [tournament] = await db
    .select()
    .from(liveTournaments)
    .where(eq(liveTournaments.id, tournamentId));
  if (!tournament) return result;

  const stage = tablePredictionStage(getLiveFormat(tournament.format), tournament.startStageKey);
  if (!stage) return result;

  const stageFixtures = await db
    .select({ status: liveFixtures.status })
    .from(liveFixtures)
    .where(
      and(
        eq(liveFixtures.liveTournamentId, tournament.id),
        eq(liveFixtures.stageKey, stage.key),
      ),
    );
  if (!isTableStageComplete(stageFixtures)) return result;

  // The final table, straight from the provider — never recomputed locally.
  const standings = await db
    .select({ teamId: liveStandings.teamId, position: liveStandings.position })
    .from(liveStandings)
    .where(
      and(
        eq(liveStandings.liveTournamentId, tournament.id),
        eq(liveStandings.stageKey, stage.key),
      ),
    );
  if (standings.length === 0) return result;

  const actualPositions = new Map(standings.map(s => [s.teamId, s.position]));

  const competitions = await db
    .select({
      id: liveCompetitions.id,
      scoringConfig: liveCompetitions.scoringConfig,
    })
    .from(liveCompetitions)
    .where(eq(liveCompetitions.liveTournamentId, tournament.id));

  const affected = new Set<string>();
  for (const competition of competitions) {
    const config = withLiveScoringDefaults(competition.scoringConfig);

    const predictions = await db
      .select()
      .from(liveTablePredictions)
      .where(
        and(
          eq(liveTablePredictions.liveCompetitionId, competition.id),
          eq(liveTablePredictions.stageKey, stage.key),
        ),
      );
    if (predictions.length === 0) continue;

    for (const prediction of predictions) {
      const scored = calculateTablePoints(
        prediction.orderedTeamIds ?? [],
        actualPositions,
        stage,
        config,
      );
      await db
        .update(liveTablePredictions)
        .set({
          points: scored.points,
          exactPositionPoints: scored.exactPositionPoints,
          nearPositionPoints: scored.nearPositionPoints,
          updatedAt: new Date(),
        })
        .where(eq(liveTablePredictions.id, prediction.id));
      result.scoredPredictions++;
    }

    affected.add(competition.id);
  }

  result.affectedCompetitionIds = [...affected];
  await recomputeLiveMemberTotals(result.affectedCompetitionIds);
  return result;
}

/**
 * Score the top-scorer rankings for every competition on a tournament.
 *
 * Gated on the tournament being marked completed, for the same two reasons bonus
 * questions are: nobody should be able to watch their ranking points move — and infer the
 * final order — while the season runs, and the goal counts are only final once somebody
 * says so. That makes the completion switch the single moment both are revealed.
 *
 * Not completed is not merely "do nothing": anything scored by an earlier run is cleared
 * back to null, so moving a tournament out of `completed` takes the points away again.
 */
export async function scoreLiveScorerPredictions(
  tournamentId: string,
): Promise<ScoreFixturesResult> {
  const result: ScoreFixturesResult = { scoredPredictions: 0, affectedCompetitionIds: [] };

  const [tournament] = await db
    .select({ id: liveTournaments.id, status: liveTournaments.status })
    .from(liveTournaments)
    .where(eq(liveTournaments.id, tournamentId));
  if (!tournament) return result;

  const competitions = await db
    .select({ id: liveCompetitions.id, scoringConfig: liveCompetitions.scoringConfig })
    .from(liveCompetitions)
    .where(eq(liveCompetitions.liveTournamentId, tournament.id));
  if (competitions.length === 0) return result;

  const competitionIds = competitions.map(c => c.id);
  result.affectedCompetitionIds = competitionIds;

  if (tournament.status !== 'completed') {
    await db
      .update(liveScorerPredictions)
      .set({ points: null, exactPositionPoints: 0, updatedAt: new Date() })
      .where(inArray(liveScorerPredictions.liveCompetitionId, competitionIds));
    await recomputeLiveMemberTotals(competitionIds);
    return result;
  }

  // Only the shortlist is ranked, so only the shortlist decides the final positions: a
  // player the admin never selected is not part of this ranking however many he scored.
  const players = await db
    .select({
      id: livePlayers.id,
      name: livePlayers.name,
      goals: livePlayers.goals,
      assists: livePlayers.assists,
    })
    .from(livePlayers)
    .where(and(eq(livePlayers.liveTournamentId, tournament.id), eq(livePlayers.isSelected, true)));
  if (players.length === 0) return result;

  const actualPositions = liveScorerPositions(players);

  for (const competition of competitions) {
    const config = withLiveScoringDefaults(competition.scoringConfig);

    const predictions = await db
      .select()
      .from(liveScorerPredictions)
      .where(eq(liveScorerPredictions.liveCompetitionId, competition.id));

    for (const prediction of predictions) {
      const scored = calculateScorerPoints(
        prediction.orderedPlayerIds ?? [],
        actualPositions,
        config,
      );
      await db
        .update(liveScorerPredictions)
        .set({
          points: scored.points,
          exactPositionPoints: scored.exactPositionPoints,
          updatedAt: new Date(),
        })
        .where(eq(liveScorerPredictions.id, prediction.id));
      result.scoredPredictions++;
    }
  }

  await recomputeLiveMemberTotals(competitionIds);
  return result;
}

/**
 * The sync tick's hand-off for goal counts: re-score the rankings, then tell watchers.
 *
 * The companion to applySyncResult, and deliberately a separate one — goals move on a
 * different event from scores. A fixture reaching full time is what makes a *prediction*
 * scorable; it is also what moves a striker's tally, but those two land in different
 * tables and reach the page through different queries.
 *
 * Re-scoring is unconditional rather than gated on the tournament being completed, because
 * scoreLiveScorerPredictions already owns that rule — checking the status here as well is
 * how the two would eventually disagree. Before completion the call is the cheap clearing
 * branch, and `scorers-updated` is still pushed: the ranking every user is watching has
 * moved even though nobody's points have.
 */
export async function applyScorerRefresh(tournamentId: string): Promise<ScoreFixturesResult> {
  const result = await scoreLiveScorerPredictions(tournamentId);
  if (result.affectedCompetitionIds.length === 0) return result;

  notifyLiveCompetitions(result.affectedCompetitionIds, 'scorers-updated');
  // Only once points actually moved — which is only ever after completion. A goal counted
  // during the season changes nobody's total, and refetching every leaderboard for it
  // would be a request per client per goal for an identical answer.
  if (result.scoredPredictions > 0) {
    notifyLiveCompetitions(result.affectedCompetitionIds, 'leaderboard-updated');
  }
  return result;
}

/**
 * Rebuild one competition's scores from scratch.
 *
 * Needed whenever scoringConfig changes, since stored points were computed under the old
 * values. Every prediction on a scorable fixture is recomputed; predictions on fixtures
 * that are not scorable have their points cleared back to null.
 */
export async function recalculateLiveCompetition(competitionId: string): Promise<ScoreFixturesResult> {
  const [competition] = await db
    .select({
      id: liveCompetitions.id,
      liveTournamentId: liveCompetitions.liveTournamentId,
      scoringConfig: liveCompetitions.scoringConfig,
    })
    .from(liveCompetitions)
    .where(eq(liveCompetitions.id, competitionId));
  if (!competition) return { scoredPredictions: 0, affectedCompetitionIds: [] };

  const config: LiveScoringConfig = withLiveScoringDefaults(competition.scoringConfig);

  const rows = await db
    .select({
      predictionId: livePredictions.id,
      homeScore: livePredictions.homeScore,
      awayScore: livePredictions.awayScore,
      advancingTeamId: livePredictions.advancingTeamId,
      id: liveFixtures.id,
      homeTeamId: liveFixtures.homeTeamId,
      awayTeamId: liveFixtures.awayTeamId,
      stageKey: liveFixtures.stageKey,
      matchday: liveFixtures.matchday,
      status: liveFixtures.status,
      normalTimeHome: liveFixtures.normalTimeHome,
      normalTimeAway: liveFixtures.normalTimeAway,
      multiplier: liveFixtures.multiplier,
    })
    .from(livePredictions)
    .innerJoin(liveFixtures, eq(livePredictions.liveFixtureId, liveFixtures.id))
    .where(eq(livePredictions.liveCompetitionId, competition.id));

  // Recomputed rather than remembered, so deselecting a match takes its points away on
  // the next recalculation — which is exactly what the selection route triggers.
  const selections = await loadSelectionIndex(competition.liveTournamentId);
  const secondLegs = await loadSecondLegContexts([competition.liveTournamentId]);

  let scored = 0;
  for (const row of rows) {
    const selected = isLiveFixtureSelected(row, selections);
    const points = selected
      ? calculateLivePoints(
          { homeScore: row.homeScore, awayScore: row.awayScore },
          row,
          config,
          advanceInputFor(secondLegs.get(row.id), row, row),
        )
      : {
          points: 0,
          correctOutcomePoints: 0,
          correctGoalDifferencePoints: 0,
          exactScorePoints: 0,
          advancingTeamPoints: 0,
          multiplierBonusPoints: 0,
        };
    // An unscorable fixture goes back to null rather than a stored zero, so the UI can
    // tell "not scored yet" apart from "scored, nothing earned". A deselected one is
    // treated the same way: it never scores, so it never shows a total.
    const scorable = selected && row.status === 'finished' && row.normalTimeHome !== null;

    await db
      .update(livePredictions)
      .set({
        points: scorable ? points.points : null,
        correctOutcomePoints: points.correctOutcomePoints,
        correctGoalDifferencePoints: points.correctGoalDifferencePoints,
        exactScorePoints: points.exactScorePoints,
        advancingTeamPoints: points.advancingTeamPoints,
        multiplierBonusPoints: points.multiplierBonusPoints,
        updatedAt: new Date(),
      })
      .where(eq(livePredictions.id, row.predictionId));

    if (scorable) scored++;
  }

  const bonusRounds = await recalculateBonusRoundsForCompetition(competition.id);
  scored += bonusRounds.scoredPredictions;

  await recomputeLiveMemberTotals([competition.id]);
  return { scoredPredictions: scored, affectedCompetitionIds: [competition.id] };
}

/** Rebuild every competition attached to a tournament, table predictions included. */
export async function recalculateLiveTournament(tournamentId: string): Promise<ScoreFixturesResult> {
  const competitions = await db
    .select({ id: liveCompetitions.id })
    .from(liveCompetitions)
    .where(eq(liveCompetitions.liveTournamentId, tournamentId));

  let scored = 0;
  for (const competition of competitions) {
    const result = await recalculateLiveCompetition(competition.id);
    scored += result.scoredPredictions;
  }

  // Table predictions, the top-scorer ranking and bonus questions are scored per
  // tournament rather than per competition, since the final table, the goal counts and
  // the correct answers are all properties of the tournament. They run last so the
  // member-total recompute sees the freshly rebuilt fixture points.
  const table = await scoreTablePredictions(tournamentId);
  scored += table.scoredPredictions;

  const scorers = await scoreLiveScorerPredictions(tournamentId);
  scored += scorers.scoredPredictions;

  const bonus = await scoreAllLiveBonusQuestions(tournamentId);
  scored += bonus.scoredAnswers;
  // Bonus scoring writes points onto the answers only — the rollup into member totals is
  // this function's job, so run it once the answers are settled.
  await recomputeLiveMemberTotals(competitions.map(c => c.id));

  return { scoredPredictions: scored, affectedCompetitionIds: competitions.map(c => c.id) };
}

/**
 * Rebuild every score on a tournament and tell anyone watching.
 *
 * The shared tail of every admin action that changes what a prediction is worth —
 * selecting matches, setting a multiplier, correcting a goal count. Stored points were
 * computed under the old rules, so leaving them until the next sync would show a wrong
 * leaderboard to whoever has the competition open.
 */
export async function rebuildLiveTournamentAndNotify(tournamentId: string) {
  const recalculated = await recalculateLiveTournament(tournamentId);

  const competitions = await db
    .select({ id: liveCompetitions.id })
    .from(liveCompetitions)
    .where(eq(liveCompetitions.liveTournamentId, tournamentId));
  if (competitions.length > 0) {
    const ids = competitions.map(c => c.id);
    notifyLiveCompetitions(ids, 'fixtures-updated');
    notifyLiveCompetitions(ids, 'leaderboard-updated');
    // A full rebuild re-ranks the top scorers as well, and a shortlist edit is one of the
    // things that gets us here — so the ranking on an open page is behind until it is told.
    notifyLiveCompetitions(ids, 'scorers-updated');
  }

  return recalculated;
}

/**
 * Score anything that finished but never got scored.
 *
 * The normal path is the `finished` transition the sync reports, which fires exactly
 * once. That one shot is enough right up until it is not: the process restarts between
 * the sync and the scoring, the scoring throws half way through, or — the one that
 * actually bites — a competition is created on a tournament whose fixtures have already
 * been played, so nobody was there to hear the transition.
 *
 * So every tick also asks the plainer question: is there a finished fixture with a
 * prediction that has no points? Purely a database read, no provider request, and it
 * finds nothing on the overwhelming majority of ticks.
 */
export async function scoreUnscoredFixtures(tournamentId: string): Promise<ScoreFixturesResult> {
  const rows = await db
    .selectDistinct({ id: liveFixtures.id })
    .from(liveFixtures)
    .innerJoin(livePredictions, eq(livePredictions.liveFixtureId, liveFixtures.id))
    .where(
      and(
        eq(liveFixtures.liveTournamentId, tournamentId),
        eq(liveFixtures.status, 'finished'),
        isNotNull(liveFixtures.normalTimeHome),
        isNull(livePredictions.points),
      ),
    );

  return scoreFixtures(rows.map(r => r.id));
}

/**
 * The sync tick's hand-off: score what just finished, then tell watching clients.
 *
 * `changedFixtureIds` are fixtures whose score moved while in play — they award nothing
 * yet, but watchers still want to see the new scoreline.
 */
export async function applySyncResult(opts: {
  liveTournamentId: string;
  newlyFinishedFixtureIds: string[];
  changedFixtureIds: string[];
}): Promise<ScoreFixturesResult> {
  const result = await scoreFixtures(opts.newlyFinishedFixtureIds);

  // The safety net above. Its ids overlap with the ones just scored only when something
  // went wrong, and scoring is idempotent either way.
  const caughtUp = await scoreUnscoredFixtures(opts.liveTournamentId);
  result.scoredPredictions += caughtUp.scoredPredictions;
  result.affectedCompetitionIds = [
    ...new Set([...result.affectedCompetitionIds, ...caughtUp.affectedCompetitionIds]),
  ];

  // A fixture finishing may have been the last one in the table stage, which is what
  // makes the table predictions scorable. Only worth checking when something just
  // finished, or when the catch-up found a fixture nobody had scored yet — nothing else
  // can complete a stage.
  if (opts.newlyFinishedFixtureIds.length > 0 || caughtUp.scoredPredictions > 0) {
    const table = await scoreTablePredictions(opts.liveTournamentId);
    result.scoredPredictions += table.scoredPredictions;
    result.affectedCompetitionIds = [
      ...new Set([...result.affectedCompetitionIds, ...table.affectedCompetitionIds]),
    ];
  }

  if (result.affectedCompetitionIds.length > 0) {
    notifyLiveCompetitions(result.affectedCompetitionIds, 'leaderboard-updated');
  }

  if (opts.newlyFinishedFixtureIds.length > 0 || opts.changedFixtureIds.length > 0) {
    const competitions = await db
      .select({ id: liveCompetitions.id })
      .from(liveCompetitions)
      .where(eq(liveCompetitions.liveTournamentId, opts.liveTournamentId));
    notifyLiveCompetitions(
      competitions.map(c => c.id),
      'fixtures-updated',
    );
  }

  return result;
}
