import { describe, expect, it } from 'vitest';
import {
  calculateLivePoints,
  DEFAULT_LIVE_SCORING_CONFIG,
  isFixtureScorable,
  scoreLivePrediction,
  type LiveScoringConfig,
} from '@tournament-predictor/shared';

const CONFIG = DEFAULT_LIVE_SCORING_CONFIG;

function finished(home: number | null, away: number | null) {
  return { normalTimeHome: home, normalTimeAway: away, status: 'finished' as const };
}

const score = (
  actual: [number, number],
  predicted: [number, number],
  config: LiveScoringConfig = CONFIG,
) =>
  calculateLivePoints(
    { homeScore: predicted[0], awayScore: predicted[1] },
    finished(actual[0], actual[1]),
    config,
  );

describe('calculateLivePoints', () => {
  // The worked table from the plan, §2.
  it.each([
    { actual: [2, 1], predicted: [2, 1], total: 4, note: 'exact' },
    { actual: [2, 1], predicted: [3, 2], total: 2, note: 'outcome + goal difference' },
    { actual: [2, 1], predicted: [3, 1], total: 1, note: 'outcome only' },
    { actual: [2, 1], predicted: [1, 1], total: 0, note: 'nothing' },
    { actual: [1, 1], predicted: [0, 0], total: 2, note: 'draw, outcome + goal difference' },
  ])('$actual vs $predicted scores $total ($note)', ({ actual, predicted, total }) => {
    expect(score(actual as [number, number], predicted as [number, number]).points).toBe(total);
  });

  it('breaks an exact score into all three tiers', () => {
    expect(score([2, 1], [2, 1])).toEqual({
      points: 4,
      correctOutcomePoints: 1,
      correctGoalDifferencePoints: 1,
      exactScorePoints: 2,
      advancingTeamPoints: 0,
      multiplierBonusPoints: 0,
    });
  });

  it('awards goal difference without the exact score', () => {
    expect(score([2, 1], [3, 2])).toEqual({
      points: 2,
      correctOutcomePoints: 1,
      correctGoalDifferencePoints: 1,
      exactScorePoints: 0,
      advancingTeamPoints: 0,
      multiplierBonusPoints: 0,
    });
  });

  it('awards the outcome alone when the margin is wrong', () => {
    expect(score([2, 1], [3, 1])).toEqual({
      points: 1,
      correctOutcomePoints: 1,
      correctGoalDifferencePoints: 0,
      exactScorePoints: 0,
      advancingTeamPoints: 0,
      multiplierBonusPoints: 0,
    });
  });

  it('scores an exact goalless draw', () => {
    expect(score([0, 0], [0, 0]).points).toBe(4);
  });

  it('gives nothing for predicting the wrong winner', () => {
    expect(score([2, 1], [1, 2])).toEqual({
      points: 0,
      correctOutcomePoints: 0,
      correctGoalDifferencePoints: 0,
      exactScorePoints: 0,
      advancingTeamPoints: 0,
      multiplierBonusPoints: 0,
    });
  });

  // A draw predicted as a different draw has the right outcome and, necessarily, the
  // right goal difference of zero.
  it('treats any predicted draw as the right goal difference for a draw', () => {
    expect(score([2, 2], [1, 1])).toMatchObject({
      correctOutcomePoints: 1,
      correctGoalDifferencePoints: 1,
      exactScorePoints: 0,
      multiplierBonusPoints: 0,
    });
  });

  it('never awards goal difference to a wrong outcome', () => {
    // A 1-goal home win predicted as a 1-goal away win: same margin, opposite sign.
    expect(score([2, 1], [1, 2])).toMatchObject({
      correctOutcomePoints: 0,
      correctGoalDifferencePoints: 0,
    });
  });

  it('honours a custom config', () => {
    const custom: LiveScoringConfig = {
      ...CONFIG,
      correct_outcome: 3,
      correct_goal_difference: 5,
      exact_score: 10,
    };
    expect(score([2, 1], [2, 1], custom).points).toBe(18);
    expect(score([2, 1], [3, 2], custom).points).toBe(8);
  });

  it('awards nothing when every tier is configured to zero', () => {
    const zeroed: LiveScoringConfig = {
      ...CONFIG,
      correct_outcome: 0,
      correct_goal_difference: 0,
      exact_score: 0,
    };
    expect(score([2, 1], [2, 1], zeroed).points).toBe(0);
  });
});

