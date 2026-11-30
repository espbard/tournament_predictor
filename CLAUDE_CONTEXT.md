# Claude Project Context — Sports Tournament Prediction App

> **HOW TO USE THIS FILE**
> Paste the entire contents of this file at the start of every new Claude conversation.
> Keep it updated as the project grows. Sections marked [UPDATE AS YOU BUILD] should be
> revised after each session.

---

## Project Overview

A web application for predicting sports tournament outcomes. Used by a small private group
(max ~20 people) for fun — not commercial. Development speed is the priority over security.

---

## Tournament types

There are two kinds of tournament. **They share nothing but the `users` / `sessions` tables,
the auth middleware, image handling, and generic UI plumbing.** Treat them as two separate
products living in one repo, and do not refactor one into the other.

| | **Manual** (built, in production) | **Live / API-linked** (all 6 phases + table predictions built; not yet driven end to end in a browser) |
|---|---|---|
| Source of data | Admin types in teams, fixtures and every result | Pulled from an external football API |
| Prediction deadline | One competition-wide `prediction_deadline` | Per fixture: **kickoff − 60 minutes** |
| Predicted matchups | Yes — users predict the whole knockout bracket | **No** — users only predict real fixtures with real teams |
| Scoring | 8 sources (exact score, group position, bracket picks, bonus …) | Per fixture, 3 stacking tiers: outcome +1, goal difference +1, exact score +2. Plus a once-a-season league table prediction |
| Stages | Hardcoded `match_stage` enum | Data-driven format definitions per competition |
| Tables | `tournaments`, `teams`, `matches`, `competitions`, `predictions`, `bracket_predictions`, … | `live_tournaments`, `live_teams`, `live_fixtures`, `live_standings`, `live_competitions`, `live_predictions`, `live_gameweek_selections`, `live_bonus_questions`, … |
| API base | `/api/tournaments`, `/api/competitions` | `/api/live/*` |
| Server code | `server/src/routes/`, `server/src/lib/` | `server/src/live/` |
| Client code | `client/src/pages/*.tsx` | `client/src/pages/live/`, `client/src/components/live/` |
| Shared code | `shared/src/types.ts`, `schemas.ts` | `shared/src/live/` |

**The full design and step-by-step build order for the live type lives in
[`docs/LIVE_TOURNAMENTS_PLAN.md`](docs/LIVE_TOURNAMENTS_PLAN.md).** Read it before touching
anything under a `live` prefix. A summary is in the "Live tournaments" section below.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, Vite, TypeScript |
| Styling | Tailwind CSS, shadcn/ui |
| Client state | Zustand |
| Server state / fetching | TanStack Query v5 |
| Routing | React Router v7 |
| Backend | Node.js, Express, TypeScript |
| ORM | Drizzle ORM |
| Database | PostgreSQL (hosted on Railway) |
| Auth | Lucia Auth (username + password, no email verification) |
| Validation | Zod (shared between client and server) |
| Testing | Vitest |
| Deployment | Railway (single service: Express serves built React as static files) |

---

## Repository Structure

```
.
├── CLAUDE_CONTEXT.md
├── README.md
├── package.json
├── package-lock.json
├── railway.toml
├── .env.example
├── .gitignore
├── docs
│   └── LIVE_TOURNAMENTS_PLAN.md    # design + build order for the live tournament type
├── client
│   ├── components.json, index.html, package.json, tailwind.config.js, vite.config.ts, …
│   ├── public/                     # favicons, flags, mascot images
│   └── src
│       ├── App.tsx                 # all React Router routes + PrivateRoute / AdminRoute guards
│       ├── main.tsx, index.css
│       ├── components/             # AppLayout, Navbar, KnockoutStageContent (2156 lines),
│       │                           # FinalResultsView, LeaderboardLineGraph, UserStatCard,
│       │                           # ImageUpload, UserAvatar, LoadingSpinner, FeedbackButton, …
│       │   └── live/               # LiveFixtureCard, LiveTieCard, LiveFixtureList,
│       │                           # LiveMatchPredictions, LiveCountdown,
│       │                           # LiveStandingsTable, LiveLeaderboard,
│       │                           # LiveQualifiedTeamsPanel, LiveTablePrediction,
│       │                           # LiveTableBandLegend
│       ├── lib/                    # api.ts (fetch wrapper), translations.ts (no/en/de), useT.ts,
│       │                           # tiebreakers.ts, pointSources.ts, teamTranslations.ts, utils.ts
│       │   ├── playerSearch.ts    # the bonus-question player picker's two-database name search
│       │   ├── liveApi.ts          # typed wrappers + query keys for /api/live/*
│       │   ├── liveTableOrder.ts    # pure ordering helpers for the table prediction
│       │   └── liveBands.ts         # table-band colours, shared by the real and predicted tables
│       ├── pages/                  # HomePage, AdminHomePage, Login/Register, CompetitionsPage,
│       │                           # CompetitionDetailPage (2990 lines), UserPredictionsPage,
│       │                           # TournamentsPage, TournamentDetailPage, TournamentKnockoutPage,
│       │                           # BonusQuestionsTab, TeamPage, Edit*Page, AdminFeedbackPage
│       │   └── live/               # LiveCompetitionDetailPage, LiveUserPredictionsPage,
│       │                           # AdminLiveTournamentsPage,
│       │                           # AdminLiveTournamentDetailPage, AdminLiveCompetitionsPage
│       └── store/                  # authStore, languageStore, themeStore (Zustand)
├── server
│   ├── drizzle.config.ts, package.json, tsconfig.json
│   ├── drizzle/                    # 0000 … 0022_*.sql  (see "Migrations" caveat below)
│   └── src
│       ├── index.ts                # Express entry: routers, boot migrations, defensive DDL, seeds
│       ├── db/
│       │   ├── client.ts           # merges schema + liveSchema; connects at module import
│       │   │                       # time — do not import in tests
│       │   ├── migrate.ts
│       │   ├── schema.ts           # manual-type tables
│       │   └── liveSchema.ts       # live-type tables (imports `users` from schema.ts)
│       ├── lib/                    # scoring.ts, scoringTrigger.ts, leaderboardEvents.ts (SSE),
│       │                           # bonusVisibility.ts, r2.ts, *.test.ts
│       ├── live/                   # the entire live tournament type
│       │   ├── ensureSchema.ts     # idempotent boot-time DDL for the live_* tables
│       │   ├── lock.test.ts        # covers shared/src/live/{lock,formats,presets}.ts
│       │   ├── providers/          # football-data adapter: types.ts, footballData.ts,
│       │   │                       # rateLimiter.ts, index.ts (getProvider registry),
│       │   │                       # __fixtures__/ real captured payloads + tests
│       │   ├── routes/             # tournaments.ts, competitions.ts
│       │   ├── sync.ts             # structure + live-window sync, provider-id upserts
│       │   ├── scheduler.ts        # advisory-locked tick, hot/warm/cold request budgeting
│       │   ├── roundCompletion.ts  # detects a gameweek's last selected fixture ending
│       │   ├── tableScoring.ts      # league table prediction: exact positions + bands
│       │   ├── scoringTrigger.ts   # scoreFixtures, recalculate*, denormalised totals
│       │   ├── liveEvents.ts       # SSE registry, fixtures-updated / leaderboard-updated
│       │   ├── crests.ts           # mirrors team crests into R2
│       │   ├── sync.test.ts, scheduler.test.ts, scoring.test.ts (covers shared/src/live/scoring.ts),
│       │   │                       # tableScoring.test.ts, crests.test.ts
│       ├── middleware/auth.ts      # Lucia v3 — requireAuth / requireAdmin
│       ├── routes/                 # auth, tournaments (1812), competitions (5448), upload,
│       │                           # images, settings, feedback
│       └── scripts/                # one-off maintenance scripts, run by hand with tsx
└── shared
    ├── package.json
    └── src
        ├── index.ts                # re-exports everything, including ./live
        ├── types.ts, schemas.ts, bracketSlots.ts
        └── live/                   # types.ts, formats.ts (stages + table bands),
                                    # presets.ts, lock.ts, schemas.ts, index.ts
```

