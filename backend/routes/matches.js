import { Router } from 'express';
import { AppError, asyncHandler } from '../middleware/error.js';
import {
  formatBall,
  formatMatch,
  loadDemoMatchData,
  recordDelivery,
} from '../services/matchEngine.js';
import { pickNextScriptedDelivery } from '../services/simulator.js';

export function createMatchRoutes({
  db,
  redis = null,
  requireAuth,
  requireAdmin,
  liveFeed = null,
  onBall = null,
}) {
  const router = Router();
  const demoData = loadDemoMatchData();

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const { rows } = await db.query(
        'SELECT * FROM matches ORDER BY updated_at DESC, id ASC'
      );
      res.status(200).json({ matches: rows.map(formatMatch) });
    })
  );

  router.get(
    '/live-feed/status',
    asyncHandler(async (_req, res) => {
      if (!liveFeed) {
        return res.status(200).json({
          ok: false,
          configured: false,
          error: 'Live cricket feed adapter not initialized',
        });
      }
      const status = await liveFeed.verifyLiveFeed();
      res.status(200).json(status);
    })
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const { rows } = await db.query('SELECT * FROM matches WHERE id = $1 LIMIT 1', [
        req.params.id,
      ]);
      if (!rows[0]) {
        throw new AppError(404, `Match '${req.params.id}' not found`);
      }
      res.status(200).json({ match: formatMatch(rows[0]) });
    })
  );

  router.get(
    '/:id/balls',
    asyncHandler(async (req, res) => {
      const matchId = req.params.id;
      const sinceRaw = req.query.since ?? '0';
      const since = Number(sinceRaw);
      if (!Number.isInteger(since) || since < 0) {
        throw new AppError(400, 'Query parameter "since" must be a non-negative integer');
      }

      const { rows: matchRows } = await db.query(
        'SELECT id FROM matches WHERE id = $1 LIMIT 1',
        [matchId]
      );
      if (!matchRows[0]) {
        throw new AppError(404, `Match '${matchId}' not found`);
      }

      const { rows } = await db.query(
        `SELECT * FROM balls
         WHERE match_id = $1 AND seq > $2
         ORDER BY seq ASC`,
        [matchId, since]
      );

      res.status(200).json({ balls: rows.map(formatBall) });
    })
  );

  router.post(
    '/:id/simulate',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const matchId = req.params.id;
      const body = req.body ?? {};
      const hasCustomInput = Object.keys(body).length > 0;

      let deliveryInput = body;
      let nextCursorIndex = null;

      if (!hasCustomInput) {
        const { rows } = await db.query('SELECT * FROM matches WHERE id = $1 LIMIT 1', [
          matchId,
        ]);
        if (!rows[0]) {
          throw new AppError(404, `Match '${matchId}' not found`);
        }

        if (matchId === demoData.id) {
          const picked = pickNextScriptedDelivery(demoData, rows[0]);
          deliveryInput = picked.delivery;
          nextCursorIndex = picked.nextCursorIndex;
        } else {
          deliveryInput = { runsOffBat: 1 };
        }
      }

      const result = await recordDelivery(db, redis, matchId, deliveryInput, {
        nextCursorIndex,
      });

      if (onBall) {
        await Promise.resolve(onBall(result));
      }

      res.status(201).json({
        ball: result.ball,
        match: result.match,
      });
    })
  );

  return router;
}