describe('calculateLivePoints — fixture multipliers', () => {
  const multiplied = (
    actual: [number, number],
    predicted: [number, number],
    multiplier: number | null | undefined,
  ) =>
    calculateLivePoints(
      { homeScore: predicted[0], awayScore: predicted[1] },
      { ...finished(actual[0], actual[1]), multiplier },
      CONFIG,
    );

  it('keeps the tiers at face value and puts the extra in the bonus', () => {
    // The worked example: a perfect prediction on a x3 match is 1 + 1 + 2 with 8 more on
    // top, not 3 + 3 + 6. The tiers say how good the prediction was, the bonus says what
    // the highlight was worth.
    expect(multiplied([2, 1], [2, 1], 3)).toEqual({
      points: 12,
      correctOutcomePoints: 1,
      correctGoalDifferencePoints: 1,
      exactScorePoints: 2,
      advancingTeamPoints: 0,
      multiplierBonusPoints: 8,
    });
  });

  it('the four parts always add up to the total', () => {
    for (const multiplier of [1, 2, 3, 10]) {
      for (const predicted of [[2, 1], [3, 2], [3, 1], [1, 1]] as Array<[number, number]>) {
        const r = multiplied([2, 1], predicted, multiplier);
        expect(r.correctOutcomePoints + r.correctGoalDifferencePoints + r.exactScorePoints + r.multiplierBonusPoints)
          .toBe(r.points);
      }
    }
  });

  it('multiplies a partial score too', () => {
    expect(multiplied([2, 1], [3, 2], 2)).toMatchObject({ points: 4, multiplierBonusPoints: 2 });
    expect(multiplied([2, 1], [3, 1], 2)).toMatchObject({ points: 2, multiplierBonusPoints: 1 });
  });

  it('leaves a wrong prediction at nothing however big the multiplier', () => {
    expect(multiplied([2, 1], [1, 1], 10)).toMatchObject({ points: 0, multiplierBonusPoints: 0 });
  });

  it('adds no bonus for the default multiplier, or a fixture without one', () => {
    for (const m of [1, null, undefined]) {
      // A fixture row stored before the column existed, and a caller that omits it.
      expect(multiplied([2, 1], [2, 1], m)).toMatchObject({
        points: 4,
        exactScorePoints: 2,
        multiplierBonusPoints: 0,
      });
    }
  });

  it('refuses a multiplier that would take points away', () => {
    // Below the minimum falls back to 1 rather than zeroing or negating a prediction
    // somebody has already made — and a negative bonus is what that would look like.
    expect(multiplied([2, 1], [2, 1], 0)).toMatchObject({ points: 4, multiplierBonusPoints: 0 });
    expect(multiplied([2, 1], [2, 1], -3)).toMatchObject({ points: 4, multiplierBonusPoints: 0 });
  });

  it('caps a multiplier above the maximum rather than honouring it', () => {
    expect(multiplied([2, 1], [2, 1], 99)).toMatchObject({ points: 40, multiplierBonusPoints: 36 });
  });
});

