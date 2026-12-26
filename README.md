# Krikbuzz Live

A real-time, mobile-first AI cricket match centre built for live fan engagement (~50 concurrent fans), featuring sub-second WebSocket fan-out across 2 hub instances (**G1**), race-free reconnect replay, Redis TTL leaderboards, WebSocket fan chat with AI moderation, dual-bot LangChain AI workflows with LangSmith tracing, and automatic 3-highlight innings summaries (**G2**).

---

## Core Tech Stack

- **Backend**: Node.js (ES Modules, plain JavaScript), Express, `ws` (native WebSockets)
- **Frontend**: React, Vite, Tailwind CSS (Mobile-First PWA)
- **Database**: **Neon (Lakebase Postgres)** — pooled (`DATABASE_URL`) for app traffic, direct (`DIRECT_DATABASE_URL`) for schema init
- **Cache, Pub/Sub & Leaderboard**: **Redis (`ioredis`)** — G1 cross-instance Pub/Sub, `ZSET` leaderboard with TTL, sliding-window chat rate limiter, hot ball replay ring buffer, and simulator leader lock
- **Authentication**: **Clerk** (`@clerk/backend` + `@clerk/clerk-react`) synced to Neon `users`, preserving the REST `/api/auth/signup` and `/api/auth/login` Bearer token contract
- **AI & Observability**: **LangChain** (`@langchain/core`, `@langchain/google-genai`, `@langchain/openai`, `zod`) + **LangSmith** (`langsmith/traceable`)
- **Live Data**: Bundled **Cricsheet-style** T20 ball-by-ball dataset (`demo` match looping every `2.5s`) + optional **CricketData.org** live API adapter (`CRICKETDATA_API_KEY`)

---

## Setup & Running Locally

