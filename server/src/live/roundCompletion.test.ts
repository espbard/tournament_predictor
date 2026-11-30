import { describe, expect, it } from 'vitest';
import { indexLiveSelections } from '@tournament-predictor/shared';
import { completedRoundKeys, underwayRoundKeys, type RoundFixture } from './roundCompletion';

// The round-end trigger: a round counts as under way while any of its *selected* fixtures
// is being played, and it completes on the sync where the last of them stops.

const LEAGUE = 'league_phase';

function fixture(
  id: string,
  matchday: number | null,
  status: RoundFixture['status'],
  stageKey: string | null = LEAGUE,
): RoundFixture {
  return { id, stageKey, matchday, status };
}

const selections = indexLiveSelections([
  { stageKey: LEAGUE, matchday: 1, selectedFixtureIds: ['a', 'b'] },
  { stageKey: LEAGUE, matchday: 2, selectedFixtureIds: ['d'] },
]);

describe('underwayRoundKeys', () => {
  it('counts a round with a selected fixture in play', () => {
    const keys = underwayRoundKeys([fixture('a', 1, 'in_play')], selections);
    expect([...keys]).toEqual([`${LEAGUE}#1`]);
  });

  it('counts half time as under way', () => {
    const keys = underwayRoundKeys([fixture('b', 1, 'paused')], selections);
    expect([...keys]).toEqual([`${LEAGUE}#1`]);
  });

  it('ignores a fixture that is in play but not selected', () => {
    // 'c' is in matchday 1 but not in its selection: not part of the game.
    expect(underwayRoundKeys([fixture('c', 1, 'in_play')], selections).size).toBe(0);
  });

  it('ignores selected fixtures that are not being played', () => {
    const keys = underwayRoundKeys(
      [
        fixture('a', 1, 'scheduled'),
        fixture('b', 1, 'finished'),
        fixture('d', 2, 'suspended'),
      ],
      selections,
    );
    expect(keys.size).toBe(0);
  });

  it('ignores a fixture outside any gameweek', () => {
    expect(underwayRoundKeys([fixture('a', null, 'in_play')], selections).size).toBe(0);
  });

  it('reports each round once, however many of its fixtures are on', () => {
    const keys = underwayRoundKeys(
      [fixture('a', 1, 'in_play'), fixture('b', 1, 'in_play'), fixture('d', 2, 'paused')],
      selections,
    );
    expect([...keys].sort()).toEqual([`${LEAGUE}#1`, `${LEAGUE}#2`]);
  });
});

describe('completedRoundKeys', () => {
  const r1 = `${LEAGUE}#1`;
  const r2 = `${LEAGUE}#2`;

  it('completes a round whose last selected fixture stopped', () => {
    expect(completedRoundKeys(new Set([r1]), new Set())).toEqual([r1]);
  });

  it('does not complete a round that still has a fixture on', () => {
    // One of two simultaneous kickoffs finished; the other is still in play.
    expect(completedRoundKeys(new Set([r1]), new Set([r1]))).toEqual([]);
  });

  it('does not fire for a round that only just started', () => {
    expect(completedRoundKeys(new Set(), new Set([r1]))).toEqual([]);
  });

  it('does not fire when nothing was or is under way', () => {
    expect(completedRoundKeys(new Set(), new Set())).toEqual([]);
  });

  it('completes only the rounds that ended', () => {
    expect(completedRoundKeys(new Set([r1, r2]), new Set([r2]))).toEqual([r1]);
  });
});
