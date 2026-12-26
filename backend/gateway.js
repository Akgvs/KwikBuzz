import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Lightweight round-robin HTTP + WebSocket reverse proxy for G1
 * (distributes /api/* and /ws upgrades across 2+ hub instances).
 */
export function createGateway({ targets }) {
  const parsedTargets = targets.map((t) => new URL(t));
  let rr = 0;

  function pickTarget() {
    const target = parsedTargets[rr % parsedTargets.length];
    rr += 1;
    return target;
  }

  const server = http.createServer((req, res) => {
    const target = pickTarget();
    const proxyReq = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: req.url,
        method: req.method,
        headers: {
          ...req.headers,
          host: target.host,
        },
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );

    proxyReq.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
      }
      res.end(JSON.stringify({ error: 'Upstream hub unavailable' }));
    });

    req.pipe(proxyReq);
  });

  server.on('upgrade', (req, clientSocket, head) => {
    const target = pickTarget();
    const upstreamSocket = net.connect(Number(target.port), target.hostname, () => {
      clientSocket.setNoDelay(true);
      upstreamSocket.setNoDelay(true);
      const headerLines = Object.entries(req.headers)
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
        .join('\r\n');
      upstreamSocket.write(
        `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${headerLines}\r\n\r\n`
      );
      if (head?.length) upstreamSocket.write(head);
      upstreamSocket.pipe(clientSocket);
      clientSocket.pipe(upstreamSocket);
    });

    const destroyBoth = () => {
      clientSocket.destroy();
      upstreamSocket.destroy();
    };
    upstreamSocket.on('error', destroyBoth);
    clientSocket.on('error', destroyBoth);
  });

  return server;
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCli) {
  const port = Number(process.env.GATEWAY_PORT ?? 4000);
  const targets = (process.env.HUB_TARGETS ?? 'http://127.0.0.1:4001,http://127.0.0.1:4002')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const server = createGateway({ targets });
  server.listen(port, () => {
    console.log(
      `[gateway] Listening on http://localhost:${port} -> [${targets.join(', ')}]`
    );
  });

  function shutdown(signal) {
    console.log(`[gateway] ${signal} received, closing...`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
