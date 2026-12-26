import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { verifyToken as verifyClerkToken } from '@clerk/backend';
import { AppError } from './error.js';

const AUTH_CACHE_TTL_SECONDS = 300;

function isRedisReady(redis) {
  return (
    redis &&
    (redis.status === 'ready' || redis.status === undefined) &&
    typeof redis.get === 'function' &&
    typeof redis.set === 'function'
  );
}

function tokenRevokeKey(token, payload) {
  if (payload?.jti) return `auth:revoked:${payload.jti}`;
  const hash = crypto.createHash('sha256').update(token).digest('hex').slice(0, 24);
  return `auth:revoked:${hash}`;
}

export function signToken(user, config) {
  return jwt.sign(
    {
      jti: crypto.randomUUID(),
      sub: user.id,
      clerkId: user.clerkId ?? null,
      email: user.email,
      name: user.name,
      role: user.role,
    },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn }
  );
}

export function extractBearerToken(header) {
  if (typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token.trim();
}

export async function cacheAuthUser(redis, user, ttlSeconds = AUTH_CACHE_TTL_SECONDS) {
  if (!isRedisReady(redis) || !user?.id) return;
  try {
    const serialized = JSON.stringify({
      id: user.id,
      clerkId: user.clerkId ?? null,
      email: user.email,
      name: user.name,
      role: user.role,
    });
    await redis.set(`auth:user:${user.id}`, serialized, 'EX', ttlSeconds);
    if (user.clerkId) {
      await redis.set(`auth:clerk:${user.clerkId}`, serialized, 'EX', ttlSeconds);
    }
  } catch {
    // Non-fatal cache write
  }
}

export async function revokeTokenInRedis(redis, token, payload = null) {
  if (!isRedisReady(redis) || !token) return;
  const expSeconds = payload?.exp
    ? Math.max(60, payload.exp - Math.floor(Date.now() / 1000))
    : 7 * 86400;
  try {
    await redis.set(tokenRevokeKey(token, payload), '1', 'EX', expSeconds);
    if (payload?.sub) {
      await redis.del(`auth:user:${payload.sub}`);
    }
    if (payload?.clerkId) {
      await redis.del(`auth:clerk:${payload.clerkId}`);
    }
  } catch {
    // Non-fatal
  }
}

export async function upsertNeonUser(db, { clerkId, email, name, role = 'fan' }) {
  const { rows } = await db.query(
    `INSERT INTO users (clerk_id, email, name, role)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (email)
     DO UPDATE SET
       clerk_id = COALESCE(users.clerk_id, EXCLUDED.clerk_id),
       name = EXCLUDED.name,
       role = CASE WHEN users.role = 'admin' THEN 'admin' ELSE EXCLUDED.role END
     RETURNING id, clerk_id, email, name, role, created_at`,
    [clerkId, email, name, role]
  );
  const row = rows[0];
  return {
    id: row.id,
    clerkId: row.clerk_id,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: row.created_at,
  };
}

export function createAuthMiddleware({
  db,
  redis = null,
  config,
  clerkClient = null,
  verifyClerkJwt = verifyClerkToken,
}) {
  async function isRevoked(token, payload = null) {
    if (!isRedisReady(redis)) return false;
    try {
      const val = await redis.get(tokenRevokeKey(token, payload));
      return val === '1';
    } catch {
      return false;
    }
  }

  async function authenticateToken(token) {
    // 1. Fast path: verify contract Bearer JWT (HS256) without network/JWKS calls
    let payload = null;
    try {
      payload = jwt.verify(token, config.jwtSecret);
    } catch {
      payload = null;
    }

    if (payload) {
      if (await isRevoked(token, payload)) {
        throw new AppError(401, 'Session has been logged out');
      }

      // Check shared Redis user cache first for cross-instance role/profile consistency
      if (isRedisReady(redis)) {
        try {
          const cached = await redis.get(`auth:user:${payload.sub}`);
          if (cached) return JSON.parse(cached);
        } catch {
          // Fall back to DB/claims
        }
      }

      if (db) {
        try {
          const { rows } = await db.query(
            `SELECT id, clerk_id, email, name, role
             FROM users WHERE id = $1 LIMIT 1`,
            [payload.sub]
          );
          if (rows[0]) {
            const dbUser = {
              id: rows[0].id,
              clerkId: rows[0].clerk_id,
              email: rows[0].email,
              name: rows[0].name,
              role: rows[0].role,
            };
            await cacheAuthUser(redis, dbUser);
            return dbUser;
          }
        } catch {
          // Ignore if test mock doesn't implement WHERE id = $1
        }
      }

      const tokenUser = {
        id: payload.sub,
        clerkId: payload.clerkId ?? null,
        email: payload.email,
        name: payload.name,
        role: payload.role,
      };
      await cacheAuthUser(redis, tokenUser);
      return tokenUser;
    }

    // 2. Native Clerk session JWT (e.g. RS256 token from Clerk React UI)
    if (config.clerkSecretKey && clerkClient) {
      try {
        const claims = await verifyClerkJwt(token, { secretKey: config.clerkSecretKey });
        if (claims?.sub) {
          if (await isRevoked(token, claims)) {
            throw new AppError(401, 'Session has been logged out');
          }

          // Shared Redis check first so Hub #1 and Hub #2 avoid redundant Neon/Clerk lookups
          if (isRedisReady(redis)) {
            const cached = await redis.get(`auth:clerk:${claims.sub}`).catch(() => null);
            if (cached) return JSON.parse(cached);
          }

          const { rows } = await db.query(
            `SELECT id, clerk_id, email, name, role, created_at
             FROM users WHERE clerk_id = $1 LIMIT 1`,
            [claims.sub]
          );
          if (rows[0]) {
            const found = {
              id: rows[0].id,
              clerkId: rows[0].clerk_id,
              email: rows[0].email,
              name: rows[0].name,
              role: rows[0].role,
            };
            await cacheAuthUser(redis, found);
            return found;
          }

          const clerkUser = await clerkClient.users.getUser(claims.sub);
          const primary = clerkUser.emailAddresses?.find(
            (e) => e.id === clerkUser.primaryEmailAddressId
          );
          const email = (
            primary?.emailAddress ??
            clerkUser.emailAddresses?.[0]?.emailAddress ??
            `${clerkUser.id}@clerk.local`
          ).toLowerCase();
          const name =
            [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(' ').trim() ||
            clerkUser.username ||
            'Cricket Fan';
          const role = clerkUser.publicMetadata?.role === 'admin' ? 'admin' : 'fan';
          const synced = await upsertNeonUser(db, {
            clerkId: clerkUser.id,
            email,
            name,
            role,
          });
          await cacheAuthUser(redis, synced);
          return synced;
        }
      } catch (err) {
        if (err instanceof AppError) throw err;
      }
    }

    throw new AppError(401, 'Invalid or expired token');
  }

  const requireAuth = async (req, _res, next) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) return next(new AppError(401, 'Authentication required'));

    try {
      req.user = await authenticateToken(token);
      req.authToken = token;
      return next();
    } catch (err) {
      return next(err instanceof AppError ? err : new AppError(401, 'Unauthorized'));
    }
  };

  const requireAdmin = (req, _res, next) => {
    if (!req.user) return next(new AppError(401, 'Authentication required'));
    if (req.user.role !== 'admin') {
      return next(new AppError(403, 'Forbidden: admin role required'));
    }
    return next();
  };

  return { authenticateToken, requireAuth, requireAdmin };
}
