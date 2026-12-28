import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';

import { loadConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { signToken } from '../middleware/auth.js';
import { createMockRedisBus } from './helpers.js';

function createFakeDb() {
  const users = [];
  return {
    users,
    async query(sql, params = []) {
      const upper = sql.trim().toUpperCase();
      if (upper === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
      if (upper.includes('WHERE CLERK_ID = $1')) {
        const u = users.find((x) => x.clerk_id === params[0]);
        return { rows: u ? [u] : [] };
      }
      if (upper.includes('WHERE ID = $1')) {
        const u = users.find((x) => x.id === params[0]);
        return { rows: u ? [u] : [] };
      }
      if (upper.startsWith('INSERT INTO USERS')) {
        const [clerkId, email, name, role = 'fan'] = params;
        const existing = users.find((x) => x.email === email);
        if (existing) {
          existing.clerk_id = existing.clerk_id ?? clerkId;
          existing.name = name;
          existing.role = existing.role === 'admin' ? 'admin' : role;
          return { rows: [existing] };
        }
        const row = {
          id: crypto.randomUUID(),
          clerk_id: clerkId,
          email,
          name,
          role,
          created_at: new Date().toISOString(),
        };
        users.push(row);
        return { rows: [row] };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
}

function createFakeClerk() {
  const store = new Map();
  let nextId = 1;

  return {
    users: {
      async createUser({ emailAddress, password, firstName, lastName, publicMetadata }) {
        const email = emailAddress[0].toLowerCase();
        for (const u of store.values()) {
          if (u.email === email) {
            const err = new Error('Exists');
            err.status = 422;
            err.errors = [{ code: 'form_identifier_exists', message: 'Email already exists' }];
            throw err;
          }
        }
        const id = `user_${nextId++}`;
        const user = {
          id,
          email,
          emailAddresses: [{ id: `em_${id}`, emailAddress: email }],
          primaryEmailAddressId: `em_${id}`,
          firstName,
          lastName: lastName ?? '',
          publicMetadata: publicMetadata ?? {},
          _password: password,
        };
        store.set(id, user);
        return user;
      },
      async getUserList({ emailAddress }) {
        const email = emailAddress[0].toLowerCase();
        return { data: [...store.values()].filter((u) => u.email === email) };
      },
      async verifyPassword({ userId, password }) {
        const user = store.get(userId);
        return { verified: Boolean(user && user._password === password) };
      },
      async getUser(userId) {
        return store.get(userId);
      },
    },
  };
}

async function startServer() {
  const db = createFakeDb();
  const clerkClient = createFakeClerk();
  const config = loadConfig({
    nodeEnv: 'test',
    clerkSecretKey: 'sk_test_mock',
    jwtSecret: 'test-jwt-secret-key-at-least-32-chars',
    instanceId: 'hub-test',
  });

  // Seed a Clerk UI user to verify Clerk session JWT auto-sync
  const uiUser = await clerkClient.users.createUser({
    emailAddress: ['ui@krikbuzz.live'],
    password: 'uiPassword123',
    firstName: 'Ananya',
    publicMetadata: { role: 'fan' },
  });

  const app = createApp({
    db,
    redis: null,
    config,
    clerkClient,
    verifyClerkJwt: async (token) => {
      if (token === 'clerk_ui_session_token') return { sub: uiUser.id };
      throw new Error('Not a Clerk session token');
    },
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    app,
    config,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('GET /api/ping returns ok without touching database or Redis', async () => {
  const config = loadConfig({
    nodeEnv: 'test',
    jwtSecret: 'test-jwt-secret-key-at-least-32-chars',
    instanceId: 'hub-ping-test',
  });
  const throwingDb = {
    async query() {
      throw new Error('DB must not be queried by /api/ping');
    },
  };
  const app = createApp({ db: throwingDb, redis: null, config, clerkClient: null });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/ping`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.instanceId, 'hub-ping-test');
    assert.equal(typeof body.uptimeSeconds, 'number');
    assert.equal(typeof body.ts, 'number');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('GET /api/health returns status ok', async () => {
  const srv = await startServer();
  try {
    const res = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.auth, 'clerk');
    assert.equal(body.db, 'connected');
  } finally {
    await srv.close();
  }
});

test('Clerk signup/login contract enforces role=fan, rejects duplicates, and syncs Clerk UI tokens', async () => {
  const srv = await startServer();
  try {
    // 1. Signup forces role=fan even if client sends role=admin
    const signup = await fetch(`${srv.baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'Fan@Example.com',
        password: 'password123',
        name: 'Rohan Sharma',
        role: 'admin',
      }),
    });
    assert.equal(signup.status, 201);
    const signupData = await signup.json();
    assert.equal(signupData.user.role, 'fan');
    assert.equal(signupData.user.email, 'fan@example.com');
    assert.ok(signupData.token);

    // 2. Duplicate email -> 409
    const dup = await fetch(`${srv.baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'fan@example.com',
        password: 'password123',
        name: 'Rohan',
      }),
    });
    assert.equal(dup.status, 409);

    // 3. Login -> 200 + Bearer token
    const login = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'fan@example.com', password: 'password123' }),
    });
    assert.equal(login.status, 200);
    const loginData = await login.json();
    assert.ok(loginData.token);

    // 4. Wrong password -> 401
    const badLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'fan@example.com', password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    // 5. /api/auth/me with contract Bearer token
    const me = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginData.token}` },
    });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).user.email, 'fan@example.com');

    // 6. /api/auth/me with native Clerk UI session JWT auto-syncs into Neon
    const uiMe = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Authorization: 'Bearer clerk_ui_session_token' },
    });
    assert.equal(uiMe.status, 200);
    const uiMeData = await uiMe.json();
    assert.equal(uiMeData.user.email, 'ui@krikbuzz.live');
    assert.equal(uiMeData.user.role, 'fan');
  } finally {
    await srv.close();
  }
});

