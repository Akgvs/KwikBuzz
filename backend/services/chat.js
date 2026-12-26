import crypto from 'node:crypto';
import { AppError } from '../middleware/error.js';
import { traceSpan } from './tracing.js';

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 10_000;

export function createChatService({
  db,
  redis = null,
  chatLimiter = null,
  aiService,
  publishEvent,
}) {
  const memoryBuckets = new Map();

  async function enforceRateLimit(matchId, userId) {
    // Primary: @upstash/ratelimit slidingWindow(5, '10 s') when configured
    if (chatLimiter) {
      try {
        const { success } = await chatLimiter.limit(`${matchId}:${userId}`);
        if (!success) {
          throw new AppError(429, 'Rate limit exceeded: max 5 messages per 10 seconds');
        }
        return;
      } catch (err) {
        if (err instanceof AppError) throw err;
        // Fall through to ioredis/memory limiter on transient REST error
      }
    }

    const key = `rl:chat:${matchId}:${userId}`;
    const now = Date.now();
    const cutoff = now - RATE_LIMIT_WINDOW_MS;

    const redisReady =
      redis && (redis.status === 'ready' || redis.status === undefined) && typeof redis.zremrangebyscore === 'function';

    if (redisReady) {
      try {
        await redis.zremrangebyscore(key, 0, cutoff);
        const count = await redis.zcard(key);
        if (count >= RATE_LIMIT_MAX) {
          throw new AppError(429, 'Rate limit exceeded: max 5 messages per 10 seconds');
        }
        const member = `${now}:${crypto.randomUUID()}`;
        await redis
          .multi()
          .zadd(key, now, member)
          .pexpire(key, RATE_LIMIT_WINDOW_MS + 2000)
          .exec();
        return;
      } catch (err) {
        if (err instanceof AppError) throw err;
        // Fallback to memory limiter if Redis fails transiently
      }
    }

    const timestamps = (memoryBuckets.get(key) ?? []).filter((ts) => ts > cutoff);
    if (timestamps.length >= RATE_LIMIT_MAX) {
      memoryBuckets.set(key, timestamps);
      throw new AppError(429, 'Rate limit exceeded: max 5 messages per 10 seconds');
    }
    timestamps.push(now);
    memoryBuckets.set(key, timestamps);
  }

  const sendMessage = traceSpan(
    'Krikbuzz.ChatSend',
    'chain',
    async function sendMessage({ matchId, user, text }) {
      const cleanText = typeof text === 'string' ? text.trim() : '';
      if (!cleanText || cleanText.length > 400) {
        throw new AppError(400, 'Chat text is required (1 to 400 characters)');
      }

      const { rows: matchRows } = await db.query(
        'SELECT id FROM matches WHERE id = $1 LIMIT 1',
        [matchId]
      );
      if (!matchRows[0]) {
        throw new AppError(404, `Match '${matchId}' not found`);
      }

      await enforceRateLimit(matchId, user.id);

      const moderation = await aiService.moderateChat(cleanText);
      if (!moderation.allowed) {
        throw new AppError(
          422,
          moderation.reason || 'Message blocked by chat moderation'
        );
      }

      const { rows } = await db.query(
        `INSERT INTO chat_messages (match_id, user_id, user_name, text)
         VALUES ($1, $2, $3, $4)
         RETURNING id, match_id, user_id, user_name, text, created_at`,
        [matchId, user.id, user.name, cleanText]
      );
      const saved = rows[0];

      const message = {
        id: saved.id,
        matchId: saved.match_id,
        userId: saved.user_id,
        userName: saved.user_name,
        text: saved.text,
        createdAt: saved.created_at,
      };

      if (publishEvent) {
        await publishEvent(matchId, { type: 'chat', ...message });
      }

      return message;
    }
  );

  async function getRecentMessages(matchId, limit = 50) {
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));
    const { rows } = await db.query(
      `SELECT id, match_id, user_id, user_name, text, created_at
       FROM chat_messages
       WHERE match_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [matchId, safeLimit]
    );

    return rows.reverse().map((r) => ({
      id: r.id,
      matchId: r.match_id,
      userId: r.user_id,
      userName: r.user_name,
      text: r.text,
      createdAt: r.created_at,
    }));
  }

  return { sendMessage, getRecentMessages };
}
