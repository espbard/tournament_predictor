import { liveFixtureMultiplier, type LiveFixtureStatus, type LiveScoringConfig } from './types';

// ── Live tournament scoring ───────────────────────────────────────────────────
//
// Three stacking tiers, evaluated per fixture against the score at the end of normal
// time. The tiers are nested — an exact scoreline necessarily also has the right goal
// difference and outcome — so the configured values simply add. Four points by default.
//
//   outcome (home win / draw / away win)   +1
//   goal difference                        +1
//   exact scoreline                        +2
//
// A fixture with a multiplier — an admin marking one match as worth more — awards the
// extra separately rather than by inflating the tiers. A perfect prediction on a x3 match
// is 1 + 1 + 2 with a multiplier bonus of 8, not 3 + 3 + 6.
//
// That split is the whole reason the bonus is its own number: the leaderboard shows a
// column per source, and a highlighted match must not quietly make somebody look like a
// better predictor of goal difference than they are. The tiers stay comparable between
// members whatever the admin has highlighted, and the bonus says what the highlight was
// worth on its own.
//
// Pure, no database access, mirroring the shape of calculateMatchPoints in
// server/src/lib/scoring.ts but with no stage or progressing-team dimension: this
// tournament type has no bracket and no group positions.
//
// Lives in the shared package so the server's scoring and the client's "if it ends like
// this" projection on a running match apply one set of rules: scoreLivePrediction is the
// tiers against any score, calculateLivePoints is that gated on a finished match.
//
// See docs/LIVE_TOURNAMENTS_PLAN.md §2 and §9.

export interface LivePredictionInput {
  homeScore: number;
  awayScore: number;
}

export interface LiveFixtureScoreInput {
  /** End of 90 minutes. Null when the provider could not tell us — see the adapter. */
  normalTimeHome: number | null;
  normalTimeAway: number | null;
  status: LiveFixtureStatus;
  /**
   * The fixture's point multiplier. Optional so a caller that predates the column — or a
   * fixture row stored before it — still scores at face value; see liveFixtureMultiplier.
   */
  multiplier?: number | null;
}

/**
 * Per-fixture result. Deliberately not `LiveScoreBreakdown` — that type describes a
 * member's whole-competition breakdown, which also carries table-prediction points, and
 * a single fixture can never produce those.
 */
export interface LiveScoreResult {
  /** Everything awarded, tiers and multiplier bonus together. */
  points: number;
  correctOutcomePoints: number;
  correctGoalDifferencePoints: number;
  exactScorePoints: number;
  /** The right team going through, on the second leg of a two-legged tie. */
  advancingTeamPoints: number;
  /**
   * What the fixture's multiplier added on top of the tiers, and nothing else: the tiers
   * once more for a x2 match, twice more for a x3. Zero on an ordinary fixture.
   */
  multiplierBonusPoints: number;
}

const ZERO: LiveScoreResult = {
  points: 0,
  correctOutcomePoints: 0,
  correctGoalDifferencePoints: 0,
  exactScorePoints: 0,
  advancingTeamPoints: 0,
  multiplierBonusPoints: 0,
};

/**
 * Who went through and who the prediction sent through, on the second leg of a
 * two-legged tie. Both ids come from shared/src/live/ties.ts; either being null awards
 * nothing.
 */
export interface LiveAdvanceInput {
  predictedTeamId: string | null;
  actualTeamId: string | null;
}

/**
 * Whether a fixture can award points at all.
 *
 * Both conditions matter. An unfinished fixture obviously scores nothing, but so does a
 * *finished* one with no normal-time score: that is the adapter refusing to guess after
 * extra time, and inventing points from the full-time score would award them on a
 * scoreline the rules exclude. Such a fixture stays unscored and is surfaced in the admin
 * UI as needing attention.
 */
export function isFixtureScorable(fixture: LiveFixtureScoreInput): boolean {
  return (
    fixture.status === 'finished' &&
    fixture.normalTimeHome !== null &&
    fixture.normalTimeAway !== null
  );
}

export function calculateLivePoints(
  prediction: LivePredictionInput,
  fixture: LiveFixtureScoreInput,
  config: LiveScoringConfig,
  /** Only for a second leg; omitted everywhere else, which awards no team-through point. */
  advance?: LiveAdvanceInput | null,
): LiveScoreResult {
  if (!isFixtureScorable(fixture)) return { ...ZERO };
  return scoreLivePrediction(
    prediction,
    { home: fixture.normalTimeHome!, away: fixture.normalTimeAway! },
    config,
    fixture.multiplier,
    advance,
  );
}

/**
 * The tiers a prediction earns against a given score, with no check that the match is
 * over. calculateLivePoints uses it on the final normal-time score; the match card uses it
 * on the score of a match still in play, as a projection that is never stored.
 */
export function scoreLivePrediction(
  prediction: LivePredictionInput,
  actual: { home: number; away: number },
  config: LiveScoringConfig,
  fixtureMultiplier?: number | null,
  /** Only for a second leg: who the prediction and the score send through the tie. */
  advance?: LiveAdvanceInput | null,
): LiveScoreResult {
  const actualHome = actual.home;
  const actualAway = actual.away;

  const correctOutcome =
    Math.sign(actualHome - actualAway) === Math.sign(prediction.homeScore - prediction.awayScore);
  const correctGoalDifference =
    actualHome - actualAway === prediction.homeScore - prediction.awayScore;
  const exactScore = actualHome === prediction.homeScore && actualAway === prediction.awayScore;

  // The tiers are what the prediction itself earned, at face value.
  const correctOutcomePoints = correctOutcome ? config.correct_outcome : 0;
  const correctGoalDifferencePoints = correctGoalDifference ? config.correct_goal_difference : 0;
  const exactScorePoints = exactScore ? config.exact_score : 0;
  // Separate from the tiers: it is about the tie, not this match's scoreline. A level
  // total with no pick sends nobody through, and so earns nothing here.
  const advancingTeamPoints =
    advance?.actualTeamId && advance.predictedTeamId === advance.actualTeamId
      ? (config.advancing_team ?? 0)
      : 0;
  const base =
    correctOutcomePoints + correctGoalDifferencePoints + exactScorePoints + advancingTeamPoints;

  // ...and the highlight is what the multiplier added to them. A x1 fixture adds nothing,
  // and a prediction that earned nothing is multiplied to nothing however big the number.
  const multiplier = liveFixtureMultiplier(fixtureMultiplier);
  const multiplierBonusPoints = base * (multiplier - 1);

  return {
    points: base + multiplierBonusPoints,
    correctOutcomePoints,
    correctGoalDifferencePoints,
    exactScorePoints,
    advancingTeamPoints,
    multiplierBonusPoints,
  };
}
