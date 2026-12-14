import http from 'node:http';
import os from 'node:os';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  BEACON_ZONE,
  PLAYER_PHYSICS,
  SPAWN_POINTS,
  isPoseWithinArena,
  raycastMap,
  raycastPlayerHitbox,
} from '../shared/map.js';
import {
  DEFAULT_RULES,
  PROTOCOL_VERSION,
  QUICK_CHAT_PRESETS,
  SEAT_COLORS,
  SEAT_COLOR_NAMES,
  type BeaconSnapshot,
  type ClientMessage,
  type GameMode,
  type MatchRules,
  type PlayerPublicState,
  type RoomPhase,
  type RoomSnapshot,
  type ServerMessage,
  type TracerSnapshot,
} from '../shared/protocol.js';
import {
  WEAPONS,
  computeWeaponDamage,
  generatePelletDirections,
  hashString,
  normalizeVec3,
  type Vec3,
  type WeaponId,
} from '../shared/weapons.js';

interface PoseSample {
  time: number;
  pos: Vec3;
  crouching: boolean;
}

interface InternalPlayer {
  id: string;
  seatIndex: number;
  nickname: string;
  color: string;
  colorName: string;
  resumeToken: string;
  socket: WebSocket | null;
  connected: boolean;
  disconnectedAt: number | null;
  ready: boolean;
  alive: boolean;
  hp: number;
  shield: number;
  weapon: WeaponId;
  ammo: Record<WeaponId, number>;
  reloadingUntil: number;
  reloadingWeapon: WeaponId | null;
  lastFireAt: number;
  lastPoseSeq: number;
  lastPoseAt: number;
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  pitch: number;
  crouching: boolean;
  moving: boolean;
  oneWayMs: number;
  pingMs: number;
  kills: number;
  deaths: number;
  roundWins: number;
  headshots: number;
  shotsFired: number;
  shotsHit: number;
  beaconsCaptured: number;
  rematchVoted: boolean;
  respawnAt: number | null;
  poseHistory: PoseSample[];
  msgWindowStart: number;
  msgWindowCount: number;
  poseViolations: number;
  poseViolationWindowStart: number;
  fireViolations: number;
  fireViolationWindowStart: number;
}

interface InternalRoom {
  roomCode: string;
  mode: GameMode;
  phase: RoomPhase;
  hostId: string;
  roundNumber: number;
  phaseStartedAt: number;
  phaseEndsAt: number | null;
  lastRoundWinnerId: string | null;
  lastRoundReason: string | null;
  matchWinnerId: string | null;
  beacon: BeaconSnapshot;
  players: Map<string, InternalPlayer>;
  createdAt: number;
  lastBroadcastAt: number;
}

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_MESSAGE_BYTES = 4096;
const MAX_POSE_HISTORY_MS = 450;
const MAX_LAG_COMP_MS = 150;

// ---- Anti-abuse limits ----
const MAX_ROOMS = Number(process.env.MAX_ROOMS ?? 64);
const VIOLATION_WINDOW_MS = 10_000;
const MAX_POSE_VIOLATIONS = 8; // teleport snaps within the window → kick
const MAX_FIRE_VIOLATIONS = 20; // over-rate fire attempts within the window → kick
const MAX_GLOBAL_BOTS = Number(process.env.MAX_GLOBAL_BOTS ?? 16);
const MAX_BOT_SPAWNS_PER_ROOM_WINDOW = 5;
const BOT_SPAWN_WINDOW_MS = 60_000;

export interface ServerOptions {
  port?: number;
  host?: string;
  rules?: Partial<MatchRules>;
  simulatedLatencyMs?: number;
  staticDistDir?: string | null;
  clientDevPort?: number;
}

