# System Architecture — Krikbuzz Live

## 1. High-Level Design (HLD) Block Diagram

```text
┌─────────────────────────────────────────────────────────────────────────────────────┐
│                          CLIENT LAYER (Mobile-First PWA)                            │
│  React + Vite + Tailwind · Clerk Auth UI · Offline SW Cache · Voice Ask · Wicket Push│
└──────────────────────────┬──────────────────────────────┬───────────────────────────┘
                           │ HTTPS REST (/api/*)          │ WSS (/ws?matchId=demo&since=seq)
                           ▼                              ▼
┌─────────────────────────────────────────────────────────────────────────────────────┐
│                      GATEWAY / LOAD BALANCER (gateway.js :4000)                     │
│                     Round-Robin HTTP Proxy + Zero-Delay WS Upgrade                  │
└──────────────────────┬────────────────────────────────────────┬─────────────────────┘
                       │                                        │
                       ▼                                        ▼
┌────────────────────────────────────┐        ┌───────────────────────────────────────┐
│      API + WS HUB #1 (:4001)       │        │       API + WS HUB #2 (:4002)         │
│  Express Routes · WS Rooms · Auth  │        │  Express Routes · WS Rooms · Auth     │
└────┬─────────┬───────────────┬─────┘        └─────┬───────────────┬─────────┬───────┘
     │         │               │                    │               │         │
     │         │               └─────────┬──────────┘               │         │
     │         │                         ▼                          │         │
     │         │        ┌─────────────────────────────────┐         │         │
     │         │        │     REDIS (Cache & Pub/Sub)     │         │         │
     │         │        │ • G1 Pub/Sub: krikbuzz:match:*  │         │         │
     │         │        │ • Leaderboard ZSET + TTL (24h)  │         │         │
     │         │        │ • Chat Rate Limit (5 / 10s)     │         │         │
     │         │        │ • Ball Ring Cache (last 300)    │         │         │
     │         │        │ • Simulator Leader Lock (NX PX) │         │         │
     │         │        └────────────────┬────────────────┘         │         │
     │         │                         │                          │         │
     ▼         │                         ▼                          │         ▼
┌──────────────┴──────┐    ┌───────────────────────────┐   ┌────────┴──────────────────┐
│  CLERK AUTH         │    │  NEON (LAKEBASE POSTGRES) │   │ LIVE DATA SOURCES         │
│  @clerk/backend     │    │  • Pooled App Traffic     │   │ • Cricsheet Demo Loop     │
│  JWT + User Sync    │    │  • Direct Schema Init     │   │   (1 ball / 2.5s)         │
└─────────────────────┘    │  • users, matches, balls  │   │ • CricketData.org API     │
                           │  • predictions, chat      │   │   (CRICKETDATA_API_KEY)   │
                           │  • innings_summaries (G2) │   └───────────────────────────┘
                           └─────────────┬─────────────┘
                                         │ Verified Stats JSON (Zero Hallucination)
                                         ▼
┌─────────────────────────────────────────────────────────────────────────────────────┐
│                 LANGCHAIN DUAL-BOT AI WORKFLOWS + LANGSMITH TRACING                 │
│                                                                                     │
│  ┌────────────────────────────────────┐    ┌─────────────────────────────────────┐  │
│  │ BOT 1: Guardrail & Moderation Bot  │    │ BOT 2: Match Analyst & Responder    │  │
│  │ • Chat Abuse Filter (422)          │───▶│ • Async 1-line Ball Commentary      │  │
│  │ • Prompt Injection Input Shield    │    │ • Grounded "Ask the Match" Q&A      │  │
│  │ • Output Critic + Numeric Guardrail│◀───│ • G2 3-Highlight Innings Summary    │  │
│  └────────────────────────────────────┘    └─────────────────────────────────────┘  │
│                         │                                       │                   │
│                         └───────────────────┬───────────────────┘                   │
│                                             ▼                                       │
│                   LangSmith Tracing (LANGSMITH_TRACING, Background)                 │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

### Reconnect Replay Flow (Zero Missed / Zero Out-of-Order Balls)

```text
Mobile Client                    WS Hub (:4001 / :4002)               Redis / Neon Postgres
     │                                    │                                    │
     │── WS Connect ?since=42 ───────────▶│                                    │
     │                                    │── 1. Join room (replaying=true)    │
     │                                    │── 2. Load balls seq > 42 ─────────▶│
     │                                    │◀── [seq 43, 44] ───────────────────│
     │         (Ball 45 arrives live!) ───┼──▶ buffered in client.buffer        │
     │◀─ 3. Replay seq 43, 44 ────────────│                                    │
     │◀─ 4. Drain buffer (seq 45) ────────│ (drops any seq <= lastSentSeq)     │
     │                                    │── 5. replaying = false (live mode) │