### Prerequisites
- Node.js `>= 20` (tested on Node `v25.2.1`)
- A **Neon Postgres** project (`DATABASE_URL` pooled & `DIRECT_DATABASE_URL` direct)
- A **Redis** instance (`redis://127.0.0.1:6379` or Upstash Redis)
- **Clerk** keys (`CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `VITE_CLERK_PUBLISHABLE_KEY`)
- Optional: `GEMINI_API_KEY` (or `OPENAI_API_KEY`), `LANGSMITH_API_KEY`, `CRICKETDATA_API_KEY`

### Step-by-Step Setup

1. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   Fill in your Neon, Redis, Clerk, and AI keys in `.env` (see `.env.example` section below).

#### Option 1: One-Command Docker Compose Startup (Hub #1 + Hub #2 + Gateway)
After filling `.env` (`DATABASE_URL`, `DIRECT_DATABASE_URL`, Upstash `REDIS_URL`, Clerk, and AI keys):
```bash
docker compose up --build
```
- Connects **Hub #1** (`:4001`) and **Hub #2** (`:4002`) directly to your always-on **Upstash Redis** and **Neon Postgres**, fronted by **Gateway** (`:4000`).
- Open **http://localhost:4000**.
- Optional local Docker Redis fallback (if not using Upstash): `docker compose --profile local-redis up --build` with `REDIS_URL=redis://redis:6379`.
- Optional admin seed inside Docker: `docker compose exec hub-1 npm run db:seed-admin`

#### Option 2: Run Natively with Node.js

2. **Install dependencies** (backend + frontend workspaces):
   ```bash
   npm install
   ```

3. **Initialize Neon Postgres schema** (uses `DIRECT_DATABASE_URL`):
   ```bash
   npm run db:init
   ```

4. **Seed the admin account** (creates/updates the admin in Clerk & Neon):
   ```bash
   npm run db:seed-admin
   ```

5. **Build the PWA frontend** (served automatically on the same origin by Express):
   ```bash
   npm run build
   ```

6. **Start the application**:
   - **Single Server** (`http://localhost:4001`):
     ```bash
     npm start
     ```
   - **G1 2-Instance Cluster + Gateway** (`http://localhost:4000` load-balancing `:4001` & `:4002`):
     ```bash
     npm run dev:cluster
     ```
   - **Frontend Dev Mode with Hot Reload** (`http://localhost:5173`):
     ```bash
     npm run dev:frontend
     ```

7. **Verify**:
   - Run full automated test suite: `npm test`
   - Test live external CricketData API key (optional): `npm run feed:test` or `GET /api/matches/live-feed/status`

---

## `.env.example` Reference

All variables live in [`.env.example`](.env.example):

| Variable | Purpose | Default / Example |
| :--- | :--- | :--- |
| `PORT` / `INSTANCE_ID` | Server port & instance label | `4001` / `hub-1` |
| `DATABASE_URL` | Neon **pooled** (`-pooler`) connection string | `postgresql://...-pooler.../neondb?sslmode=require` |
| `DIRECT_DATABASE_URL` | Neon **direct** connection string for `db:init` | `postgresql://.../neondb?sslmode=require` |
| `REDIS_URL` | Redis connection for Pub/Sub, rate limits, leaderboard | `redis://127.0.0.1:6379` |
| `LEADERBOARD_TTL_SECONDS` | TTL applied to Redis leaderboard keys | `86400` |
| `CLERK_PUBLISHABLE_KEY` / `CLERK_SECRET_KEY` | Clerk backend SDK credentials | `pk_test_...` / `sk_test_...` |
| `VITE_CLERK_PUBLISHABLE_KEY` | Clerk React frontend publishable key | `pk_test_...` |
| `JWT_SECRET` / `JWT_EXPIRES_IN` | Signing secret for `/api/auth/login` contract tokens | `>=32 chars` / `7d` |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` | Admin credentials seeded by `npm run db:seed-admin` | `admin@krikbuzz.live` / `AdminPass123!` |
| `LLM_PROVIDER` / `GEMINI_API_KEY` / `OPENAI_API_KEY` / `LLM_MODEL` | Bot 2 (Analyst & Responder) LLM settings | `gemini` / `gemini-3.5-flash-lite` |
| `GUARDRAIL_PROVIDER` / `GUARDRAIL_API_KEY` / `GUARDRAIL_MODEL` | Optional separate Bot 1 (Guardrail & Moderation) LLM | Inherits main LLM if empty |
| `LANGSMITH_TRACING` / `LANGSMITH_API_KEY` / `LANGSMITH_PROJECT` / `LANGSMITH_ENDPOINT` / `LANGSMITH_AGENT_ID` / `LANGSMITH_AGENT_ENVIRONMENT` | LangSmith trace telemetry (`LANGSMITH_TRACING_BACKGROUND=true`) | `true` / `krikbuzz-live` / `https://aws.api.smith.langchain.com` / `kwikbuzz` / `development` |
| `CRICKETDATA_API_KEY` / `CRICKETDATA_BASE_URL` | Optional CricketData.org live matches API | `https://api.cricapi.com/v1` |

---

## Test Logins

### Admin Account (Seeded via `npm run db:seed-admin`)
- **Email**: `admin@krikbuzz.live`
- **Password**: `AdminPass123!`
- **Role**: `admin` (authorized for `POST /api/matches/:id/simulate`)

### Fan Accounts
Public signup **always** enforces `role: "fan"` on the server (ignoring any client-supplied `role`).

```bash
# Sign up as a fan
curl -X POST http://localhost:4001/api/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"email":"fan1@krikbuzz.live","password":"Password123!","name":"Aarav"}'

# Log in to get Bearer token
curl -X POST http://localhost:4001/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@krikbuzz.live","password":"AdminPass123!"}'
```

---

## Feature Status

| ID | Feature | Status | Implementation |
| :--- | :--- | :--- | :--- |
| **M1** | Clerk Auth + Server RBAC (`fan`, `admin`) | Complete & Tested | [routes/auth.js](backend/routes/auth.js), [middleware/auth.js](backend/middleware/auth.js) |
| **M2** | Sequenced Live Feed, Scoreboard Math & `demo` Loop | Complete & Tested | [matchEngine.js](backend/services/matchEngine.js), [simulator.js](backend/services/simulator.js), [demoMatch.json](backend/data/demoMatch.json) |
| **M3** | WebSocket `<1s` Fan-Out & Race-Free Reconnect Replay | Complete & Tested (50 clients) | [ws/hub.js](backend/ws/hub.js) |
| **M4** | Over Predictions, Locking, 10/3/0 Scoring & Redis TTL Leaderboard | Complete & Tested | [predictions.js](backend/services/predictions.js), [routes/predictions.js](backend/routes/predictions.js) |
| **M5** | WebSocket Fan Chat, 5/10s Rate Limit (`429`) & AI Moderation (`422`) | Complete & Tested | [chat.js](backend/services/chat.js), [routes/chat.js](backend/routes/chat.js) |
| **M6** | Non-Blocking Ball Commentary + Grounded "Ask the Match" | Complete & Tested | [ai.js](backend/services/ai.js), [matchStats.js](backend/services/matchStats.js), [routes/ask.js](backend/routes/ask.js) |
| **M7** | Mobile-First Responsive UI, Loading/Empty/Error States & A11y | Complete & Built | [App.jsx](frontend/src/App.jsx), [Scoreboard.jsx](frontend/src/components/Scoreboard.jsx) |
| **G1** | 2-Instance WebSocket Hub Scaled with Redis Pub/Sub + Gateway | Complete & Tested | [gateway.js](backend/gateway.js), [cluster.js](backend/cluster.js), [ws/hub.js](backend/ws/hub.js) |
| **G2** | Automatic AI Innings Summary with 3 Highlights | Complete & Tested (Innings 1 & 2) | [ai.js](backend/services/ai.js), [BallFeed.jsx](frontend/src/components/BallFeed.jsx) |
| **Bonus** | Offline PWA Scorecard Cache | Complete & Built | [sw.js](frontend/public/sw.js), [api.js](frontend/src/lib/api.js) |
| **Bonus** | Browser/SW Wicket Notifications | Complete & Built | [App.jsx](frontend/src/App.jsx), [Scoreboard.jsx](frontend/src/components/Scoreboard.jsx) |
| **Bonus** | Voice "Ask the Match" (Web Speech API) | Complete & Built | [AskPanel.jsx](frontend/src/components/AskPanel.jsx) |
| **Extra** | Dual-Bot Guardrail + LangSmith Tracing + CricketData.org Adapter | Complete & Tested | [ai.js](backend/services/ai.js), [tracing.js](backend/services/tracing.js), [liveCricketFeed.js](backend/services/liveCricketFeed.js) |

---

## AI Usage Log

### 1. Runtime AI Architecture inside Krikbuzz Live
- **Framework & Models**: Built with **LangChain** (`@langchain/core`, `@langchain/google-genai` targeting `gemini-3.5-flash-lite` by default, or `@langchain/openai` targeting `gpt-4o-mini` / compatible endpoints) and **Zod** structured outputs.
- **Dual-Bot Separation (`backend/services/ai.js`)**:
  - **Bot 1 (`guardrailBot`, `temperature: 0`)**: Runs chat abuse moderation (`ModerationSchema`), parallel prompt-injection / scope input screening (`InputScreenSchema`), and post-generation grounding critique (`OutputCriticSchema`).
  - **Bot 2 (`responderBot`, `temperature: 0.2`)**: Generates non-blocking 1-line ball commentary, answers match Q&A from verified stats, and creates 3-highlight innings summaries (**G2**).
- **Zero-Hallucination Grounding**:
  - Cricket statistics (batting card, bowling figures, overs, run rates, fall of wickets) are computed deterministically from Neon `balls` in [`matchStats.js`](backend/services/matchStats.js) — never estimated by the LLM.
  - Both numeric verification (`verifyGroundedNumbers`) and Bot 1 semantic critique (`verifyOutputWithCritic`) validate Bot 2's output before returning HTTP 200; any unverified stat or untracked question (e.g., ball speed, weather, future winner) falls back to deterministic refusal/stats output.
- **Non-Blocking Live Feed**: Ball events commit to Neon and fan out over `/ws` immediately; AI commentary runs asynchronously via `setImmediate()` and patches clients with a `ball_commentary` frame.
- **Observability**: Instrumented end-to-end with **LangSmith** (`langsmith` + `langsmith/traceable` in `tracing.js`) targeting `https://aws.api.smith.langchain.com` with `agent_id: kwikbuzz` and `environment: development` metadata/tags (`LANGSMITH_TRACING_BACKGROUND=true`), capturing `Krikbuzz.BallPipeline`, `Krikbuzz.ScoreOver`, `Krikbuzz.AskTheMatch`, `GuardrailBot.*`, and `Krikbuzz.ChatSend`.

### 2. AI-Assisted Development Log
- **Used For**: Architecture & schema design, Node.js ESM backend scaffolding, dual-bot LangChain & LangSmith instrumentation, React + Tailwind PWA UI components, and automated `node --test` unit/contract test suites.
- **Human/Engineering Verification**: All 17 automated tests (`npm test`) and production Vite build (`npm run build`) were executed after final edits (using mocked DB/Redis/Clerk/LangChain/fetch clients in unit/contract tests).

---

## Additional Documentation

- [System Architecture & Trade-Offs](ARCHITECTURE.md)
- [Database & Redis Design](docs/DATABASE_DESIGN.md)
- [API & WebSocket Contract](docs/API_CONTRACT.md)
- [Phased Delivery Plan](docs/PHASES.md)
