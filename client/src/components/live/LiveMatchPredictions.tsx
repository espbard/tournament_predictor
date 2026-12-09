import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { advancePickApplies, type LiveScoreResult } from '@tournament-predictor/shared';
import { useT } from '@/lib/useT';
import { cn } from '@/lib/utils';
import { UserAvatar } from '@/components/UserAvatar';
import { useAuthStore } from '@/store/authStore';
import { liveApi, liveKeys } from '@/lib/liveApi';
import type { ProjectablePrediction } from '@/lib/liveProjection';

// ── What everyone predicted ───────────────────────────────────────────────────
//
// The dropdown under a locked match: every member of the league, what they predicted and
// what it was worth. Collapsed by default and fetched only once opened — a gameweek is
// ten of these, and nobody opens all ten.
//
// The server refuses the request until the fixture has locked, so this is only rendered
// under a match whose deadline has passed. A member who never predicted is listed too: in
// a small league, who sat one out is part of the picture.
//
// While the match is in play, each unscored row shows what it would be worth if the match
// ended now — the same projection as the viewer's own row on the card — and the rows are
// ordered by it. The projection is drawn dashed, so it does not pass for awarded points,
// and gives way to the real points once the match has been scored.
//
// Every scored row opens in turn onto where its points came from, and the scoreline
// itself carries the same story at a glance — see `tiersHit` and `PointsBreakdown`.

interface Props {
  competitionId: string;
  fixtureId: string;
  /** Names link to that member's read-only predictions, same as the leaderboard. */
  linkToUsers?: boolean;
  /** The fixture's whole-number multiplier, so a highlighted match can name its own ×N. */
  multiplier?: number;
  /** A bonus-round match: its predictions live in their own table, behind their own route. */
  bonusRound?: boolean;
  /**
   * Set on the second leg of a two-legged tie, so a member's pick of who goes through can
   * be shown beside a level prediction.
   */
  secondLeg?: {
    firstLeg: { home: number; away: number } | null;
    teamName: (teamId: string | null | undefined) => string | null;
  };
  /**
   * While the match is in play: what a prediction would earn if it ended now. Null when
   * there is nothing to project — before kickoff, or once the match is over.
   */
  project?: ((prediction: ProjectablePrediction) => LiveScoreResult | null) | null;
  /** The normal-time score `project` reads, for the caption above the list. */
  runningScore?: { home: number; away: number } | null;
}

/** The fields the tier colouring and the breakdown read — awarded or projected alike. */
type Scored = Pick<
  LiveScoreResult,
  | 'points'
  | 'exactScorePoints'
  | 'correctGoalDifferencePoints'
  | 'correctOutcomePoints'
  | 'multiplierBonusPoints'
> & { advancingTeamPoints?: number };

/**
 * Which scoring tiers a prediction hit.
 *
 * Read off the points rather than the scoreline, because the points are all this
 * dropdown is given. The tiers nest — an exact score is also the right goal difference,
 * which is also the right outcome — so each one counts the tiers above it as hit too.
 * That matters for a league whose config awards 0 for a tier: a perfect scoreline should
 * still read as a perfect scoreline, not as a miss, however the points were shared out.
 */
function tiersHit(prediction: Scored) {
  const exact = prediction.exactScorePoints > 0;
  const goalDifference = exact || prediction.correctGoalDifferencePoints > 0;
  const outcome = goalDifference || prediction.correctOutcomePoints > 0;
  return { exact, goalDifference, outcome };
}

/**
 * The scoreline, coloured by how good the prediction was.
 *
 * Grey for a miss, green once the outcome is right, a gold underline added for the right
 * goal difference, and gold digits on the green for a perfect scoreline. The tiers stack,
 * so the box reads as a scale rather than four unrelated states.
 */
function scoreClass(scored: Scored | null): string {
  if (!scored) return 'shrink-0 rounded bg-muted px-2 py-0.5 font-semibold tabular-nums text-muted-foreground';
  const hit = tiersHit(scored);
  return cn(
    'shrink-0 rounded px-2 py-0.5 font-semibold tabular-nums',
    hit.outcome
      ? 'bg-green-500/15 text-green-700 dark:text-green-400'
      : 'bg-muted text-muted-foreground',
    hit.goalDifference &&
      'underline decoration-amber-500 decoration-1 underline-offset-2 dark:decoration-amber-300',
    hit.exact && 'text-amber-600 dark:text-amber-300',
  );
}

/**
 * Where one prediction's points came from, a line per source.
 *
 * Only sources that actually paid are listed — the point is to account for the number in
 * the badge, not to enumerate everything that was missed — and the total is spelled out
 * only when there is more than one line to add up.
 */
