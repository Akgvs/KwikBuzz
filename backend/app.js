import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { createClerkClient, verifyToken as verifyClerkToken } from '@clerk/backend';
import { checkDbHealth } from './db/neon.js';
import { checkRedisHealth } from './db/redis.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { createAuthRoutes } from './routes/auth.js';
import { createMatchRoutes } from './routes/matches.js';
import { createPredictionRoutes } from './routes/predictions.js';
import { createChatRoutes } from './routes/chat.js';
import { createAskRoutes } from './routes/ask.js';
import { createChatService } from './services/chat.js';
import { createAiService } from './services/ai.js';
import { createLiveCricketFeed } from './services/liveCricketFeed.js';
import { createChatRateLimiter, createUpstashRedis } from './lib/redis.js';
import { initLangSmith, traceSpan } from './services/tracing.js';
import { scoreCompletedOver } from './services/predictions.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDistDir = path.resolve(__dirname, '../frontend/dist');

export function createApp({
  db = null,
  redis = null,
  config,
  clerkClient = undefined,
  verifyClerkJwt = verifyClerkToken,
  aiModel = undefined,
  guardrailModel = undefined,
  liveFeedFetch = undefined,
  publishEvent = null,
  onBall = null,
}) {
  const app = express();
  const resolvedClerk =
    clerkClient !== undefined
      ? clerkClient
      : config.clerkSecretKey
        ? createClerkClient({ secretKey: config.clerkSecretKey })
        : null;

  const allowedOrigins = config.corsOrigin
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  app.use(
    cors({
      origin:
        config.corsOrigin === '*' || allowedOrigins.length === 0 ? true : allowedOrigins,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '256kb' }));

  const langsmithEnabled = initLangSmith(config);
  const upstashRedis = createUpstashRedis(config);
  const chatLimiter = createChatRateLimiter(upstashRedis);
  const aiService = createAiService({ config, model: aiModel, guardrailModel });
  const liveFeed = createLiveCricketFeed({ config, fetchFn: liveFeedFetch });
  let eventPublisher = publishEvent;

  const setEventPublisher = (fn) => {
    eventPublisher = fn;
  };

  async function emitEvent(matchId, payload) {
    if (eventPublisher) {
      await Promise.resolve(eventPublisher(matchId, payload));
    }
  }

  const handleBallRecorded = traceSpan(
    'Krikbuzz.BallPipeline',
    'chain',
    async function handleBallRecorded(result) {
      const matchId = result.ball.matchId;

      // 1. Immediate <1s WS fan-out (never wait on AI!)
      await emitEvent(matchId, { type: 'ball', ...result.ball });

      if (onBall) {
        await Promise.resolve(onBall(result));
      }

      // 2. Score completed over predictions & broadcast Redis TTL leaderboard update
      if (result.overCompleted) {
        try {
          const scored = await scoreCompletedOver({
            db,
            redis,
            matchId,
            cycleNumber: result.ball.cycleNumber,
            innings: result.ball.innings,
            overNumber: result.overNumber,
            ttlSeconds: config.leaderboardTtlSeconds,
          });
          if (scored) {
            await emitEvent(matchId, {
              type: 'leaderboard_update',
              matchId,
              ...scored,
            });
          }
        } catch (err) {
          console.error('[predictions] over scoring error:', err.message);
        }
      }

      // 3. Async non-blocking LangChain commentary + G2 innings summary
      setImmediate(async () => {
        try {
          const commentary = await aiService.generateBallCommentary(result.ball);
          if (commentary && commentary !== result.ball.commentary) {
            await db.query(
              'UPDATE balls SET ai_commentary = $3 WHERE match_id = $1 AND seq = $2',
              [matchId, result.ball.seq, commentary]
            );
            await emitEvent(matchId, {
              type: 'ball_commentary',
              matchId,
              seq: result.ball.seq,
              commentary,
            });
          }
        } catch {
          // Non-fatal
        }

        if (result.inningsEnded && result.endedInnings) {
          try {
            const summary = await aiService.createInningsSummary(
              db,
              matchId,
              result.ball.cycleNumber,
              result.endedInnings
            );
            await emitEvent(matchId, {
              type: 'innings_summary',
              ...summary,
            });
          } catch (err) {
            console.error('[ai] innings summary error:', err.message);
          }
        }
      });
    }
  );

  // Lightweight keep-alive target for external 10-minute cron pings (no DB/Redis wakeups)
  app.get('/api/ping', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      instanceId: config.instanceId,
      uptimeSeconds: Math.floor(process.uptime()),
      ts: Date.now(),
    });
  });

  app.get('/api/health', async (_req, res) => {
    const [dbStatus, redisStatus, upstashRestStatus] = await Promise.all([
      checkDbHealth(db),
      checkRedisHealth(redis),
      upstashRedis
        ? upstashRedis
            .ping()
            .then((p) => (p === 'PONG' ? 'connected' : 'disconnected'))
            .catch(() => 'disconnected')
        : Promise.resolve('unconfigured'),
    ]);

    res.status(200).json({
      status: 'ok',
      instanceId: config.instanceId,
      auth: resolvedClerk ? 'clerk' : 'unconfigured',
      langsmith: langsmithEnabled ? 'enabled' : 'disabled',
      langsmithProject: langsmithEnabled ? config.langsmithProject : null,
      langsmithEndpoint: langsmithEnabled ? config.langsmithEndpoint : null,
      langsmithAgentId: langsmithEnabled ? config.langsmithAgentId : null,
      langsmithEnvironment: langsmithEnabled ? config.langsmithAgentEnvironment : null,
      db: dbStatus,
      redis: redisStatus !== 'unconfigured' ? redisStatus : upstashRestStatus,
      upstashRest: upstashRestStatus,
    });
  });

  const auth = createAuthMiddleware({
    db,
    redis,
    config,
    clerkClient: resolvedClerk,
    verifyClerkJwt,
  });

  const chatService = db
    ? createChatService({
        db,
        redis,
        chatLimiter,
        aiService,
        publishEvent: emitEvent,
      })
    : null;

  app.locals.auth = auth;
  app.locals.aiService = aiService;
  app.locals.chatService = chatService;
  app.locals.handleBallRecorded = handleBallRecorded;
  app.locals.setEventPublisher = setEventPublisher;

  if (!db) {
    app.use(['/api/auth', '/api/matches'], (_req, res) => {
      res.status(503).json({
        error: 'Database is not configured. Paste DATABASE_URL in .env and restart.',
      });
    });
  } else {
    app.use(
      '/api/auth',
      createAuthRoutes({
        db,
        redis,
        config,
        clerkClient: resolvedClerk,
        requireAuth: auth.requireAuth,
      })
    );
    app.use(
      '/api/matches',
      createMatchRoutes({
        db,
        redis,
        requireAuth: auth.requireAuth,
        requireAdmin: auth.requireAdmin,
        liveFeed,
        onBall: handleBallRecorded,
      })
    );
    app.use(
      '/api/matches',
      createPredictionRoutes({
        db,
        redis,
        config,
        requireAuth: auth.requireAuth,
      })
    );
    app.use(
      '/api/matches',
      createChatRoutes({
        db,
        chatService,
        requireAuth: auth.requireAuth,
      })
    );
    app.use(
      '/api/matches',
      createAskRoutes({
        db,
        aiService,
      })
    );
  }

  // Serve built frontend bundle on the same origin when present
  if (fs.existsSync(path.join(frontendDistDir, 'index.html'))) {
    app.use(express.static(frontendDistDir));
    app.get(/^(?!\/api\/|\/ws).*/, (_req, res) => {
      res.sendFile(path.join(frontendDistDir, 'index.html'));
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
