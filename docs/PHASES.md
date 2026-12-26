# Phased Delivery Plan — Krikbuzz Live

Each phase ends with runnable code, automated tests, and verified behavior before moving to the next.

---

## Phase 1 — Foundation, Neon Postgres, Redis & Clerk Auth (`M1`)
- **Scope**:
  - Clean Node.js ESM `backend/` layout (`config/`, `db/`, `middleware/`, `routes/`, `tests/`)
  - Documentation (`README.md`, `docs/*`)
  - Neon Postgres connection (`DATABASE_URL` pooled + `DIRECT_DATABASE_URL` schema init)
  - Redis client (`ioredis`)
  - `backend/db/neon.js` (`users` schema init + admin seed)
  - `GET /api/health` → `{ "status": "ok", ... }`
  - Clerk backend (`@clerk/backend`) + Neon user sync in `backend/routes/auth.js` & `backend/middleware/auth.js`
  - `POST /api/auth/signup` (forces `role: 'fan'`), `POST /api/auth/login`, `GET /api/auth/me`
  - `requireAuth` (accepts Clerk session JWTs & contract Bearer JWTs) & `requireAdmin`
- **Verification**: Unit + HTTP contract tests (`node --test`) verifying signup, login, server-enforced roles (`401`/`403`), and health.

## Phase 2 — Live Feed Data Model, Cricsheet Dataset & Simulator (`M2`)
- **Scope**:
  - `002_matches_balls.sql` (`matches`, `balls` with `UNIQUE(match_id, seq)`)
  - Cricket scoreboard state engine (runs, wickets, legal balls only for overs `X.Y`, run rate)
  - Bundled Cricsheet T20 ball-by-ball JSON dataset
  - Always-live `demo` ball simulator (~2.5s cadence, infinite loop, Redis leader lock `SET NX PX`)
  - `GET /api/matches`, `GET /api/matches/:id/balls?since=<seq>`, admin-only `POST /api/matches/:id/simulate`
- **Verification**: Scoreboard math tests (wides/no-balls don't advance legal overs, wickets, over rollover) + replay endpoint tests.

## Phase 3 — 2-Instance WebSocket Hub, Reconnect Replay & Redis Pub/Sub (`M3` + `G1`)
- **Scope**:
  - Native `ws` server at `/ws?matchId=<id>&since=<seq>`
  - Race-free buffering replay (`Redis ball cache` → `Neon fallback` → drain buffered live frames deduplicating `seq`)
  - Redis Pub/Sub fan-out across **2 hub instances** (`4001`, `4002`) behind gateway proxy (`4000`)
- **Verification**: Automated 50-client load & reconnect test verifying every client receives every ball within `<1s` and zero missed/out-of-order `seq` on reconnect.

## Phase 4 — Mobile-First Live Match Centre UI (`M7`)
- **Scope**:
  - React + Vite + Tailwind CSS (JavaScript)
  - Mobile-first layout: live sticky scoreboard, ball-by-ball commentary feed, over pills, connection/replay badge
  - Auth modal (signup/login), loading, empty & error states, keyboard & screen-reader (`aria-live`) accessibility.

## Phase 5 — Over Predictions & Redis TTL Leaderboard (`M4`)
- **Scope**:
  - `003_predictions.sql` (`UNIQUE(user_id, match_id, innings, over_number)`)
  - Server-side over lock enforcement (`over > currentOver`)
  - Transactional over-end scorer (`10` exact, `3` adjacent, `0` otherwise)
  - Redis `ZSET` leaderboard with TTL + lazy rebuild from Neon
  - `POST /api/matches/:id/predictions`, `GET /api/matches/:id/leaderboard`, WS `leaderboard_update`, and UI prediction panel.

## Phase 6 — WebSocket Fan Chat, Rate Limiting & AI Moderation (`M5`)
- **Scope**:
  - `004_chat.sql` (`chat_messages`)
  - Redis `5 msgs / 10s` sliding-window rate limiter (`429`)
  - LangChain structured moderation chain (`422` on abuse) + local blocklist fallback
  - Unified `ChatService` wired to `POST /api/matches/:id/chat` and WS `chat_send` → Redis Pub/Sub → WS broadcast across both hub instances
  - Real-time chat UI tab.

## Phase 7 — LangChain AI Commentary, "Ask the Match" & Innings Summary (`M6` + `G2`)
- **Scope**:
  - LangChain async non-blocking 1-line ball commentary (`ball_commentary` WS patch)
  - Deterministic SQL/ball-log Scorecard Aggregator + LangChain "Ask the match" (`POST /api/matches/:id/ask`) with refusal guardrails & numeric fact verification
  - **G2**: `005_innings_summaries.sql` + LangChain 3-highlight innings summary auto-triggered at innings end + `innings_summary` WS event & UI banner.

## Phase 8 — Bonus Features, Hardening & Full Contract Suite
- **Scope**:
  - PWA manifest + Service Worker offline scorecard cache
  - Web Push notifications for wickets
  - Voice "Ask the match" (Web Speech API)
  - Full end-to-end contract test suite across all required endpoints and evaluation criteria.
