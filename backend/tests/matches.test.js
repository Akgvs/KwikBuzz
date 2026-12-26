import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { loadConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { signToken } from '../middleware/auth.js';
import {
  applyDelivery,
  calculateRunRate,
  ensureDemoMatch,
  formatOvers,
} from '../services/matchEngine.js';
import { createDemoSimulator } from '../services/simulator.js';

function createInMemoryMatchDb() {
  const matches = new Map();
  const balls = [];
  let ballId = 1;

  async function query(sql, params = []) {
    const upper = sql.trim().toUpperCase();

    if (upper === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
    if (upper === 'BEGIN' || upper === 'COMMIT' || upper === 'ROLLBACK') {
      return { rows: [] };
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

    if (upper.startsWith('SELECT * FROM MATCHES WHERE ID = $1') || upper.startsWith('SELECT ID FROM MATCHES WHERE ID = $1')) {
      const row = matches.get(params[0]);
      return { rows: row ? [row] : [] };
    }

    if (upper.startsWith('INSERT INTO BALLS')) {
      const row = {
        id: ballId++,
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

    if (upper.startsWith('UPDATE MATCHES')) {
      const row = matches.get(params[0]);
      Object.assign(row, {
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
      return { rows: [row] };
    }

    if (upper.startsWith('SELECT * FROM BALLS')) {
      const [matchId, since] = params;
      const filtered = balls
        .filter((b) => b.match_id === matchId && b.seq > since)
        .sort((a, b) => a.seq - b.seq);
      return { rows: filtered };
    }

    throw new Error(`Unhandled SQL in test: ${sql}`);
  }

  return {
    matches,
    balls,
    query,
    async connect() {
      return {
        query,
        release() {},
      };
    },
  };
}

test('cricket math: overs format, run rate, wides/no-balls do not advance legal balls, and innings transitions', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(120), '20.0');
  assert.equal(calculateRunRate(0, 0), 0);
  assert.equal(calculateRunRate(18, 12), 9);

  const baseMatch = {
    id: 'demo',
    team_a: 'IND',
    team_b: 'AUS',
    overs_limit: 20,
    current_innings: 1,
    batting_team: 'IND',
    bowling_team: 'AUS',
    runs: 10,
    wickets: 9,
    legal_balls: 5,
    last_seq: 5,
    target_runs: null,
    cycle_number: 1,
  };

  // Wide ball: runs increase, legal_balls stay 5, overCompleted is false
  const wide = applyDelivery(baseMatch, { extraType: 'wide', extras: 1 });
  assert.equal(wide.ballRecord.is_legal, false);
  assert.equal(wide.nextMatchState.runs, 11);
  assert.equal(wide.nextMatchState.legal_balls, 5);
  assert.equal(wide.overCompleted, false);

  // 6th legal ball completes over 1
  const sixth = applyDelivery(baseMatch, { runsOffBat: 4 });
  assert.equal(sixth.ballRecord.is_legal, true);
  assert.equal(sixth.nextMatchState.legal_balls, 6);
  assert.equal(sixth.overCompleted, true);
  assert.equal(sixth.inningsEnded, false);

  // 10th wicket ends innings 1 and starts innings 2 with target = runs + 1
  const allOut = applyDelivery(baseMatch, { isWicket: true, wicketKind: 'bowled' });
  assert.equal(allOut.inningsEnded, true);
  assert.equal(allOut.endedInnings, 1);
  assert.equal(allOut.nextMatchState.current_innings, 2);
  assert.equal(allOut.nextMatchState.batting_team, 'AUS');
  assert.equal(allOut.nextMatchState.bowling_team, 'IND');
  assert.equal(allOut.nextMatchState.target_runs, 11);
  assert.equal(allOut.nextMatchState.runs, 0);
  assert.equal(allOut.nextMatchState.last_seq, 6);

  // Innings 2 chase achieved loops to cycle 2 while keeping seq monotonic
  const innings2Match = {
    ...baseMatch,
    current_innings: 2,
    batting_team: 'AUS',
    bowling_team: 'IND',
    runs: 170,
    wickets: 4,
    legal_balls: 110,
    last_seq: 220,
    target_runs: 172,
    cycle_number: 1,
  };
  const chaseWin = applyDelivery(innings2Match, { runsOffBat: 4 });
  assert.equal(chaseWin.inningsEnded, true);
  assert.equal(chaseWin.matchLoopReset, true);
  assert.equal(chaseWin.nextMatchState.cycle_number, 2);
  assert.equal(chaseWin.nextMatchState.current_innings, 1);
  assert.equal(chaseWin.nextMatchState.last_seq, 221);
});

test('GET /api/matches, GET /balls?since, and admin-only POST /simulate contract', async () => {
  const db = createInMemoryMatchDb();
  await ensureDemoMatch(db);

  const config = loadConfig({
    nodeEnv: 'test',
    jwtSecret: 'phase2-test-jwt-secret-key-123456',
    instanceId: 'hub-p2',
  });

  const emitted = [];
  const app = createApp({
    db,
    redis: null,
    config,
    clerkClient: null,
    onBall: (res) => emitted.push(res.ball.seq),
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const fanToken = signToken(
    { id: 'u1', email: 'fan@test.com', name: 'Fan', role: 'fan' },
    config
  );
  const adminToken = signToken(
    { id: 'u2', email: 'admin@test.com', name: 'Admin', role: 'admin' },
    config
  );

  try {
    // 1. GET /api/matches lists demo match
    const listRes = await fetch(`${baseUrl}/api/matches`);
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.matches.length, 1);
    assert.equal(listData.matches[0].id, 'demo');
    assert.equal(listData.matches[0].overs, '0.0');

    // 2. Simulate requires admin role (401 without auth, 403 for fan)
    const unauthSim = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: 'POST' });
    assert.equal(unauthSim.status, 401);

    const fanSim = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(fanSim.status, 403);

    // 3. Admin simulates custom 4 runs -> seq 1, overs 0.1
    const sim1 = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ runs: 4, batter: 'V. Kohli', bowler: 'M. Starc' }),
    });
    assert.equal(sim1.status, 201);
    const sim1Data = await sim1.json();
    assert.equal(sim1Data.ball.seq, 1);
    assert.equal(sim1Data.match.runs, 4);
    assert.equal(sim1Data.match.overs, '0.1');

    // 4. Admin simulates wide -> seq 2, runs 6, overs stays 0.1
    const sim2 = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ extraType: 'wide', extras: 2 }),
    });
    assert.equal(sim2.status, 201);
    const sim2Data = await sim2.json();
    assert.equal(sim2Data.ball.seq, 2);
    assert.equal(sim2Data.ball.isLegal, false);
    assert.equal(sim2Data.match.runs, 6);
    assert.equal(sim2Data.match.overs, '0.1');

    // 5. Admin simulates scripted ball -> seq 3
    const sim3 = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(sim3.status, 201);
    const sim3Data = await sim3.json();
    assert.equal(sim3Data.ball.seq, 3);

    assert.deepEqual(emitted, [1, 2, 3]);

    // 6. GET /api/matches/demo/balls?since=1 returns seq 2 and 3 in order
    const replayRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=1`);
    assert.equal(replayRes.status, 200);
    const replayData = await replayRes.json();
    assert.deepEqual(
      replayData.balls.map((b) => b.seq),
      [2, 3]
    );

    // 7. Unknown match -> 404
    const missingSim = await fetch(`${baseUrl}/api/matches/unknown/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(missingSim.status, 404);
  } finally {
    await server.close();
  }
});

test('demo simulator tick records scripted Cricsheet delivery and advances seq', async () => {
  const db = createInMemoryMatchDb();
  await ensureDemoMatch(db);
  const config = loadConfig({ nodeEnv: 'test', simulatorIntervalMs: 2000 });

  const delivered = [];
  const simulator = createDemoSimulator({
    db,
    redis: null,
    config,
    onBall: (res) => delivered.push(res.ball),
  });

  const tick1 = await simulator.tick();
  const tick2 = await simulator.tick();

  assert.equal(tick1.ball.seq, 1);
  assert.equal(tick2.ball.seq, 2);
  assert.equal(delivered.length, 2);
});
