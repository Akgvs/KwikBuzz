import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

export function createFullMockDb() {
  const users = new Map();
  const matches = new Map();
  const balls = [];
  const predictions = [];
  const chatMessages = [];
  const summaries = [];
  let ballAutoId = 1;

  async function query(sql, params = []) {
    const clean = sql.trim();
    const upper = clean.toUpperCase();

    if (upper === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (upper === 'BEGIN' || upper === 'COMMIT' || upper === 'ROLLBACK') {
      return { rows: [] };
    }

    if (upper.includes('FROM USERS WHERE CLERK_ID')) {
      const u = [...users.values()].find((x) => x.clerk_id === params[0]);
      return { rows: u ? [u] : [] };
    }

    if (upper.includes('FROM USERS WHERE ID')) {
      const u = users.get(params[0]);
      return { rows: u ? [u] : [] };
    }

    if (upper.startsWith('INSERT INTO USERS')) {
      const [clerkId, email, name, role = 'fan'] = params;
      const existing = [...users.values()].find((x) => x.email === email);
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
      users.set(row.id, row);
      return { rows: [row] };
    }

    if (upper.startsWith('INSERT INTO MATCHES')) {
      const [id, title, teamA, teamB, format, oversLimit] = params;
      if (!matches.has(id)) {
        matches.set(id, {
          id,
          title,
          team_a: teamA,
          team_b: teamB,
          format,
          overs_limit: oversLimit,
          status: 'live',
          current_innings: 1,
          batting_team: teamA,
          bowling_team: teamB,
          runs: 0,
          wickets: 0,
          legal_balls: 0,
          last_seq: 0,
          target_runs: null,
          cycle_number: 1,
          cursor_index: 0,
          updated_at: new Date().toISOString(),
        });
      }
      return { rows: [matches.get(id)] };
    }

    if (upper.startsWith('SELECT * FROM MATCHES ORDER BY')) {
      return { rows: [...matches.values()] };
    }

    if (
      upper.startsWith('SELECT * FROM MATCHES WHERE ID = $1') ||
      upper.startsWith('SELECT ID FROM MATCHES WHERE ID = $1') ||
      upper.startsWith('SELECT ID, CYCLE_NUMBER FROM MATCHES WHERE ID = $1')
    ) {
      const m = matches.get(params[0]);
      return { rows: m ? [m] : [] };
    }

    if (upper.startsWith('UPDATE MATCHES')) {
      const m = matches.get(params[0]);
      Object.assign(m, {
        status: params[1],
        current_innings: params[2],
        batting_team: params[3],
        bowling_team: params[4],
        runs: params[5],
        wickets: params[6],
        legal_balls: params[7],
        last_seq: params[8],
        target_runs: params[9],
        cycle_number: params[10],
        cursor_index: params[11],
        updated_at: new Date().toISOString(),
      });
      return { rows: [m] };
    }

    if (upper.startsWith('INSERT INTO BALLS')) {
      const row = {
        id: ballAutoId++,
        match_id: params[0],
        seq: params[1],
        cycle_number: params[2],
        innings: params[3],
        over_number: params[4],
        ball_in_over: params[5],
        batter: params[6],
        non_striker: params[7],
        bowler: params[8],
        runs_off_bat: params[9],
        extras: params[10],
        extra_type: params[11],
        is_legal: params[12],
        is_wicket: params[13],
        wicket_kind: params[14],
        player_out: params[15],
        score_runs: params[16],
        score_wickets: params[17],
        score_legal_balls: params[18],
        ai_commentary: null,
        created_at: new Date().toISOString(),
      };
      balls.push(row);
      return { rows: [row] };
    }

    if (upper.startsWith('UPDATE BALLS SET AI_COMMENTARY')) {
      const [matchId, seq, comm] = params;
      const b = balls.find((x) => x.match_id === matchId && x.seq === seq);
      if (b) b.ai_commentary = comm;
      return { rows: b ? [b] : [] };
    }

    if (upper.startsWith('SELECT 1 FROM BALLS')) {
      const [matchId, cycle, inn, ov] = params;
      const found = balls.some(
        (b) =>
          b.match_id === matchId &&
          b.cycle_number === cycle &&
          b.innings === inn &&
          b.over_number === ov
      );
      return { rows: found ? [{ '?column?': 1 }] : [] };
    }

    if (upper.startsWith('SELECT COALESCE(SUM(RUNS_OFF_BAT + EXTRAS), 0)')) {
      const [matchId, cycle, inn, ov] = params;
      const sum = balls
        .filter(
          (b) =>
            b.match_id === matchId &&
            b.cycle_number === cycle &&
            b.innings === inn &&
            b.over_number === ov
        )
        .reduce((acc, b) => acc + b.runs_off_bat + b.extras, 0);
      return { rows: [{ total_runs: sum }] };
    }

    if (upper.startsWith('SELECT * FROM BALLS') && upper.includes('SEQ > $2')) {
      const [matchId, since] = params;
      return {
        rows: balls
          .filter((b) => b.match_id === matchId && b.seq > since)
          .sort((a, b) => a.seq - b.seq),
      };
    }

    if (upper.startsWith('SELECT * FROM BALLS') && upper.includes('CYCLE_NUMBER = $2')) {
      const [matchId, cycle] = params;
      return {
        rows: balls
          .filter((b) => b.match_id === matchId && b.cycle_number === cycle)
          .sort((a, b) => a.seq - b.seq),
      };
    }

    if (upper.startsWith('INSERT INTO PREDICTIONS')) {
      const [matchId, userId, cycle, inn, ov, bucket] = params;
      const dup = predictions.find(
        (p) =>
          p.user_id === userId &&
          p.match_id === matchId &&
          p.cycle_number === cycle &&
          p.innings === inn &&
          p.over_number === ov
      );
      if (dup) {
        const err = new Error('duplicate prediction');
        err.code = '23505';
        throw err;
      }
      const row = {
        id: crypto.randomUUID(),
        match_id: matchId,
        user_id: userId,
        cycle_number: cycle,
        innings: inn,
        over_number: ov,
        bucket,
        points_awarded: null,
        created_at: new Date().toISOString(),
      };
      predictions.push(row);
      return { rows: [row] };
    }

    if (upper.includes('FROM PREDICTIONS P') && upper.includes('POINTS_AWARDED IS NULL')) {
      const [matchId, cycle, inn, ov] = params;
      const rows = predictions
        .filter(
          (p) =>
            p.match_id === matchId &&
            p.cycle_number === cycle &&
            p.innings === inn &&
            p.over_number === ov &&
            p.points_awarded === null
        )
        .map((p) => ({
          id: p.id,
          user_id: p.user_id,
          bucket: p.bucket,
          name: users.get(p.user_id)?.name ?? 'Fan',
        }));
      return { rows };
    }

    if (upper.startsWith('UPDATE PREDICTIONS SET POINTS_AWARDED')) {
      const [id, pts] = params;
      const p = predictions.find((x) => x.id === id);
      if (p) p.points_awarded = pts;
      return { rows: p ? [p] : [] };
    }

    if (upper.includes('FROM PREDICTIONS P') && upper.includes('GROUP BY P.USER_ID')) {
      const [matchId] = params;
      const totals = new Map();
      for (const p of predictions) {
        if (p.match_id !== matchId || p.points_awarded == null) continue;
        totals.set(p.user_id, (totals.get(p.user_id) ?? 0) + p.points_awarded);
      }
      const rows = [...totals.entries()]
        .map(([userId, points]) => ({
          user_id: userId,
          name: users.get(userId)?.name ?? 'Fan',
          points,
        }))
        .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
      return { rows };
    }

    if (upper.includes('FROM PREDICTIONS') && upper.includes('USER_ID = $2')) {
      const [matchId, userId, cycle] = params;
      return {
        rows: predictions.filter(
          (p) =>
            p.match_id === matchId &&
            p.user_id === userId &&
            p.cycle_number === cycle
        ),
      };
    }

    if (upper.startsWith('INSERT INTO CHAT_MESSAGES')) {
      const [matchId, userId, userName, text] = params;
      const row = {
        id: crypto.randomUUID(),
        match_id: matchId,
        user_id: userId,
        user_name: userName,
        text,
        created_at: new Date().toISOString(),
      };
      chatMessages.push(row);
      return { rows: [row] };
    }

    if (upper.includes('FROM CHAT_MESSAGES')) {
      const [matchId, limit] = params;
      const rows = chatMessages
        .filter((c) => c.match_id === matchId)
        .slice(-limit)
        .reverse();
      return { rows };
    }

    if (upper.startsWith('INSERT INTO INNINGS_SUMMARIES')) {
      const [matchId, cycle, inn, summary, highlightsJson] = params;
      const highlights = JSON.parse(highlightsJson);
      const existing = summaries.find(
        (s) => s.match_id === matchId && s.cycle_number === cycle && s.innings === inn
      );
      if (existing) {
        existing.summary = summary;
        existing.highlights = highlights;
        return { rows: [existing] };
      }
      const row = {
        id: crypto.randomUUID(),
        match_id: matchId,
        cycle_number: cycle,
        innings: inn,
        summary,
        highlights,
        created_at: new Date().toISOString(),
      };
      summaries.push(row);
      return { rows: [row] };
    }

    if (upper.includes('FROM INNINGS_SUMMARIES')) {
      const [matchId] = params;
      return {
        rows: summaries
          .filter((s) => s.match_id === matchId)
          .sort((a, b) => b.cycle_number - a.cycle_number || a.innings - b.innings)
          .slice(0, 4),
      };
    }

    throw new Error(`Unhandled SQL in mock DB: ${clean}`);
  }

  return {
    users,
    matches,
    balls,
    predictions,
    chatMessages,
    summaries,
    query,
    async connect() {
      return { query, release() {} };
    },
  };
}

export function createMockRedisBus() {
  const pubsubBus = new EventEmitter();
  const zsets = new Map();
  const hashes = new Map();
  const lists = new Map();
  const strings = new Map();
  const ttls = new Map();

  function makeClient() {
    const subEmitter = new EventEmitter();
    const patterns = new Set();

    pubsubBus.on('message', ({ channel, message }) => {
      for (const pat of patterns) {
        const prefix = pat.replace('*', '');
        if (channel.startsWith(prefix)) {
          subEmitter.emit('pmessage', pat, channel, message);
        }
      }
    });

    return {
      status: 'ready',
      on: (ev, fn) => subEmitter.on(ev, fn),
      async connect() {},
      async ping() {
        return 'PONG';
      },
      duplicate() {
        return makeClient();
      },
      async psubscribe(pattern) {
        patterns.add(pattern);
      },
      async publish(channel, message) {
        setImmediate(() => pubsubBus.emit('message', { channel, message }));
        return 1;
      },
      async rpush(key, val) {
        const arr = lists.get(key) ?? [];
        arr.push(val);
        lists.set(key, arr);
        return arr.length;
      },
      async ltrim(key, start, stop) {
        const arr = lists.get(key) ?? [];
        lists.set(key, arr.slice(start, stop === -1 ? undefined : stop + 1));
      },
      async lrange(key, start, stop) {
        const arr = lists.get(key) ?? [];
        return arr.slice(start, stop === -1 ? undefined : stop + 1);
      },
      async zadd(key, score, member) {
        const map = zsets.get(key) ?? new Map();
        map.set(String(member), Number(score));
        zsets.set(key, map);
      },
      async zincrby(key, inc, member) {
        const map = zsets.get(key) ?? new Map();
        const next = (map.get(String(member)) ?? 0) + Number(inc);
        map.set(String(member), next);
        zsets.set(key, map);
        return next;
      },
      async zrevrange(key, start, stop, withScores) {
        const map = zsets.get(key);
        if (!map) return [];
        const sorted = [...map.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(start, stop + 1);
        if (withScores === 'WITHSCORES') {
          return sorted.flatMap(([m, s]) => [m, String(s)]);
        }
        return sorted.map(([m]) => m);
      },
      async zremrangebyscore(key, min, max) {
        const map = zsets.get(key);
        if (!map) return 0;
        for (const [m, s] of map.entries()) {
          if (s >= min && s <= max) map.delete(m);
        }
        return 1;
      },
      async zcard(key) {
        return zsets.get(key)?.size ?? 0;
      },
      async hset(key, field, value) {
        const h = hashes.get(key) ?? {};
        h[field] = value;
        hashes.set(key, h);
      },
      async hgetall(key) {
        return hashes.get(key) ?? {};
      },
      async expire(key, sec) {
        ttls.set(key, sec);
        return 1;
      },
      async pexpire(key, ms) {
        ttls.set(key, Math.ceil(ms / 1000));
        return 1;
      },
      async ttl(key) {
        return ttls.get(key) ?? -2;
      },
      async get(key) {
        return strings.get(key) ?? null;
      },
      async set(key, value, ...args) {
        strings.set(key, String(value));
        const exIdx = args.findIndex((a) => String(a).toUpperCase() === 'EX');
        if (exIdx !== -1 && args[exIdx + 1] != null) {
          ttls.set(key, Number(args[exIdx + 1]));
        }
        return 'OK';
      },
      async del(key) {
        zsets.delete(key);
        hashes.delete(key);
        lists.delete(key);
        strings.delete(key);
        ttls.delete(key);
      },
      multi() {
        const ops = [];
        const self = this;
        const chain = {
          rpush: (...a) => (ops.push(() => self.rpush(...a)), chain),
          ltrim: (...a) => (ops.push(() => self.ltrim(...a)), chain),
          zadd: (...a) => (ops.push(() => self.zadd(...a)), chain),
          zincrby: (...a) => (ops.push(() => self.zincrby(...a)), chain),
          hset: (...a) => (ops.push(() => self.hset(...a)), chain),
          expire: (...a) => (ops.push(() => self.expire(...a)), chain),
          pexpire: (...a) => (ops.push(() => self.pexpire(...a)), chain),
          async exec() {
            const out = [];
            for (const op of ops) out.push([null, await op()]);
            return out;
          },
        };
        return chain;
      },
      async quit() {},
    };
  }

  return makeClient();
}
