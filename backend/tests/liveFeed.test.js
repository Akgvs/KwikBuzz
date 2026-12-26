import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { loadConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { createLiveCricketFeed } from '../services/liveCricketFeed.js';
import { createFullMockDb } from './helpers.js';

test('liveCricketFeed reports unconfigured when CRICKETDATA_API_KEY is empty', async () => {
  const config = loadConfig({ nodeEnv: 'test', cricketDataApiKey: '' });
  const feed = createLiveCricketFeed({ config });
  const res = await feed.verifyLiveFeed();
  assert.equal(res.ok, false);
  assert.equal(res.configured, false);
  assert.match(res.error, /CRICKETDATA_API_KEY/);
});

test('GET /api/matches/live-feed/status verifies CricketData API response and quota', async () => {
  const db = createFullMockDb();
  const config = loadConfig({
    nodeEnv: 'test',
    cricketDataApiKey: 'test-cricket-key',
    jwtSecret: 'live-feed-test-secret-key-123456',
  });

  const fakeFetch = async (url) => {
    assert.ok(url.includes('currentMatches'));
    assert.ok(url.includes('apikey=test-cricket-key'));
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          status: 'success',
          info: { hitsToday: 2, hitsLimit: 100 },
          data: [
            {
              id: 'm-123',
              name: 'India vs England, 1st T20I',
              matchType: 't20',
              status: 'India need 24 runs in 12 balls',
              teams: ['India', 'England'],
              score: [{ r: 162, w: 4, o: 18, inning: 'India Inning 2' }],
              bbbEnabled: true,
              matchStarted: true,
              matchEnded: false,
            },
          ],
        };
      },
    };
  };

  const app = createApp({ db, redis: null, config, clerkClient: null, liveFeedFetch: fakeFetch });
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const res = await fetch(`${baseUrl}/api/matches/live-feed/status`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.configured, true);
    assert.equal(body.liveMatchesCount, 1);
    assert.equal(body.quota.hitsLimit, 100);
    assert.equal(body.sampleMatches[0].name, 'India vs England, 1st T20I');
  } finally {
    await new Promise((r) => server.close(r));
  }
});
