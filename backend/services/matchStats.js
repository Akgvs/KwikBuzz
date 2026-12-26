import { AppError } from '../middleware/error.js';
import { calculateRunRate, formatBall, formatMatch, formatOvers } from './matchEngine.js';

function summarizeInningsBalls(balls, battingTeam, bowlingTeam) {
  const batters = new Map();
  const bowlers = new Map();
  const fallOfWickets = [];
  const overMap = new Map();

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const b of balls) {
    const total = b.runsOffBat + b.extras;
    runs += total;
    if (b.isLegal) legalBalls += 1;
    if (b.isWicket) wickets += 1;

    // Batting card
    if (!batters.has(b.batter)) {
      batters.set(b.batter, {
        batter: b.batter,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: 'not out',
      });
    }
    if (!batters.has(b.nonStriker)) {
      batters.set(b.nonStriker, {
        batter: b.nonStriker,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: 'not out',
      });
    }

    const bat = batters.get(b.batter);
    bat.runs += b.runsOffBat;
    if (b.extraType !== 'wide') bat.balls += 1;
    if (b.runsOffBat === 4) bat.fours += 1;
    if (b.runsOffBat === 6) bat.sixes += 1;

    if (b.isWicket) {
      const outName = b.playerOut || b.batter;
      const outBat = batters.get(outName) ?? bat;
      outBat.isOut = true;
      outBat.dismissal = `${b.wicketKind || 'out'} b ${b.bowler}`;
      fallOfWickets.push({
        wicket: wickets,
        batter: outName,
        kind: b.wicketKind || 'out',
        score: `${runs}/${wickets}`,
        over: `${b.over - 1}.${b.ballInOver}`,
      });
    }

    // Bowling card
    if (!bowlers.has(b.bowler)) {
      bowlers.set(b.bowler, {
        bowler: b.bowler,
        legalBalls: 0,
        overs: '0.0',
        runs: 0,
        wickets: 0,
        economy: 0,
        dots: 0,
      });
    }
    const bowl = bowlers.get(b.bowler);
    if (b.extraType !== 'bye' && b.extraType !== 'legbye') {
      bowl.runs += total;
    }
    if (b.isLegal) {
      bowl.legalBalls += 1;
      if (total === 0) bowl.dots += 1;
    }
    if (b.isWicket && b.wicketKind !== 'run out') {
      bowl.wickets += 1;
    }

    // Over breakdown
    const ov = overMap.get(b.over) ?? { over: b.over, runs: 0, wickets: 0 };
    ov.runs += total;
    if (b.isWicket) ov.wickets += 1;
    overMap.set(b.over, ov);
  }

  const battingCard = [...batters.values()].map((b) => ({
    ...b,
    strikeRate: b.balls > 0 ? Number(((b.runs * 100) / b.balls).toFixed(1)) : 0,
  }));

  const bowlingCard = [...bowlers.values()].map((bw) => ({
    ...bw,
    overs: formatOvers(bw.legalBalls),
    economy: bw.legalBalls > 0 ? Number(((bw.runs * 6) / bw.legalBalls).toFixed(2)) : 0,
  }));

  const topScorer = [...battingCard].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] ?? null;
  const topWicketTaker =
    [...bowlingCard].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] ?? null;

  return {
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    battingCard,
    bowlingCard,
    fallOfWickets,
    overTotals: [...overMap.values()].sort((a, b) => a.over - b.over),
    topScorer,
    topWicketTaker,
  };
}

export async function buildVerifiedMatchStats(
  db,
  matchId,
  { innings: targetInnings = null, cycleNumber = null } = {}
) {
  const { rows: matchRows } = await db.query(
    'SELECT * FROM matches WHERE id = $1 LIMIT 1',
    [matchId]
  );
  if (!matchRows[0]) {
    throw new AppError(404, `Match '${matchId}' not found`);
  }

  const match = formatMatch(matchRows[0]);
  const targetCycle = cycleNumber ?? match.cycleNumber;
  const { rows: ballRows } = await db.query(
    `SELECT * FROM balls
     WHERE match_id = $1 AND cycle_number = $2
     ORDER BY seq ASC`,
    [matchId, targetCycle]
  );

  const balls = ballRows.map(formatBall);
  const inn1Balls = balls.filter((b) => b.innings === 1);
  const inn2Balls = balls.filter((b) => b.innings === 2);

  const inningsData = {};
  if (inn1Balls.length > 0 && (!targetInnings || targetInnings === 1)) {
    inningsData[1] = summarizeInningsBalls(inn1Balls, match.teamA, match.teamB);
  }
  if (inn2Balls.length > 0 && (!targetInnings || targetInnings === 2)) {
    inningsData[2] = summarizeInningsBalls(inn2Balls, match.teamB, match.teamA);
  }

  const allBatters = Object.values(inningsData).flatMap((i) => i.battingCard);
  const allBowlers = Object.values(inningsData).flatMap((i) => i.bowlingCard);

  const overallTopScorer =
    [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] ?? null;
  const overallTopWicketTaker =
    [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] ?? null;

  return {
    match: {
      id: match.id,
      title: match.title,
      teamA: match.teamA,
      teamB: match.teamB,
      status: match.status,
      currentInnings: match.currentInnings,
      battingTeam: match.battingTeam,
      bowlingTeam: match.bowlingTeam,
      runs: match.runs,
      wickets: match.wickets,
      overs: match.overs,
      runRate: match.runRate,
      targetRuns: match.targetRuns,
      totalBallsRecorded: balls.length,
    },
    innings: inningsData,
    overallTopScorer,
    overallTopWicketTaker,
    recentBalls: balls.slice(-6).map((b) => ({
      seq: b.seq,
      innings: b.innings,
      over: b.over,
      ballInOver: b.ballInOver,
      batter: b.batter,
      bowler: b.bowler,
      totalRuns: b.totalRuns,
      extraType: b.extraType,
      isWicket: b.isWicket,
    })),
  };
}