describe('calculateLivePoints — unscorable fixtures', () => {
  const perfect = { homeScore: 2, awayScore: 1 };

  it.each(['scheduled', 'in_play', 'paused', 'postponed', 'suspended', 'cancelled'] as const)(
    'awards nothing while a fixture is %s, even with a perfect prediction',
    status => {
      const result = calculateLivePoints(
        perfect,
        { normalTimeHome: 2, normalTimeAway: 1, status },
        CONFIG,
      );
      expect(result.points).toBe(0);
    },
  );

  // The scoring-integrity case: the adapter returns nulls rather than guessing the
  // normal-time score after extra time, and that must never become points.
  it('awards nothing when the normal-time score is unknown', () => {
    expect(calculateLivePoints(perfect, finished(null, null), CONFIG).points).toBe(0);
    expect(calculateLivePoints(perfect, finished(2, null), CONFIG).points).toBe(0);
    expect(calculateLivePoints(perfect, finished(null, 1), CONFIG).points).toBe(0);
  });

  // A tie decided in extra time or on penalties still scores on the 90-minute result:
  // 0-0 after normal time is a draw for scoring purposes, however the tie ended.
  it('scores an extra-time tie on its normal-time score only', () => {
    const drawnAfter90 = finished(0, 0);
    expect(calculateLivePoints({ homeScore: 0, awayScore: 0 }, drawnAfter90, CONFIG).points).toBe(4);
    expect(calculateLivePoints({ homeScore: 1, awayScore: 0 }, drawnAfter90, CONFIG).points).toBe(0);
  });
});

describe('isFixtureScorable', () => {
  it('accepts a finished fixture with a normal-time score', () => {
    expect(isFixtureScorable(finished(1, 0))).toBe(true);
  });

  it('rejects an unfinished fixture', () => {
    expect(isFixtureScorable({ normalTimeHome: 1, normalTimeAway: 0, status: 'in_play' })).toBe(false);
  });

  it('rejects a finished fixture with no normal-time score', () => {
    expect(isFixtureScorable(finished(null, null))).toBe(false);
  });
});

describe('scoreLivePrediction — a running score', () => {
  // The match card's projection for a match still in play: the same tiers, against the
  // score as it stands, with no finished-match gate.
  it('scores the tiers against any score, finished or not', () => {
    expect(scoreLivePrediction({ homeScore: 2, awayScore: 1 }, { home: 2, away: 1 }, CONFIG)).toEqual({
      points: 4,
      correctOutcomePoints: 1,
      correctGoalDifferencePoints: 1,
      exactScorePoints: 2,
      advancingTeamPoints: 0,
      multiplierBonusPoints: 0,
    });
    expect(scoreLivePrediction({ homeScore: 3, awayScore: 0 }, { home: 1, away: 0 }, CONFIG).points).toBe(1);
    expect(scoreLivePrediction({ homeScore: 0, awayScore: 2 }, { home: 1, away: 0 }, CONFIG).points).toBe(0);
  });

  it('applies the multiplier as a separate bonus', () => {
    const result = scoreLivePrediction({ homeScore: 2, awayScore: 1 }, { home: 2, away: 1 }, CONFIG, 3);
    expect(result.points).toBe(12);
    expect(result.multiplierBonusPoints).toBe(8);
  });

  it('pays the team-through point when the projected and predicted advancer match', () => {
    const config = { ...CONFIG, advancing_team: 1 };
    const advance = { predictedTeamId: 'a', actualTeamId: 'a' };
    const result = scoreLivePrediction({ homeScore: 2, awayScore: 0 }, { home: 1, away: 0 }, config, 1, advance);
    expect(result.advancingTeamPoints).toBe(1);
    expect(result.points).toBe(2);
    expect(
      scoreLivePrediction({ homeScore: 2, awayScore: 0 }, { home: 1, away: 0 }, config, 1, {
        predictedTeamId: 'a',
        actualTeamId: null,
      }).advancingTeamPoints,
    ).toBe(0);
  });

  it('agrees with calculateLivePoints on a finished match', () => {
    const fixture = { normalTimeHome: 1, normalTimeAway: 1, status: 'finished' as const, multiplier: 2 };
    const prediction = { homeScore: 2, awayScore: 2 };
    expect(scoreLivePrediction(prediction, { home: 1, away: 1 }, CONFIG, 2)).toEqual(
      calculateLivePoints(prediction, fixture, CONFIG),
    );
  });
});
