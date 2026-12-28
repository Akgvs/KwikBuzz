import process from 'node:process';

const DEFAULT_URL = 'https://kwikbuzz.onrender.com/api/ping';
const DEFAULT_INTERVAL_MINUTES = 10;
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 10_000;

const targetUrl = (process.env.KEEP_ALIVE_URL || DEFAULT_URL).trim();
const intervalMinutes = Number(
  process.env.KEEP_ALIVE_INTERVAL_MINUTES || DEFAULT_INTERVAL_MINUTES
);
const intervalMs =
  Number.isFinite(intervalMinutes) && intervalMinutes > 0
    ? Math.round(intervalMinutes * 60_000)
    : DEFAULT_INTERVAL_MINUTES * 60_000;
const runOnce = process.argv.includes('--once');

if (!/^https?:\/\//i.test(targetUrl)) {
  console.error(`[keep-alive] Invalid KEEP_ALIVE_URL: ${targetUrl}`);
  process.exit(1);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pingOnce() {
  for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt += 1) {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const res = await fetch(targetUrl, {
        method: 'GET',
        headers: { 'User-Agent': 'krikbuzz-keep-alive/1.0' },
        signal: controller.signal,
      });
      const elapsedMs = Date.now() - started;

      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }

      const body = await res.text().catch(() => '');
      console.log(
        `[keep-alive] ${new Date().toISOString()} OK ${res.status} (${elapsedMs}ms) ${body.slice(0, 120)}`
      );
      return true;
    } catch (err) {
      const elapsedMs = Date.now() - started;
      const label = attempt <= MAX_RETRIES ? `retrying in ${RETRY_DELAY_MS / 1000}s` : 'giving up';
      console.error(
        `[keep-alive] ${new Date().toISOString()} attempt ${attempt}/${MAX_RETRIES + 1} failed (${elapsedMs}ms): ${err.message} — ${label}`
      );
      if (attempt <= MAX_RETRIES) {
        await sleep(RETRY_DELAY_MS);
      }
    } finally {
      clearTimeout(timer);
    }
  }
  return false;
}

if (runOnce) {
  const ok = await pingOnce();
  process.exitCode = ok ? 0 : 1;
} else {
  console.log(
    `[keep-alive] Pinging ${targetUrl} every ${intervalMs / 60_000} minute(s). Press Ctrl+C to stop.`
  );
  await pingOnce();

  const timer = setInterval(() => {
    pingOnce().catch((err) => {
      console.error('[keep-alive] unexpected error:', err.message);
    });
  }, intervalMs);

  const shutdown = (signal) => {
    console.log(`[keep-alive] ${signal} received, stopping.`);
    clearInterval(timer);
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
