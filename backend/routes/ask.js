import { Router } from 'express';
import { AppError, asyncHandler } from '../middleware/error.js';

export function createAskRoutes({ db, aiService }) {
  const router = Router();

  router.post(
    '/:id/ask',
    asyncHandler(async (req, res) => {
      const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
      if (!question || question.length > 300) {
        throw new AppError(400, 'Question is required (max 300 characters)');
      }

      const result = await aiService.answerQuestion(db, req.params.id, question);
      res.status(200).json(result);
    })
  );

  router.get(
    '/:id/summaries',
    asyncHandler(async (req, res) => {
      const { rows: matchRows } = await db.query(
        'SELECT id, cycle_number FROM matches WHERE id = $1 LIMIT 1',
        [req.params.id]
      );
      if (!matchRows[0]) {
        throw new AppError(404, `Match '${req.params.id}' not found`);
      }

      const { rows } = await db.query(
        `SELECT id, match_id, cycle_number, innings, summary, highlights, created_at
         FROM innings_summaries
         WHERE match_id = $1
         ORDER BY cycle_number DESC, innings ASC
         LIMIT 4`,
        [req.params.id]
      );

      const latestCycle = rows[0]?.cycle_number ?? matchRows[0].cycle_number;
      const cycleRows = rows.filter((r) => Number(r.cycle_number) === Number(latestCycle));

      res.status(200).json({
        summaries: cycleRows.map((r) => ({
          id: r.id,
          matchId: r.match_id,
          cycleNumber: Number(r.cycle_number),
          innings: Number(r.innings),
          summary: r.summary,
          highlights: Array.isArray(r.highlights) ? r.highlights : JSON.parse(r.highlights),
          createdAt: r.created_at,
        })),
      });
    })
  );

  return router;
}
