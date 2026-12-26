import { Router } from 'express';
import { AppError, asyncHandler } from '../middleware/error.js';

export function createChatRoutes({ db, chatService, requireAuth }) {
  const router = Router();

  router.get(
    '/:id/chat',
    asyncHandler(async (req, res) => {
      const { rows } = await db.query('SELECT id FROM matches WHERE id = $1 LIMIT 1', [
        req.params.id,
      ]);
      if (!rows[0]) {
        throw new AppError(404, `Match '${req.params.id}' not found`);
      }

      const messages = await chatService.getRecentMessages(req.params.id, req.query.limit);
      res.status(200).json({ messages });
    })
  );

  router.post(
    '/:id/chat',
    requireAuth,
    asyncHandler(async (req, res) => {
      const message = await chatService.sendMessage({
        matchId: req.params.id,
        user: req.user,
        text: req.body?.text,
      });
      res.status(201).json({ message });
    })
  );

  return router;
}
