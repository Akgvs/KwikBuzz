import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError } from '../middleware/error.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEMO_DATA_PATH = path.resolve(__dirname, '../data/demoMatch.json');

let cachedDemoData = null;

export function loadDemoMatchData() {
  if (!cachedDemoData) {
    cachedDemoData = JSON.parse(fs.readFileSync(DEMO_DATA_PATH, 'utf8'));
  }
  return cachedDemoData;
}

export function formatOvers(legalBalls) {
  const safe = Math.max(0, Number(legalBalls) || 0);
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

export function calculateRunRate(runs, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function isLegalDelivery(extraType) {
  return extraType !== 'wide' && extraType !== 'noball';
}

export function buildFallbackCommentary(ball) {
  const bowler = ball.bowler;
  const batter = ball.batter ?? ball.batter;
  const runsOffBat = ball.runs_off_bat ?? ball.runsOffBat ?? 0;
  const extras = ball.extras ?? 0;
  const extraType = ball.extra_type ?? ball.extraType ?? null;
  const isWicket = ball.is_wicket ?? ball.isWicket ?? false;
  const wicketKind = ball.wicket_kind ?? ball.wicketKind ?? 'out';

  if (isWicket) {
    return `WICKET! ${bowler} removes ${batter} (${wicketKind})!`;
  }
  if (extraType === 'wide') {
    return `Wide called against ${bowler}, ${extras} extra run${extras === 1 ? '' : 's'} added.`;
  }
  if (extraType === 'noball') {
    return `No-ball by ${bowler}! ${runsOffBat} off the bat plus ${extras} extra.`;
  }
  if (runsOffBat === 6) {
    return `SIX! ${batter} launches ${bowler} cleanly over the ropes!`;
  }
  if (runsOffBat === 4) {
    return `FOUR! Crisp boundary by ${batter} off ${bowler}.`;
  }
  if (runsOffBat === 0 && extras === 0) {
    return `Dot ball — tight line from ${bowler} to ${batter}.`;
  }
  const total = runsOffBat + extras;
  return `${batter} picks up ${total} run${total === 1 ? '' : 's'} off ${bowler}.`;
}

export function formatMatch(row) {
  const legalBalls = Number(row.legal_balls ?? 0);
  const runs = Number(row.runs ?? 0);
  const oversLimit = Number(row.overs_limit ?? 20);
  const currentOver = Math.min(oversLimit, Math.floor(legalBalls / 6) + 1);

  return {
    id: row.id,
    title: row.title,
    teamA: row.team_a,
    teamB: row.team_b,
    format: row.format,
    oversLimit,
    status: row.status,
    currentInnings: Number(row.current_innings),
    currentOver,
    completedOvers: Math.floor(legalBalls / 6),
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    runs,
    wickets: Number(row.wickets ?? 0),
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    targetRuns: row.target_runs ?? null,
    lastSeq: Number(row.last_seq ?? 0),
    cycleNumber: Number(row.cycle_number ?? 1),
    updatedAt: row.updated_at,
  };
}

export function formatBall(row) {
  const runsOffBat = Number(row.runs_off_bat ?? 0);
  const extras = Number(row.extras ?? 0);
  const scoreLegalBalls = Number(row.score_legal_balls ?? 0);
  const scoreRuns = Number(row.score_runs ?? 0);

  return {
    seq: Number(row.seq),
    matchId: row.match_id,
    cycleNumber: Number(row.cycle_number ?? 1),
    innings: Number(row.innings),
    over: Number(row.over_number),
    ballInOver: Number(row.ball_in_over),
    batter: row.batter,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    runsOffBat,
    extras,
    extraType: row.extra_type ?? null,
    totalRuns: runsOffBat + extras,
    isLegal: Boolean(row.is_legal),
    isWicket: Boolean(row.is_wicket),
    wicketKind: row.wicket_kind ?? null,
    playerOut: row.player_out ?? null,
    score: {
      runs: scoreRuns,
      wickets: Number(row.score_wickets ?? 0),
      legalBalls: scoreLegalBalls,
      overs: formatOvers(scoreLegalBalls),
      runRate: calculateRunRate(scoreRuns, scoreLegalBalls),
    },
    commentary: row.ai_commentary || buildFallbackCommentary(row),
    createdAt: row.created_at,
  };
}

export function normalizeDeliveryInput(input = {}, matchRow) {
  const validExtras = new Set(['wide', 'noball', 'bye', 'legbye', null]);
  const extraType = input.extraType ?? null;
  if (!validExtras.has(extraType)) {
    throw new AppError(400, 'Invalid extraType (expected wide, noball, bye, legbye, or null)');
  }

  let runsOffBat = Number(input.runsOffBat ?? input.runs ?? 0);
  let extras = Number(input.extras ?? 0);

  if (extraType === 'wide') {
    if (!extras) extras = Math.max(1, runsOffBat || 1);
    runsOffBat = 0;
  } else if (extraType === 'noball' && extras === 0) {
    extras = 1;
  } else if ((extraType === 'bye' || extraType === 'legbye') && extras === 0 && runsOffBat > 0) {
    extras = runsOffBat;
    runsOffBat = 0;
  }

  if (!Number.isInteger(runsOffBat) || runsOffBat < 0 || runsOffBat > 6) {
    throw new AppError(400, 'runsOffBat must be an integer between 0 and 6');
  }
  if (!Number.isInteger(extras) || extras < 0 || extras > 6) {
    throw new AppError(400, 'extras must be an integer between 0 and 6');
  }

  const isWicket = Boolean(input.isWicket);
  const batter = String(input.batter || `${matchRow.batting_team} Batter`).trim();
  const nonStriker = String(input.nonStriker || `${matchRow.batting_team} Partner`).trim();
  const bowler = String(input.bowler || `${matchRow.bowling_team} Bowler`).trim();

  return {
    batter,
    nonStriker,
    bowler,
    runsOffBat,
    extras,
    extraType,
    isWicket,
    wicketKind: isWicket ? String(input.wicketKind || 'caught') : null,
    playerOut: isWicket ? String(input.playerOut || batter) : null,
  };
}

export function applyDelivery(matchRow, rawInput) {
  const delivery = normalizeDeliveryInput(rawInput, matchRow);
  const seq = Number(matchRow.last_seq) + 1;
  const isLegal = isLegalDelivery(delivery.extraType);
  const prevLegalBalls = Number(matchRow.legal_balls);
  const overNumber = Math.floor(prevLegalBalls / 6) + 1;
  const ballInOver = (prevLegalBalls % 6) + 1;

  const newRuns = Number(matchRow.runs) + delivery.runsOffBat + delivery.extras;
  const newWickets = Math.min(10, Number(matchRow.wickets) + (delivery.isWicket ? 1 : 0));
  const newLegalBalls = prevLegalBalls + (isLegal ? 1 : 0);
  const oversLimit = Number(matchRow.overs_limit ?? 20);
  const maxLegalBalls = oversLimit * 6;

  const overCompleted = isLegal && newLegalBalls > 0 && newLegalBalls % 6 === 0;
  const currentInnings = Number(matchRow.current_innings);
  const targetRuns = matchRow.target_runs;

  const chasedTarget =
    currentInnings === 2 && targetRuns != null && newRuns >= Number(targetRuns);
  const inningsEnded = newWickets >= 10 || newLegalBalls >= maxLegalBalls || chasedTarget;

  const ballRecord = {
    match_id: matchRow.id,
    seq,
    cycle_number: Number(matchRow.cycle_number),
    innings: currentInnings,
    over_number: overNumber,
    ball_in_over: ballInOver,
    batter: delivery.batter,
    non_striker: delivery.nonStriker,
    bowler: delivery.bowler,
    runs_off_bat: delivery.runsOffBat,
    extras: delivery.extras,
    extra_type: delivery.extraType,
    is_legal: isLegal,
    is_wicket: delivery.isWicket,
    wicket_kind: delivery.wicketKind,
    player_out: delivery.playerOut,
    score_runs: newRuns,
    score_wickets: newWickets,
    score_legal_balls: newLegalBalls,
  };

  let nextMatchState;
  let matchLoopReset = false;

  if (!inningsEnded) {
    nextMatchState = {
      status: 'live',
      current_innings: currentInnings,
      batting_team: matchRow.batting_team,
      bowling_team: matchRow.bowling_team,
      runs: newRuns,
      wickets: newWickets,
      legal_balls: newLegalBalls,
      last_seq: seq,
      target_runs: targetRuns,
      cycle_number: Number(matchRow.cycle_number),
    };
  } else if (currentInnings === 1) {
    nextMatchState = {
      status: 'live',
      current_innings: 2,
      batting_team: matchRow.bowling_team,
      bowling_team: matchRow.batting_team,
      runs: 0,
      wickets: 0,
      legal_balls: 0,
      last_seq: seq,
      target_runs: newRuns + 1,
      cycle_number: Number(matchRow.cycle_number),
    };
  } else {
    // Innings 2 finished: loop cleanly to a new match cycle while preserving monotonic seq
    matchLoopReset = true;
    nextMatchState = {
      status: 'live',
      current_innings: 1,
      batting_team: matchRow.team_a,
      bowling_team: matchRow.team_b,
      runs: 0,
      wickets: 0,
      legal_balls: 0,
      last_seq: seq,
      target_runs: null,
      cycle_number: Number(matchRow.cycle_number) + 1,
    };
  }

  return {
    ballRecord,
    nextMatchState,
    overNumber,
    overCompleted,
    inningsEnded,
    endedInnings: inningsEnded ? currentInnings : null,
    endedInningsScore: inningsEnded
      ? {
          innings: currentInnings,
          runs: newRuns,
          wickets: newWickets,
          overs: formatOvers(newLegalBalls),
        }
      : null,
    matchLoopReset,
  };
}

export async function ensureDemoMatch(db) {
  const demo = loadDemoMatchData();
  const { rows } = await db.query(
    `INSERT INTO matches (
       id, title, team_a, team_b, format, overs_limit,
       status, current_innings, batting_team, bowling_team
     )
     VALUES ($1, $2, $3, $4, $5, $6, 'live', 1, $3, $4)
     ON CONFLICT (id) DO NOTHING
     RETURNING *`,
    [demo.id, demo.title, demo.teamA, demo.teamB, demo.format, demo.oversLimit]
  );

  if (rows[0]) return rows[0];
  const existing = await db.query('SELECT * FROM matches WHERE id = $1 LIMIT 1', [demo.id]);
  return existing.rows[0];
}

export async function recordDelivery(
  db,
  redis,
  matchId,
  deliveryInput,
  { nextCursorIndex = null } = {}
) {
  const client = typeof db.connect === 'function' ? await db.connect() : db;
  const useTx = typeof db.connect === 'function';

  let result;
  try {
    if (useTx) await client.query('BEGIN');

    const { rows: matchRows } = await client.query(
      'SELECT * FROM matches WHERE id = $1 FOR UPDATE',
      [matchId]
    );
    const matchRow = matchRows[0];
    if (!matchRow) {
      throw new AppError(404, `Match '${matchId}' not found`);
    }

    const applied = applyDelivery(matchRow, deliveryInput);
    const b = applied.ballRecord;
    const m = applied.nextMatchState;

    const { rows: insertedBalls } = await client.query(
      `INSERT INTO balls (
         match_id, seq, cycle_number, innings, over_number, ball_in_over,
         batter, non_striker, bowler, runs_off_bat, extras, extra_type,
         is_legal, is_wicket, wicket_kind, player_out,
         score_runs, score_wickets, score_legal_balls
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       RETURNING *`,
      [
        b.match_id,
        b.seq,
        b.cycle_number,
        b.innings,
        b.over_number,
        b.ball_in_over,
        b.batter,
        b.non_striker,
        b.bowler,
        b.runs_off_bat,
        b.extras,
        b.extra_type,
        b.is_legal,
        b.is_wicket,
        b.wicket_kind,
        b.player_out,
        b.score_runs,
        b.score_wickets,
        b.score_legal_balls,
      ]
    );

    const cursorToSave = applied.matchLoopReset
      ? 0
      : nextCursorIndex !== null
        ? nextCursorIndex
        : Number(matchRow.cursor_index ?? 0);

    const { rows: updatedMatches } = await client.query(
      `UPDATE matches
       SET status = $2,
           current_innings = $3,
           batting_team = $4,
           bowling_team = $5,
           runs = $6,
           wickets = $7,
           legal_balls = $8,
           last_seq = $9,
           target_runs = $10,
           cycle_number = $11,
           cursor_index = $12,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        matchId,
        m.status,
        m.current_innings,
        m.batting_team,
        m.bowling_team,
        m.runs,
        m.wickets,
        m.legal_balls,
        m.last_seq,
        m.target_runs,
        m.cycle_number,
        cursorToSave,
      ]
    );

    if (useTx) await client.query('COMMIT');

    const ball = formatBall(insertedBalls[0]);
    const match = formatMatch(updatedMatches[0]);
    result = {
      ball,
      match,
      overCompleted: applied.overCompleted,
      overNumber: applied.overNumber,
      inningsEnded: applied.inningsEnded,
      endedInnings: applied.endedInnings,
      endedInningsScore: applied.endedInningsScore,
      matchLoopReset: applied.matchLoopReset,
    };
  } catch (err) {
    if (useTx) {
      await client.query('ROLLBACK').catch(() => {});
    }
    throw err;
  } finally {
    if (useTx && typeof client.release === 'function') {
      client.release();
    }
  }

  // Non-fatal hot cache for instant WS reconnect replay
  if (redis && redis.status === 'ready') {
    const cacheKey = `cache:balls:${matchId}`;
    try {
      await redis
        .multi()
        .rpush(cacheKey, JSON.stringify(result.ball))
        .ltrim(cacheKey, -300, -1)
        .expire(cacheKey, 86400)
        .exec();
    } catch {
      // Cache write failure never blocks live delivery
    }
  }

  return result;
}
