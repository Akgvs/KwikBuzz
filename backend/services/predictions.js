import { AppError } from '../middleware/error.js';
import { traceSpan } from './tracing.js';

export const BUCKETS = ['0-5', '6-10', '11+'];

export function bucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predictedBucket, actualBucket) {
  const pIdx = BUCKETS.indexOf(predictedBucket);
  const aIdx = BUCKETS.indexOf(actualBucket);
  if (pIdx === -1 || aIdx === -1) return 0;
  const diff = Math.abs(pIdx - aIdx);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export async function placePrediction({ db, matchId, user, innings, over, bucket }) {
  const inn = Number(innings);
  const ov = Number(over);

  if (!Number.isInteger(inn) || inn < 1 || inn > 2) {
    throw new AppError(400, 'innings must be 1 or 2');
  }
  if (!Number.isInteger(ov) || ov < 1) {
    throw new AppError(400, 'over must be a positive integer');
  }
  if (!BUCKETS.includes(bucket)) {
    throw new AppError(400, 'bucket must be one of: 0-5, 6-10, 11+');
  }

  const client = typeof db.connect === 'function' ? await db.connect() : db;
  const useTx = typeof db.connect === 'function';

  try {
    if (useTx) await client.query('BEGIN');

    const { rows: matchRows } = await client.query(
      'SELECT * FROM matches WHERE id = $1 FOR UPDATE',
      [matchId]
    );
    const match = matchRows[0];
    if (!match) {
      throw new AppError(404, `Match '${matchId}' not found`);
    }
    if (ov > Number(match.overs_limit)) {
      throw new AppError(400, `over cannot exceed ${match.overs_limit}`);
    }

    const currentInnings = Number(match.current_innings);
    const currentOver = Math.floor(Number(match.legal_balls) / 6) + 1;

    if (inn < currentInnings || (inn === currentInnings && ov < currentOver)) {
      throw new AppError(400, `Over ${ov} of innings ${inn} is already locked`);
    }

    if (inn === currentInnings && ov === currentOver) {
      const { rows: startedRows } = await client.query(
        `SELECT 1 FROM balls
         WHERE match_id = $1 AND cycle_number = $2 AND innings = $3 AND over_number = $4
         LIMIT 1`,
        [matchId, match.cycle_number, inn, ov]
      );
      if (startedRows.length > 0) {
        throw new AppError(400, `Over ${ov} of innings ${inn} has already started and is locked`);
      }
    }

    let created;
    try {
      const { rows } = await client.query(
        `INSERT INTO predictions (match_id, user_id, cycle_number, innings, over_number, bucket)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [matchId, user.id, match.cycle_number, inn, ov, bucket]
      );
      created = rows[0];
    } catch (err) {
      if (err?.code === '23505') {
        throw new AppError(409, `You already submitted a prediction for innings ${inn}, over ${ov}`);
      }
      throw err;
    }

    if (useTx) await client.query('COMMIT');

    return {
      id: created.id,
      matchId: created.match_id,
      userId: created.user_id,
      cycleNumber: Number(created.cycle_number),
      innings: Number(created.innings),
      over: Number(created.over_number),
      bucket: created.bucket,
      pointsAwarded: created.points_awarded,
      createdAt: created.created_at,
    };
  } catch (err) {
    if (useTx) await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    if (useTx && typeof client.release === 'function') {
      client.release();
    }
  }
}

export async function getLeaderboard({ db, redis = null, matchId, ttlSeconds = 86400 }) {
  const lbKey = `lb:${matchId}`;
  const namesKey = `lb:names:${matchId}`;
  const redisReady =
    redis && (redis.status === 'ready' || redis.status === undefined) && typeof redis.zrevrange === 'function';

  if (redisReady) {
    try {
      const raw = await redis.zrevrange(lbKey, 0, 49, 'WITHSCORES');
      if (raw.length > 0) {
        const [names, ttl] = await Promise.all([
          redis.hgetall(namesKey),
          redis.ttl(lbKey),
        ]);
        const leaderboard = [];
        for (let i = 0; i < raw.length; i += 2) {
          const userId = raw[i];
          const points = Number(raw[i + 1]);
          leaderboard.push({
            rank: leaderboard.length + 1,
            userId,
            name: names[userId] || 'Fan',
            points,
          });
        }
        return {
          leaderboard,
          ttlSeconds: ttl > 0 ? ttl : ttlSeconds,
          source: 'redis',
        };
      }
    } catch {
      // Fallback to Neon rebuild
    }
  }

  // Lazy rebuild from Neon predictions table
  const { rows } = await db.query(
    `SELECT p.user_id, u.name, COALESCE(SUM(p.points_awarded), 0)::int AS points
     FROM predictions p
     JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1 AND p.points_awarded IS NOT NULL
     GROUP BY p.user_id, u.name
     ORDER BY points DESC, u.name ASC
     LIMIT 50`,
    [matchId]
  );

  const leaderboard = rows.map((row, idx) => ({
    rank: idx + 1,
    userId: row.user_id,
    name: row.name,
    points: Number(row.points),
  }));

  if (redisReady && leaderboard.length > 0) {
    try {
      const multi = redis.multi();
      for (const entry of leaderboard) {
        multi.zadd(lbKey, entry.points, entry.userId);
        multi.hset(namesKey, entry.userId, entry.name);
      }
      multi.expire(lbKey, ttlSeconds);
      multi.expire(namesKey, ttlSeconds);
      await multi.exec();
    } catch {
      // Non-fatal
    }
  }

  return {
    leaderboard,
    ttlSeconds,
    source: 'neon',
  };
}

export const scoreCompletedOver = traceSpan(
  'Krikbuzz.ScoreOver',
  'tool',
  async function scoreCompletedOver({
    db,
    redis = null,
    matchId,
    cycleNumber,
    innings,
    overNumber,
    ttlSeconds = 86400,
  }) {
  const { rows: sumRows } = await db.query(
    `SELECT COALESCE(SUM(runs_off_bat + extras), 0)::int AS total_runs
     FROM balls
     WHERE match_id = $1 AND cycle_number = $2 AND innings = $3 AND over_number = $4`,
    [matchId, cycleNumber, innings, overNumber]
  );
  const actualRuns = Number(sumRows[0]?.total_runs ?? 0);
  const actualBucket = bucketForRuns(actualRuns);

  const { rows: pending } = await db.query(
    `SELECT p.id, p.user_id, p.bucket, u.name
     FROM predictions p
     JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
       AND p.cycle_number = $2
       AND p.innings = $3
       AND p.over_number = $4
       AND p.points_awarded IS NULL`,
    [matchId, cycleNumber, innings, overNumber]
  );

  if (pending.length === 0) {
    return null;
  }

  const lbKey = `lb:${matchId}`;
  const namesKey = `lb:names:${matchId}`;
  const redisReady =
    redis && (redis.status === 'ready' || redis.status === undefined) && typeof redis.zincrby === 'function';

  const scored = [];
  for (const pred of pending) {
    const points = scorePrediction(pred.bucket, actualBucket);
    await db.query(
      'UPDATE predictions SET points_awarded = $2 WHERE id = $1',
      [pred.id, points]
    );
    scored.push({ userId: pred.user_id, name: pred.name, points });
  }

  if (redisReady) {
    try {
      const multi = redis.multi();
      for (const s of scored) {
        multi.zincrby(lbKey, s.points, s.userId);
        multi.hset(namesKey, s.userId, s.name);
      }
      multi.expire(lbKey, ttlSeconds);
      multi.expire(namesKey, ttlSeconds);
      await multi.exec();
    } catch {
      // Rebuild fallback handles consistency
    }
  }

  const { leaderboard, ttlSeconds: currentTtl } = await getLeaderboard({
    db,
    redis,
    matchId,
    ttlSeconds,
  });

  return {
    innings,
    over: overNumber,
    actualRuns,
    actualBucket,
    scoredCount: scored.length,
    leaderboard,
    ttlSeconds: currentTtl,
  };
});
