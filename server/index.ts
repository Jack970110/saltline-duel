import path from 'node:path';
import fs from 'node:fs';
import {
  SaltlineAuthoritativeServer,
  getLanIPv4Addresses,
} from './authoritative_server.js';

const port = Number(process.env.PORT ?? 3001);
const host = process.env.HOST ?? '0.0.0.0';
const simulatedLatencyMs = Number(process.env.SIMULATED_LATENCY_MS ?? 0);
const serveStatic = process.env.SERVE_STATIC === '1';
const distDir = path.resolve(process.cwd(), 'dist');

const server = new SaltlineAuthoritativeServer({
  simulatedLatencyMs,
  staticDistDir: serveStatic && fs.existsSync(distDir) ? distDir : null,
  clientDevPort: Number(process.env.CLIENT_PORT ?? 5173),
});

await server.start(port, host);

const lanIps = getLanIPv4Addresses();
console.log(
  `[Saltline Duel Server] 权威联机服务已启动: ws://127.0.0.1:${server.port}/ws`
);
if (simulatedLatencyMs > 0) {
  console.log(
    `[Saltline Duel Server] 已开启模拟网络延迟: ${simulatedLatencyMs}ms RTT`
  );
}
if (serveStatic && fs.existsSync(distDir)) {
  console.log(`[Saltline Duel Server] 本机访问: http://localhost:${server.port}`);
  for (const ip of lanIps) {
    console.log(`[Saltline Duel Server] 局域网联机访问: http://${ip}:${server.port}`);
  }
}

const shutdown = async () => {
  server.shutdownGracefully(); // Let clients know before we cut the line
  await new Promise((r) => setTimeout(r, 200));
  await server.stop();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
