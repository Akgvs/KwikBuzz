import Redis from 'ioredis';

export function createRedis(redisUrl, { isSubscriber = false } = {}) {
  if (!redisUrl) return null;

  const isTls = redisUrl.startsWith('rediss://');

  const client = new Redis(redisUrl, {
    lazyConnect: true,
    family: 0,
    keepAlive: 10_000,
    maxRetriesPerRequest: isSubscriber ? null : 3,
    enableReadyCheck: true,
    ...(isTls ? { tls: { rejectUnauthorized: false } } : {}),
    retryStrategy(times) {
      if (process.env.NODE_ENV === 'test' && times > 2) return null;
      return Math.min(times * 500, 5000);
    },
  });

  client.on('error', (err) => {
    if (process.env.NODE_ENV !== 'test') {
      console.warn('[redis] warning:', err.message);
    }
  });

  return client;
}

export async function checkRedisHealth(redis, timeoutMs = 2500) {
  if (!redis) return 'unconfigured';
  try {
    if (redis.status === 'wait') {
      await Promise.race([
        redis.connect(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Redis connect timeout')), timeoutMs)
        ),
      ]);
    }
    const pong = await Promise.race([
      redis.ping(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Redis ping timeout')), timeoutMs)
      ),
    ]);
    return pong === 'PONG' ? 'connected' : 'disconnected';
  } catch {
    return 'disconnected';
  }
}
