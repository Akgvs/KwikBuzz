import { Router } from 'express';
import { AppError, asyncHandler } from '../middleware/error.js';
import { getLeaderboard, placePrediction } from '../services/predictions.js';

export function createPredictionRoutes({ db, redis = null, config, requireAuth }) {
  const router = Router();

  router.post(
    '/:id/predictions',
    requireAuth,
    asyncHandler(async (req, res) => {
      const { innings, over, bucket } = req.body ?? {};
      const prediction = await placePrediction({
        db,
        matchId: req.params.id,
        user: req.user,
        innings,
        over,
        bucket,
      });
      res.status(201).json({ prediction });
    })
  );

  router.get(
    '/:id/predictions',
    requireAuth,
    asyncHandler(async (req, res) => {
      const { rows: matchRows } = await db.query(
        'SELECT id, cycle_number FROM matches WHERE id = $1 LIMIT 1',
        [req.params.id]
      );
      if (!matchRows[0]) {
        throw new AppError(404, `Match '${req.params.id}' not found`);
      }

      const { rows } = await db.query(
        `SELECT id, innings, over_number, bucket, points_awarded, created_at
         FROM predictions
         WHERE match_id = $1 AND user_id = $2 AND cycle_number = $3
         ORDER BY innings ASC, over_number ASC`,
        [req.params.id, req.user.id, matchRows[0].cycle_number]
      );

      res.status(200).json({
        predictions: rows.map((r) => ({
          id: r.id,
          innings: Number(r.innings),
          over: Number(r.over_number),
          bucket: r.bucket,
          pointsAwarded: r.points_awarded,
          createdAt: r.created_at,
        })),
      });
    })
  );

  router.get(
    '/:id/leaderboard',
    asyncHandler(async (req, res) => {
      const { rows: matchRows } = await db.query(
        'SELECT id FROM matches WHERE id = $1 LIMIT 1',
        [req.params.id]
      );
      if (!matchRows[0]) {
        throw new AppError(404, `Match '${req.params.id}' not found`);
      }

      const result = await getLeaderboard({
        db,
        redis,
        matchId: req.params.id,
        ttlSeconds: config.leaderboardTtlSeconds,
      });

      res.status(200).json(result);
    })
  );

  return router;
}
