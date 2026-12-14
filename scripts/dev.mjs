import { spawn } from 'node:child_process';
import os from 'node:os';

function getLanIps() {
  const res = [];
  for (const list of Object.values(os.networkInterfaces())) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) res.push(info.address);
    }
  }
  return res;
}

const serverPort = process.env.PORT || '3001';
const clientPort = process.env.CLIENT_PORT || '5173';
const simLatency = process.env.SIMULATED_LATENCY_MS || '0';

// Build server TypeScript first
const build = spawn('pnpm', ['run', 'build:server'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

build.on('exit', (code) => {
  if (code !== 0) {
    process.exit(code ?? 1);
  }

  console.log('\n================================================');
  console.log('  盐线对决（Saltline Duel）本地联机开发服务');
  console.log('================================================');
  console.log(`  本机访问:     http://localhost:${clientPort}`);
  for (const ip of getLanIps()) {
    console.log(`  局域网联机:   http://${ip}:${clientPort}`);
  }
  console.log(`  权威后端健康: http://127.0.0.1:${serverPort}/health`);
  if (Number(simLatency) > 0) {
    console.log(`  模拟网络延迟: ${simLatency}ms RTT`);
  }
  console.log('================================================\n');

  const serverProc = spawn('node', ['dist-server/server/index.js'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      PORT: serverPort,
      CLIENT_PORT: clientPort,
      SIMULATED_LATENCY_MS: simLatency,
    },
  });

  const clientProc = spawn(
    'pnpm',
    ['exec', 'vite', '--host', '0.0.0.0', '--port', clientPort, '--strictPort'],
    {
      stdio: 'inherit',
      shell: process.platform === 'win32',
    }
  );

  const shutdown = () => {
    serverProc.kill('SIGTERM');
    clientProc.kill('SIGTERM');
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  serverProc.on('exit', (c) => {
    clientProc.kill('SIGTERM');
    process.exit(c ?? 0);
  });
  clientProc.on('exit', (c) => {
    serverProc.kill('SIGTERM');
    process.exit(c ?? 0);
  });
});
