import WebSocket from 'ws';
import {
  BEACON_ZONE,
  PLAYER_PHYSICS,
  raycastMap,
  stepPlayerPhysics,
} from '../dist-server/shared/map.js';
import { PROTOCOL_VERSION } from '../dist-server/shared/protocol.js';
import { WEAPONS } from '../dist-server/shared/weapons.js';

const roomCode = (process.argv[2] || '').trim().toUpperCase();
const difficulty = (process.argv[3] || 'normal').toLowerCase();
const wsUrl = process.env.WS_URL || 'ws://127.0.0.1:3001/ws';

if (!roomCode) {
  console.log('用法: pnpm bot <6位房间码> [easy|normal|hard]');
  console.log('示例: pnpm bot K7M9QX normal');
  process.exit(1);
}

const DIFF = {
  easy: { aimJitter: 0.14, fireDelayMs: 420, strafeRate: 0.5, name: '陪练·新兵' },
  normal: { aimJitter: 0.065, fireDelayMs: 250, strafeRate: 0.85, name: '陪练·海狼' },
  hard: { aimJitter: 0.028, fireDelayMs: 145, strafeRate: 1.0, name: '陪练·王牌' },
}[difficulty] ?? {
  aimJitter: 0.065,
  fireDelayMs: 250,
  strafeRate: 0.85,
  name: '陪练·海狼',
};

const WAYPOINTS = [
  { x: 5.5, z: -12.5 },
  { x: -5.5, z: -12.5 },
  { x: 5.8, z: -2.0 },
  { x: -5.8, z: 2.0 },
  { x: 0.0, z: 0.0 },
  { x: 13.0, z: -3.5 },
  { x: -13.0, z: 3.5 },
  { x: 5.5, z: 12.5 },
  { x: -5.5, z: 12.5 },
];

const ws = new WebSocket(wsUrl);

let myId = null;
let room = null;
let pos = { x: 0, y: 0, z: 19.2 };
let vel = { x: 0, y: 0, z: 0 };
let grounded = true;
let yaw = 0;
let pitch = 0;
let alive = false;
let weapon = 'rifle';
let ammo = { rifle: WEAPONS.rifle.magSize, shotgun: WEAPONS.shotgun.magSize };
let reloadingUntil = 0;
let seq = 0;
let shotId = 0;
let lastFireAt = 0;
let targetWaypoint = WAYPOINTS[4];
let strafeDir = 1;
let nextStrafeFlip = Date.now() + 1200;
let aloneSince = 0;
const enemyPoses = new Map();

function send(msg) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

ws.on('open', () => {
  console.log(`[Saltline Bot] 已连接 ${wsUrl}，正在加入房间 ${roomCode}（难度：${difficulty}）...`);
  send({
    type: 'join_room',
    protocol: PROTOCOL_VERSION,
    roomCode,
    nickname: DIFF.name,
  });
});

ws.on('error', (err) => {
  if (err && err.code === 'ECONNREFUSED') {
    console.error(`[Saltline Bot] 连接失败：${wsUrl} 尚未启动。`);
    console.error('请先在另一个终端运行 `pnpm start`（或 `pnpm dev`）启动游戏服务，并在浏览器创建房间拿到真实的 6 位房间码。');
    console.error('提示：你也可以直接在浏览器准备大厅点击「+ 一键添加陪练」按钮，无需手动输命令！');
  } else {
    console.error(`[Saltline Bot] 网络错误: ${err?.message ?? err}`);
  }
  process.exit(1);
});

