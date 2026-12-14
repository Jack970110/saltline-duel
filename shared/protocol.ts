import type { Vec3, WeaponId } from './weapons.js';

export const PROTOCOL_VERSION = 'saltline-duel-v1';

export type GameMode = 'duel' | 'deathmatch';

export type RoomPhase =
  | 'lobby'
  | 'countdown'
  | 'round_active'
  | 'round_end'
  | 'match_end';

export type BeaconState = 'inactive' | 'active' | 'contested' | 'captured';

export interface QuickChatPreset {
  id: string;
  key: string;
  text: string;
}

export const QUICK_CHAT_PRESETS: QuickChatPreset[] = [
  { id: 'nice', key: '1', text: '漂亮！' },
  { id: 'close', key: '2', text: '差一点！' },
  { id: 'mid', key: '3', text: '中路信标见！' },
  { id: 'rematch', key: '4', text: '再来一局！' },
];

export const SEAT_COLORS = ['#38bdf8', '#fb923c', '#34d399', '#e879f9'] as const;
export const SEAT_COLOR_NAMES = ['海湾蓝', '信号橙', '航标绿', '脉冲紫'] as const;

export interface MatchRules {
  duelRoundsToWin: number;
  duelRoundDurationSec: number;
  deathmatchKillsToWin: number;
  maxPlayers: number;
  countdownSec: number;
  roundRecapSec: number;
  respawnDelaySec: number;
  reconnectGraceSec: number;
}

export const DEFAULT_RULES: MatchRules = {
  duelRoundsToWin: 5,
  duelRoundDurationSec: 45,
  deathmatchKillsToWin: 10,
  maxPlayers: 4,
  countdownSec: 3,
  roundRecapSec: 3.2,
  respawnDelaySec: 2.8,
  reconnectGraceSec: 45,
};

export interface PlayerPublicState {
  id: string;
  seatIndex: number;
  nickname: string;
  color: string;
  colorName: string;
  isHost: boolean;
  ready: boolean;
  connected: boolean;
  alive: boolean;
  hp: number;
  shield: number;
  weapon: WeaponId;
  ammo: Record<WeaponId, number>;
  reloadingUntil: number;
  pos: Vec3;
  yaw: number;
  pitch: number;
  crouching: boolean;
  kills: number;
  deaths: number;
  roundWins: number;
  headshots: number;
  shotsFired: number;
  shotsHit: number;
  beaconsCaptured: number;
  pingMs: number;
  rematchVoted: boolean;
  respawnAt: number | null;
}

export interface BeaconSnapshot {
  state: BeaconState;
  progress: number; // 0..1
  capturingPlayerId: string | null;
  holderPlayerId: string | null;
  activatesAt: number | null;
  pulseUntil: number | null;
  pulsedPlayerIds: string[];
}

export interface RoomSnapshot {
  roomCode: string;
  mode: GameMode;
  phase: RoomPhase;
  roundNumber: number;
  phaseStartedAt: number;
  phaseEndsAt: number | null;
  serverTime: number;
  lastRoundWinnerId: string | null;
  lastRoundReason: string | null;
  matchWinnerId: string | null;
  beacon: BeaconSnapshot;
  players: PlayerPublicState[];
}

export interface TracerSnapshot {
  end: Vec3;
  hitKind: 'none' | 'wall' | 'player';
  normal?: Vec3;
  surface?: 'metal' | 'concrete';
  hitPlayerId?: string;
  headshot?: boolean;
  damage?: number;
}

// Client -> Server messages
export type ClientMessage =
  | {
      type: 'create_room';
      protocol: string;
      nickname: string;
      mode?: GameMode;
    }
  | {
      type: 'join_room';
      protocol: string;
      roomCode: string;
      nickname: string;
      resumeToken?: string;
    }
  | {
      type: 'set_ready';
      ready: boolean;
    }
  | {
      type: 'set_mode';
      mode: GameMode;
    }
  | {
      type: 'start_match';
    }
  | {
      type: 'pose';
      seq: number;
      clientTime: number;
      x: number;
      y: number;
      z: number;
      vx: number;
      vy: number;
      vz: number;
      yaw: number;
      pitch: number;
      crouching: boolean;
      ads?: boolean;
      weapon: WeaponId;
      moving: boolean;
      oneWayMs: number;
    }
  | {
      type: 'fire';
      shotId: string;
      seq: number;
      clientTime: number;
      weapon: WeaponId;
      ads?: boolean;
      origin: Vec3;
      dir: Vec3;
    }
  | {
      type: 'reload';
      weapon: WeaponId;
    }
  | {
      type: 'switch_weapon';
      weapon: WeaponId;
    }
  | {
      type: 'quick_chat';
      phraseId: string;
    }
  | {
      type: 'vote_rematch';
      vote: boolean;
    }
  | {
      type: 'return_lobby';
    }
  | {
      type: 'ping';
      clientTime: number;
    };

// Server -> Client messages
export type ServerMessage =
  | {
      type: 'welcome';
      protocol: string;
      playerId: string;
      seatIndex: number;
      roomCode: string;
      resumeToken: string;
      serverTime: number;
      rules: MatchRules;
      room: RoomSnapshot;
    }
  | {
      type: 'room_state';
      room: RoomSnapshot;
    }
  | {
      type: 'player_pose';
      playerId: string;
      seq: number;
      serverTime: number;
      oneWayMs: number;
      x: number;
      y: number;
      z: number;
      vx: number;
      vy: number;
      vz: number;
      yaw: number;
      pitch: number;
      crouching: boolean;
      ads?: boolean;
      weapon: WeaponId;
      moving: boolean;
    }
  | {
      type: 'fire_broadcast';
      shooterId: string;
      shotId: string;
      weapon: WeaponId;
      origin: Vec3;
      tracers: TracerSnapshot[];
      shooterAmmo: number;
    }
  | {
      type: 'damage_event';
      victimId: string;
      attackerId: string;
      damage: number;
      headshot: boolean;
      remainingHp: number;
      remainingShield: number;
      attackerPos: Vec3;
    }
  | {
      type: 'kill_event';
      killerId: string;
      killerName: string;
      victimId: string;
      victimName: string;
      weapon: WeaponId;
      headshot: boolean;
      roundOver: boolean;
    }
  | {
      type: 'respawn_event';
      playerId: string;
      pos: Vec3;
      yaw: number;
      hp: number;
      shield: number;
      ammo: Record<WeaponId, number>;
    }
  | {
      type: 'quick_chat_broadcast';
      playerId: string;
      nickname: string;
      color: string;
      text: string;
      timestamp: number;
    }
  | {
      type: 'pong';
      clientTime: number;
      serverTime: number;
    }
  | {
      type: 'error';
      code: string;
      message: string;
    };
