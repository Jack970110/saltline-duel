import { spawn } from 'node:child_process';

const port = process.env.PORT || '3001';
const proc = spawn('node', ['dist-server/server/index.js'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    PORT: port,
    SERVE_STATIC: '1',
  },
});

const shutdown = () => {
  proc.kill('SIGTERM');
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
proc.on('exit', (c) => process.exit(c ?? 0));
