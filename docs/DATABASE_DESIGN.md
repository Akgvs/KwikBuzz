# Database & Redis Design — Krikbuzz Live

## 1. Neon (Lakebase Postgres) Schema

Schema initialization lives in `backend/db/neon.js` (`initSchema`) and runs automatically on boot or via `npm run db:init` using `DIRECT_DATABASE_URL` (non-pooled). Application queries use `DATABASE_URL` (pooled `-pooler` endpoint).

### Phase 1 (`users`)

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clerk_id    TEXT UNIQUE,
  email       TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);
CREATE INDEX IF NOT EXISTS idx_users_clerk_id ON users (clerk_id);
```

### Phase 2–7 Planned Tables (Added Incrementally per Phase)

- **`matches`** *(Phase 2)*:
  - `id TEXT PRIMARY KEY` (e.g., `'demo'`)
  - `title`, `team_a`, `team_b`, `format`, `overs_limit`, `status` (`'live' | 'innings_break' | 'completed'`)
  - `current_innings`, `batting_team`, `bowling_team`, `runs`, `wickets`, `legal_balls`, `last_seq`, `target_runs`, `cycle_number`
  - `updated_at TIMESTAMPTZ`
- **`balls`** *(Phase 2)*:
  - `id BIGSERIAL PRIMARY KEY`
  - `match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE`
  - `seq INTEGER NOT NULL` — strictly increasing per match (`UNIQUE (match_id, seq)`)
  - `cycle_number INTEGER NOT NULL DEFAULT 1`
  - `innings SMALLINT NOT NULL`, `over_number SMALLINT NOT NULL` (0-indexed or 1-indexed consistently — we use **1-indexed** overs `1..20` in API/UI and `ball_in_over 1..6`), `ball_in_over SMALLINT NOT NULL`
  - `batter TEXT NOT NULL`, `non_striker TEXT NOT NULL`, `bowler TEXT NOT NULL`
  - `runs_off_bat SMALLINT NOT NULL DEFAULT 0`, `extras SMALLINT NOT NULL DEFAULT 0`, `extra_type TEXT` (`'wide' | 'noball' | 'bye' | 'legbye' | null`)
  - `is_legal BOOLEAN NOT NULL DEFAULT TRUE`
  - `is_wicket BOOLEAN NOT NULL DEFAULT FALSE`, `wicket_kind TEXT`, `player_out TEXT`
  - `score_runs SMALLINT NOT NULL`, `score_wickets SMALLINT NOT NULL`, `score_legal_balls INTEGER NOT NULL` — snapshot at this `seq`
  - `ai_commentary TEXT`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `UNIQUE (match_id, seq)`, `INDEX idx_balls_match_seq (match_id, seq)`
- **`predictions`** *(Phase 5)*:
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE`
  - `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
  - `cycle_number INTEGER NOT NULL DEFAULT 1`
  - `innings SMALLINT NOT NULL`, `over_number SMALLINT NOT NULL`
  - `bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+'))`
  - `points_awarded SMALLINT` (`NULL` until over completes, then `0`, `3`, or `10`)
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `UNIQUE (user_id, match_id, cycle_number, innings, over_number)` — **prevents double predictions at the DB layer**
- **`chat_messages`** *(Phase 6)*:
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE`
  - `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
  - `user_name TEXT NOT NULL`
  - `text TEXT NOT NULL`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `INDEX idx_chat_match_created (match_id, created_at DESC)`
- **`innings_summaries`** *(Phase 7 — G2)*:
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE`
  - `cycle_number INTEGER NOT NULL DEFAULT 1`
  - `innings SMALLINT NOT NULL`
  - `summary TEXT NOT NULL`
  - `highlights JSONB NOT NULL` — 3 highlight strings
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `UNIQUE (match_id, cycle_number, innings)`

---

## 2. Redis Keyspace & TTL Design

| Key Pattern | Type | Purpose | TTL |
| :--- | :--- | :--- | :--- |
| `lb:<matchId>` | `ZSET` | Live prediction leaderboard (`member = userId`, `score = totalPoints`) | `86400s` (24h, refreshed on update) |
| `lb:names:<matchId>` | `HASH` | Maps `userId → userName` for O(1) leaderboard hydration | `86400s` (24h, refreshed on update) |
| `rl:chat:<matchId>:<userId>` | `ZSET` | Sliding window rate limit (`5` messages per `10000ms`) | `15s` |
| `cache:balls:<matchId>` | `LIST` | Hot recent balls JSON for instant WS reconnect replay | `86400s` (24h) |
| `auth:user:<userId>` / `auth:clerk:<clerkId>` | `STRING` | Shared auth profile & role cache across both hub instances | `300s` (5m) |
| `auth:revoked:<jti>` | `STRING` | Cross-instance logged-out token revocation list | Remaining JWT TTL |
| `sim:leader:demo` | `STRING` | Distributed leader lock (`NX PX 8000`) so only 1 hub ticks `demo` | `8s` (renewed every 3s) |
| `match:<matchId>:stream` | Pub/Sub | Cross-instance ball, commentary, leaderboard, and innings summary events | Ephemeral |
| `match:<matchId>:chat` | Pub/Sub | Cross-instance moderated fan chat messages | Ephemeral |