export function getLanIPv4Addresses(): string[] {
  const ifaces = os.networkInterfaces();
  const ips: string[] = [];
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export class SaltlineAuthoritativeServer {
  private readonly rules: MatchRules;
  private readonly rooms = new Map<string, InternalRoom>();
  private readonly socketMeta = new Map<
    WebSocket,
    { roomCode: string; playerId: string }
  >();
  private readonly httpServer: http.Server;
  private readonly wss: WebSocketServer;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private readonly startedAt = Date.now();
  private simulatedLatencyMs: number;
  private readonly staticDistDir: string | null;
  private readonly clientDevPort: number;
  private actualPort = 0;
  private readonly spawnedBots = new Set<ChildProcess>();
  private readonly botSpawnWindows = new Map<
    string,
    { start: number; count: number }
  >();

  constructor(options: ServerOptions = {}) {
    this.rules = { ...DEFAULT_RULES, ...(options.rules ?? {}) };
    this.simulatedLatencyMs = Math.max(0, options.simulatedLatencyMs ?? 0);
    this.staticDistDir = options.staticDistDir ?? null;
    this.clientDevPort = options.clientDevPort ?? 5173;

    this.httpServer = http.createServer((req, res) => this.handleHttp(req, res));
    this.wss = new WebSocketServer({
      server: this.httpServer,
      path: '/ws',
      maxPayload: MAX_MESSAGE_BYTES,
    });

    this.wss.on('connection', (ws) => this.handleConnection(ws));
  }

  public get port(): number {
    return this.actualPort;
  }

  public setSimulatedLatencyMs(ms: number): void {
    this.simulatedLatencyMs = Math.max(0, ms);
  }

  public async start(port = 3001, host = '0.0.0.0'): Promise<number> {
    await new Promise<void>((resolve, reject) => {
      this.httpServer.once('error', reject);
      this.httpServer.listen(port, host, () => {
        this.httpServer.off('error', reject);
        resolve();
      });
    });
    const addr = this.httpServer.address();
    this.actualPort = typeof addr === 'object' && addr ? addr.port : port;
    this.tickTimer = setInterval(() => this.tick(), 50); // 20Hz referee tick
    return this.actualPort;
  }

  public async stop(): Promise<void> {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    for (const bot of this.spawnedBots) {
      bot.kill();
    }
    this.spawnedBots.clear();
    for (const ws of this.wss.clients) {
      ws.terminate();
    }
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
    this.httpServer.closeAllConnections?.();
    await new Promise<void>((resolve) => this.httpServer.close(() => resolve()));
    this.rooms.clear();
    this.socketMeta.clear();
  }

  private handleHttp(req: http.IncomingMessage, res: http.ServerResponse): void {
    const urlPath = (req.url ?? '/').split('?')[0];

    res.setHeader('Access-Control-Allow-Origin', '*');

    if (urlPath === '/health') {
      const payload = {
        ok: true,
        protocol: PROTOCOL_VERSION,
        rooms: this.rooms.size,
        clients: this.wss.clients.size,
        simulatedLatencyMs: this.simulatedLatencyMs,
        uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
      };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
      return;
    }

    if (urlPath === '/api/network-info') {
      const payload = {
        lanAddresses: getLanIPv4Addresses(),
        wsPort: this.actualPort,
        clientPort: this.staticDistDir ? this.actualPort : this.clientDevPort,
        simulatedLatencyMs: this.simulatedLatencyMs,
      };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
      return;
    }

    if (urlPath === '/api/spawn-bot' && req.method === 'POST') {
      // Rate limit: per-room window + global bot cap (protects CPU from abuse)
      if (this.spawnedBots.size >= MAX_GLOBAL_BOTS) {
        res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: '服务器陪练数量已达上限，请稍后再试' }));
        return;
      }
      const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
      const code = (parsed.searchParams.get('room') ?? '').trim().toUpperCase();
      const diffRaw = (parsed.searchParams.get('difficulty') ?? 'normal').toLowerCase();
      const difficulty =
        diffRaw === 'easy' || diffRaw === 'hard' ? diffRaw : 'normal';
      const room = this.rooms.get(code);
      if (!room) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: '房间不存在' }));
        return;
      }
      const win = this.botSpawnWindows.get(code);
      const nowMs = Date.now();
      if (!win || nowMs - win.start >= BOT_SPAWN_WINDOW_MS) {
        this.botSpawnWindows.set(code, { start: nowMs, count: 1 });
      } else if (win.count >= MAX_BOT_SPAWNS_PER_ROOM_WINDOW) {
        res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: '添加太频繁，请一分钟后再试' }));
        return;
      } else {
        win.count++;
      }
      if (room.players.size >= this.rules.maxPlayers) {
        res.writeHead(409, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: '房间已满（最多 4 人）' }));
        return;
      }
      const serverDir = path.dirname(fileURLToPath(import.meta.url));
      const botScript = path.resolve(serverDir, '../../scripts/bot.mjs');
      if (!fs.existsSync(botScript)) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: '未找到陪练脚本' }));
        return;
      }
      const child = spawn(process.execPath, [botScript, code, difficulty], {
        env: {
          ...process.env,
          WS_URL: `ws://127.0.0.1:${this.actualPort}/ws`,
        },
        stdio: 'ignore',
      });
      this.spawnedBots.add(child);
      child.once('exit', () => {
        this.spawnedBots.delete(child);
      });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, roomCode: code, difficulty }));
      return;
    }

    // Serve static built frontend if configured (standalone production mode)
    if (this.staticDistDir) {
      const safeRel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const resolved = path.resolve(this.staticDistDir, safeRel);
      const rootResolved = path.resolve(this.staticDistDir);
      if (
        resolved.startsWith(rootResolved) &&
        fs.existsSync(resolved) &&
        fs.statSync(resolved).isFile()
      ) {
        const ext = path.extname(resolved);
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
        });
        fs.createReadStream(resolved).pipe(res);
        return;
      }
      // SPA fallback
      const indexFile = path.join(rootResolved, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        fs.createReadStream(indexFile).pipe(res);
        return;
      }
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not found' }));
  }

  private handleConnection(ws: WebSocket): void {
    ws.on('message', (raw) => {
      const str = typeof raw === 'string' ? raw : raw.toString('utf8');
      if (str.length > MAX_MESSAGE_BYTES) {
        this.send(ws, {
          type: 'error',
          code: 'payload_too_large',
          message: '消息体积超出限制',
        });
        return;
      }
      let msg: ClientMessage;
      try {
        msg = JSON.parse(str) as ClientMessage;
      } catch {
        this.send(ws, {
          type: 'error',
          code: 'invalid_json',
          message: '消息格式无效',
        });
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      const delay = this.simulatedLatencyMs > 0 ? Math.floor(this.simulatedLatencyMs / 2) : 0;
      if (delay > 0) {
        setTimeout(() => {
          if (ws.readyState === WebSocket.OPEN) {
            this.processMessage(ws, msg);
          }
        }, delay);
      } else {
        this.processMessage(ws, msg);
      }
    });

    ws.on('close', () => this.handleDisconnect(ws));
    ws.on('error', () => this.handleDisconnect(ws));
  }

  private send(ws: WebSocket | null, msg: ServerMessage): void {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const data = JSON.stringify(msg);
    const delay = this.simulatedLatencyMs > 0 ? Math.floor(this.simulatedLatencyMs / 2) : 0;
    if (delay > 0) {
      setTimeout(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(data);
        }
      }, delay);
    } else {
      ws.send(data);
    }
  }

  private broadcast(
    room: InternalRoom,
    msg: ServerMessage,
    excludePlayerId?: string
  ): void {
    for (const p of room.players.values()) {
      if (excludePlayerId && p.id === excludePlayerId) continue;
      if (p.connected && p.socket) {
        this.send(p.socket, msg);
      }
    }
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 40; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += ROOM_CODE_ALPHABET[crypto.randomInt(0, ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return crypto.randomBytes(3).toString('hex').toUpperCase();
  }

  private sanitizeNickname(raw: unknown, fallbackSeat: number): string {
    if (typeof raw !== 'string') return `干员 ${fallbackSeat + 1}`;
    const trimmed = raw.trim().replace(/\s+/g, ' ').slice(0, 16);
    return trimmed.length > 0 ? trimmed : `干员 ${fallbackSeat + 1}`;
  }

  private createFreshBeacon(activatesAt: number | null): BeaconSnapshot {
    return {
      state: 'inactive',
      progress: 0,
      capturingPlayerId: null,
      holderPlayerId: null,
      activatesAt,
      pulseUntil: null,
      pulsedPlayerIds: [],
    };
  }

  private nextFreeSeat(room: InternalRoom): number | null {
    const used = new Set<number>();
    for (const p of room.players.values()) used.add(p.seatIndex);
    for (let i = 0; i < this.rules.maxPlayers; i++) {
      if (!used.has(i)) return i;
    }
    return null;
  }

  private createPlayer(
    seatIndex: number,
    nickname: string,
    ws: WebSocket
  ): InternalPlayer {
    const spawn = SPAWN_POINTS[seatIndex % SPAWN_POINTS.length];
    return {
      id: `p_${crypto.randomBytes(5).toString('hex')}`,
      seatIndex,
      nickname: this.sanitizeNickname(nickname, seatIndex),
      color: SEAT_COLORS[seatIndex % SEAT_COLORS.length],
      colorName: SEAT_COLOR_NAMES[seatIndex % SEAT_COLOR_NAMES.length],
      resumeToken: crypto.randomBytes(16).toString('hex'),
      socket: ws,
      connected: true,
      disconnectedAt: null,
      ready: false,
      alive: false,
      hp: 100,
      shield: 0,
      weapon: 'rifle',
      ammo: {
        rifle: WEAPONS.rifle.magSize,
        shotgun: WEAPONS.shotgun.magSize,
      },
      reloadingUntil: 0,
      reloadingWeapon: null,
      lastFireAt: 0,
      lastPoseSeq: -1,
      lastPoseAt: 0,
      pos: { x: spawn.x, y: spawn.y, z: spawn.z },
      vel: { x: 0, y: 0, z: 0 },
      yaw: spawn.yaw,
      pitch: 0,
      crouching: false,
      moving: false,
      oneWayMs: 0,
      pingMs: 0,
      kills: 0,
      deaths: 0,
      roundWins: 0,
      headshots: 0,
      shotsFired: 0,
      shotsHit: 0,
      beaconsCaptured: 0,
      rematchVoted: false,
      respawnAt: null,
      poseHistory: [],
      msgWindowStart: Date.now(),
      msgWindowCount: 0,
      poseViolations: 0,
      poseViolationWindowStart: 0,
      fireViolations: 0,
      fireViolationWindowStart: 0,
    };
  }

  private toPublicPlayer(room: InternalRoom, p: InternalPlayer): PlayerPublicState {
    return {
      id: p.id,
      seatIndex: p.seatIndex,
      nickname: p.nickname,
      color: p.color,
      colorName: p.colorName,
      isHost: room.hostId === p.id,
      ready: p.ready,
      connected: p.connected,
      alive: p.alive,
      hp: p.hp,
      shield: p.shield,
      weapon: p.weapon,
      ammo: { ...p.ammo },
      reloadingUntil: p.reloadingUntil,
      pos: { ...p.pos },
      yaw: p.yaw,
      pitch: p.pitch,
      crouching: p.crouching,
      kills: p.kills,
      deaths: p.deaths,
      roundWins: p.roundWins,
      headshots: p.headshots,
      shotsFired: p.shotsFired,
      shotsHit: p.shotsHit,
      beaconsCaptured: p.beaconsCaptured,
      pingMs: p.pingMs,
      rematchVoted: p.rematchVoted,
      respawnAt: p.respawnAt,
    };
  }

  private buildRoomSnapshot(room: InternalRoom): RoomSnapshot {
    const players = Array.from(room.players.values())
      .sort((a, b) => a.seatIndex - b.seatIndex)
      .map((p) => this.toPublicPlayer(room, p));
    return {
      roomCode: room.roomCode,
      mode: room.mode,
      phase: room.phase,
      roundNumber: room.roundNumber,
      phaseStartedAt: room.phaseStartedAt,
      phaseEndsAt: room.phaseEndsAt,
      serverTime: Date.now(),
      lastRoundWinnerId: room.lastRoundWinnerId,
      lastRoundReason: room.lastRoundReason,
      matchWinnerId: room.matchWinnerId,
      beacon: {
        ...room.beacon,
        pulsedPlayerIds: [...room.beacon.pulsedPlayerIds],
      },
      players,
    };
  }

  private broadcastRoomState(room: InternalRoom): void {
    room.lastBroadcastAt = Date.now();
    this.broadcast(room, {
      type: 'room_state',
      room: this.buildRoomSnapshot(room),
    });
  }

  private processMessage(ws: WebSocket, msg: ClientMessage): void {
    const now = Date.now();

    if (msg.type === 'ping') {
      const meta = this.socketMeta.get(ws);
      if (meta) {
        const room = this.rooms.get(meta.roomCode);
        const p = room?.players.get(meta.playerId);
        if (p && typeof msg.clientTime === 'number') {
          // Ping is updated on client and reported via pose.oneWayMs; also respond promptly
        }
      }
      this.send(ws, {
        type: 'pong',
        clientTime: typeof msg.clientTime === 'number' ? msg.clientTime : now,
        serverTime: now,
      });
      return;
    }

    if (msg.type === 'create_room') {
      if (msg.protocol !== PROTOCOL_VERSION) {
        this.send(ws, {
          type: 'error',
          code: 'protocol_mismatch',
          message: `协议版本不匹配（期望 ${PROTOCOL_VERSION}）`,
        });
        return;
      }
      this.detachSocketIfBound(ws);
      if (this.rooms.size >= MAX_ROOMS) {
        this.send(ws, {
          type: 'error',
          code: 'server_rooms_full',
          message: `服务器房间数已达上限（${MAX_ROOMS}），请稍后再试`,
        });
        return;
      }
      const roomCode = this.generateRoomCode();
      const mode: GameMode = msg.mode === 'deathmatch' ? 'deathmatch' : 'duel';
      const player = this.createPlayer(0, msg.nickname, ws);
      const room: InternalRoom = {
        roomCode,
        mode,
        phase: 'lobby',
        hostId: player.id,
        roundNumber: 0,
        phaseStartedAt: now,
        phaseEndsAt: null,
        lastRoundWinnerId: null,
        lastRoundReason: null,
        matchWinnerId: null,
        beacon: this.createFreshBeacon(null),
        players: new Map([[player.id, player]]),
        createdAt: now,
        lastBroadcastAt: now,
      };
      this.rooms.set(roomCode, room);
      this.socketMeta.set(ws, { roomCode, playerId: player.id });
      this.send(ws, {
        type: 'welcome',
        protocol: PROTOCOL_VERSION,
        playerId: player.id,
        seatIndex: player.seatIndex,
        roomCode,
        resumeToken: player.resumeToken,
        serverTime: now,
        rules: this.rules,
        room: this.buildRoomSnapshot(room),
      });
      return;
    }

    if (msg.type === 'join_room') {
      if (msg.protocol !== PROTOCOL_VERSION) {
        this.send(ws, {
          type: 'error',
          code: 'protocol_mismatch',
          message: `协议版本不匹配（期望 ${PROTOCOL_VERSION}）`,
        });
        return;
      }
      const code =
        typeof msg.roomCode === 'string'
          ? msg.roomCode.trim().toUpperCase()
          : '';
      const room = this.rooms.get(code);
      if (!room) {
        this.send(ws, {
          type: 'error',
          code: 'room_not_found',
          message: `房间 ${code || '（空）'} 不存在或已关闭`,
        });
        return;
      }

      this.detachSocketIfBound(ws);

      // Attempt resume via room-scoped secret resumeToken
      if (typeof msg.resumeToken === 'string' && msg.resumeToken.length > 0) {
        for (const existing of room.players.values()) {
          if (existing.resumeToken === msg.resumeToken) {
            // Revoke replaced socket immediately
            if (existing.socket && existing.socket !== ws) {
              this.socketMeta.delete(existing.socket);
              try {
                existing.socket.close(4001, 'replaced');
              } catch {
                // ignore
              }
            }
            existing.socket = ws;
            existing.connected = true;
            existing.disconnectedAt = null;
            if (msg.nickname) {
              existing.nickname = this.sanitizeNickname(
                msg.nickname,
                existing.seatIndex
              );
            }
            this.socketMeta.set(ws, {
              roomCode: room.roomCode,
              playerId: existing.id,
            });
            this.send(ws, {
              type: 'welcome',
              protocol: PROTOCOL_VERSION,
              playerId: existing.id,
              seatIndex: existing.seatIndex,
              roomCode: room.roomCode,
              resumeToken: existing.resumeToken,
              serverTime: now,
              rules: this.rules,
              room: this.buildRoomSnapshot(room),
            });
            this.broadcastRoomState(room);
            return;
          }
        }
      }

      const seat = this.nextFreeSeat(room);
      if (seat === null) {
        this.send(ws, {
          type: 'error',
          code: 'room_full',
          message: `房间 ${code} 已满（最多 ${this.rules.maxPlayers} 人）`,
        });
        return;
      }

      const player = this.createPlayer(seat, msg.nickname, ws);
      // Mid-match join handling: in deathmatch spawn immediately; in duel wait for next round
      if (room.phase === 'round_active' && room.mode === 'deathmatch') {
        this.spawnPlayerForAction(room, player, now);
      }
      room.players.set(player.id, player);
      this.socketMeta.set(ws, { roomCode: room.roomCode, playerId: player.id });
      this.send(ws, {
        type: 'welcome',
        protocol: PROTOCOL_VERSION,
        playerId: player.id,
        seatIndex: player.seatIndex,
        roomCode: room.roomCode,
        resumeToken: player.resumeToken,
        serverTime: now,
        rules: this.rules,
        room: this.buildRoomSnapshot(room),
      });
      this.broadcastRoomState(room);
      return;
    }

    // Authenticated room messages below
    const meta = this.socketMeta.get(ws);
    if (!meta) {
      this.send(ws, {
        type: 'error',
        code: 'not_in_room',
        message: '尚未加入房间',
      });
      return;
    }
    const room = this.rooms.get(meta.roomCode);
    const player = room?.players.get(meta.playerId);
    if (!room || !player || player.socket !== ws) return;

    // Rate limit per second (generous for 30Hz poses + bursts, blocks floods)
    if (now - player.msgWindowStart >= 1000) {
      player.msgWindowStart = now;
      player.msgWindowCount = 0;
    }
    player.msgWindowCount++;
    if (player.msgWindowCount > 110) {
      return;
    }

    switch (msg.type) {
      case 'set_ready':
        if (room.phase !== 'lobby' && room.phase !== 'countdown') return;
        player.ready = Boolean(msg.ready);
        this.evaluateLobbyReadiness(room, now);
        this.broadcastRoomState(room);
        break;

      case 'set_mode':
        if (room.phase !== 'lobby' || room.hostId !== player.id) return;
        room.mode = msg.mode === 'deathmatch' ? 'deathmatch' : 'duel';
        this.broadcastRoomState(room);
        break;

      case 'start_match': {
        if (room.phase !== 'lobby' || room.hostId !== player.id) return;
        const connected = this.getConnectedPlayers(room);
        if (connected.length < 2) {
          this.send(ws, {
            type: 'error',
            code: 'need_more_players',
            message: '至少需要 2 名玩家才能开始对局',
          });
          return;
        }
        for (const p of connected) p.ready = true;
        this.beginMatchCountdown(room, now);
        this.broadcastRoomState(room);
        break;
      }

      case 'pose':
        this.handlePose(room, player, msg, now);
        break;

      case 'switch_weapon':
        if (msg.weapon !== 'rifle' && msg.weapon !== 'shotgun') return;
        if (!player.alive) return;
        if (player.weapon !== msg.weapon) {
          player.weapon = msg.weapon;
          player.reloadingUntil = 0;
          player.reloadingWeapon = null;
        }
        break;

      case 'reload':
        this.handleReload(room, player, msg.weapon, now);
        break;

      case 'fire':
        this.handleFire(room, player, msg, now);
        break;

      case 'quick_chat': {
        const preset = QUICK_CHAT_PRESETS.find((q) => q.id === msg.phraseId);
        if (!preset) return;
        this.broadcast(room, {
          type: 'quick_chat_broadcast',
          playerId: player.id,
          nickname: player.nickname,
          color: player.color,
          text: preset.text,
          timestamp: now,
        });
        break;
      }

      case 'vote_rematch':
        if (room.phase !== 'match_end') return;
        player.rematchVoted = Boolean(msg.vote);
        this.evaluateRematchVotes(room, now);
        this.broadcastRoomState(room);
        break;

      case 'return_lobby':
        if (room.phase !== 'match_end') return;
        this.resetRoomToLobby(room, now);
        this.broadcastRoomState(room);
        break;
    }
  }

  private getConnectedPlayers(room: InternalRoom): InternalPlayer[] {
    return Array.from(room.players.values()).filter((p) => p.connected);
  }

  private evaluateLobbyReadiness(room: InternalRoom, now: number): void {
    const connected = this.getConnectedPlayers(room);
    if (connected.length >= 2 && connected.every((p) => p.ready)) {
      if (room.phase === 'lobby') {
        this.beginMatchCountdown(room, now);
      }
    } else if (room.phase === 'countdown') {
      room.phase = 'lobby';
      room.phaseStartedAt = now;
      room.phaseEndsAt = null;
    }
  }

  private beginMatchCountdown(room: InternalRoom, now: number): void {
    room.phase = 'countdown';
    room.roundNumber = 1;
    room.phaseStartedAt = now;
    room.phaseEndsAt = now + this.rules.countdownSec * 1000;
    room.lastRoundWinnerId = null;
    room.lastRoundReason = null;
    room.matchWinnerId = null;
    room.beacon = this.createFreshBeacon(null);

    for (const p of room.players.values()) {
      p.kills = 0;
      p.deaths = 0;
      p.roundWins = 0;
      p.headshots = 0;
      p.shotsFired = 0;
      p.shotsHit = 0;
      p.beaconsCaptured = 0;
      p.rematchVoted = false;
      p.respawnAt = null;
      this.placePlayerAtRoundSpawn(room, p, now);
    }
  }

  private resetRoomToLobby(room: InternalRoom, now: number): void {
    room.phase = 'lobby';
    room.roundNumber = 0;
    room.phaseStartedAt = now;
    room.phaseEndsAt = null;
    room.lastRoundWinnerId = null;
    room.lastRoundReason = null;
    room.matchWinnerId = null;
    room.beacon = this.createFreshBeacon(null);
    for (const p of room.players.values()) {
      p.ready = false;
      p.alive = false;
      p.rematchVoted = false;
      p.respawnAt = null;
    }
  }

  private placePlayerAtRoundSpawn(
    room: InternalRoom,
    p: InternalPlayer,
    now: number
  ): void {
    // Alternate North/South sides every round in duel mode for fairness
    const swap = room.mode === 'duel' && room.roundNumber % 2 === 0 ? 1 : 0;
    const spawnIdx = (p.seatIndex + swap) % SPAWN_POINTS.length;
    const sp = SPAWN_POINTS[spawnIdx];
    p.pos = { x: sp.x, y: sp.y, z: sp.z };
    p.vel = { x: 0, y: 0, z: 0 };
    p.yaw = sp.yaw;
    p.pitch = 0;
    p.crouching = false;
    p.alive = p.connected;
    p.hp = 100;
    p.shield = 0;
    p.weapon = 'rifle';
    p.ammo = {
      rifle: WEAPONS.rifle.magSize,
      shotgun: WEAPONS.shotgun.magSize,
    };
    p.reloadingUntil = 0;
    p.reloadingWeapon = null;
    p.respawnAt = null;
    p.poseHistory = [{ time: now, pos: { ...p.pos }, crouching: false }];
  }

  private spawnPlayerForAction(
    room: InternalRoom,
    p: InternalPlayer,
    now: number
  ): void {
    // Pick spawn farthest from alive enemies
    let bestSpawn = SPAWN_POINTS[p.seatIndex % SPAWN_POINTS.length];
    let bestMinDist = -1;
    for (const sp of SPAWN_POINTS) {
      let minDist = Infinity;
      for (const other of room.players.values()) {
        if (other.id === p.id || !other.alive) continue;
        const d = Math.hypot(other.pos.x - sp.x, other.pos.z - sp.z);
        if (d < minDist) minDist = d;
      }
      if (minDist > bestMinDist) {
        bestMinDist = minDist;
        bestSpawn = sp;
      }
    }
    p.pos = { x: bestSpawn.x, y: bestSpawn.y, z: bestSpawn.z };
    p.vel = { x: 0, y: 0, z: 0 };
    p.yaw = bestSpawn.yaw;
    p.pitch = 0;
    p.crouching = false;
    p.alive = true;
    p.hp = 100;
    p.shield = 0;
    p.weapon = 'rifle';
    p.ammo = {
      rifle: WEAPONS.rifle.magSize,
      shotgun: WEAPONS.shotgun.magSize,
    };
    p.reloadingUntil = 0;
    p.reloadingWeapon = null;
    p.respawnAt = null;
    p.poseHistory = [{ time: now, pos: { ...p.pos }, crouching: false }];
  }

  private startActiveRound(room: InternalRoom, now: number): void {
    room.phase = 'round_active';
    room.phaseStartedAt = now;
    room.phaseEndsAt =
      room.mode === 'duel'
        ? now + this.rules.duelRoundDurationSec * 1000
        : null;
    room.lastRoundWinnerId = null;
    room.lastRoundReason = null;
    room.beacon = this.createFreshBeacon(
      now + BEACON_ZONE.activateAfterSec * 1000
    );

    for (const p of room.players.values()) {
      this.placePlayerAtRoundSpawn(room, p, now);
      if (p.connected) {
        this.broadcast(room, {
          type: 'respawn_event',
          playerId: p.id,
          pos: { ...p.pos },
          yaw: p.yaw,
          hp: p.hp,
          shield: p.shield,
          ammo: { ...p.ammo },
        });
      }
    }
    this.broadcastRoomState(room);
  }

  private handlePose(
    room: InternalRoom,
    player: InternalPlayer,
    msg: Extract<ClientMessage, { type: 'pose' }>,
    now: number
  ): void {
    if (typeof msg.seq !== 'number' || msg.seq <= player.lastPoseSeq) return;
    if (typeof msg.oneWayMs === 'number' && Number.isFinite(msg.oneWayMs)) {
      player.oneWayMs = Math.max(0, Math.min(250, msg.oneWayMs));
      player.pingMs = Math.round(player.oneWayMs * 2);
    }

    if (room.phase !== 'round_active' || !player.alive) {
      player.lastPoseSeq = msg.seq;
      return;
    }

    const nextPos: Vec3 = { x: msg.x, y: msg.y, z: msg.z };
    if (!isPoseWithinArena(nextPos)) return;

    // Sanity speed check (generous against jitter, blocks cross-map teleports)
    if (player.lastPoseAt > 0) {
      const dtSec = Math.max(0.015, (now - player.lastPoseAt) / 1000);
      const dist = Math.hypot(
        nextPos.x - player.pos.x,
        nextPos.y - player.pos.y,
        nextPos.z - player.pos.z
      );
      const maxAllowed = Math.max(2.6, dtSec * 18);
      if (dist > maxAllowed) {
        // Snap client back via respawn_event; repeated abuse → kick
        if (this.registerViolation(player, 'pose', now)) return;
        this.send(player.socket, {
          type: 'respawn_event',
          playerId: player.id,
          pos: { ...player.pos },
          yaw: player.yaw,
          hp: player.hp,
          shield: player.shield,
          ammo: { ...player.ammo },
        });
        return;
      }
    }

    player.lastPoseSeq = msg.seq;
    player.lastPoseAt = now;
    player.poseViolations = 0;
    player.pos = nextPos;
    player.vel = {
      x: Number.isFinite(msg.vx) ? msg.vx : 0,
      y: Number.isFinite(msg.vy) ? msg.vy : 0,
      z: Number.isFinite(msg.vz) ? msg.vz : 0,
    };
    player.yaw = Number.isFinite(msg.yaw) ? msg.yaw : player.yaw;
    player.pitch = Number.isFinite(msg.pitch)
      ? Math.max(-Math.PI * 0.49, Math.min(Math.PI * 0.49, msg.pitch))
      : player.pitch;
    player.crouching = Boolean(msg.crouching);
    player.moving = Boolean(msg.moving);
    if (msg.weapon === 'rifle' || msg.weapon === 'shotgun') {
      player.weapon = msg.weapon;
    }

    player.poseHistory.push({
      time: now,
      pos: { ...nextPos },
      crouching: player.crouching,
    });
    const cutoff = now - MAX_POSE_HISTORY_MS;
    while (player.poseHistory.length > 2 && player.poseHistory[0].time < cutoff) {
      player.poseHistory.shift();
    }

    // Immediate relay to other players in the room (no batching delay)
    this.broadcast(
      room,
      {
        type: 'player_pose',
        playerId: player.id,
        seq: msg.seq,
        serverTime: now,
        oneWayMs: player.oneWayMs,
        x: player.pos.x,
        y: player.pos.y,
        z: player.pos.z,
        vx: player.vel.x,
        vy: player.vel.y,
        vz: player.vel.z,
        yaw: player.yaw,
        pitch: player.pitch,
        crouching: player.crouching,
        ads: Boolean(msg.ads),
        weapon: player.weapon,
        moving: player.moving,
      },
      player.id
    );
  }

  private sampleRewoundPose(
    player: InternalPlayer,
    targetTime: number
  ): { pos: Vec3; crouching: boolean } {
    const hist = player.poseHistory;
    if (hist.length === 0) {
      return { pos: player.pos, crouching: player.crouching };
    }
    if (targetTime <= hist[0].time) {
      return { pos: hist[0].pos, crouching: hist[0].crouching };
    }
    const last = hist[hist.length - 1];
    if (targetTime >= last.time) {
      return { pos: last.pos, crouching: last.crouching };
    }
    for (let i = hist.length - 1; i >= 1; i--) {
      const b = hist[i];
      const a = hist[i - 1];
      if (targetTime >= a.time && targetTime <= b.time) {
        const span = Math.max(1, b.time - a.time);
        const t = (targetTime - a.time) / span;
        return {
          pos: {
            x: a.pos.x + (b.pos.x - a.pos.x) * t,
            y: a.pos.y + (b.pos.y - a.pos.y) * t,
            z: a.pos.z + (b.pos.z - a.pos.z) * t,
          },
          crouching: t < 0.5 ? a.crouching : b.crouching,
        };
      }
    }
    return { pos: player.pos, crouching: player.crouching };
  }

  private finishReloadIfDue(player: InternalPlayer, now: number): void {
    if (player.reloadingUntil > 0 && now >= player.reloadingUntil) {
      const w = player.reloadingWeapon ?? player.weapon;
      player.ammo[w] = WEAPONS[w].magSize;
      player.reloadingUntil = 0;
      player.reloadingWeapon = null;
    }
  }

  private handleReload(
    room: InternalRoom,
    player: InternalPlayer,
    weapon: WeaponId,
    now: number
  ): void {
    if (room.phase !== 'round_active' || !player.alive) return;
    if (weapon !== 'rifle' && weapon !== 'shotgun') return;
    this.finishReloadIfDue(player, now);
    const spec = WEAPONS[weapon];
    if (player.reloadingUntil > now) return;
    if (player.ammo[weapon] >= spec.magSize) return;
    player.weapon = weapon;
    player.reloadingWeapon = weapon;
    player.reloadingUntil = now + spec.reloadMs;
    this.broadcastRoomState(room);
  }

  private handleFire(
    room: InternalRoom,
    shooter: InternalPlayer,
    msg: Extract<ClientMessage, { type: 'fire' }>,
    now: number
  ): void {
    if (room.phase !== 'round_active' || !shooter.alive) return;
    const weaponId: WeaponId = msg.weapon === 'shotgun' ? 'shotgun' : 'rifle';
    const spec = WEAPONS[weaponId];

    this.finishReloadIfDue(shooter, now);
    if (shooter.reloadingUntil > now) return;
    if (now - shooter.lastFireAt < spec.fireIntervalMs * 0.82) {
      this.registerViolation(shooter, 'fire', now);
      return;
    }
    if (shooter.ammo[weaponId] <= 0) {
      // Auto-trigger reload if empty
      this.handleReload(room, shooter, weaponId, now);
      return;
    }

    shooter.weapon = weaponId;
    shooter.lastFireAt = now;
    shooter.ammo[weaponId]--;
    shooter.shotsFired++;

    // Validate & clamp origin near shooter's authoritative eye position
    const eyeY =
      shooter.pos.y +
      (shooter.crouching
        ? PLAYER_PHYSICS.crouchEyeHeight
        : PLAYER_PHYSICS.standEyeHeight);
    const authEye: Vec3 = { x: shooter.pos.x, y: eyeY, z: shooter.pos.z };
    let origin = authEye;
    if (
      msg.origin &&
      Number.isFinite(msg.origin.x) &&
      Number.isFinite(msg.origin.y) &&
      Number.isFinite(msg.origin.z)
    ) {
      const offset = Math.hypot(
        msg.origin.x - authEye.x,
        msg.origin.y - authEye.y,
        msg.origin.z - authEye.z
      );
      if (offset <= 0.9) {
        origin = { x: msg.origin.x, y: msg.origin.y, z: msg.origin.z };
      }
    }

    const baseDir = normalizeVec3(msg.dir ?? { x: 0, y: 0, z: -1 });
    const shotSeed = hashString(
      `${msg.shotId || 's'}:${shooter.id}:${shooter.shotsFired}`
    );
    const pelletDirs = generatePelletDirections(
      baseDir,
      spec,
      shotSeed,
      Boolean(msg.ads)
    );

    const rewindMs = Math.min(MAX_LAG_COMP_MS, shooter.oneWayMs + 20);
    const evalTime = now - rewindMs;

    const tracers: TracerSnapshot[] = [];
    const damageByVictim = new Map<
      string,
      { totalDamage: number; headshot: boolean }
    >();

    for (const dir of pelletDirs) {
      const wallHit = raycastMap(origin, dir, spec.range);
      let closestDist = wallHit.distance;
      let hitVictim: InternalPlayer | null = null;
      let hitHeadshot = false;
      let hitPoint: Vec3 = wallHit.point;

      for (const candidate of room.players.values()) {
        if (candidate.id === shooter.id || !candidate.alive) continue;
        const rewound = this.sampleRewoundPose(candidate, evalTime);
        const pHit = raycastPlayerHitbox(
          origin,
          dir,
          closestDist,
          rewound.pos,
          rewound.crouching
        );
        if (pHit && pHit.distance < closestDist) {
          closestDist = pHit.distance;
          hitVictim = candidate;
          hitHeadshot = pHit.headshot;
          hitPoint = pHit.point;
        }
      }

      if (hitVictim) {
        const dmg = computeWeaponDamage(spec, closestDist, hitHeadshot);
        const prev = damageByVictim.get(hitVictim.id) ?? {
          totalDamage: 0,
          headshot: false,
        };
        prev.totalDamage += dmg;
        prev.headshot = prev.headshot || hitHeadshot;
        damageByVictim.set(hitVictim.id, prev);
        tracers.push({
          end: hitPoint,
          hitKind: 'player',
          hitPlayerId: hitVictim.id,
          headshot: hitHeadshot,
          damage: dmg,
        });
      } else {
        tracers.push({
          end: wallHit.point,
          hitKind: wallHit.hit ? 'wall' : 'none',
          normal: wallHit.hit ? wallHit.normal : undefined,
          surface: wallHit.hit ? wallHit.surface : undefined,
        });
      }
    }

    if (damageByVictim.size > 0) {
      shooter.shotsHit++;
    }

    // Broadcast authoritative gunfire + tracers to all clients
    this.broadcast(room, {
      type: 'fire_broadcast',
      shooterId: shooter.id,
      shotId: msg.shotId,
      weapon: weaponId,
      origin,
      tracers,
      shooterAmmo: shooter.ammo[weaponId],
    });

    // Apply damage and check eliminations
    let stateChanged = false;
    for (const [victimId, dmgInfo] of damageByVictim.entries()) {
      const victim = room.players.get(victimId);
      if (!victim || !victim.alive) continue;

      let remaining = dmgInfo.totalDamage;
      if (victim.shield > 0) {
        const absorbed = Math.min(victim.shield, remaining);
        victim.shield -= absorbed;
        remaining -= absorbed;
      }
      victim.hp = Math.max(0, victim.hp - remaining);
      stateChanged = true;

      this.broadcast(room, {
        type: 'damage_event',
        victimId: victim.id,
        attackerId: shooter.id,
        damage: dmgInfo.totalDamage,
        headshot: dmgInfo.headshot,
        remainingHp: victim.hp,
        remainingShield: victim.shield,
        attackerPos: { ...shooter.pos },
      });

      if (victim.hp <= 0) {
        this.handleElimination(
          room,
          shooter,
          victim,
          weaponId,
          dmgInfo.headshot,
          now
        );
      }
    }

    if (stateChanged && room.phase === 'round_active') {
      this.broadcastRoomState(room);
    }
  }

  private handleElimination(
    room: InternalRoom,
    killer: InternalPlayer,
    victim: InternalPlayer,
    weapon: WeaponId,
    headshot: boolean,
    now: number
  ): void {
    victim.alive = false;
    victim.hp = 0;
    victim.shield = 0;
    victim.deaths++;
    killer.kills++;
    if (headshot) killer.headshots++;

    let roundOver = false;

    if (room.mode === 'duel') {
      const alivePlayers = Array.from(room.players.values()).filter(
        (p) => p.alive
      );
      if (alivePlayers.length <= 1) {
        roundOver = true;
        const winner = alivePlayers[0] ?? killer;
        this.concludeDuelRound(room, winner, '淘汰对手', now);
      }
    } else {
      // Deathmatch mode
      if (killer.kills >= this.rules.deathmatchKillsToWin) {
        roundOver = true;
        this.concludeMatch(room, killer.id, now);
      } else {
        victim.respawnAt = now + this.rules.respawnDelaySec * 1000;
      }
    }

    this.broadcast(room, {
      type: 'kill_event',
      killerId: killer.id,
      killerName: killer.nickname,
      victimId: victim.id,
      victimName: victim.nickname,
      weapon,
      headshot,
      roundOver,
    });

    this.broadcastRoomState(room);
  }

  private concludeDuelRound(
    room: InternalRoom,
    winner: InternalPlayer | null,
    reason: string,
    now: number
  ): void {
    if (winner) {
      winner.roundWins++;
      room.lastRoundWinnerId = winner.id;
    } else {
      room.lastRoundWinnerId = null;
    }
    room.lastRoundReason = reason;

    if (winner && winner.roundWins >= this.rules.duelRoundsToWin) {
      this.concludeMatch(room, winner.id, now);
      return;
    }

    room.phase = 'round_end';
    room.phaseStartedAt = now;
    room.phaseEndsAt = now + this.rules.roundRecapSec * 1000;
  }

  private concludeMatch(
    room: InternalRoom,
    winnerId: string | null,
    now: number
  ): void {
    room.phase = 'match_end';
    room.phaseStartedAt = now;
    room.phaseEndsAt = null;
    room.matchWinnerId = winnerId;
    for (const p of room.players.values()) {
      p.rematchVoted = false;
      p.respawnAt = null;
    }
  }

  private evaluateRematchVotes(room: InternalRoom, now: number): void {
    const connected = this.getConnectedPlayers(room);
    if (connected.length >= 2 && connected.every((p) => p.rematchVoted)) {
      this.beginMatchCountdown(room, now);
    }
  }

  private updateBeacon(room: InternalRoom, now: number, dtSec: number): boolean {
    let changed = false;
    const b = room.beacon;

    if (b.pulseUntil && now >= b.pulseUntil) {
      b.pulseUntil = null;
      b.pulsedPlayerIds = [];
      changed = true;
    }

    if (b.state === 'inactive') {
      if (b.activatesAt !== null && now >= b.activatesAt) {
        b.state = 'active';
        b.progress = 0;
        b.capturingPlayerId = null;
        b.activatesAt = null;
        changed = true;
      }
      return changed;
    }

    if (b.state === 'captured') {
      if (
        room.mode === 'deathmatch' &&
        b.activatesAt !== null &&
        now >= b.activatesAt
      ) {
        b.state = 'active';
        b.progress = 0;
        b.capturingPlayerId = null;
        b.holderPlayerId = null;
        b.activatesAt = null;
        changed = true;
      }
      return changed;
    }

    // Check which alive players stand inside the beacon radius
    const inside: InternalPlayer[] = [];
    for (const p of room.players.values()) {
      if (!p.alive) continue;
      const dist = Math.hypot(p.pos.x - BEACON_ZONE.x, p.pos.z - BEACON_ZONE.z);
      if (dist <= BEACON_ZONE.radius && p.pos.y <= 1.8) {
        inside.push(p);
      }
    }

    if (inside.length > 1) {
      if (b.state !== 'contested') {
        b.state = 'contested';
        b.capturingPlayerId = null;
        changed = true;
      }
      return changed;
    }

    if (inside.length === 1) {
      const capturer = inside[0];
      if (b.state !== 'active') {
        b.state = 'active';
        changed = true;
      }
      if (b.capturingPlayerId && b.capturingPlayerId !== capturer.id) {
        b.progress = Math.max(0, b.progress - dtSec * 0.9);
        if (b.progress === 0) {
          b.capturingPlayerId = capturer.id;
        }
      } else {
        b.capturingPlayerId = capturer.id;
        b.progress = Math.min(
          1,
          b.progress + dtSec / BEACON_ZONE.captureDurationSec
        );
      }
      changed = true;

      if (b.progress >= 1) {
        b.state = 'captured';
        b.progress = 1;
        b.holderPlayerId = capturer.id;
        b.capturingPlayerId = null;
        capturer.beaconsCaptured++;
        capturer.shield = Math.min(50, capturer.shield + BEACON_ZONE.shieldReward);
        b.pulseUntil = now + BEACON_ZONE.pulseDurationSec * 1000;
        b.pulsedPlayerIds = Array.from(room.players.values())
          .filter((o) => o.id !== capturer.id && o.alive)
          .map((o) => o.id);
        if (room.mode === 'deathmatch') {
          b.activatesAt = now + BEACON_ZONE.deathmatchRespawnSec * 1000;
        }
      }
      return changed;
    }

    // Nobody inside: decay smoothly
    if (b.state === 'contested') {
      b.state = 'active';
      changed = true;
    }
    if (b.progress > 0) {
      b.progress = Math.max(0, b.progress - dtSec * 0.25);
      if (b.progress === 0) b.capturingPlayerId = null;
      changed = true;
    }
    return changed;
  }

  private tick(): void {
    const now = Date.now();
    const dtSec = 0.05;

    for (const [code, room] of this.rooms.entries()) {
      let dirty = false;

      // Expire disconnected players after reconnect grace
      for (const [pid, p] of room.players.entries()) {
        if (
          !p.connected &&
          p.disconnectedAt !== null &&
          now - p.disconnectedAt >= this.rules.reconnectGraceSec * 1000
        ) {
          room.players.delete(pid);
          dirty = true;
          if (room.hostId === pid) {
            const nextHost = this.getConnectedPlayers(room)[0];
            if (nextHost) room.hostId = nextHost.id;
          }
        }
      }

      if (room.players.size === 0) {
        this.rooms.delete(code);
        this.botSpawnWindows.delete(code);
        continue;
      }

      // Finish pending reloads
      for (const p of room.players.values()) {
        if (p.reloadingUntil > 0 && now >= p.reloadingUntil) {
          this.finishReloadIfDue(p, now);
          dirty = true;
        }
      }

      if (room.phase === 'countdown') {
        if (room.phaseEndsAt !== null && now >= room.phaseEndsAt) {
          this.startActiveRound(room, now);
          continue;
        }
      } else if (room.phase === 'round_active') {
        if (this.updateBeacon(room, now, dtSec)) {
          dirty = true;
        }

        // Deathmatch respawns
        if (room.mode === 'deathmatch') {
          for (const p of room.players.values()) {
            if (
              p.connected &&
              !p.alive &&
              p.respawnAt !== null &&
              now >= p.respawnAt
            ) {
              this.spawnPlayerForAction(room, p, now);
              this.broadcast(room, {
                type: 'respawn_event',
                playerId: p.id,
                pos: { ...p.pos },
                yaw: p.yaw,
                hp: p.hp,
                shield: p.shield,
                ammo: { ...p.ammo },
              });
              dirty = true;
            }
          }
        }

        // Duel round timer expiry
        if (
          room.mode === 'duel' &&
          room.phaseEndsAt !== null &&
          now >= room.phaseEndsAt
        ) {
          const alive = Array.from(room.players.values()).filter((p) => p.alive);
          alive.sort((a, b) => b.hp + b.shield - (a.hp + a.shield));
          const top = alive[0] ?? null;
          const second = alive[1] ?? null;
          const isTie =
            top && second && top.hp + top.shield === second.hp + second.shield;
          this.concludeDuelRound(
            room,
            isTie ? null : top,
            isTie ? '时间耗尽（平局）' : '时间耗尽（血量优势获胜）',
            now
          );
          dirty = true;
        }
      } else if (room.phase === 'round_end') {
        if (room.phaseEndsAt !== null && now >= room.phaseEndsAt) {
          room.roundNumber++;
          this.startActiveRound(room, now);
          continue;
        }
      }

      // Broadcast periodic state updates when dirty or heartbeat every 1s
      if (dirty || now - room.lastBroadcastAt >= 1000) {
        this.broadcastRoomState(room);
      }
    }
  }

  private detachSocketIfBound(ws: WebSocket): void {
    const meta = this.socketMeta.get(ws);
    if (!meta) return;
    this.handleDisconnect(ws);
  }

  /**
   * Registers an anti-abuse violation. Kicks the player once they exceed the
   * allowed count within the sliding window. Returns true when kicked.
   */
  private registerViolation(
    player: InternalPlayer,
    kind: 'pose' | 'fire',
    now: number
  ): boolean {
    const isPose = kind === 'pose';
    const windowStart = isPose
      ? player.poseViolationWindowStart
      : player.fireViolationWindowStart;
    let count = isPose ? player.poseViolations : player.fireViolations;
    if (now - windowStart >= VIOLATION_WINDOW_MS) {
      count = 0;
      if (isPose) player.poseViolationWindowStart = now;
      else player.fireViolationWindowStart = now;
    }
    count++;
    if (isPose) player.poseViolations = count;
    else player.fireViolations = count;

    const limit = isPose ? MAX_POSE_VIOLATIONS : MAX_FIRE_VIOLATIONS;
    if (count < limit) return false;

    this.send(player.socket, {
      type: 'error',
      code: 'kicked_cheating',
      message: isPose
        ? '检测到异常移动，你已被断开连接'
        : '检测到异常射速，你已被断开连接',
    });
    try {
      player.socket?.close(4002, 'kick_anti_cheat');
    } catch {
      // ignore
    }
    if (player.socket) this.handleDisconnect(player.socket);
    return true;
  }

  public shutdownGracefully(): void {
    for (const ws of this.wss.clients) {
      this.send(ws, {
        type: 'error',
        code: 'server_shutdown',
        message: '服务器正在维护重启，请稍后再来',
      });
    }
  }

  private handleDisconnect(ws: WebSocket): void {
    const meta = this.socketMeta.get(ws);
    if (!meta) return;
    this.socketMeta.delete(ws);

    const room = this.rooms.get(meta.roomCode);
    if (!room) return;
    const player = room.players.get(meta.playerId);
    if (!player || player.socket !== ws) return;

    player.socket = null;
    player.connected = false;
    player.disconnectedAt = Date.now();
    player.ready = false;

    // Transfer host if needed
    if (room.hostId === player.id) {
      const candidate = this.getConnectedPlayers(room)[0];
      if (candidate) room.hostId = candidate.id;
    }

    if (room.phase === 'countdown') {
      this.evaluateLobbyReadiness(room, Date.now());
    }

    this.broadcastRoomState(room);
  }
}
