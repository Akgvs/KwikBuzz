import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config/env.js';

export function createLiveCricketFeed({ config, fetchFn = fetch } = {}) {
  const baseUrl = (config?.cricketDataBaseUrl || 'https://api.cricapi.com/v1').replace(/\/$/, '');
  const apiKey = config?.cricketDataApiKey || '';

  async function callApi(endpoint, params = {}) {
    if (!apiKey) {
      return {
        ok: false,
        configured: false,
        error: 'CRICKETDATA_API_KEY is not set in .env',
      };
    }

    const url = new URL(`${baseUrl}/${endpoint}`);
    url.searchParams.set('apikey', apiKey);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }

    const res = await fetchFn(url.toString());
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || json.status !== 'success') {
      return {
        ok: false,
        configured: true,
        error: json?.reason || json?.status || `CricketData HTTP ${res.status}`,
      };
    }

    return {
      ok: true,
      configured: true,
      data: json.data ?? [],
      info: json.info ?? null,
    };
  }

  async function verifyLiveFeed() {
    const result = await callApi('currentMatches', { offset: 0 });
    if (!result.ok) return result;

    const matches = Array.isArray(result.data) ? result.data : [];
    const liveMatches = matches.filter((m) => m.matchStarted && !m.matchEnded);

    return {
      ok: true,
      configured: true,
      totalMatches: matches.length,
      liveMatchesCount: liveMatches.length,
      quota: result.info
        ? { hitsToday: result.info.hitsToday, hitsLimit: result.info.hitsLimit }
        : null,
      sampleMatches: matches.slice(0, 5).map((m) => ({
        id: m.id,
        name: m.name,
        matchType: m.matchType,
        status: m.status,
        teams: m.teams,
        score: m.score ?? [],
        bbbEnabled: Boolean(m.bbbEnabled),
        matchStarted: Boolean(m.matchStarted),
        matchEnded: Boolean(m.matchEnded),
      })),
    };
  }

  async function fetchMatchInfo(externalMatchId) {
    return callApi('match_info', { id: externalMatchId });
  }

  async function fetchMatchBallByBall(externalMatchId) {
    return callApi('match_bbb', { id: externalMatchId });
  }

  return {
    verifyLiveFeed,
    fetchMatchInfo,
    fetchMatchBallByBall,
  };
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCli) {
  const config = loadConfig();
  const feed = createLiveCricketFeed({ config });
  const result = await feed.verifyLiveFeed();
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
