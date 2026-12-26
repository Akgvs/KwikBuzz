import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';

import { loadConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { createRedis } from '../db/redis.js';
import { createWsHub } from '../ws/hub.js';
import { createGateway } from '../gateway.js';
import { ensureDemoMatch, recordDelivery } from '../services/matchEngine.js';
import { signToken } from '../middleware/auth.js';
import { createFullMockDb, createMockRedisBus } from './helpers.js';

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    ws.on('message', (data) => messages.push({ msg: JSON.parse(String(data)), at: Date.now() }));
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('error', reject);
  });
}

async function waitFor(predicate, timeoutMs = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for condition');
}

test('M3: 50 WebSocket clients receive every ball within 1s and reconnect replay recovers missed balls in order', async () => {
  const db = createFullMockDb();
  const redis = createMockRedisBus();
  await ensureDemoMatch(db);

  const config = loadConfig({
    nodeEnv: 'test',
    jwtSecret: 'ws-test-secret-key-at-least-32-chars',
    instanceId: 'hub-50',
  });

  const app = createApp({ db, redis, config, clerkClient: null });
  const server = http.createServer(app);
  const wsHub = createWsHub({
    server,
    db,
    redis,
    authenticateToken: app.locals.auth.authenticateToken,
    instanceId: config.instanceId,
  });
  await wsHub.init();
  app.locals.setEventPublisher((matchId, payload) => wsHub.publish(matchId, payload));

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const wsBase = `ws://127.0.0.1:${port}/ws`;
  const httpBase = `http://127.0.0.1:${port}`;
  const adminToken = signToken(
    { id: 'admin-1', email: 'a@test.com', name: 'Admin', role: 'admin' },
    config
  );

  // Record initial 2 balls before clients connect
  await recordDelivery(db, redis, 'demo', { runs: 1, batter: 'Rohit', bowler: 'Starc' });
  await recordDelivery(db, redis, 'demo', { runs: 4, batter: 'Kohli', bowler: 'Starc' });

  const clients = [];
  try {
    // Connect 50 clients (some from since=0, some from since=2)
    for (let i = 0; i < 50; i += 1) {
      const since = i < 10 ? 0 : 2;
      clients.push(await connectWs(`${wsBase}?matchId=demo&since=${since}`));
    }

    // First 10 clients should immediately receive missed balls 1 & 2 in order
    await waitFor(() => clients.slice(0, 10).every((c) => c.messages.length >= 2));
    for (let i = 0; i < 10; i += 1) {
      assert.deepEqual(
        clients[i].messages.map((m) => m.msg.seq),
        [1, 2]
      );
    }

    // Disconnect client #49 at seq=2, simulate 2 balls, then verify <1s delivery for remaining 49
    clients[49].ws.close();
    const t0 = Date.now();
    await fetch(`${httpBase}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ runs: 6, batter: 'Kohli', bowler: 'Starc' }),
    });

    await waitFor(() =>
      clients.slice(0, 49).every((c) => c.messages.some((m) => m.msg.seq === 3))
    );
    const maxLatency = Math.max(
      ...clients
        .slice(0, 49)
        .map((c) => c.messages.find((m) => m.msg.seq === 3).at - t0)
    );
    assert.ok(maxLatency < 1000, `Expected <1000ms fan-out, got ${maxLatency}ms`);

    // Simulate ball 4 while client #49 is still disconnected
    await recordDelivery(db, redis, 'demo', { runs: 2, batter: 'Kohli', bowler: 'Starc' });
    await wsHub.publish('demo', {
      type: 'ball',
      ...(await fetch(`${httpBase}/api/matches/demo/balls?since=3`).then((r) => r.json())).balls[0],
    });

    // Reconnect client #49 with since=2 -> must get seq 3 and seq 4 in order before seq 5
    const reconnected = await connectWs(`${wsBase}?matchId=demo&since=2`);
    clients[49] = reconnected;
    await waitFor(() => reconnected.messages.length >= 2);
    assert.deepEqual(
      reconnected.messages.map((m) => m.msg.seq),
      [3, 4]
    );
    assert.ok(reconnected.messages.every((m) => m.msg.type === 'ball'));
  } finally {
    for (const c of clients) c.ws.close();
    await wsHub.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('G1: 2 hub instances behind gateway sync balls and chat via Redis Pub/Sub', async () => {
  const db = createFullMockDb();
  const sharedRedis = createMockRedisBus();
  await ensureDemoMatch(db);

  // Seed a fan user for chat
  const { rows: userRows } = await db.query(
    'INSERT INTO users (clerk_id, email, name, role) VALUES ($1, $2, $3, $4)',
    ['ck_1', 'fan@g1.test', 'Priya', 'fan']
  );
  const fanUser = userRows[0];

  const config1 = loadConfig({
    nodeEnv: 'test',
    jwtSecret: 'g1-cluster-shared-secret-key-123456',
    instanceId: 'hub-1',
  });
  const config2 = loadConfig({
    nodeEnv: 'test',
    jwtSecret: 'g1-cluster-shared-secret-key-123456',
    instanceId: 'hub-2',
  });

  const app1 = createApp({ db, redis: sharedRedis, config: config1, clerkClient: null });
  const app2 = createApp({ db, redis: sharedRedis, config: config2, clerkClient: null });

  const srv1 = http.createServer(app1);
  const srv2 = http.createServer(app2);

  const hub1 = createWsHub({
    server: srv1,
    db,
    redis: sharedRedis,
    authenticateToken: app1.locals.auth.authenticateToken,
    onChatSend: ({ matchId, user, text }) => app1.locals.chatService.sendMessage({ matchId, user, text }),
    instanceId: 'hub-1',
  });
  const hub2 = createWsHub({
    server: srv2,
    db,
    redis: sharedRedis,
    authenticateToken: app2.locals.auth.authenticateToken,
    onChatSend: ({ matchId, user, text }) => app2.locals.chatService.sendMessage({ matchId, user, text }),
    instanceId: 'hub-2',
  });

  await Promise.all([hub1.init(), hub2.init()]);
  app1.locals.setEventPublisher((id, p) => hub1.publish(id, p));
  app2.locals.setEventPublisher((id, p) => hub2.publish(id, p));

  await Promise.all([
    new Promise((r) => srv1.listen(0, '127.0.0.1', r)),
    new Promise((r) => srv2.listen(0, '127.0.0.1', r)),
  ]);

  const gateway = createGateway({
    targets: [
      `http://127.0.0.1:${srv1.address().port}`,
      `http://127.0.0.1:${srv2.address().port}`,
    ],
  });
  await new Promise((r) => gateway.listen(0, '127.0.0.1', r));
  const gwPort = gateway.address().port;

  const fanToken = signToken(
    { id: fanUser.id, email: fanUser.email, name: fanUser.name, role: 'fan' },
    config1
  );
  const adminToken = signToken(
    { id: 'admin-g1', email: 'admin@g1.test', name: 'Admin', role: 'admin' },
    config1
  );

  // Gateway round-robins: clientA -> hub-1, clientB -> hub-2
  const clientA = await connectWs(`ws://127.0.0.1:${gwPort}/ws?matchId=demo&since=0&token=${fanToken}`);
  const clientB = await connectWs(`ws://127.0.0.1:${gwPort}/ws?matchId=demo&since=0`);

  try {
    assert.equal(hub1.getClientCount('demo'), 1);
    assert.equal(hub2.getClientCount('demo'), 1);

    // Simulate ball directly on srv1 -> must arrive on BOTH clientA (hub-1) and clientB (hub-2)
    await fetch(`http://127.0.0.1:${srv1.address().port}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ runs: 4, batter: 'Rohit', bowler: 'Cummins' }),
    });

    await waitFor(
      () =>
        clientA.messages.some((m) => m.msg.type === 'ball' && m.msg.seq === 1) &&
        clientB.messages.some((m) => m.msg.type === 'ball' && m.msg.seq === 1)
    );

    // Send WS chat from clientA (on hub-1) -> must arrive on clientB (on hub-2)
    clientA.ws.send(JSON.stringify({ type: 'chat_send', text: 'What a cover drive!' }));

    await waitFor(() =>
      clientB.messages.some((m) => m.msg.type === 'chat' && m.msg.text === 'What a cover drive!')
    );
  } finally {
    clientA.ws.close();
    clientB.ws.close();
    await Promise.all([hub1.close(), hub2.close()]);
    await Promise.all([
      new Promise((r) => gateway.close(r)),
      new Promise((r) => srv1.close(r)),
      new Promise((r) => srv2.close(r)),
    ]);
  }
});

test('createRedis enables TLS and keepAlive for Upstash rediss:// URLs', async () => {
  const client = createRedis('rediss://default:token@us1-example.upstash.io:6379');
  assert.ok(client);
  assert.ok(client.options.tls, 'Expected TLS enabled for Upstash rediss://');
  assert.equal(client.options.keepAlive, 10_000);
  assert.equal(client.options.lazyConnect, true);
  client.disconnect();
});
