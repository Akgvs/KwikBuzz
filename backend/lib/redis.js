import { Redis } from '@upstash/redis';
import { Ratelimit } from '@upstash/ratelimit';

/**
 * Creates an Upstash HTTP Redis client from UPSTASH_REDIS_REST_URL and
 * UPSTASH_REDIS_REST_TOKEN (per the upstash-redis-js skill).
 */
export function createUpstashRedis(config = {}) {
  const url = config.upstashRedisRestUrl ?? process.env.UPSTASH_REDIS_REST_URL ?? '';
  const token = config.upstashRedisRestToken ?? process.env.UPSTASH_REDIS_REST_TOKEN ?? '';

  if (!url || !token) {
    return null;
  }

  return new Redis({
    url,
    token,
    enableAutoPipelining: true,
    retry: { retries: 3 },
  });
}

/**
 * Creates an @upstash/ratelimit sliding-window limiter (5 messages / 10 seconds)
 * backed by Upstash Redis (per the upstash-ratelimit-js skill).
 */
export function createChatRateLimiter(upstashRedis) {
  if (!upstashRedis) return null;

  return new Ratelimit({
    redis: upstashRedis,
    limiter: Ratelimit.slidingWindow(5, '10 s'),
    prefix: 'krikbuzz:rl:chat',
  });
}

export const upstashRedis =
  process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
    ? Redis.fromEnv()
    : null;