```

---

## 2. Data Model

### Neon (Lakebase Postgres) Tables (`backend/db/neon.js`)

| Table | Key Columns | Integrity Constraints |
| :--- | :--- | :--- |
| **`users`** | `id (UUID)`, `clerk_id`, `email`, `name`, `role` | `UNIQUE(email)`, `UNIQUE(clerk_id)`, `CHECK (role IN ('fan', 'admin'))` |
| **`matches`** | `id`, `title`, `team_a`, `team_b`, `current_innings`, `runs`, `wickets`, `legal_balls`, `last_seq`, `target_runs`, `cycle_number`, `cursor_index` | `PRIMARY KEY (id)` |
| **`balls`** | `id`, `match_id`, `seq`, `cycle_number`, `innings`, `over_number`, `ball_in_over`, `batter`, `non_striker`, `bowler`, `runs_off_bat`, `extras`, `extra_type`, `is_legal`, `is_wicket`, `score_*`, `ai_commentary` | `UNIQUE (match_id, seq)`, `INDEX (match_id, seq)` |
| **`predictions`** | `id`, `match_id`, `user_id`, `cycle_number`, `innings`, `over_number`, `bucket`, `points_awarded` | `UNIQUE (user_id, match_id, cycle_number, innings, over_number)` |
| **`chat_messages`** | `id`, `match_id`, `user_id`, `user_name`, `text`, `created_at` | `INDEX (match_id, created_at DESC)` |
| **`innings_summaries`** | `id`, `match_id`, `cycle_number`, `innings`, `summary`, `highlights (JSONB)` | `UNIQUE (match_id, cycle_number, innings)` |

### Redis Keyspace & TTLs

| Key Pattern | Type | Purpose | TTL |
| :--- | :--- | :--- | :--- |
| `krikbuzz:match:<matchId>` | Pub/Sub | Cross-instance G1 fan-out (`ball`, `ball_commentary`, `chat`, `leaderboard_update`, `innings_summary`) | Ephemeral |
| `lb:<matchId>` | `ZSET` | Live prediction rankings (`userId → points`) | `86400s` (refreshed on update) |
| `lb:names:<matchId>` | `HASH` | `userId → display name` lookup for leaderboard hydration | `86400s` |
| `rl:chat:<matchId>:<userId>` | `ZSET` | Sliding-window chat limiter (`5` messages / `10s`) | `15s` |
| `cache:balls:<matchId>` | `LIST` | Last 300 balls JSON for instant WS reconnect replay | `86400s` |
| `auth:user:<userId>` / `auth:clerk:<clerkId>` | `STRING` | Cross-instance auth user/role cache across Hub #1 and Hub #2 | `300s` |
| `auth:revoked:<jti>` | `STRING` | Cross-instance logout revocation list checked by both hubs | Remaining JWT TTL |
| `sim:leader:demo` | `STRING` | Distributed lock (`NX PX`) so only 1 hub runs the `demo` simulator | `6–8s` (renewed per tick) |

---

## 3. Core Subsystem Flows

1. **Scorecard & Legal Ball Accuracy (`M2`)**:
   - Inside a `SELECT ... FOR UPDATE` transaction (`recordDelivery`), `wides` and `noballs` add runs/extras without incrementing `legal_balls`.
   - `overs` formats strictly from `legal_balls` (`${Math.floor(legalBalls / 6)}.${legalBalls % 6}`).
   - When Innings 2 ends, `matches.cycle_number` increments so `demo` loops forever while `seq` keeps increasing monotonically across loops (connected/reconnecting clients never observe `seq` going backwards).
2. **Prediction Locking & Scoring (`M4`)**:
   - Predictions for `(innings, over)` are allowed only before any ball of `over` is bowled (checked inside a DB transaction).
   - On the 6th legal ball of an over, runs in that over are summed, mapped to `0-5`, `6-10`, or `11+`, scored (`10` exact, `3` adjacent, `0` otherwise), saved to Neon, and pushed via `ZINCRBY` + `EXPIRE` to Redis.
   - If Redis TTL expires, `GET /api/matches/:id/leaderboard` lazily rebuilds the `ZSET` from Neon `predictions`.
3. **Dual-Bot LangChain AI & Guardrails (`M6` + `G2`)**:
   - **Never blocks live scores**: Ball broadcast fires first (`0ms` AI wait); commentary updates asynchronously via `ball_commentary` WS frames.
   - **Zero-Hallucination Q&A**: `matchStats.js` aggregates exact batting/bowling scorecards from Postgres. Bot 1 (`GuardrailBot`) screens input for injections/off-topic requests in parallel with DB aggregation, Bot 2 (`ResponderBot`) generates the answer, and Bot 1 + `verifyGroundedNumbers` verify every claim/number before returning.
   - **G2 Innings Summary**: Triggered automatically when innings 1 or 2 ends (explicitly passing `cycleNumber` so Innings 2 wrap-around still summarizes the finished innings accurately).

---

## 4. Architectural Trade-Offs & Scaling Analysis

| Decision | Trade-Off & Rationale |
| :--- | :--- |
| **Designed for ~50 concurrent users (with G1 2-instance Pub/Sub)** | Keeps deployment lightweight (single `gateway.js` + 2 Node processes + Redis + Neon) with zero Kubernetes/Kafka overhead, while proving horizontal WebSocket synchronization via Redis Pub/Sub. |
| **Bundled Cricsheet-style `demo` loop + optional `CRICKETDATA_API_KEY` feed** | Free live cricket APIs have daily hit limits (e.g., 100 hits/day) and don't play 24/7. A local 245-ball T20 dataset guarantees deterministic `<3s` looping deliveries for development and grading tests, while `liveCricketFeed.js` supports real live matches. |
| **Clerk Auth + thin `/api/auth/signup` & `/login` REST wrapper** | Pure frontend Clerk doesn't expose headless REST endpoints for automated HTTP contract tests. Wrapping `@clerk/backend` (`createUser`, `verifyPassword`, `verifyToken`) gives us Clerk identity management **and** full REST Bearer token compatibility. |
| **Redis `ZSET` Leaderboard with TTL + Neon Backup** | Gives $O(\log N)$ leaderboard reads without hitting Postgres on every poll/update, while `predictions` in Neon allows transparent lazy rebuilds whenever the Redis TTL expires. |
| **Neon Pooled vs Direct URLs** | Pooled (`-pooler`) connections prevent connection exhaustion across 2 hub instances; direct connections ensure DDL schema initialization avoids PgBouncer pooling limits. |
| **Dual-Bot LangChain (`GuardrailBot` + `ResponderBot`)** | Adds 1 output-critic LLM call on `/ask` (~300–500ms), offset by running input screening in parallel with SQL aggregation, in exchange for catching both numeric and qualitative (e.g. invented player) hallucinations. |

### What Breaks First at 100,000 Fans?
1. **Reconnect Thundering Herd on Postgres**: If thousands of mobile users drop in a tunnel and reconnect simultaneously with `?since=<seq>`, querying Postgres per socket overwhelms DB connections. *Mitigation already started*: `cache:balls:<matchId>` in Redis serves the last 300 balls without touching Postgres; at 100k scale, cache per-node in local RAM with a 1s TTL.
2. **Per-Process Socket & FD Limits**: A single Node hub hits OS file-descriptor / event-loop limits around ~25k–50k concurrent WS sockets. *Mitigation*: Scale gateway behind Nginx/Envoy and add more stateless hub instances behind Redis Pub/Sub (or NATS/Kafka above ~100k).
3. **Chat Broadcast Amplification ($O(N^2)$)**: 100k fans sending unbatched chat frames saturates egress bandwidth. *Mitigation*: Already capped at 5 msgs/10s per user (`429`), and at 100k scale chat frames would be micro-batched every 250ms or sharded into regional chat rooms.
