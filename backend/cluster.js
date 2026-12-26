import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const children = [];

function launch(name, script, extraEnv = {}) {
  const proc = spawn(process.execPath, [path.join(__dirname, script)], {
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
  });
  proc.on('exit', (code) => {
    if (code !== null && code !== 0) {
      console.error(`[cluster] ${name} exited with code ${code}`);
    }
  });
  children.push(proc);
}

launch('hub-1', 'server.js', { PORT: '4001', INSTANCE_ID: 'hub-1' });
launch('hub-2', 'server.js', { PORT: '4002', INSTANCE_ID: 'hub-2' });
launch('gateway', 'gateway.js', {
  GATEWAY_PORT: process.env.PORT ?? '4000',
  HUB_TARGETS: 'http://127.0.0.1:4001,http://127.0.0.1:4002',
});

function shutdown() {
  for (const c of children) c.kill('SIGTERM');
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
