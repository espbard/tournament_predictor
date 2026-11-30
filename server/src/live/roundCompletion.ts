import { and, eq, sql } from 'drizzle-orm';
import { isLiveFixtureSelected, liveGameweekKey, type LiveFixtureStatus } from '@tournament-predictor/shared';
import { db } from '../db/client';
import { liveFixtures } from '../db/liveSchema';
import { loadSelectionIndex, type SelectionIndex } from './selections';

// ── Round completion ──────────────────────────────────────────────────────────
//
// A round is one gameweek (stage + matchday) and its selected fixtures. The moment the
// last of its selected fixtures stops being under way is when the round's points are
// settled, so it is worth more than the incremental scoring the sync does on each
// `finished` transition: the caller forces a fresh full sync and a full rebuild of the
// tournament's scores, which is exactly what an admin would otherwise do by hand.
//
// Detection is a comparison of two snapshots taken around a sync, not state held in
// memory. The fixture statuses in the database *are* the previous state, so a restart
// between two syncs loses nothing.

/** Statuses that mean a fixture is being played right now. */
const UNDERWAY: ReadonlySet<LiveFixtureStatus> = new Set<LiveFixtureStatus>(['in_play', 'paused']);

export interface RoundFixture {
  id: string;
  stageKey: string | null;
  matchday: number | null;
  status: LiveFixtureStatus;
}

/** Gameweek keys with at least one selected fixture under way. */
export function underwayRoundKeys(fixtures: RoundFixture[], selections: SelectionIndex): Set<string> {
  const keys = new Set<string>();
  for (const fixture of fixtures) {
    if (!UNDERWAY.has(fixture.status)) continue;
    if (!isLiveFixtureSelected(fixture, selections)) continue;
    const key = liveGameweekKey(fixture.stageKey, fixture.matchday);
    if (key) keys.add(key);
  }
  return keys;
}

/** Rounds that had a selected fixture under way before and have none after. */
export function completedRoundKeys(before: Set<string>, after: Set<string>): string[] {
  return [...before].filter(key => !after.has(key)).sort();
}

/** Which of this tournament's rounds have a selected fixture under way right now. */
export async function loadUnderwayRoundKeys(liveTournamentId: string): Promise<Set<string>> {
  const fixtures = await db
    .select({
      id: liveFixtures.id,
      stageKey: liveFixtures.stageKey,
      matchday: liveFixtures.matchday,
      status: liveFixtures.status,
    })
    .from(liveFixtures)
    .where(
      and(
        eq(liveFixtures.liveTournamentId, liveTournamentId),
        sql`${liveFixtures.status} IN ('in_play', 'paused')`,
      ),
    );
  if (fixtures.length === 0) return new Set();

  return underwayRoundKeys(
    fixtures,
    await loadSelectionIndex(liveTournamentId),
  );
}
