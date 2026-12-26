import {
  ensureDemoMatch,
  loadDemoMatchData,
  recordDelivery,
} from './matchEngine.js';

export function pickNextScriptedDelivery(demoData, matchRow) {
  const deliveries = demoData.deliveries;
  const total = deliveries.length;
  let idx = Number(matchRow.cursor_index ?? 0) % total;

  // Ensure delivery matches current innings even if admin /simulate advanced innings early
  if (deliveries[idx].innings !== Number(matchRow.current_innings)) {
    const foundIdx = deliveries.findIndex(
      (d) => d.innings === Number(matchRow.current_innings)
    );
    if (foundIdx !== -1) {
      idx = foundIdx;
    }
  }

  return {
    delivery: deliveries[idx],
    nextCursorIndex: (idx + 1) % total,
  };
}

async function acquireLeaderLock(redis, instanceId, ttlMs = 6000) {
  if (!redis || redis.status !== 'ready') {
    return true;
  }

  try {
    const acquired = await redis.set('sim:leader:demo', instanceId, 'NX', 'PX', ttlMs);
    if (acquired === 'OK') return true;

    const currentOwner = await redis.get('sim:leader:demo');
    if (currentOwner === instanceId) {
      await redis.pexpire('sim:leader:demo', ttlMs);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function createDemoSimulator({ db, redis = null, config, onBall = null }) {
  const demoData = loadDemoMatchData();
  const intervalMs = Math.max(500, Number(config.simulatorIntervalMs ?? 2500));
  let timer = null;
  let runningTick = false;

  async function tick() {
    if (runningTick) return null;
    runningTick = true;

    try {
      const isLeader = await acquireLeaderLock(redis, config.instanceId, Math.max(6000, intervalMs * 2));
      if (!isLeader) return null;

      const { rows } = await db.query('SELECT * FROM matches WHERE id = $1 LIMIT 1', [
        demoData.id,
      ]);
      const matchRow = rows[0] ?? (await ensureDemoMatch(db));
      const { delivery, nextCursorIndex } = pickNextScriptedDelivery(demoData, matchRow);

      const result = await recordDelivery(db, redis, demoData.id, delivery, {
        nextCursorIndex,
      });

      if (onBall) {
        await Promise.resolve(onBall(result));
      }
      return result;
    } catch (err) {
      console.error('[simulator] tick error:', err.message);
      return null;
    } finally {
      runningTick = false;
    }
  }

  async function start() {
    await ensureDemoMatch(db);
    if (timer) return;
    timer = setInterval(tick, intervalMs);
    console.log(`[simulator] demo match running every ${intervalMs}ms`);
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return { start, stop, tick };
}
