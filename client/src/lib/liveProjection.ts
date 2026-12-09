import {
  predictedAdvancer,
  scoreLivePrediction,
  type LiveScoreResult,
  type LiveScoringConfig,
} from '@tournament-predictor/shared';
import type { LiveFixtureView } from '@/lib/liveApi';

// ── Points if it ended now ────────────────────────────────────────────────────
//
// What a prediction would be worth if a match in play ended on the score it has now. A
// projection only: computed on the client, never stored, and replaced by the real points
// once the match has been scored. Used for the viewer's own row on the match card and for
// every row of the "what everyone predicted" dropdown, so the two always agree.
//
// Read off the normal-time score only, the one scoring uses: during extra time the running
// score includes goals that will never count. The tier maths is the server's own
// (shared/src/live/scoring.ts).

const LIVE_STATUSES = new Set(['in_play', 'paused']);

type ProjectableFixture = Pick<
  LiveFixtureView,
  | 'status'
  | 'normalTimeHome'
  | 'normalTimeAway'
  | 'extraTimeHome'
  | 'extraTimeAway'
  | 'homeTeamId'
  | 'awayTeamId'
  | 'multiplier'
  | 'advance'
  | 'advancingTeamOverride'
>;

export interface ProjectablePrediction {
  homeScore: number;
  awayScore: number;
  advancingTeamId?: string | null;
}

/** Whether the fixture is in play with a normal-time score to project from. */
export function canProjectFixture(fixture: ProjectableFixture): boolean {
  return (
    LIVE_STATUSES.has(fixture.status) &&
    fixture.normalTimeHome !== null &&
    fixture.normalTimeAway !== null
  );
}

/**
 * On a second leg, the team-through point as the tie stands: the first leg plus the score
 * so far, extra-time goals included, as actualAdvancer counts them. A level aggregate
 * sends nobody through yet, so it projects no point either way.
 */
function projectedAdvance(fixture: ProjectableFixture, prediction: ProjectablePrediction) {
  if (!fixture.advance) return null;
  const carried = fixture.advance.firstLeg ?? null;
  let actualTeamId = fixture.advancingTeamOverride ?? null;
  if (!actualTeamId && carried && fixture.homeTeamId && fixture.awayTeamId) {
    const totalHome = carried.home + fixture.normalTimeHome! + (fixture.extraTimeHome ?? 0);
    const totalAway = carried.away + fixture.normalTimeAway! + (fixture.extraTimeAway ?? 0);
    if (totalHome !== totalAway) {
      actualTeamId = totalHome > totalAway ? fixture.homeTeamId : fixture.awayTeamId;
    }
  }
  return {
    predictedTeamId: predictedAdvancer({
      carried,
      homeScore: prediction.homeScore,
      awayScore: prediction.awayScore,
      homeTeamId: fixture.homeTeamId,
      awayTeamId: fixture.awayTeamId,
      pickedTeamId: prediction.advancingTeamId ?? null,
    }),
    actualTeamId,
  };
}

/**
 * The points `prediction` would earn if `fixture` ended now, or null when the fixture is
 * not in play or has no normal-time score yet. `config` must already carry its defaults
 * (withLiveScoringDefaults).
 */
export function projectLivePoints(
  prediction: ProjectablePrediction,
  fixture: ProjectableFixture,
  config: LiveScoringConfig,
): LiveScoreResult | null {
  if (!canProjectFixture(fixture)) return null;
  return scoreLivePrediction(
    prediction,
    { home: fixture.normalTimeHome!, away: fixture.normalTimeAway! },
    config,
    fixture.multiplier,
    projectedAdvance(fixture, prediction),
  );
}
