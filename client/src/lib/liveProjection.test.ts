import { describe, expect, it } from 'vitest';
import { DEFAULT_LIVE_SCORING_CONFIG } from '@tournament-predictor/shared';
import { canProjectFixture, projectLivePoints } from './liveProjection';

// Points if it ended now: the viewer's own row and every row of the league dropdown use
// this one function, so these pin it against the running normal-time score.

const base = {
  status: 'in_play' as const,
  normalTimeHome: 1,
  normalTimeAway: 0,
  extraTimeHome: null,
  extraTimeAway: null,
  homeTeamId: 'h',
  awayTeamId: 'a',
  multiplier: 1,
  advance: null,
  advancingTeamOverride: null,
};
const config = DEFAULT_LIVE_SCORING_CONFIG;

describe('projectLivePoints', () => {
  it('scores against the running normal-time score', () => {
    expect(projectLivePoints({ homeScore: 1, awayScore: 0 }, base, config)?.points).toBe(4);
    expect(projectLivePoints({ homeScore: 2, awayScore: 1 }, base, config)?.points).toBe(2);
    expect(projectLivePoints({ homeScore: 2, awayScore: 0 }, base, config)?.points).toBe(1);
    expect(projectLivePoints({ homeScore: 0, awayScore: 0 }, base, config)?.points).toBe(0);
  });

  it('applies the fixture multiplier', () => {
    const result = projectLivePoints({ homeScore: 1, awayScore: 0 }, { ...base, multiplier: 2 }, config);
    expect(result?.points).toBe(8);
    expect(result?.multiplierBonusPoints).toBe(4);
  });

  it('projects nothing before kickoff, after full time, or without a normal-time score', () => {
    const p = { homeScore: 1, awayScore: 0 };
    expect(projectLivePoints(p, { ...base, status: 'scheduled' }, config)).toBeNull();
    expect(projectLivePoints(p, { ...base, status: 'finished' }, config)).toBeNull();
    expect(projectLivePoints(p, { ...base, normalTimeHome: null }, config)).toBeNull();
    expect(canProjectFixture({ ...base, status: 'paused' })).toBe(true);
  });

  it('awards the team-through point on a second leg as the aggregate stands', () => {
    // First leg 0-1 from this match's home side; 1-0 now makes it level, 2-0 sends home through.
    const secondLeg = { ...base, advance: { firstLeg: { home: 0, away: 1 }, actualTeamId: null } };
    const level = projectLivePoints({ homeScore: 2, awayScore: 0 }, secondLeg, config);
    expect(level?.advancingTeamPoints).toBe(0);

    const ahead = { ...secondLeg, normalTimeHome: 2 };
    expect(projectLivePoints({ homeScore: 2, awayScore: 0 }, ahead, config)?.advancingTeamPoints).toBe(1);
    // A level prediction counts the member's own pick.
    expect(
      projectLivePoints({ homeScore: 1, awayScore: 0, advancingTeamId: 'h' }, ahead, config)?.advancingTeamPoints,
    ).toBe(1);
    expect(
      projectLivePoints({ homeScore: 1, awayScore: 0, advancingTeamId: 'a' }, ahead, config)?.advancingTeamPoints,
    ).toBe(0);
  });
});
