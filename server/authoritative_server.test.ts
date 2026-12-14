import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { SaltlineAuthoritativeServer } from './authoritative_server.js';
import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type ServerMessage,
} from '../shared/protocol.js';

class TestClient {
  public ws!: WebSocket;
  public messages: ServerMessage[] = [];
  private waiters: Array<{
    pred: (m: ServerMessage) => boolean;
    resolve: (m: ServerMessage) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  async connect(url: string): Promise<void> {
    this.ws = new WebSocket(url);
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8')) as ServerMessage;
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
    await new Promise<void>((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
  }

  send(msg: ClientMessage): void {
    this.ws.send(JSON.stringify(msg));
  }

  waitFor<T extends ServerMessage>(
    pred: (m: ServerMessage) => m is T,
    timeoutMs?: number
  ): Promise<T>;
  waitFor(
    pred: (m: ServerMessage) => boolean,
    timeoutMs?: number
  ): Promise<ServerMessage>;
  waitFor(
    pred: (m: ServerMessage) => boolean,
    timeoutMs = 5000
  ): Promise<ServerMessage> {
    const existing = this.messages.find(pred);
    if (existing) {
      // Return only newly matching or existing? Pop-free cursor: check future messages first if caller wants fresh
      return Promise.resolve(existing);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timeout waiting for message after ${timeoutMs}ms`));
      }, timeoutMs);
      this.waiters.push({ pred, resolve, reject, timer });
    });
  }

  waitForNext(
    pred: (m: ServerMessage) => boolean,
    timeoutMs = 5000
  ): Promise<ServerMessage> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timeout waiting for next message after ${timeoutMs}ms`));
      }, timeoutMs);
      this.waiters.push({ pred, resolve, reject, timer });
    });
  }

  close(): void {
    this.ws.close();
  }
}

