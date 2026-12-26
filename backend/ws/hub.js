import { WebSocketServer, WebSocket } from 'ws';
import { formatBall } from '../services/matchEngine.js';

const CHANNEL_PREFIX = 'krikbuzz:match:';

export function createWsHub({
  server,
  db,
  redis = null,
  redisSub = null,
  authenticateToken = null,
  onChatSend = null,
  instanceId = 'hub-1',
}) {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map(); // matchId -> Set<clientState>
  let subClient = redisSub;

  function getRoom(matchId) {
    let set = rooms.get(matchId);
    if (!set) {
      set = new Set();
      rooms.set(matchId, set);
    }
    return set;
  }

  function deliverLocal(matchId, payloadObj) {
    const set = rooms.get(matchId);
    if (!set || set.size === 0) return;

    const raw = JSON.stringify(payloadObj);
    for (const client of set) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;

      if (client.replaying) {
        client.buffer.push(payloadObj);
        continue;
      }

      if (payloadObj.type === 'ball') {
        if (payloadObj.seq <= client.lastSentSeq) continue;
        client.lastSentSeq = payloadObj.seq;
      }
      client.ws.send(raw);
    }
  }

  async function setupSubscriber() {
    if (!subClient && redis && typeof redis.duplicate === 'function') {
      subClient = redis.duplicate({ maxRetriesPerRequest: null });
      subClient.on('error', (err) => {
        if (process.env.NODE_ENV !== 'test') {
          console.warn(`[ws:${instanceId}] Redis sub warning:`, err.message);
        }
      });
    }

    if (!subClient) return;

    try {
      if (subClient.status === 'wait' && typeof subClient.connect === 'function') {
        await subClient.connect();
      }
      if (typeof subClient.psubscribe === 'function') {
        await subClient.psubscribe(`${CHANNEL_PREFIX}*`);
        subClient.on('pmessage', (_pattern, channel, message) => {
          const matchId = channel.slice(CHANNEL_PREFIX.length);
          try {
            const payload = JSON.parse(message);
            deliverLocal(matchId, payload);
          } catch {
            // Ignore malformed pub/sub frames
          }
        });
      }
    } catch (err) {
      console.warn(`[ws:${instanceId}] Pub/Sub fallback to local broadcast:`, err.message);
    }
  }

  async function publish(matchId, payloadObj) {
    const channel = `${CHANNEL_PREFIX}${matchId}`;
    const serialized = JSON.stringify(payloadObj);

    const canPubSub =
      redis &&
      typeof redis.publish === 'function' &&
      (redis.status === 'ready' || redis.status === undefined) &&
      subClient &&
      (subClient.status === 'ready' || subClient.status === undefined);

    if (canPubSub) {
      try {
        await redis.publish(channel, serialized);
        return;
      } catch {
        // Fallback to local delivery if Redis publish fails
      }
    }

    deliverLocal(matchId, payloadObj);
  }

  async function loadMissedBalls(matchId, since) {
    // Fast path: check Redis ring cache first
    if (redis && redis.status === 'ready' && typeof redis.lrange === 'function') {
      try {
        const cachedRaw = await redis.lrange(`cache:balls:${matchId}`, 0, -1);
        if (cachedRaw.length > 0) {
          const cached = cachedRaw.map((s) => JSON.parse(s));
          const earliest = cached[0].seq;
          // Only serve from cache if cache covers from since + 1 (or earliest === 1)
          if (earliest <= since + 1) {
            return cached.filter((b) => b.seq > since).sort((a, b) => a.seq - b.seq);
          }
        }
      } catch {
        // Fallback to Neon
      }
    }

    const { rows } = await db.query(
      `SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`,
      [matchId, since]
    );
    return rows.map(formatBall);
  }

  async function handleConnection(ws, req, url) {
    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceRaw = url.searchParams.get('since') ?? '0';
    const since = Number(sinceRaw);
    const token = url.searchParams.get('token') || '';

    if (!Number.isInteger(since) || since < 0) {
      ws.close(1008, 'Invalid since sequence number');
      return;
    }

    let user = null;
    if (token && authenticateToken) {
      try {
        user = await authenticateToken(token);
      } catch {
        user = null;
      }
    }

    const clientState = {
      ws,
      matchId,
      user,
      replaying: true,
      buffer: [],
      lastSentSeq: since,
      isAlive: true,
    };

    const room = getRoom(matchId);
    room.add(clientState);

    ws.on('pong', () => {
      clientState.isAlive = true;
    });

    ws.on('message', async (rawData) => {
      let msg;
      try {
        msg = JSON.parse(String(rawData));
      } catch {
        ws.send(JSON.stringify({ type: 'chat_error', code: 400, error: 'Invalid JSON frame' }));
        return;
      }

      if (msg?.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
        return;
      }

      if (msg?.type === 'chat_send') {
        if (!clientState.user && msg.token && authenticateToken) {
          try {
            clientState.user = await authenticateToken(msg.token);
          } catch {
            // Keep null so 401 is returned below
          }
        }
        if (!clientState.user) {
          ws.send(
            JSON.stringify({ type: 'chat_error', code: 401, error: 'Authentication required to chat' })
          );
          return;
        }
        if (!onChatSend) return;

        try {
          await onChatSend({
            matchId,
            user: clientState.user,
            text: msg.text,
          });
        } catch (err) {
          ws.send(
            JSON.stringify({
              type: 'chat_error',
              code: err.statusCode ?? 400,
              error: err.message,
            })
          );
        }
      }
    });

    ws.on('close', () => {
      room.delete(clientState);
      if (room.size === 0) rooms.delete(matchId);
    });

    // Race-free replay: fetch missed balls while live messages buffer, then drain deduplicated
    try {
      const missed = await loadMissedBalls(matchId, since);
      if (ws.readyState !== WebSocket.OPEN) return;

      for (const ball of missed) {
        if (ball.seq > clientState.lastSentSeq) {
          ws.send(JSON.stringify({ type: 'ball', ...ball }));
          clientState.lastSentSeq = ball.seq;
        }
      }

      // Drain any live events that arrived during DB/Redis replay
      while (clientState.buffer.length > 0) {
        const queued = clientState.buffer.shift();
        if (queued.type === 'ball') {
          if (queued.seq <= clientState.lastSentSeq) continue;
          clientState.lastSentSeq = queued.seq;
        }
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(queued));
        }
      }

      clientState.replaying = false;
    } catch (err) {
      console.error(`[ws:${instanceId}] replay error:`, err.message);
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1011, 'Replay failed');
      }
    }
  }

  server.on('upgrade', (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch {
      socket.destroy();
      return;
    }

    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      handleConnection(ws, req, url);
    });
  });

  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const client of room) {
        if (!client.isAlive) {
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }
  }, 25_000);
  heartbeat.unref?.();

  async function init() {
    await setupSubscriber();
  }

  async function close() {
    clearInterval(heartbeat);
    for (const room of rooms.values()) {
      for (const client of room) {
        client.ws.close();
      }
    }
    rooms.clear();
    await new Promise((resolve) => wss.close(resolve));
    if (subClient && subClient !== redis && typeof subClient.quit === 'function') {
      await subClient.quit().catch(() => {});
    }
  }

  return {
    init,
    publish,
    deliverLocal,
    close,
    getClientCount: (matchId) =>
      matchId
        ? rooms.get(matchId)?.size ?? 0
        : [...rooms.values()].reduce((acc, s) => acc + s.size, 0),
    setOnChatSend(fn) {
      onChatSend = fn;
    },
  };
}