Tests live in the `server` workspace only (`npm run test -w server`) — that is where Vitest is
configured, so shared-package specs go under `server/src/` too. Existing examples:
`server/src/lib/bracketSlots.test.ts` and `server/src/live/lock.test.ts`.

---

## Database Schema

> **`server/src/db/schema.ts` is the single source of truth.** The summary below is a map, not a
> copy — read the file for exact column definitions.

### Manual tournament type (current, in production)

| Table | Purpose | Notes worth knowing |
|---|---|---|
| `users` | Registered players | Flags: `isAdmin`, `isTestAccount`, `isLeaderboardUser` (view-only), `isComparisonUser` (AI bot accounts), `isLateAddition`. Plus `imageUrl`, generated `iconColor` |
| `sessions` | Lucia v3 | |
| `app_config` | Single-row app settings | `maintenanceMode` |
| `tournaments` | e.g. "Fotball-VM 2026" | `status`, `imageUrl`, `knockoutConfig` JSON |
| `groups` | Named groups in a tournament | |
| `teams` | Participating teams | `groupId` FK, `imageUrl` |
| `matches` | Fixtures | `stage` enum, `scheduledAt`, `homeScore`/`awayScore`, `progressingTeamId`, `bracketIndex`, self-referencing `nextMatchId` |
| `competitions` | A private prediction league on one tournament | `inviteCode`, `inviteToken` (nullable share-link token, minted on first Invite), `scoringConfig` JSON, `predictionDeadline`, `allowLateAdditions`, `isPublic` |
| `competition_members` | Membership **and** the per-user score aggregate | 8 denormalised `*_points` columns, `groupStageLocked`, tiebreak choice JSON, late-addition fields. **Has no primary key** |
| `predictions` | Per-match score predictions | **No unique constraint** on (competition, user, match) — enforced only in app code |
| `bracket_predictions` | Whole knockout bracket as one JSON blob | PK `(competitionId, userId)`; keys are `${stage}_${index}` |
| `bonus_questions` / `bonus_answers` | Custom Q&A scoring | Question is tournament-scoped, answer is competition-scoped. `finalized` (admin checkbox, default off) reveals the correct answer to members and awards its points — see "Bonus questions: finalized" below |
| `players` | Named players, for `player`-type bonus answers | |
| `feedback` | In-app feedback inbox | |

Enums: `tournament_status`, `match_stage` (`group`, `round_of_32`, `round_of_16`,
`quarter_final`, `semi_final`, `bronze_final`, `final`), `match_status`, `bonus_answer_type`,
`feedback_type`, `feedback_status`.

Architectural facts that trip people up:
- Group-stage predictions live in `predictions` rows keyed by `matchId`; **knockout predictions
  do not** — they live entirely in the `bracket_predictions` JSON blob.
- The bracket key index is derived by sorting knockout matches by `bracketIndex` (nulls last)
  then `scheduledAt`. That sort is duplicated in `scoringTrigger.ts`, `competitions.ts` and
  `TournamentKnockoutPage.tsx` and **must stay in sync** or every bracket key shifts.
- Knockout scoring logic exists in three places that must agree: `lib/scoring.ts`, the
  `all-match-predictions` handler in `routes/competitions.ts`, and `KnockoutStageContent.tsx`.
  Several past bugfixes were divergence between them.
- `computeGroupStandings` / `sortGroupTeamsWithH2H` are duplicated verbatim between
  `lib/scoring.ts` and `routes/tournaments.ts`.

### Live tournament type (built in Phases 1–2)

`server/src/db/liveSchema.ts` — 11 tables, all with real primary keys and the unique constraints
the data requires, unlike their manual counterparts:

| Table | Notes |
|---|---|
| `live_tournaments` | Provider binding (`provider` + `provider_competition_id` + `season`, unique together), `format`, `start_stage_key`, sync state |
| `live_teams` | Unique on `(tournament, provider_team_id)`; `qualification_status` derived by the sync engine |
| `live_fixtures` | Unique on `(tournament, provider_fixture_id)`. Nullable team FKs — knockout fixtures exist before the draw. Scores split into `normal_time_*` (the only score that awards points), `half_time_*`, `extra_time_*`, `penalties_*`, `final_*` |
| `live_standings` | Stored verbatim from the provider, never recomputed. Unique on `(tournament, stage_key, team_id)` — `group_name` is excluded on purpose, being nullable |
| `live_competitions` | **No `prediction_deadline` column** — the live type locks per fixture only. `inviteToken` and `isPublic` mirror the manual columns |
| `live_competition_members` | Membership + denormalised 3-source score aggregate |
| `live_predictions` | Unique on `(competition, user, fixture)` — the constraint the manual `predictions` table lacks |
| `live_gameweek_selections` | One row per gameweek (`(tournament, stage_key, matchday)`, unique) holding the fixture ids users predict on, as a single `json` array. **No row means every fixture in that gameweek counts** — the default — so a row is never stored empty |
| `live_bonus_questions` | Season-long side bets on the tournament, so every league playing it asks the same ones. `lock_at` is an optional per-question deadline; null means the default — an hour before the first match of the starting stage. `min_value` / `max_value` / `leeway` / `options` are the optional constraints, enforced in `shared/src/live/bonus.ts` |
| `live_bonus_answers` | Unique on `(question, competition, user)`. `points` stays null until the question is marked `finalized` — bonus points are withheld until then, as in the manual type |
| `live_table_predictions` | One row per user per table stage; the predicted order is a single `json` array of team ids, top first. No FK on those ids on purpose — a removed team degrades to a stale id that scores nothing rather than cascading the prediction away |

