import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { AppError, asyncHandler } from '../middleware/error.js';
import {
  cacheAuthUser,
  revokeTokenInRedis,
  signToken,
  upsertNeonUser,
} from '../middleware/auth.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getPrimaryEmail(clerkUser, fallbackEmail) {
  const primary = clerkUser.emailAddresses?.find(
    (e) => e.id === clerkUser.primaryEmailAddressId
  );
  return (
    primary?.emailAddress ??
    clerkUser.emailAddresses?.[0]?.emailAddress ??
    fallbackEmail
  ).toLowerCase();
}

function getDisplayName(clerkUser, fallbackName = 'Cricket Fan') {
  const full = [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(' ').trim();
  return full || clerkUser.username || fallbackName;
}

export function createAuthRoutes({ db, redis = null, config, clerkClient, requireAuth }) {
  const router = Router();

  function assertClerkReady() {
    if (!clerkClient) {
      throw new AppError(500, 'Clerk is not configured (missing CLERK_SECRET_KEY)');
    }
  }

  router.post(
    '/signup',
    asyncHandler(async (req, res) => {
      assertClerkReady();
      const { email, password, name } = req.body ?? {};
      const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
      const trimmedName = typeof name === 'string' ? name.trim() : '';

      if (!EMAIL_REGEX.test(normalizedEmail)) {
        throw new AppError(400, 'Valid email is required');
      }
      if (typeof password !== 'string' || password.length < 6) {
        throw new AppError(400, 'Password must be at least 6 characters');
      }
      if (!trimmedName || trimmedName.length > 80) {
        throw new AppError(400, 'Name is required (max 80 characters)');
      }

      const [firstName, ...rest] = trimmedName.split(/\s+/);
      const lastName = rest.join(' ') || undefined;

      let clerkUser;
      try {
        // M1: Server strictly enforces role = 'fan' in Clerk & Neon
        clerkUser = await clerkClient.users.createUser({
          emailAddress: [normalizedEmail],
          password,
          firstName,
          ...(lastName ? { lastName } : {}),
          publicMetadata: { role: 'fan' },
        });
      } catch (err) {
        const errors = err?.errors ?? [];
        const isDuplicate = errors.some(
          (e) =>
            e.code === 'form_identifier_exists' ||
            e.message?.toLowerCase().includes('already exists') ||
            e.message?.toLowerCase().includes('is taken')
        );
        if (isDuplicate) throw new AppError(409, 'Email is already registered');
        if (err?.status === 422 || errors[0]) {
          throw new AppError(400, errors[0]?.longMessage || errors[0]?.message || 'Invalid signup data');
        }
        throw err;
      }

      const user = await upsertNeonUser(db, {
        clerkId: clerkUser.id,
        email: getPrimaryEmail(clerkUser, normalizedEmail),
        name: getDisplayName(clerkUser, trimmedName),
        role: 'fan',
      });

      await cacheAuthUser(redis, user);
      const token = signToken(user, config);
      res.status(201).json({ token, user });
    })
  );

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      assertClerkReady();
      const { email, password } = req.body ?? {};
      const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

      if (!normalizedEmail || typeof password !== 'string' || !password) {
        throw new AppError(400, 'Email and password are required');
      }

      const list = await clerkClient.users.getUserList({
        emailAddress: [normalizedEmail],
        limit: 1,
      });
      const clerkUser = list?.data?.[0] ?? list?.[0];
      if (!clerkUser) {
        throw new AppError(401, 'Invalid email or password');
      }

      try {
        const check = await clerkClient.users.verifyPassword({
          userId: clerkUser.id,
          password,
        });
        if (!check?.verified) {
          throw new AppError(401, 'Invalid email or password');
        }
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw new AppError(401, 'Invalid email or password');
      }

      const role = clerkUser.publicMetadata?.role === 'admin' ? 'admin' : 'fan';
      const user = await upsertNeonUser(db, {
        clerkId: clerkUser.id,
        email: getPrimaryEmail(clerkUser, normalizedEmail),
        name: getDisplayName(clerkUser),
        role,
      });

      await cacheAuthUser(redis, user);
      const token = signToken(user, config);
      res.status(200).json({ token, user });
    })
  );

  router.post(
    '/logout',
    requireAuth,
    asyncHandler(async (req, res) => {
      const decoded = jwt.decode(req.authToken);
      await revokeTokenInRedis(redis, req.authToken, decoded);
      res.status(200).json({ ok: true });
    })
  );

  router.get('/me', requireAuth, (req, res) => {
    res.status(200).json({ user: req.user });
  });

  return router;
}