describe('Saltline Authoritative Multiplayer Server', () => {
  let server: SaltlineAuthoritativeServer;
  let wsUrl: string;

  before(async () => {
    server = new SaltlineAuthoritativeServer({
      rules: {
        duelRoundsToWin: 1,
        countdownSec: 0.25,
        roundRecapSec: 0.25,
        reconnectGraceSec: 5,
      },
    });
    const port = await server.start(0, '127.0.0.1');
    wsUrl = `ws://127.0.0.1:${port}/ws`;
  });

  after(async () => {
    await server.stop();
  });

  it('completes full lifecycle: create, join, ready, pose relay, wall block, authoritative kill, match end, rematch & reconnect', async () => {
    const p1 = new TestClient();
    const p2 = new TestClient();
    await p1.connect(wsUrl);
    await p2.connect(wsUrl);

    // 1. P1 creates room
    p1.send({
      type: 'create_room',
      protocol: PROTOCOL_VERSION,
      nickname: '海狼',
      mode: 'duel',
    });
    const w1 = (await p1.waitForNext((m) => m.type === 'welcome')) as Extract<
      ServerMessage,
      { type: 'welcome' }
    >;
    assert.equal(w1.seatIndex, 0);
    assert.equal(w1.roomCode.length, 6);

    // 2. P2 joins room
    p2.send({
      type: 'join_room',
      protocol: PROTOCOL_VERSION,
      roomCode: w1.roomCode,
      nickname: '灯塔',
    });
    const w2 = (await p2.waitForNext((m) => m.type === 'welcome')) as Extract<
      ServerMessage,
      { type: 'welcome' }
    >;
    assert.equal(w2.seatIndex, 1);
    assert.equal(w2.room.players.length, 2);

    // 3. Both ready -> countdown -> round_active
    p1.send({ type: 'set_ready', ready: true });
    const activePromise = p1.waitForNext(
      (m) => m.type === 'room_state' && m.room.phase === 'round_active',
      4000
    );
    p2.send({ type: 'set_ready', ready: true });
    await activePromise;

    // 4. Move both players into clear line of sight in mid lane (y=0.26 pad)
    // First test wall occlusion: from north spawn (0, 0, -19.2) shooting straight +Z is blocked by spawn_shield_north container!
    const blockedFirePromise = p1.waitForNext(
      (m) => m.type === 'fire_broadcast' && m.shotId === 'blocked_shot'
    );
    p1.send({
      type: 'fire',
      shotId: 'blocked_shot',
      seq: 1,
      clientTime: Date.now(),
      weapon: 'rifle',
      origin: { x: 0, y: 1.62, z: -19.2 },
      dir: { x: 0, y: 0, z: 1 },
    });
    const blockedFire = (await blockedFirePromise) as Extract<
      ServerMessage,
      { type: 'fire_broadcast' }
    >;
    assert.equal(blockedFire.tracers[0].hitKind, 'wall');

    // Now step both players cleanly to clear corridor (x = -5.0, z = -12 -> z = 0)
    // Walk P1 and P2 incrementally out of spawn bay to clear sightline x = 5.5, z = ±5.7
    let seq1 = 1;
    let seq2 = 1;
    for (let step = 1; step <= 10; step++) {
      const t = step / 10;
      const x = t * 5.5;
      const z1 = -19.2 + t * 13.5; // ends at (5.5, 0, -5.7)
      const z2 = 19.2 - t * 13.5; // ends at (5.5, 0, +5.7)
      p1.send({
        type: 'pose',
        seq: seq1++,
        clientTime: Date.now(),
        x,
        y: 0,
        z: z1,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: Math.PI,
        pitch: 0,
        crouching: false,
        weapon: 'rifle',
        moving: true,
        oneWayMs: 10,
      });
      p2.send({
        type: 'pose',
        seq: seq2++,
        clientTime: Date.now(),
        x,
        y: 0,
        z: z2,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: 0,
        pitch: 0,
        crouching: false,
        weapon: 'rifle',
        moving: true,
        oneWayMs: 10,
      });
      await new Promise((r) => setTimeout(r, 15));
    }

    // Verify P2 receives P1's pose relay
    const poseSeen = p2.messages.some(
      (m) => m.type === 'player_pose' && m.playerId === w1.playerId
    );
    assert.equal(poseSeen, true);

    // 5. P1 lands authoritative headshots on P2 until elimination -> match_end (1 round to win)
    const killPromise = p1.waitForNext((m) => m.type === 'kill_event', 4000);
    const matchEndPromise = p2.waitForNext(
      (m) => m.type === 'room_state' && m.room.phase === 'match_end',
      4000
    );

    for (let s = 0; s < 5; s++) {
      await new Promise((r) => setTimeout(r, 125));
      p1.send({
        type: 'fire',
        shotId: `hs_${s}`,
        seq: 10 + s,
        clientTime: Date.now(),
        weapon: 'rifle',
        origin: { x: 5.5, y: 1.62, z: -5.7 },
        dir: { x: 0, y: 0, z: 1 },
      });
    }

    const killEvt = (await killPromise) as Extract<
      ServerMessage,
      { type: 'kill_event' }
    >;
    assert.equal(killEvt.killerId, w1.playerId);
    assert.equal(killEvt.victimId, w2.playerId);

    const endState = (await matchEndPromise) as Extract<
      ServerMessage,
      { type: 'room_state' }
    >;
    assert.equal(endState.room.matchWinnerId, w1.playerId);

    // 6. Both vote rematch -> seamlessly restarts into countdown / round_active
    const rematchActive = p1.waitForNext(
      (m) => m.type === 'room_state' && m.room.phase === 'round_active',
      4000
    );
    p1.send({ type: 'vote_rematch', vote: true });
    p2.send({ type: 'vote_rematch', vote: true });
    await rematchActive;

    // 7. Disconnect & reconnect P2 with resumeToken -> preserves seatIndex 1 & playerId
    p2.close();
    await new Promise((r) => setTimeout(r, 80));
    const p2Reconnected = new TestClient();
    await p2Reconnected.connect(wsUrl);
    p2Reconnected.send({
      type: 'join_room',
      protocol: PROTOCOL_VERSION,
      roomCode: w1.roomCode,
      nickname: '灯塔',
      resumeToken: w2.resumeToken,
    });
    const w2Resumed = (await p2Reconnected.waitForNext(
      (m) => m.type === 'welcome'
    )) as Extract<ServerMessage, { type: 'welcome' }>;
    assert.equal(w2Resumed.playerId, w2.playerId);
    assert.equal(w2Resumed.seatIndex, 1);

    p1.close();
    p2Reconnected.close();
  });
});
