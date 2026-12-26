# API & WebSocket Contract — Krikbuzz Live

All endpoints are served under `/api/*` and WebSockets under `/ws`.

---

## 1. Health

### `GET /api/health`
- **Auth**: Public
- **Response `200`**:
  ```json
  {
    "status": "ok",
    "instanceId": "hub-1",
    "db": "connected",
    "redis": "connected"
  }
  ```

---

## 2. Auth (`M1`)

### `POST /api/auth/signup`
- **Auth**: Public
- **Body**: `{ "email": "fan@example.com", "password": "secret123", "name": "Aarav" }`
- **Behavior**: Server always assigns `role: "fan"` (ignores any client-supplied role).
- **Response `201`**:
  ```json
  {
    "token": "<jwt>",
    "user": { "id": "<uuid>", "email": "fan@example.com", "name": "Aarav", "role": "fan" }
  }
  ```
- **Errors**: `400` invalid input, `409` email already registered.

### `POST /api/auth/login`
- **Auth**: Public
- **Body**: `{ "email": "fan@example.com", "password": "secret123" }`
- **Response `200`**:
  ```json
  {
    "token": "<jwt>",
    "user": { "id": "<uuid>", "email": "fan@example.com", "name": "Aarav", "role": "fan" }
  }
  ```
- **Errors**: `400` invalid input, `401` invalid credentials.

### `GET /api/auth/me`
- **Auth**: `Authorization: Bearer <token>`
- **Response `200`**: `{ "user": { "id": "...", "email": "...", "name": "...", "role": "fan|admin" } }`

---

## 3. Matches & Live Feed (`M2`, `M3` — Phase 2/3)

### `GET /api/matches`
- **Response `200`**: `{ "matches": [ ... ] }`

### `GET /api/matches/:id/balls?since=<seq>`
- **Response `200`**: `{ "balls": [ ... ] }` — every ball for match `:id` with `seq > since`, ordered by `seq ASC`.

### `POST /api/matches/:id/simulate`
- **Auth**: `Bearer <token>` with `role === "admin"` (`401` unauthenticated, `403` non-admin).
- **Body**: Optional delivery override `{ runs, extras, extraType, isWicket, wicketKind, batter, bowler }` or empty `{}` to advance one scripted/simulated ball.
- **Response `201`**: `{ "ball": { ... } }`

### `WebSocket /ws?matchId=<id>&since=<seq>&token=<optionalJwt>`
- Replays all balls with `seq > since` in order before streaming live events.
- **Server → Client Frames**:
  - `{ "type": "ball", "seq": 12, ...ballFields }`
  - `{ "type": "ball_commentary", "seq": 12, "commentary": "..." }`
  - `{ "type": "chat", "id": "...", "userId": "...", "userName": "...", "text": "...", "createdAt": "..." }`
  - `{ "type": "leaderboard_update", "matchId": "demo", "leaderboard": [...] }`
  - `{ "type": "innings_summary", "matchId": "demo", "innings": 1, "summary": "...", "highlights": ["...", "...", "..."] }`
  - `{ "type": "chat_error", "code": 422, "error": "..." }`
- **Client → Server Frames** (requires authenticated `token` on WS connect):
  - `{ "type": "chat_send", "text": "What a yorker!" }`

---

## 4. Predictions & Leaderboard (`M4` — Phase 5)

### `POST /api/matches/:id/predictions`
- **Auth**: Bearer token (`fan` or `admin`)
- **Body**: `{ "innings": 1, "over": 5, "bucket": "6-10" }` (`bucket` ∈ `["0-5", "6-10", "11+"]`)
- **Rules**: Locked once over `over` starts (`currentOver >= over`). One prediction per user per `(matchId, innings, over)`.
- **Response `201`**: `{ "prediction": { ... } }`
- **Errors**: `400` invalid bucket/locked over, `409` duplicate prediction.

### `GET /api/matches/:id/leaderboard`
- **Response `200`**: `{ "leaderboard": [{ "userId": "...", "name": "...", "points": 23, "rank": 1 }], "ttlSeconds": 86350 }`

---

## 5. Fan Chat (`M5` — Phase 6)

### `POST /api/matches/:id/chat`
- **Auth**: Bearer token (`fan` or `admin`)
- **Body**: `{ "text": "Sixer! What a shot!" }`
- **Rules**: Rate limit `5` messages per `10` seconds (`429`). LangChain abuse moderation rejects toxic/abusive text (`422`). Accepted messages broadcast over `/ws`.
- **Response `201`**: `{ "message": { "id": "...", "userId": "...", "userName": "...", "text": "...", "createdAt": "..." } }`

---

## 6. AI Q&A (`M6` — Phase 7)

### `POST /api/matches/:id/ask`
- **Auth**: Public or Bearer token
- **Body**: `{ "question": "Who is the top scorer?" }`
- **Response `200`**: `{ "answer": "...", "grounded": true }`
