import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { Pool as NeonPool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';
import { createClerkClient } from '@clerk/backend';
import { loadConfig } from '../config/env.js';

const { Pool: PgPool } = pg;
neonConfig.webSocketConstructor = ws;

function useSsl(connectionString) {
  return (
    connectionString.includes('neon.tech') ||
    connectionString.includes('sslmode=require') ||
    process.env.PGSSLMODE === 'require'
  );
}

export function createPool(connectionString, { max = 10 } = {}) {
  if (!connectionString) return null;

  const useServerlessWs =
    connectionString.includes('neon.tech') && process.env.NEON_USE_TCP !== 'true';

  const pool = useServerlessWs
    ? new NeonPool({
        connectionString,
        max,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 15_000,
      })
    : new PgPool({
        connectionString,
        max,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 10_000,
        ssl: useSsl(connectionString) ? { rejectUnauthorized: false } : undefined,
      });

  pool.on('error', (err) => {
    console.error('[neon] Pool error:', err.message);
  });

  return pool;
}

export async function checkDbHealth(pool, timeoutMs = 3000) {
  if (!pool) return 'unconfigured';
  try {
    await Promise.race([
      pool.query('SELECT 1'),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('DB health timeout')), timeoutMs)
      ),
    ]);
    return 'connected';
  } catch {
    return 'disconnected';
  }
}

export async function initSchema(pool) {
  const client = typeof pool.connect === 'function' ? await pool.connect() : pool;
  try {
    if (typeof pool.connect === 'function') {
      await client.query('SELECT pg_advisory_lock(8842101)');
    }
    await client.query(`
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

    CREATE TABLE IF NOT EXISTS matches (
      id              TEXT PRIMARY KEY,
      title           TEXT NOT NULL,
      team_a          TEXT NOT NULL,
      team_b          TEXT NOT NULL,
      format          TEXT NOT NULL DEFAULT 'T20',
      overs_limit     SMALLINT NOT NULL DEFAULT 20,
      status          TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'innings_break', 'completed')),
      current_innings SMALLINT NOT NULL DEFAULT 1,
      batting_team    TEXT NOT NULL,
      bowling_team    TEXT NOT NULL,
      runs            INTEGER NOT NULL DEFAULT 0,
      wickets         SMALLINT NOT NULL DEFAULT 0,
      legal_balls     INTEGER NOT NULL DEFAULT 0,
      last_seq        INTEGER NOT NULL DEFAULT 0,
      target_runs     INTEGER,
      cycle_number    INTEGER NOT NULL DEFAULT 1,
      cursor_index    INTEGER NOT NULL DEFAULT 0,
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS balls (
      id                BIGSERIAL PRIMARY KEY,
      match_id          TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      seq               INTEGER NOT NULL,
      cycle_number      INTEGER NOT NULL DEFAULT 1,
      innings           SMALLINT NOT NULL,
      over_number       SMALLINT NOT NULL,
      ball_in_over      SMALLINT NOT NULL,
      batter            TEXT NOT NULL,
      non_striker       TEXT NOT NULL,
      bowler            TEXT NOT NULL,
      runs_off_bat      SMALLINT NOT NULL DEFAULT 0,
      extras            SMALLINT NOT NULL DEFAULT 0,
      extra_type        TEXT,
      is_legal          BOOLEAN NOT NULL DEFAULT TRUE,
      is_wicket         BOOLEAN NOT NULL DEFAULT FALSE,
      wicket_kind       TEXT,
      player_out        TEXT,
      score_runs        INTEGER NOT NULL,
      score_wickets     SMALLINT NOT NULL,
      score_legal_balls INTEGER NOT NULL,
      ai_commentary     TEXT,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (match_id, seq)
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls (match_id, seq);

    CREATE TABLE IF NOT EXISTS predictions (
      id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      match_id        TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      cycle_number    INTEGER NOT NULL DEFAULT 1,
      innings         SMALLINT NOT NULL,
      over_number     SMALLINT NOT NULL,
      bucket          TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
      points_awarded  SMALLINT,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, match_id, cycle_number, innings, over_number)
    );

    CREATE INDEX IF NOT EXISTS idx_predictions_lookup
      ON predictions (match_id, cycle_number, innings, over_number);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      match_id    TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_name   TEXT NOT NULL,
      text        TEXT NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match_created
      ON chat_messages (match_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS innings_summaries (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      match_id     TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      cycle_number INTEGER NOT NULL DEFAULT 1,
      innings      SMALLINT NOT NULL,
      summary      TEXT NOT NULL,
      highlights   JSONB NOT NULL,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (match_id, cycle_number, innings)
    );
  `);
  } finally {
    if (typeof pool.connect === 'function') {
      await client.query('SELECT pg_advisory_unlock(8842101)').catch(() => {});
      client.release();
    }
  }
}

async function seedAdmin(pool, config) {
  if (!config.clerkSecretKey) {
    throw new Error('CLERK_SECRET_KEY is required to seed an admin in Clerk');
  }

  const clerk = createClerkClient({ secretKey: config.clerkSecretKey });
  const email = config.adminEmail.trim().toLowerCase();
  const name = config.adminName.trim();

  const existing = await clerk.users.getUserList({ emailAddress: [email], limit: 1 });
  const found = existing?.data?.[0] ?? existing?.[0];

  const clerkUser = found
    ? await clerk.users.updateUser(found.id, {
        password: config.adminPassword,
        firstName: name,
        publicMetadata: { ...(found.publicMetadata ?? {}), role: 'admin' },
      })
    : await clerk.users.createUser({
        emailAddress: [email],
        password: config.adminPassword,
        firstName: name,
        publicMetadata: { role: 'admin' },
      });

  await pool.query(
    `INSERT INTO users (clerk_id, email, name, role)
     VALUES ($1, $2, $3, 'admin')
     ON CONFLICT (email)
     DO UPDATE SET clerk_id = EXCLUDED.clerk_id, name = EXCLUDED.name, role = 'admin'`,
    [clerkUser.id, email, name]
  );

  console.log(`[neon] Admin ready in Clerk & Neon: ${email}`);
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCli) {
  const config = loadConfig();
  if (!config.directDatabaseUrl) {
    console.error('[neon] Missing DIRECT_DATABASE_URL / DATABASE_URL');
    process.exit(1);
  }

  const pool = createPool(config.directDatabaseUrl, { max: 2 });
  try {
    if (process.argv.includes('--init')) {
      await initSchema(pool);
      console.log('[neon] Schema initialized.');
    }
    if (process.argv.includes('--seed-admin')) {
      await initSchema(pool);
      await seedAdmin(pool, config);
    }
  } finally {
    await pool.end();
  }
}