function PointsBreakdown({
  prediction,
  multiplier = 1,
  provisional = false,
}: {
  prediction: Scored;
  multiplier?: number;
  /** A projection on a match still in play, not points awarded. */
  provisional?: boolean;
}) {
  const { t } = useT();
  const note = provisional && (
    <p className="mb-0.5 italic text-muted-foreground">
      {t('live.matchPredictions.breakdown.provisional')}
    </p>
  );

  // The three tiers are sums, so they read as "+3". The multiplier is not a fourth source
  // of points but what was done to the other three, so it names the factor instead — the
  // bonus it paid is still what carries the total from the tiers to the badge.
  const lines = [
    { key: 'exact', points: prediction.exactScorePoints, value: null as string | null },
    { key: 'goalDifference', points: prediction.correctGoalDifferencePoints, value: null },
    { key: 'outcome', points: prediction.correctOutcomePoints, value: null },
    { key: 'advance', points: prediction.advancingTeamPoints ?? 0, value: null },
    {
      key: 'multiplier',
      points: prediction.multiplierBonusPoints,
      value: multiplier > 1 ? t('live.multiplier.badge', { multiplier }) : null,
    },
  ].filter(line => line.points > 0);

  if (lines.length === 0) {
    return (
      <div className="mt-1 rounded bg-muted/50 px-2 py-1.5 text-[11px] text-muted-foreground">
        {note}
        <p>{t('live.matchPredictions.breakdown.nothing')}</p>
      </div>
    );
  }

  return (
    <dl className="mt-1 space-y-0.5 rounded bg-muted/50 px-2 py-1.5 text-[11px]">
      {note}
      {lines.map(line => (
        <div key={line.key} className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">
            {t(`live.matchPredictions.breakdown.${line.key}`)}
          </dt>
          <dd className="shrink-0 font-medium tabular-nums">
            {line.value ?? `+${line.points}`}
          </dd>
        </div>
      ))}

      {lines.length > 1 && (
        <div className="flex items-center justify-between gap-3 border-t pt-0.5 font-medium">
          <dt>{t('live.matchPredictions.breakdown.total')}</dt>
          <dd className="shrink-0 tabular-nums">{prediction.points}</dd>
        </div>
      )}
    </dl>
  );
}

