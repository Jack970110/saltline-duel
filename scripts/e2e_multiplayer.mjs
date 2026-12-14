import assert from 'node:assert/strict';
import WebSocket from 'ws';
import path from 'node:path';
import { SaltlineAuthoritativeServer } from '../dist-server/server/authoritative_server.js';
import { PROTOCOL_VERSION } from '../dist-server/shared/protocol.js';

class E2EClient {
  constructor(name) {
    this.name = name;
    this.messages = [];
    this.waiters = [];
  }

  async connect(url) {
    this.ws = new WebSocket(url);
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      this.messages.push(msg);
      for (let i = this.waiters.length - 1; i >= 0; i--) {
        const w = this.waiters[i];
        if (w.pred(msg)) {
          clearTimeout(w.timer);
          this.waiters.splice(i, 1);
          w.resolve(msg);
        }
      }
    });
    await new Promise((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
  }

  send(msg) {
    this.ws.send(JSON.stringify(msg));
  }

  waitNext(pred, timeoutMs = 6000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`[${this.name}] Timeout waiting for message`)),
        timeoutMs
      );
      this.waiters.push({ pred, resolve, reject, timer });
    });
  }

  close() {
    this.ws?.close();
  }
}

async function run() {
  const distDir = path.resolve(process.cwd(), 'dist');
  const server = new SaltlineAuthoritativeServer({
    simulatedLatencyMs: 100, // Realistic 100ms internet RTT
    staticDistDir: distDir,
    rules: {
      duelRoundsToWin: 2,
      countdownSec: 0.4,
      roundRecapSec: 0.4,
    },
  });

  const port = await server.start(0, '127.0.0.1');
  const baseHttp = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  try {
    // 1. Verify HTTP static build, /health, and /api/network-info
    const health = await (await fetch(`${baseHttp}/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.simulatedLatencyMs, 100);

    const netInfo = await (await fetch(`${baseHttp}/api/network-info`)).json();
    assert.ok(Array.isArray(netInfo.lanAddresses));

    const html = await (await fetch(`${baseHttp}/`)).text();
    assert.ok(html.includes('盐线对决'));

    // 2. Connect two completely independent clients over 100ms RTT
    const a = new E2EClient('Alpha');
    const b = new E2EClient('Bravo');
    await Promise.all([a.connect(wsUrl), b.connect(wsUrl)]);

    // Verify Ping RTT reflects ~100ms simulated latency
    const pingStart = Date.now();
    const pongP = a.waitNext((m) => m.type === 'pong');
    a.send({ type: 'ping', clientTime: pingStart });
    await pongP;
    const measuredRtt = Date.now() - pingStart;
    assert.ok(measuredRtt >= 80, `Expected >=80ms RTT, got ${measuredRtt}ms`);

    // 3. Create & Join room
    const wAP = a.waitNext((m) => m.type === 'welcome');
    a.send({
      type: 'create_room',
      protocol: PROTOCOL_VERSION,
      nickname: '海狼',
      mode: 'duel',
    });
    const wA = await wAP;

    const wBP = b.waitNext((m) => m.type === 'welcome');
    b.send({
      type: 'join_room',
      protocol: PROTOCOL_VERSION,
      roomCode: wA.roomCode,
      nickname: '灯塔',
    });
    const wB = await wBP;

    // 4. Quick chat sync
    const chatSeen = b.waitNext((m) => m.type === 'quick_chat_broadcast');
    a.send({ type: 'quick_chat', phraseId: 'mid' });
    const chatMsg = await chatSeen;
    assert.equal(chatMsg.text, '中路信标见！');

    // 5. Ready -> countdown -> round 1 active
    const r1Active = a.waitNext(
      (m) => m.type === 'room_state' && m.room.phase === 'round_active' && m.room.roundNumber === 1
    );
    a.send({ type: 'set_ready', ready: true });
    b.send({ type: 'set_ready', ready: true });
    await r1Active;

    // Walk both players to close range on east flank (x=5.5, z=-1.5 vs z=+1.5) and test shotgun close-range kill
    let seqA = 1;
    let seqB = 1;
    for (let i = 1; i <= 14; i++) {
      const t = i / 14;
      a.send({
        type: 'pose',
        seq: seqA++,
        clientTime: Date.now(),
        x: t * 5.5,
        y: 0,
        z: -19.2 + t * 17.7,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: Math.PI,
        pitch: 0,
        crouching: false,
        weapon: 'shotgun',
        moving: true,
        oneWayMs: 50,
      });
      b.send({
        type: 'pose',
        seq: seqB++,
        clientTime: Date.now(),
        x: t * 5.5,
        y: 0,
        z: 19.2 - t * 17.7,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: 0,
        pitch: 0,
        crouching: false,
        weapon: 'rifle',
        moving: true,
        oneWayMs: 50,
      });
      await new Promise((r) => setTimeout(r, 18));
    }
    await new Promise((r) => setTimeout(r, 150));

    // Round 1: Alpha eliminates Bravo with close-range SG-8 Shotgun
    const r1Kill = b.waitNext((m) => m.type === 'kill_event');
    const r2Active = a.waitNext(
      (m) => m.type === 'room_state' && m.room.phase === 'round_active' && m.room.roundNumber === 2
    );
    a.send({ type: 'switch_weapon', weapon: 'shotgun' });
    for (let s = 0; s < 3; s++) {
      a.send({
        type: 'fire',
        shotId: `sg_${s}`,
        seq: seqA,
        clientTime: Date.now(),
        weapon: 'shotgun',
        origin: { x: 5.5, y: 1.62, z: -1.5 },
        dir: { x: 0, y: -0.05, z: 1 },
      });
      await new Promise((r) => setTimeout(r, 780));
      if (b.messages.some((m) => m.type === 'kill_event')) break;
    }
    const k1 = await r1Kill;
    assert.equal(k1.weapon, 'shotgun');
    assert.equal(k1.killerId, wA.playerId);

    // Wait for automatic round 2 transition (spawn sides swapped!)
    await r2Active;

    // Walk both players to mid again in Round 2 (note: Alpha spawned South z=+19.2, Bravo spawned North z=-19.2)
    for (let i = 1; i <= 14; i++) {
      const t = i / 14;
      a.send({
        type: 'pose',
        seq: seqA++,
        clientTime: Date.now(),
        x: t * 5.5,
        y: 0,
        z: 19.2 - t * 17.7, // ends at +1.5
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: 0,
        pitch: 0,
        crouching: false,
        weapon: 'rifle',
        moving: true,
        oneWayMs: 50,
      });
      b.send({
        type: 'pose',
        seq: seqB++,
        clientTime: Date.now(),
        x: t * 5.5,
        y: 0,
        z: -19.2 + t * 17.7, // ends at -1.5
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: Math.PI,
        pitch: 0,
        crouching: false,
        weapon: 'rifle',
        moving: true,
        oneWayMs: 50,
      });
      await new Promise((r) => setTimeout(r, 18));
    }
    await new Promise((r) => setTimeout(r, 150));

    // Round 2: Alpha wins match (2-0) with rifle
    const matchEndP = b.waitNext(
      (m) => m.type === 'room_state' && m.room.phase === 'match_end'
    );
    for (let s = 0; s < 6; s++) {
      a.send({
        type: 'fire',
        shotId: `rf2_${s}`,
        seq: seqA,
        clientTime: Date.now(),
        weapon: 'rifle',
        origin: { x: 5.5, y: 1.62, z: 1.5 },
        dir: { x: 0, y: 0, z: -1 },
      });
      await new Promise((r) => setTimeout(r, 140));
    }
    const endRoom = await matchEndP;
    assert.equal(endRoom.room.matchWinnerId, wA.playerId);

    // 6. Both vote rematch -> seamlessly starts fresh match (round 1, scores reset to 0)
    const freshMatch = a.waitNext(
      (m) =>
        m.type === 'room_state' &&
        m.room.phase === 'round_active' &&
        m.room.roundNumber === 1 &&
        m.room.players.every((p) => p.roundWins === 0 && p.kills === 0)
    );
    a.send({ type: 'vote_rematch', vote: true });
    b.send({ type: 'vote_rematch', vote: true });
    await freshMatch;

    console.log(
      `[E2E PASS] 100ms 模拟延迟双端全流程验收通过（实测 RTT: ${measuredRtt}ms，房间码: ${wA.roomCode}）`
    );

    a.close();
    b.close();
  } finally {
    await server.stop();
  }
}

run().catch((err) => {
  console.error('[E2E FAIL]', err);
  process.exit(1);
});