`liveSchema.ts` imports `users` from `schema.ts`, so `schema.ts` deliberately does **not**
re-export it. They are merged in `db/client.ts` and listed as an array in `drizzle.config.ts`.

Shared code in `shared/src/live/`: `types.ts`, `formats.ts` (stage definitions per competition
format + `resolveStageKey` / `isStageAtOrAfter` / `predictableStages`), `presets.ts` (the
ready-made connections dropdown), `lock.ts` (the kickoff − 60 min rule, used by both client and
server), `selection.ts` (which matches of a gameweek count), `scoring.ts` (per-fixture points,
used by server scoring and the match card's in-play projection), `schemas.ts` (Zod).

`server/src/live/providers/` — the football-data.org v4 adapter behind a provider-neutral
interface, so nothing above it knows which API supplies the data. `getProvider(id)` is the only
entry point. Three things to know before touching it:

- **Only `score.regularTime` may be scored**, never `fullTime`. For a penalty shootout
  football-data reports `fullTime` as regular time *plus the shootout tally* — a 0-1 tie won 4-1
  on penalties comes back as `1-5`. `normalTimeFromScore` returns nulls rather than guessing when
  the normal-time score is unavailable, and the fixture goes unscored.
- **The free tier allows 10 requests/minute, per account.** Every call queues through
  `RateLimiter`, which serialises requests and backs the whole queue off on a `429`.
- **A 404 is often not an error.** A season the provider has not published yet (the Champions
  League 2026/27, until the draw) surfaces as `ProviderError.isSeasonUnavailable`.

Mapping is pinned by `footballData.test.ts` against real payloads committed under
`providers/__fixtures__/`; no test touches the network. To re-check the provider against live
data, run `npm run live:smoke` from `server/`. When a tournament has no fixtures, use the
**Ask the provider** button on the admin tournament page — `POST /api/live/tournaments/:id/diagnose`,
which probes each endpoint with the running server's key and reports URL, status and count per
endpoint plus a verdict. `npm run live:doctor` is the same check as a local script. Both separate
"the provider has no fixtures" from "our request hides them", which is otherwise
indistinguishable from the outside.

- **A tournament may read fixtures from a second provider.** `live_tournaments.fixture_provider`
  (plus `fixture_provider_competition_id`) moves *fixtures only* to another adapter; teams and
  the table always come from `provider`. Added for the Champions League 2026/27, where
  football-data had teams and a table but no calendar. Two consequences live in `sync.ts`, not in
  the adapters: fixtures are joined to teams **by name** (`teamMatching.ts`, which refuses to
  guess and reports what it could not match), a fixture whose provider names no stage is
  filed under the tournament's `startStageKey`, and a missing matchday is derived from the
  kickoff calendar (`matchdays.ts`) because the matchday is what a gameweek is keyed by. See the header of `providers/bigBalls.ts` for
  what that provider's schema cannot express — no team ids, no stage, and no split between
  normal time and extra time, which makes it unfit for two-legged knockouts.
- **A season is a span of dates, and each competition's is its own.** `seasonBounds` on the
  preset (CL: 1 Sep – 1 Jun; PL: 1 Aug – 30 Jun) feeds `server/src/live/season.ts`, which decides
  what belongs to a season when a provider will not. bigballsdata accepts `date_from`/`date_to`
  and ignores them, so the window is enforced on the response as well as sent with the request,
  and a structure sync deletes stored fixtures outside it.
- **An empty match list is not an error either.** A season can exist at the provider — teams and
  a table and all — days before its match calendar is ingested. Note the asymmetry this creates:
  if `/matches` 404s the whole structure sync aborts before teams are written, so a tournament
  that *has* teams but no fixtures proves `/matches` answered 200 with an empty list. The
  adapter retries such a response once without the `season=` filter, keeping the matches whose
  own `season.startDate` falls in the season asked for.

- **Knockout rounds** (UCL 2026/27): each leg of a knockout stage is its own round, declared up
  front by `roundCalendar` on the preset so it shows before the draw; an admin refreshes a
  round's matches from the provider and then selects them as usual. Stages listed in
  `live_tournaments.test_only_stage_keys` (null = the preset's default, all knockout stages) are
  visible to test accounts and admins only. See [`docs/LIVE_TOURNAMENTS_PLAN.md`](docs/LIVE_TOURNAMENTS_PLAN.md) §39.
- **Team through** (second legs of two-legged knockout ties): +1 for the right team going
  through — on the predicted aggregate, or the member's pick when that is level. Extra time and
  penalties decide only who went through, never the tiers. See §40 of the plan and
  `shared/src/live/ties.ts`.

- **Bonus rounds** are extra rounds of match predictions inside a live competition, with
  matches an admin enters by hand (two teams from `live_bonus_teams`, kickoff, later the
  90-minute result), like the manual type. Own tables (`live_bonus_teams`, `live_bonus_rounds`,
  `live_bonus_round_fixtures`, `live_bonus_round_predictions`); they never touch `live_fixtures` or `live_predictions`.
  See [`docs/LIVE_TOURNAMENTS_PLAN.md`](docs/LIVE_TOURNAMENTS_PLAN.md) §38.

### Migrations — read this before adding a column

`server/drizzle/meta/_journal.json` is **out of sync** with the SQL files on disk: several
migrations (`0011`, `0012`, `0015_maintenance_mode`, `0018`) exist but are not journaled, and
meta snapshots stop at `0004`.

**`npm run db:generate` is unsafe in this repo.** It would diff the current schema against the
`0004` snapshot and emit a migration recreating half the database. Every migration from `0005`
onward is hand-written, including `0023_live_tournaments.sql`.

**Convention: any new schema change needs both** a hand-written migration file (plus its
`_journal.json` entry) *and* an idempotent defensive statement that runs on boot — either in
`start()` in `server/src/index.ts`, or in `server/src/live/ensureSchema.ts` for live tables.

---

## API Conventions

- Base path: `/api`
- Auth: session cookie (Lucia), checked via `requireAuth` middleware
- Error format: `{ error: string, details?: any }`
- Success format: direct object or array (no wrapper)
- All endpoints are REST (no GraphQL, no tRPC)

### Endpoint Map

[UPDATE AS YOU BUILD — add new endpoints as they are created]

```
POST   /api/auth/register
POST   /api/auth/login
POST   /api/auth/logout
GET    /api/auth/me

GET    /api/tournaments
POST   /api/tournaments
GET    /api/tournaments/:id
PATCH  /api/tournaments/:id

GET    /api/tournaments/:id/teams
POST   /api/tournaments/:id/teams

GET    /api/tournaments/:id/matches
POST   /api/tournaments/:id/matches
PATCH  /api/matches/:id

GET    /api/competitions
POST   /api/competitions
GET    /api/competitions/:id
GET    /api/competitions/:id/leaderboard
POST   /api/competitions/:id/join

GET    /api/competitions/:id/predictions   — returns current user's predictions
POST   /api/competitions/:id/predictions   — upsert a prediction (checks deadline)

DELETE /api/competitions/:id/bonus-answers      — clear the caller's own bonus answers
DELETE /api/live/competitions/:id/bonus-answers — the same, for questions still open
DELETE /api/live/competitions/:id/table-prediction — withdraw the caller's predicted table

POST   /api/competitions/:id/invite        — mint (or re-read) the share link (any member)
POST   /api/live/competitions/:id/invite   — the same, for a live competition
GET    /api/invites/:token                 — what a share link points at (no auth needed)
POST   /api/invites/:token/accept          — join whatever the link points at
```

> **Clearing bonus answers.** Both bonus tabs offer "Clear all my answers", behind the
> same deadline that governs saving one — so the manual type stops offering it once the
> competition's deadline has passed, and the live type deletes only the answers to
> questions that have not locked yet, keeping the rest. The button lives in the shared
> `BonusQuestionsPanel` and appears only when its wrapper supplies `api.clearAnswers`,
> which is why the admin tournament page (no competition, so no answers of one's own)
> never shows it.

> **Clearing a table prediction.** The live table tab offers "Clear table prediction"
> until the stage's first kickoff − 60 min. Note that this is the plain deadline, not the
> per-member lock the save route uses: a late entrant must not be able to withdraw their
> one submission and enter again. Confirming deletes the row and reloads the page, which puts
> the member back in front of the first-run gate in `LiveCompetitionDetailPage`, since
> that gate is driven by `tableView.prediction == null`. The button is deliberately absent
> from the gate variant itself and after the lock; nothing needs rescoring, because table
> points are only awarded once the stage finishes.

> **Invite links.** Every competition can hand out `/invite/<token>` alongside its
> five-digit code, for both tournament types. The token is 32 url-safe random characters
> stored on the competition row, minted the first time somebody presses Invite and then
> reused, so a link already sent to the group chat keeps working. `GET /api/invites/:token`
> is readable signed out — it returns only the competition's name, logo and tournament —
> so `client/src/pages/InvitePage.tsx` can show what the invitation is for and send a new
> user through register/login with `?redirect=` pointing back at the link. The join rules
> themselves (a closed tournament, a passed deadline, the late-addition handling) live in
> `server/src/lib/competitionJoin.ts` so the code and the link can never drift apart.

> **Public competitions.** Both types carry an `is_public` flag, set by an admin on the
> create and edit forms. A public competition is *readable* by every signed-in user, member
> or not, and playable by members only; joining (code, link, deadlines) is unchanged.
> The rule lives in `server/src/lib/competitionAccess.ts`: read-only routes about the
> competition as a whole check `canView*Competition` (admin, member, or public), while
> writes and routes returning the caller's *own* predictions keep checking membership. The
> competition lists return public competitions too, and both the lists and
> `GET …/competitions/:id` add `isMember`; `isMember === false` puts the client in its
> view-only spectator mode (results tabs, read-only fixtures, no gates, no Leave/Invite).

> This map is **partial**. `routes/competitions.ts` alone exposes ~40 endpoints (bracket
> predictions, leaderboard progression, user stats, tiebreak choices, bonus answers, an SSE
> stream at `GET /api/competitions/:id/leaderboard/events`, and a set of admin-only bracket
> repair endpoints), and `routes/tournaments.ts` adds a dozen knockout generation/simulation
> operations. Grep the route files rather than trusting this list.

### Live tournament endpoints

All under `/api/live` — see [`docs/LIVE_TOURNAMENTS_PLAN.md`](docs/LIVE_TOURNAMENTS_PLAN.md) §10
for the full table with guards and payloads. Reads require auth; everything that creates,
changes or triggers work is admin-only.

Built (`server/src/live/routes/tournaments.ts`, mounted in `index.ts`):

```
GET    /api/live/presets                          — the "ready-made connections" dropdown (admin)
GET    /api/live/formats                          — stage definitions per format
GET    /api/live/tournaments
POST   /api/live/tournaments                      — {presetKey}; syncs inline, returns populated
GET    /api/live/tournaments/:id                  — + sync state, unmapped stages, qualified count
PATCH  /api/live/tournaments/:id
DELETE /api/live/tournaments/:id
POST   /api/live/tournaments/:id/sync             — {full?} — window or full structure sync
GET    /api/live/tournaments/:id/teams
GET    /api/live/tournaments/:id/fixtures         — ?stageKey&matchday&from&to&status
GET    /api/live/tournaments/:id/standings        — ?stageKey
GET    /api/live/tournaments/:id/selected-matches — every gameweek + how many matches count
PUT    /api/live/tournaments/:id/selected-matches — admin; {stageKey, matchday, fixtureIds}
POST   /api/live/tournaments/:id/rounds/refresh   — admin; {stageKey, matchday} — fetch one calendar round (knockout leg) from the fixture provider
PATCH  /api/live/tournaments/:id/fixtures/:fixtureId/advancing-team — admin; {teamId|null} — who went through on a second leg, when the provider cannot say
GET    /api/live/tournaments/:id/bonus-questions  — answers redacted until finalized (admins/test accounts excepted)
POST   /api/live/tournaments/:id/bonus-questions  — admin
PATCH  /api/live/tournaments/:id/bonus-questions/:questionId  — admin; sets the correct answer / finalized
DELETE /api/live/tournaments/:id/bonus-questions/:questionId  — admin
```

```
POST   /api/live/tournaments/:id/recalculate      — rebuild every competition's scores
```

Built (`server/src/live/routes/competitions.ts`):

```
GET    /api/live/competitions                     — the caller's leagues (all, for admins)
POST   /api/live/competitions                     — admin
POST   /api/live/competitions/join                — {inviteCode}
GET    /api/live/competitions/:id                 — + tournament, stages, tableScope
PATCH  /api/live/competitions/:id                 — admin; a scoringConfig change recalculates
DELETE /api/live/competitions/:id                 — admin
POST   /api/live/competitions/:id/recalculate     — admin
DELETE /api/live/competitions/:id/leave
GET    /api/live/competitions/:id/members
GET    /api/live/competitions/:id/leaderboard     — denormalised columns, ties share a rank
GET    /api/live/competitions/:id/leaderboard-progression?lang= — running totals per played fixture
GET    /api/live/competitions/:id/events          — SSE: fixtures-updated, leaderboard-updated
GET    /api/live/competitions/:id/fixtures        — MAIN READ MODEL, see below
PUT    /api/live/competitions/:id/predictions     — upsert one; enforces kickoff − 60 min
GET    /api/live/competitions/:id/predictions/:userId  — locked fixtures only
GET    /api/live/competitions/:id/fixtures/:fixtureId/predictions — every member's, locked only
GET    /api/live/competitions/:id/table-prediction     — teams, my order, deadline, result
PUT    /api/live/competitions/:id/table-prediction     — {stageKey, orderedTeamIds}
GET    /api/live/competitions/:id/table-prediction/:userId  — open to members from the off
GET    /api/live/competitions/:id/bonus-questions      — + lockedAt / isLocked per question
GET    /api/live/competitions/:id/bonus-answers        — the caller's own
PUT    /api/live/competitions/:id/bonus-answers        — {questionId, answer}
GET    /api/live/competitions/:id/bonus-answers/:userId — open to members from the off

# Bonus rounds (server/src/live/routes/bonusRounds.ts): match predictions on matches an
# admin sets up by hand. A test-only round is invisible (empty list / 404) to everyone but
# test accounts and admins.
GET    /api/live/competitions/:id/bonus-rounds         — visible rounds + matches + my predictions
POST   /api/live/competitions/:id/bonus-rounds         — admin; {name, afterStageKey, afterMatchday}
PATCH  /api/live/bonus-rounds/:roundId                 — admin; name, placement, visibility
DELETE /api/live/bonus-rounds/:roundId                 — admin; deletes its matches and predictions
GET    /api/live/bonus-teams                         — admin; picker: bonus teams + manual/live teams (manual:/live: ids)
POST   /api/live/bonus-teams                         — admin; {name, imageUrl?}, 409 if the name exists
POST   /api/live/bonus-rounds/:roundId/fixtures        — admin; {homeTeamId, awayTeamId, kickoffAt, label?, multiplier?}
PATCH  /api/live/bonus-fixtures/:fixtureId             — admin; edit, or {homeScore, awayScore} to enter/clear the result
DELETE /api/live/bonus-fixtures/:fixtureId             — admin
PUT    /api/live/competitions/:id/bonus-predictions    — {fixtureId, homeScore, awayScore}
GET    /api/live/competitions/:id/bonus-fixtures/:fixtureId/predictions — locked only
GET    /api/live/competitions/:id/bonus-rounds/user/:userId — another member's, locked only
```

`GET /competitions/:id/fixtures` is what the client should build the fixtures tab from: it
returns each fixture with its teams, the caller's own prediction, `lockedAt`, `isLocked`,
`isPredictable`, `isSelected` and any points awarded, in one call. No client-side joining
needed.

---

## Scoring System

### Manual tournaments

Points are awarded per competition based on a `scoring_config` JSON object stored with the
competition. The scoring engine lives in `server/src/lib/scoring.ts` as a pure function;
persistence and orchestration live in `server/src/lib/scoringTrigger.ts`.

```json
{
  "exact_score": 3,                    // After 90 minutes; extra time and penalties are not counted
  "correct_result": 1,                 // Correct on which team wins/draws
  "correct_group_position": 1,         // Exact end position of a team in their group
  "correct_team_progresses": 2,        // Correct team wins the tie (incl. via ET/pens)
  "correct_team_in_knockout_tie": 1,   // User's chain of predictions put the right team in this tie
  "correct_team_in_final": 5,          // Replaces correct_team_in_knockout_tie for the final
  "correct_winner": 7                  // Additive bonus for the correct tournament winner
}
```

Bonus question points are configured per question, not in this object. Points are recalculated
and written to `competition_members` when an admin marks a match completed — inline, inside the
`PATCH /api/matches/:id` request. There is **no API to edit `scoring_config`**; changes are made
by SQL migration plus a startup fixup in `index.ts`.

### Live tournaments

`shared/src/live/scoring.ts` (pure, shared with the client's in-play projection) and `server/src/live/scoringTrigger.ts` (persistence). Three **stacking**
tiers per fixture, scored on the **end-of-normal-time** score (90 minutes plus stoppage time —
extra time and penalties never score, in any stage, though they are stored and displayed):

| Tier | Points |
|---|---|
| Correct outcome (home win / draw / away win) | +1 |
| Correct goal difference | +1 |
| Exact scoreline | +2 |
| **Maximum per fixture** | **4** |

Nested, so they add: actual 2–1 → predicted 2–1 scores 4, predicted 3–2 scores 2, predicted 3–1
scores 1, predicted 1–1 scores 0.

**Team through** — the second leg of a two-legged knockout tie adds `advancing_team` (+1) for the
right team going through: the team ahead on the first leg plus the predicted score, or the
member's pick when that is level. Extra time and penalties decide only who actually went
through. The fixture multiplier applies to it too. See `shared/src/live/ties.ts` and §40 of the plan.

**League table prediction** (`server/src/live/tableScoring.ts`) — a fourth source, scored once
per season. Users order every team in the table stage; each team in exactly the right final
position scores `table_exact_position` (2), and each team within one place of its predicted
position scores `table_near_position` (1) on top — so exact is 3, one place off is 1. This applies
to every format. **Bands** (Champions League: 1–8 automatic, 9–24 play-off, 25+ eliminated) are
still shown on the table but no longer score. The top-scorer ranking scores
`scorer_exact_position` (3) per player in exactly the right place.
Bands are format data on `LiveStageDef.bands` — adding them to another competition is a data
change, not a code one.

Three things to know:

- **Read a stored config through `withLiveScoringDefaults()`.** Competitions created before a
  tier existed lack the key, and arithmetic on `undefined` silently gives `NaN`.
- The table locks at the **first** fixture of the stage (kickoff − 60 min), not per fixture, and
  is scored only once every fixture in the stage is `finished` or `cancelled` — a *postponed*
  fixture keeps it open, since it could still move the table.
- **The deadline only closes a table that exists.** A member who never submitted one may still
  enter it after the first kickoff — once. `seasonPredictionLock()` in `shared/src/live/lock.ts`
  is the single source of that rule for both the table and the top-scorer ranking: it answers
  `isLocked` for one member rather than for the competition, and flags `isLateEntry` so the UI
  says "your table is final once you save it" instead of naming a deadline in the past. The save
  routes enforce it with `onConflictDoNothing` past the deadline, so a late entry can create but
  never overwrite, and two racing saves cannot both land. `isTablePredictionLocked()` is still
  the plain competition-wide clock, and is what bonus questions default to — those are unchanged,
  and close for everybody at the first kickoff.
- Positions come from `live_standings` verbatim, never recomputed locally.

**The first-run gate** — a member who has not made the season-long predictions gets them full
screen instead of the competition, in two steps: the table (`LiveTablePredictionGate`), then any
open bonus question they have not answered, one per screen with a "Question n/m" counter
(`LiveBonusQuestionsGate`). Both use `LiveGateShell`. The competition is unreachable until both
are done. Anyone who can no longer submit, accounts that may not predict, and admins are let
through instead of being trapped; a bonus question that has already locked is skipped for the
same reason.

Because the table and the ranking stay open to a member who never submitted one, that member
gets these gates *after* the first kickoff too — with the copy switched to a one-shot warning
(`gateSubtitleLate` / `gateHintLate`). The gates need no rule of their own for this: they key
off `view.isLocked`, which the server already answers per member.

**Bonus questions** (`server/src/live/bonusScoring.ts`) — a fourth source, mirroring the manual
type: all-or-nothing per question, matched case-insensitively after trimming, with several
correct answers stored as a JSON array. Two rules are worth knowing:

- **Points are withheld until an admin marks the question `finalized`** (a checkbox on the
  question card), so nobody can infer a correct answer from a leaderboard that moved. Ticking it
  awards them; unticking it takes them away again. A finalized question is also closed for
  answering.
- **A question closes at its own `lock_at`**, or by default an hour before the first match of the
  starting stage — the same instant the table prediction locks. There is no competition-wide
  deadline to fall back on in this tournament type.
- **A question can be narrowed** (`shared/src/live/bonus.ts`): a number answer by a range and a
  leeway (within ±leeway of the correct answer scores in full, never a fraction of it), and a
  player, team or country answer by a list of options. Unnarrowed, a team answer is any of the
  tournament's teams and a country answer any of UEFA's 55 member associations.

Scoring writes points onto the answers only; the rollup into `live_competition_members` and
`total_points` is `recomputeLiveMemberTotals()` in `scoringTrigger.ts`, the single place that
sums every source.

**Selected matches** — an admin may narrow a gameweek (one matchday inside one stage) to a set of
fixtures through `PUT /api/live/tournaments/:id/selected-matches`. Anything left out is not part
of the game: predictions on it are rejected and it never awards points. A gameweek nobody has
touched has **nothing** selected, so a live competition shows players no fixtures until an admin
has been through its gameweeks. The
rule lives in `shared/src/live/selection.ts` and is applied by the fixtures read models, the
prediction route and the scoring trigger alike — changing a selection recalculates the tournament
so points already awarded on a now-deselected match are given back.

Scoring runs from the background sync tick when a fixture transitions to `finished`, not from a
request handler.

**Nothing here needs an admin.** The scheduler polls, scores what finished, rolls the totals up
and pushes SSE on its own; the buttons on the admin page exist to skip the wait, not to make it
work. Three things make that true rather than merely intended:

- **It is on by default where it matters.** `resolveSyncEnabledFromEnv()` in `scheduler.ts` turns
  the sync on in production as soon as a provider key is set, and `app_config.live_sync_enabled`
  is a nullable admin override (null = follow the environment) so it can be switched from the
  admin page without a redeploy. `LIVE_SYNC_ENABLED=false` is the one thing the override cannot
  beat.
- **A structure sync is planned once the last one is 6 hours old whatever the temperature.** A
  window sync carries live scores but not the table, the qualification statuses or the scorers'
  goal counts; a tournament playing every day never goes cold, so without this it would never
  refresh any of them.
- **`scoreUnscoredFixtures()` is the safety net.** The `finished` transition fires once, and
  once is not enough if the process restarted at the wrong moment — or if a competition was
  created on a tournament whose matches were already played. Every tick also asks the plainer
  question: is there a finished fixture with a prediction that has no points?
- **Goal counts follow the full-time whistle, not the six-hourly structure sync.** A fixture
  finishing is the only thing that can move a striker's tally, so `shouldRefreshScorers()` asks
  the provider for the scorer feed exactly then, and `applyScorerRefresh()` re-scores the ranking
  and pushes `scorers-updated`. The structure sync's own refresh stays as the backstop. See
  §17 of the plan.
- **A round ending forces a full sync and a full rebuild.** `runLiveSync()` (scheduler and the
  admin "Sync" button alike) compares which gameweeks had a selected fixture `in_play`/`paused`
  before and after each sync; one that had and now has none gets `syncTournamentStructure` plus
  `rebuildLiveTournamentAndNotify()`. See `roundCompletion.ts`.
- **A stale fixture cannot freeze the temperature.** The "next kickoff" ignores unfinished
  fixtures that kicked off more than 3 h ago (`staleKickoffCutoff()`). A postponed match keeping
  its old date used to classify the tournament cold for good, which stopped live polling.

`GET /api/live/sync/status` reports whether the sync is running, when it last woke up and when
each tournament is next polled; `PATCH /api/live/sync/settings` is the toggle. Both admin-only,
and the "Automatic updates" panel on the admin tournament page renders them.

The two points sources still gated on a human are the bonus questions and the top-scorer
ranking: bonus points are withheld until each question is marked `finalized`, and the ranking
until the tournament is marked `completed` — deliberately, because those switches are what
reveal the answers. The tick moves a tournament from `upcoming` to `active`
by itself once a match has started, but never into `completed`.

### Bonus questions: finalized (both tournament types)

Every bonus question has a `finalized` flag, off by default, set by an admin with the checkbox
on the question card (`PATCH …/bonus-questions/:id` with `{finalized}`). It is the one switch
that settles a question:

- **Not finalized:** regular members never see the correct answer, and the question awards no
  points (`points` stays null on every answer). Test accounts *do* see the correct answer,
  marked "not finalized", but never points for it. Admins see everything.
- **Finalized:** the answer is shown to everybody, points are written onto the answers and
  rolled up into the totals, and the question is closed for answering.

This replaced the old rule, under which marking the whole tournament `completed` revealed and
scored every question. Questions that already had an answer on a completed tournament were
backfilled to finalized (drizzle/0041, plus the boot-time copies in `server/src/index.ts` and
`server/src/live/ensureSchema.ts`). The visibility helpers are `lib/bonusVisibility.ts` and
`live/bonusVisibility.ts`.

---

## Auth Model

- Sessions managed by Lucia Auth, stored in the database
- Session cookie: `http-only`, no `secure` flag needed (dev speed priority)
- No email verification. An email address is optional (stored encrypted, see
  `server/src/lib/emailCrypto.ts`) and is what a "forgot password" reset link is sent to
  (`server/src/lib/passwordReset.ts`, `/forgot-password`, `/reset-password/:token`)
- A user who never entered an email can still be let back in: an admin sets one on the
  admin page's user list (`PATCH /api/auth/users/:id` with `email`), and "Save and reset
  password" (`sendResetLink: true`) sends the ordinary reset link to it in the same request
- Admin role: a boolean `is_admin` column on the `users` table
- Only admins can: create tournaments, add teams/matches, enter results, trigger scoring, add bonus questions

---

## Environment Variables

```env
# .env (never commit — see .env.example for keys)
DATABASE_URL=
NODE_ENV=development
PORT=3000
CLIENT_URL=http://localhost:5173   # Only used in dev for CORS

# Cloudflare R2
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_NAME=tournament-predictor-assets

# Live tournaments
FOOTBALL_DATA_API_KEY=          # football-data.org key; free tier is 10 req/min per account
LIVE_SYNC_ENABLED=              # leave unset in production: on once a key is configured.
                                # Off on a dev server by default — it would spend the shared
                                # budget. `true` forces it on, `false` is a hard kill switch
                                # that the admin-page toggle cannot override.
LIVE_SYNC_TICK_SECONDS=30       # scheduler interval
LIVE_SYNC_TICK_BUDGET=6         # provider requests one tick may spend (structure 3, window 1)
FOOTBALL_DATA_RATE_LIMIT=10     # requests per minute the limiter allows
```

Read with bare `process.env` — there is no config module or validation layer. Note
`SESSION_SECRET` appears in `.env.example` but is **never actually read** by any code.

---

## Deployment (Railway)

- Single Railway service (`railway.toml`), NIXPACKS builder
- Build command: `npm run build` (builds both client and server)
- Start command: `npm run start` (Express serves the built React app from `client/dist/`)
- Healthcheck: `GET /api/health`
- PostgreSQL is a separate Railway plugin (same project)
- All env vars set in Railway dashboard
- Migrations run automatically on boot, so a deploy applies pending schema changes

**Implication for background work:** there is no cron, no job queue, no worker process and no
`.github/workflows`. The only durable place to run periodic work is an in-process `setInterval`
started from `start()` in `server/src/index.ts`. The live-tournament sync
(`server/src/live/scheduler.ts`) does exactly that, guarded by a Postgres advisory lock so it
stays correct if the service is ever scaled past one replica.

---

## Current Build Status

[UPDATE AS YOU BUILD]

### Completed
- [x] Initial scaffold
- [x] DB schema + Drizzle migrations
- [x] Auth — register, login, session middleware
- [x] Tournament CRUD — create tournament, add teams and matches (admin only)
- [x] Image uploads — profile pictures (users), logos (tournaments), icons (teams) via Cloudflare R2
- [x] Added landing pages with navigation and logout
- [x] Implement Group CRUD. It is now possible to create, edit and delete groups
- [x] Add Competition CRUD, limit non-admin users to only see competitions they are part of
- [x] Added basic color scheme
- [x] Predictions UI — per-match score inputs in CompetitionDetailPage, deadline enforcement, save per match, show actual result vs prediction for completed matches
- [x] Add round of 32 and bronze final as possible stages
- [x] Add live predicted tables
- [x] Add full tournament knockout creation
- [x] Add full knockout predictions page
- [x] Improve tournament creation and qualification logic
- [x] Fully implement knockout results
- [x] Finalize prediction layout
- [x] Live score calculations


### In Progress
1. **Live (API-linked) tournament type** — see
   [`docs/LIVE_TOURNAMENTS_PLAN.md`](docs/LIVE_TOURNAMENTS_PLAN.md).
   Phase 0 (documentation) and Phase 1 (formats, presets, shared types, `live_*` schema) done.
   Phases 2–6 pending. Nothing is wired to a provider or exposed over HTTP yet, so the feature
   is invisible to users — the tables simply exist.
2. Add multiple language support
3. General improvements

### Known Issues / Tech Debt
- `server/drizzle/meta/_journal.json` is out of sync with the SQL files on disk; the boot-time
  defensive DDL in `index.ts` compensates. Any new column needs both a migration and a
  defensive statement.
- `competition_members` has no primary key; `predictions` has no unique constraint on
  (competition, user, match) — uniqueness is enforced only in app code.
- Knockout scoring logic is duplicated in three places (`lib/scoring.ts`, the
  `all-match-predictions` handler, `KnockoutStageContent.tsx`) and has diverged before.
- `computeGroupStandings` / `sortGroupTeamsWithH2H` duplicated between `lib/scoring.ts` and
  `routes/tournaments.ts`; `computeLuckyLoserLabels` exists in `shared/` and twice in the client.
- `routes/competitions.ts` is 5448 lines with no service layer.
- No integration tests — only pure-function Vitest specs. `db/client.ts` connects at module
  import time, so route files cannot be imported in tests.

---

## Image Upload Architecture

- **Storage:** Cloudflare R2 (S3-compatible), bucket `tournament-predictor-assets`
- **Upload flow:** client → `POST /api/upload` (multer + @aws-sdk/client-s3) → R2 → returns a
  `/api/images/...` URL → stored in DB
- **File limits:** 5 MB, image types only (jpeg/png/gif/webp)
- **Keys:** `{users|tournaments|teams|competitions|live-teams}/{uuid}{ext}` — the folder set is
  `VALID_FOLDERS` in `routes/images.ts` and the `R2Folder` union in `lib/r2.ts`; keep them in sync
- **Serving:** images are **proxied through `GET /api/images/:folder/:filename`**
  (`server/src/routes/images.ts`, optional `?w=` resize via `sharp`) rather than served from a
  public R2 URL — deliberately, to avoid corporate firewalls that block direct Cloudflare
  requests. `R2_PUBLIC_URL` is no longer used.
- **Reusable component:** `client/src/components/ImageUpload.tsx`
- **Edit pages:** `/settings` (user profile pic), `/admin/tournaments/:id/edit`,
  `/admin/teams/:teamId/edit`
- **Live team crests** (`server/src/live/crests.ts`) are downloaded from
  `crests.football-data.org` during a structure sync, stored in R2 under `live-teams/`, and the
  team row rewritten to the resulting `/api/images/` URL so they serve through the same proxy.
  Three things to know: it is **best-effort** and never fails a sync; the team upsert in `sync.ts`
  deliberately does **not** overwrite an already-mirrored URL, which is what stops every sync
  re-downloading all of them; and because a mirrored URL is indistinguishable from a current one,
  a crest the provider *changes* is never picked up — force it by clearing
  `live_teams.crest_url` and re-syncing. Without R2 configured, mirroring is skipped and crests
  load straight from the provider.

---

## TODO

### Next Session

**Read [`docs/LIVE_TOURNAMENTS_PLAN.md`](docs/LIVE_TOURNAMENTS_PLAN.md) §0 "Start here — handoff
state" first.** It records exactly where the work stands, which branch and commits hold it, the
environment gotchas (dependencies are not pre-installed; `npm run db:generate` is unsafe here;
two type errors in `routes/competitions.ts` are pre-existing), and a recipe for spinning up a
throwaway Postgres 16 to verify schema work for real.

The next task is **Phase 2** — the football-data provider adapter, and the go/no-go on the
provider choice. It is **blocked on two things from the user**:

1. `*.football-data.org` allowlisted in the cloud environment's network policy. The default
   **Trusted** policy rejects it (`403 Host not in allowlist: api.football-data.org`). Steps are
   in §0 and §6 of the plan, and in `.env.example`.
2. `FOOTBALL_DATA_API_KEY` set.

If either is missing, don't start the adapter — ask the user to run
`server/src/scripts/live-provider-smoke.ts` locally and paste the output. It answers all four
go/no-go questions without the key leaving their machine.

The answer that could change the design: **does `score.regularTime` exist on a finished
extra-time match?** The agreed rule scores on the end of normal time, so if the provider only
reports the after-extra-time score, the adapter should target API-Football instead.

### Backlog (in order)

1. Live tournaments Phases 2–6
2. Admin UI for editing scoring config (both tournament types)
3. Bonus questions for live tournaments (deliberately out of scope for v1)

---

## Key Decisions & Constraints

- **No security hardening needed** — small trusted group, dev speed is priority
- **No email/SMTP** — auth is username + password only, no verification
- **No external auth providers** — Lucia with local credentials only
- **Single Railway service** — Express serves React build as static files to minimize cost
- **Open source only** — no paid services beyond Railway (football-data.org's free tier is the
  first choice for live data for this reason; a paid provider is a deliberate decision, not a
  default)
- **No em dash in anything the page shows** — not in `translations.ts`, not in a JSX
  string, not in a stat card's sentence from the server. Use a colon, a comma, a full
  stop or brackets. `client/src/lib/translations.test.ts` and the live deck's own test
  hold the line; code comments and this document are not the page, and the standalone
  `'—'` that stands in for an empty score or answer is a placeholder glyph, not copy
- **No React Native / mobile app** — responsive web only
- **TypeScript everywhere** — client, server, and shared types
- **The two tournament types stay separate** — the live type does not reuse the manual type's
  tables, scoring, routes or pages, and vice versa. Shared surface is limited to
  `users`/`sessions`, the auth middleware, R2 image handling, the `api.ts` fetch wrapper and
  generic UI plumbing. Resist "unifying" them: the manual type's bracket/group-position model
  and the live type's per-fixture model have almost nothing in common, and a shared abstraction
  would have to carry both.

---

## How to Give Claude Tasks

Use this template at the start of each task block:

```
[paste this entire CLAUDE_CONTEXT.md first]

---

## Current Task

[describe exactly what you want built]

## Relevant existing files

[paste the content of any files Claude needs to read or modify]

## Expected output

[list the files Claude should create or modify, with their paths]
```

---

## Next Prompt (Run This Next)

The scaffold prompt that used to live here is long obsolete. The current next step is Phase 1 of
the live tournament plan:

> **Task:** Implement Phase 1 of `docs/LIVE_TOURNAMENTS_PLAN.md` — formats, presets, shared
> types and the `live_*` database schema. Read §4 and §5 of that document first; they contain the
> agreed table definitions and the `ucl_swiss` / `domestic_league` stage mappings.
>
> Files to create:
> - `shared/src/live/formats.ts`, `presets.ts`, `types.ts`, `schemas.ts`, `lock.ts`
> - `shared/src/live/lock.test.ts`
> - `server/src/db/liveSchema.ts`
>
> Files to modify:
> - `shared/src/index.ts` — re-export the new `live/` modules
> - `server/src/db/schema.ts` — `export * from './liveSchema'`
> - `server/src/index.ts` — defensive `CREATE TYPE` / `CREATE TABLE IF NOT EXISTS` in `start()`
> - `.env.example` — `FOOTBALL_DATA_API_KEY`, `LIVE_SYNC_ENABLED`, `LIVE_SYNC_TICK_SECONDS`
>
> Then run `npm run db:generate` and commit the resulting migration.
>
> Do not touch any existing table, route, or page. The two tournament types stay separate.