export default function LiveMatchPredictions({
  competitionId,
  fixtureId,
  linkToUsers = true,
  multiplier = 1,
  bonusRound = false,
  secondLeg,
  project = null,
  runningScore = null,
}: Props) {
  const { t } = useT();
  const { user } = useAuthStore();
  const [open, setOpen] = useState(false);
  // Whose breakdown is showing. A set rather than one at a time, so two rows can be held
  // open side by side to compare them.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  const { data: rows = [], isLoading, isError } = useQuery({
    queryKey: bonusRound
      ? liveKeys.bonusFixturePredictions(competitionId, fixtureId)
      : liveKeys.fixturePredictions(competitionId, fixtureId),
    queryFn: () =>
      bonusRound
        ? liveApi.bonusFixturePredictions(competitionId, fixtureId)
        : liveApi.fixturePredictions(competitionId, fixtureId),
    enabled: open,
    retry: false,
  });

  // Each row with what it counts for: the awarded points once scored, otherwise the
  // projection while the match is in play. Re-ranked on the projection, the way a played
  // match is ranked on its points — the server, with no points to go on yet, has sent
  // them alphabetically.
  const scoredRows = useMemo(() => {
    const withScore = rows.map(row => {
      const prediction = row.prediction;
      const awarded = prediction && prediction.points != null ? (prediction as Scored) : null;
      const projected = prediction && !awarded && project ? project(prediction) : null;
      return { row, scored: awarded ?? projected, provisional: !awarded && !!projected };
    });
    if (!withScore.some(r => r.provisional)) return withScore;
    // Array.prototype.sort is stable, so equal projections keep the server's order.
    return [...withScore].sort((a, b) => {
      const aHas = a.row.prediction !== null;
      const bHas = b.row.prediction !== null;
      if (aHas !== bHas) return aHas ? -1 : 1;
      return (b.scored?.points ?? 0) - (a.scored?.points ?? 0);
    });
  }, [rows, project]);
  const anyProvisional = scoredRows.some(r => r.provisional);

  function toggleRow(userId: string) {
    setExpanded(prev => {
      const next = new Set(prev);
      if (!next.delete(userId)) next.add(userId);
      return next;
    });
  }

  return (
    <div className="mt-3 border-t pt-2">
      <button
        type="button"
        onClick={() => {
          // Closing the whole panel puts the open breakdowns away with it, so reopening
          // it later starts from the same tidy list it did the first time.
          setOpen(o => !o);
          setExpanded(new Set());
        }}
        aria-expanded={open}
        className="flex w-full items-center justify-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        {t('live.matchPredictions.toggle')}
        <ChevronDown
          size={13}
          className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="mt-2">
          {isLoading ? (
            <p className="py-2 text-center text-xs text-muted-foreground">
              {t('common.loading')}
            </p>
          ) : isError ? (
            <p className="py-2 text-center text-xs text-muted-foreground">
              {t('live.matchPredictions.unavailable')}
            </p>
          ) : rows.length === 0 ? (
            <p className="py-2 text-center text-xs text-muted-foreground">
              {t('live.matchPredictions.nobody')}
            </p>
          ) : (
            <>
            {anyProvisional && runningScore && (
              <p className="pb-1 text-center text-[11px] text-muted-foreground">
                {t('live.matchPredictions.provisionalCaption', {
                  home: runningScore.home,
                  away: runningScore.away,
                })}
              </p>
            )}
            <ul className="divide-y">
              {scoredRows.map(({ row, scored, provisional }) => {
                const isMe = row.userId === user?.id;
                const prediction = row.prediction;
                // A prediction with points, awarded or projected, has something to break
                // down. A locked match not yet kicked off has a scoreline and nothing more.
                const breakdown = prediction ? scored : null;
                const isExpanded = expanded.has(row.userId);

                const name = (
                  <span className="flex min-w-0 items-center gap-2">
                    <UserAvatar
                      username={row.username}
                      imageUrl={row.imageUrl}
                      iconColor={row.iconColor}
                      className="h-6 w-6"
                      resizeWidth={48}
                    />
                    <span className="truncate">{row.username}</span>
                  </span>
                );

                // The scoreline and the points badge, which double as the button that
                // opens the breakdown. They are rendered the same either way, so a row
                // that cannot be opened still lines up with the ones that can.
                const scoreAndPoints = prediction && (
                  <>
                    <span className={scoreClass(scored)}>
                      {prediction.homeScore}–{prediction.awayScore}
                    </span>
                    {/* Who they sent through on a level total. */}
                    {secondLeg &&
                      prediction.advancingTeamId &&
                      advancePickApplies(secondLeg.firstLeg, prediction.homeScore, prediction.awayScore) && (
                        <span className="min-w-0 truncate text-[11px] text-muted-foreground">
                          {t('live.advance.pickShort', {
                            team: secondLeg.teamName(prediction.advancingTeamId) ?? '?',
                          })}
                        </span>
                      )}
                    {scored && (
                      <span
                        className={cn(
                          'w-14 shrink-0 rounded px-2 py-0.5 text-right font-semibold tabular-nums',
                          // Not awarded yet: a dashed outline rather than a solid badge.
                          provisional
                            ? scored.points > 0
                              ? 'border border-dashed border-green-500/60 text-green-700 dark:text-green-400'
                              : 'border border-dashed border-muted-foreground/40 text-muted-foreground'
                            : scored.points > 0
                              ? 'bg-green-500/15 text-green-700 dark:text-green-400'
                              : 'bg-muted text-muted-foreground',
                        )}
                        title={
                          provisional
                            ? t('live.provisional.label', { points: scored.points })
                            : undefined
                        }
                      >
                        {t('live.pointsShort', { points: scored.points })}
                      </span>
                    )}
                  </>
                );

                return (
                  <li key={row.userId} className={`py-1.5 text-xs ${isMe ? 'font-medium' : ''}`}>
                    <div className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        {linkToUsers ? (
                          <Link
                            to={`/live/competitions/${competitionId}/predictions/${row.userId}`}
                            className="inline-flex min-w-0 max-w-full transition-opacity hover:opacity-80"
                          >
                            {name}
                          </Link>
                        ) : (
                          name
                        )}
                      </div>

                      {!prediction ? (
                        <span className="shrink-0 text-muted-foreground">
                          {t('live.matchPredictions.noPrediction')}
                        </span>
                      ) : breakdown ? (
                        <button
                          type="button"
                          onClick={() => toggleRow(row.userId)}
                          aria-expanded={isExpanded}
                          aria-label={t('live.matchPredictions.breakdown.toggle', {
                            name: row.username,
                          })}
                          className="flex shrink-0 items-center gap-2 rounded transition-opacity hover:opacity-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {scoreAndPoints}
                          <ChevronDown
                            size={13}
                            className={`shrink-0 text-muted-foreground transition-transform duration-150 ${
                              isExpanded ? 'rotate-180' : ''
                            }`}
                          />
                        </button>
                      ) : (
                        <div className="flex shrink-0 items-center gap-2">
                          {scoreAndPoints}
                          {/* Keeps an unscored row's scoreline in line with the rows
                              that carry a chevron. */}
                          <span className="w-[13px] shrink-0" aria-hidden />
                        </div>
                      )}
                    </div>

                    {breakdown && isExpanded && (
                      <PointsBreakdown
                        prediction={breakdown}
                        multiplier={multiplier}
                        provisional={provisional}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