ws.on('message', (raw) => {
  const msg = JSON.parse(raw.toString('utf8'));
  if (msg.type === 'welcome') {
    myId = msg.playerId;
    room = msg.room;
    console.log(`[Saltline Bot] 已以「${DIFF.name}」加入房间 ${msg.roomCode}（座位 #${msg.seatIndex + 1}），自动准备就绪！`);
    send({ type: 'set_ready', ready: true });
    return;
  }

  if (msg.type === 'error') {
    console.error(`[Saltline Bot] 服务端错误: ${msg.message}`);
    if (msg.code === 'room_not_found' || msg.code === 'room_full') {
      process.exit(1);
    }
    return;
  }

  if (msg.type === 'room_state') {
    const prevPhase = room?.phase;
    room = msg.room;
    const me = room.players.find((p) => p.id === myId);
    if (me) {
      if (!alive && me.alive) {
        pos = { ...me.pos };
        vel = { x: 0, y: 0, z: 0 };
        yaw = me.yaw;
        pitch = 0;
        ammo = { ...me.ammo };
      }
      alive = me.alive;
      reloadingUntil = me.reloadingUntil;
      if (me.reloadingUntil === 0) {
        ammo = { ...me.ammo };
      }
      if (room.phase === 'lobby' && !me.ready) {
        send({ type: 'set_ready', ready: true });
      }
      if (room.phase === 'match_end' && !me.rematchVoted) {
        setTimeout(() => {
          send({ type: 'quick_chat', phraseId: 'rematch' });
          send({ type: 'vote_rematch', vote: true });
          console.log('[Saltline Bot] 已自动投票“再来一局”');
        }, 900);
      }
    }
    if (room.phase === 'round_active' && prevPhase !== 'round_active') {
      targetWaypoint = WAYPOINTS[Math.floor(Math.random() * WAYPOINTS.length)];
    }
    for (const p of room.players) {
      if (p.id !== myId) {
        if (!p.alive || !p.connected) {
          enemyPoses.delete(p.id);
        } else if (!enemyPoses.has(p.id)) {
          enemyPoses.set(p.id, { x: p.pos.x, y: p.pos.y, z: p.pos.z, crouching: p.crouching });
        }
      }
    }
    // Auto-exit if all human players leave so no orphan bots linger
    const othersConnected = room.players.some(
      (p) => p.id !== myId && p.connected && !p.nickname.startsWith('陪练·')
    );
    if (!othersConnected) {
      if (aloneSince === 0) aloneSince = Date.now();
    } else {
      aloneSince = 0;
    }
    return;
  }

  if (msg.type === 'player_pose' && msg.playerId !== myId) {
    enemyPoses.set(msg.playerId, {
      x: msg.x,
      y: msg.y,
      z: msg.z,
      crouching: msg.crouching,
    });
    return;
  }

  if (msg.type === 'respawn_event' && msg.playerId === myId) {
    pos = { ...msg.pos };
    vel = { x: 0, y: 0, z: 0 };
    yaw = msg.yaw;
    pitch = 0;
    alive = true;
    ammo = { ...msg.ammo };
    weapon = 'rifle';
    reloadingUntil = 0;
    return;
  }

  if (msg.type === 'fire_broadcast' && msg.shooterId === myId) {
    ammo[msg.weapon] = msg.shooterAmmo;
    return;
  }

  if (msg.type === 'kill_event') {
    if (msg.victimId === myId && Math.random() < 0.45) {
      setTimeout(() => send({ type: 'quick_chat', phraseId: 'nice' }), 500);
    }
  }
});

ws.on('close', () => {
  console.log('[Saltline Bot] 连接已断开，退出陪练。');
  process.exit(0);
});

