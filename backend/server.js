import http from 'node:http';
import { loadConfig } from './config/env.js';
import { flushLangSmithTraces, initLangSmith } from './services/tracing.js';
import { createPool, initSchema } from './db/neon.js';
import { createRedis } from './db/redis.js';
import { createDemoSimulator } from './services/simulator.js';
import { createWsHub } from './ws/hub.js';
import { createApp } from './app.js';

const config = loadConfig();
initLangSmith(config);
const db = createPool(config.databaseUrl);
const redis = createRedis(config.redisUrl);

let simulator = null;

if (db && process.env.AUTO_INIT_DB !== 'false') {
  try {
    await initSchema(db);
  } catch (err) {
    console.warn('[neon] Auto schema init skipped:', err.message);
  }
} else if (!db) {
  console.warn('[server] DATABASE_URL not set.');
}

if (redis && redis.status === 'wait') {
  await redis.connect().catch((err) => {
    console.warn('[redis] Connect skipped (falling back to local mode):', err.message);
  });
}

const app = createApp({ db, redis, config });
const server = http.createServer(app);

const wsHub = createWsHub({
  server,
  db,
  redis,
  authenticateToken: app.locals.auth.authenticateToken,
  onChatSend: app.locals.chatService
    ? ({ matchId, user, text }) => app.locals.chatService.sendMessage({ matchId, user, text })
    : null,
  instanceId: config.instanceId,
});

await wsHub.init();
app.locals.setEventPublisher((matchId, payload) => wsHub.publish(matchId, payload));

server.listen(config.port, async () => {
  console.log(`[server] ${config.instanceId} running on http://localhost:${config.port}`);
  if (db && config.simulatorEnabled) {
    try {
      simulator = createDemoSimulator({
        db,
        redis,
        config,
        onBall: app.locals.handleBallRecorded,
      });
      await simulator.start();
    } catch (err) {
      console.error('[simulator] failed to start:', err.message);
    }
  }
});

async function shutdown(signal) {
  console.log(`[server] ${signal} received, closing...`);
  simulator?.stop();
  await wsHub.close();
  server.close(async () => {
    await Promise.allSettled([
      flushLangSmithTraces(),
      db?.end(),
      redis && redis.status !== 'wait' ? redis.quit() : Promise.resolve(),
    ]);
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