test('requireAuth and requireAdmin enforce 401 and 403', async () => {
  const srv = await startServer();
  try {
    const { requireAuth, requireAdmin } = srv.app.locals.auth;
    const fanToken = signToken(
      { id: '1', email: 'fan@test.com', name: 'Fan', role: 'fan' },
      srv.config
    );
    const adminToken = signToken(
      { id: '2', email: 'admin@test.com', name: 'Admin', role: 'admin' },
      srv.config
    );

    const run = (header) =>
      new Promise((resolve) => {
        const req = { headers: header ? { authorization: header } : {} };
        requireAuth(req, {}, (err1) => {
          if (err1) return resolve({ err: err1 });
          requireAdmin(req, {}, (err2) => {
            if (err2) return resolve({ err: err2 });
            resolve({ user: req.user });
          });
        });
      });

    assert.equal((await run(null)).err.statusCode, 401);
    assert.equal((await run(`Bearer ${fanToken}`)).err.statusCode, 403);
    assert.equal((await run(`Bearer ${adminToken}`)).user.role, 'admin');
  } finally {
    await srv.close();
  }
});

test('Redis auth cache and revocation keep sessions consistent across 2 hub instances', async () => {
  const db = createFakeDb();
  const sharedRedis = createMockRedisBus();
  const clerk = createFakeClerk();
  const config = loadConfig({
    nodeEnv: 'test',
    clerkSecretKey: 'sk_test_shared',
    jwtSecret: 'shared-two-hub-jwt-secret-key-123456',
  });

  const app1 = createApp({ db, redis: sharedRedis, config: { ...config, instanceId: 'hub-1' }, clerkClient: clerk });
  const app2 = createApp({ db, redis: sharedRedis, config: { ...config, instanceId: 'hub-2' }, clerkClient: clerk });
  const srv1 = http.createServer(app1);
  const srv2 = http.createServer(app2);
  await Promise.all([
    new Promise((r) => srv1.listen(0, '127.0.0.1', r)),
    new Promise((r) => srv2.listen(0, '127.0.0.1', r)),
  ]);

  const url1 = `http://127.0.0.1:${srv1.address().port}`;
  const url2 = `http://127.0.0.1:${srv2.address().port}`;

  try {
    // 1. Signup on Hub #1 -> populates shared Redis auth:user:<id>
    const signup = await fetch(`${url1}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'multi@krikbuzz.live', password: 'password123', name: 'Multi Fan' }),
    });
    assert.equal(signup.status, 201);
    const { token, user } = await signup.json();

    assert.ok(await sharedRedis.get(`auth:user:${user.id}`), 'Expected Redis auth user cache');
    assert.ok(await sharedRedis.get(`auth:clerk:${user.clerkId}`), 'Expected Redis clerk cache');

    // 2. Verify token on Hub #2
    const meOnHub2 = await fetch(`${url2}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(meOnHub2.status, 200);
    assert.equal((await meOnHub2.json()).user.email, 'multi@krikbuzz.live');

    // 3. Logout on Hub #1 -> revokes token in Redis -> Hub #2 immediately rejects with 401
    const logoutOnHub1 = await fetch(`${url1}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(logoutOnHub1.status, 200);

    const revokedOnHub2 = await fetch(`${url2}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(revokedOnHub2.status, 401);
  } finally {
    await Promise.all([
      new Promise((r) => srv1.close(r)),
      new Promise((r) => srv2.close(r)),
    ]);
  }
});