// 30Hz AI simulation loop using shared deterministic physics & map raycast
const dt = 1 / 30;
setInterval(() => {
  if (aloneSince > 0 && Date.now() - aloneSince > 8000) {
    console.log('[Saltline Bot] 房间内已无人类玩家，自动退出。');
    ws.close();
    return;
  }
  if (!room || !myId || room.phase !== 'round_active' || !alive) return;
  const now = Date.now();

  if (now >= nextStrafeFlip) {
    strafeDir = Math.random() < 0.5 ? -1 : 1;
    nextStrafeFlip = now + 700 + Math.random() * 1100;
  }

  // Find closest visible enemy
  const eye = { x: pos.x, y: pos.y + PLAYER_PHYSICS.standEyeHeight, z: pos.z };
  let visibleEnemy = null;
  let visibleDist = Infinity;

  for (const [, ep] of enemyPoses.entries()) {
    const targetY = ep.y + (ep.crouching ? 0.85 : 1.32);
    const dx = ep.x - eye.x;
    const dy = targetY - eye.y;
    const dz = ep.z - eye.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < 0.2) continue;
    const dir = { x: dx / d, y: dy / d, z: dz / d };
    const hit = raycastMap(eye, dir, d);
    if (!hit.hit || hit.distance >= d - 0.55) {
      if (d < visibleDist) {
        visibleDist = d;
        visibleEnemy = { x: ep.x, y: targetY, z: ep.z, dist: d };
      }
    }
  }

  let forward = 0;
  let strafe = 0;
  let sprinting = false;
  let ads = false;

  if (visibleEnemy) {
    // Face enemy & strafe tactically
    const dx = visibleEnemy.x - pos.x;
    const dz = visibleEnemy.z - pos.z;
    const desiredYaw = Math.atan2(-dx, -dz);
    let dYaw = desiredYaw - yaw;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    yaw += dYaw * 0.28;

    const dy = visibleEnemy.y - eye.y;
    const horiz = Math.max(0.1, Math.hypot(dx, dz));
    pitch = Math.atan2(dy, horiz);

    // Choose shotgun up close, rifle at mid/long range
    const desiredWeapon = visibleEnemy.dist < 8.5 ? 'shotgun' : 'rifle';
    if (weapon !== desiredWeapon) {
      weapon = desiredWeapon;
      send({ type: 'switch_weapon', weapon });
    }

    ads = weapon === 'rifle' && visibleEnemy.dist > 11;
    strafe = strafeDir * DIFF.strafeRate;
    forward = visibleEnemy.dist > 16 ? 0.55 : visibleEnemy.dist < 5 ? -0.4 : 0;

    // Reload if empty, else fire when aligned
    if (ammo[weapon] <= 0 && reloadingUntil <= now) {
      reloadingUntil = now + WEAPONS[weapon].reloadMs;
      send({ type: 'reload', weapon });
    } else if (
      reloadingUntil <= now &&
      Math.abs(dYaw) < 0.25 &&
      now - lastFireAt >= Math.max(WEAPONS[weapon].fireIntervalMs, DIFF.fireDelayMs)
    ) {
      lastFireAt = now;
      shotId++;
      const jYaw = yaw + (Math.random() - 0.5) * DIFF.aimJitter * 2;
      const jPitch = pitch + (Math.random() - 0.5) * DIFF.aimJitter * 1.4;
      const fireDir = {
        x: -Math.sin(jYaw) * Math.cos(jPitch),
        y: Math.sin(jPitch),
        z: -Math.cos(jYaw) * Math.cos(jPitch),
      };
      send({
        type: 'fire',
        shotId: `bot_${shotId}`,
        seq,
        clientTime: now,
        weapon,
        ads,
        origin: eye,
        dir: fireDir,
      });
    }
  } else {
    // Patrol toward active Saltline Beacon or tactical waypoints
    const goal =
      room.beacon.state === 'active' || room.beacon.state === 'contested'
        ? { x: BEACON_ZONE.x, z: BEACON_ZONE.z }
        : targetWaypoint;

    const dx = goal.x - pos.x;
    const dz = goal.z - pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 2.2) {
      targetWaypoint = WAYPOINTS[Math.floor(Math.random() * WAYPOINTS.length)];
    }

    const desiredYaw = Math.atan2(-dx, -dz);
    let dYaw = desiredYaw - yaw;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    yaw += dYaw * 0.16;
    pitch *= 0.85;

    forward = 1;
    sprinting = dist > 5;
    // Unstick sidestep if blocked by container
    if (Math.hypot(vel.x, vel.z) < 0.8) {
      strafe = strafeDir;
    }
  }

  const res = stepPlayerPhysics(
    pos,
    vel,
    grounded,
    { forward, strafe, yaw, jump: false, crouching: false, sprinting, ads },
    dt
  );
  pos = res.pos;
  vel = res.vel;
  grounded = res.grounded;

  seq++;
  send({
    type: 'pose',
    seq,
    clientTime: now,
    x: pos.x,
    y: pos.y,
    z: pos.z,
    vx: vel.x,
    vy: vel.y,
    vz: vel.z,
    yaw,
    pitch,
    crouching: false,
    ads,
    weapon,
    moving: Math.hypot(vel.x, vel.z) > 0.35,
    oneWayMs: 5,
  });
}, 33);
