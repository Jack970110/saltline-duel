import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type GameMode,
  type MatchRules,
  type RoomSnapshot,
  type ServerMessage,
} from '@shared/protocol';

export type ConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting';

export interface NetClientCallbacks {
  onStatusChange: (status: ConnectionStatus) => void;
  onWelcome: (msg: Extract<ServerMessage, { type: 'welcome' }>) => void;
  onRoomState: (room: RoomSnapshot) => void;
  onPlayerPose: (msg: Extract<ServerMessage, { type: 'player_pose' }>) => void;
  onFireBroadcast: (
    msg: Extract<ServerMessage, { type: 'fire_broadcast' }>
  ) => void;
  onDamageEvent: (
    msg: Extract<ServerMessage, { type: 'damage_event' }>
  ) => void;
  onKillEvent: (msg: Extract<ServerMessage, { type: 'kill_event' }>) => void;
  onRespawnEvent: (
    msg: Extract<ServerMessage, { type: 'respawn_event' }>
  ) => void;
  onQuickChat: (
    msg: Extract<ServerMessage, { type: 'quick_chat_broadcast' }>
  ) => void;
  onError: (code: string, message: string) => void;
}

const SESSION_KEY = 'saltline_duel_session_v1';

interface SavedSession {
  roomCode: string;
  resumeToken: string;
  nickname: string;
}

export class NetClient {
  private ws: WebSocket | null = null;
  private readonly callbacks: NetClientCallbacks;
  private status: ConnectionStatus = 'disconnected';
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private oneWayMs = 0;
  private rttMs = 0;
  private serverOffsetMs = 0;
  private endpointUrl: string | null = null;
  private shouldReconnect = false;
  private pendingAction: (() => void) | null = null;

  public playerId: string | null = null;
  public roomCode: string | null = null;
  public rules: MatchRules | null = null;

  constructor(callbacks: NetClientCallbacks) {
    this.callbacks = callbacks;
  }

  public getOneWayMs(): number {
    return this.oneWayMs;
  }

  public getRttMs(): number {
    return this.rttMs;
  }

  public getServerNow(): number {
    return Date.now() + this.serverOffsetMs;
  }

  public getSavedSession(): SavedSession | null {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as SavedSession;
    } catch {
      return null;
    }
  }

  public clearSavedSession(): void {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
  }

  private saveSession(s: SavedSession): void {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
    } catch {
      // ignore
    }
  }

  private setStatus(next: ConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.callbacks.onStatusChange(next);
  }

  private async resolveEndpoint(): Promise<string> {
    if (this.endpointUrl) return this.endpointUrl;
    try {
      const resp = await fetch('./multiplayer.json', { cache: 'no-store' });
      if (resp.ok) {
        const cfg = (await resp.json()) as { signalingUrl?: string };
        if (cfg.signalingUrl && /^wss?:\/\//.test(cfg.signalingUrl)) {
          this.endpointUrl = cfg.signalingUrl;
          return this.endpointUrl;
        }
      }
    } catch {
      // Fallback to same-origin /ws
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    this.endpointUrl = `${proto}//${window.location.host}/ws`;
    return this.endpointUrl;
  }

  private async ensureConnected(onReady: () => void): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      onReady();
      return;
    }
    this.pendingAction = onReady;
    const url = await this.resolveEndpoint();
    this.openSocket(url, false);
  }

  private openSocket(url: string, isReconnect: boolean): void {
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
    }

    this.setStatus(isReconnect ? 'reconnecting' : 'connecting');
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.setStatus('connected');
      this.startPingLoop();
      if (isReconnect) {
        const saved = this.getSavedSession();
        if (saved) {
          this.send({
            type: 'join_room',
            protocol: PROTOCOL_VERSION,
            roomCode: saved.roomCode,
            nickname: saved.nickname,
            resumeToken: saved.resumeToken,
          });
        }
      } else if (this.pendingAction) {
        const fn = this.pendingAction;
        this.pendingAction = null;
        fn();
      }
    };

    ws.onmessage = (evt) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(evt.data)) as ServerMessage;
      } catch {
        return;
      }
      this.handleServerMessage(msg);
    };

    ws.onclose = () => {
      this.stopPingLoop();
      if (this.shouldReconnect && this.getSavedSession()) {
        this.setStatus('reconnecting');
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => {
          if (this.shouldReconnect && this.endpointUrl) {
            this.openSocket(this.endpointUrl, true);
          }
        }, 1200);
      } else {
        this.setStatus('disconnected');
      }
    };

    ws.onerror = () => {
      // onclose handles cleanup/reconnect
    };
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'welcome': {
        this.playerId = msg.playerId;
        this.roomCode = msg.roomCode;
        this.rules = msg.rules;
        this.shouldReconnect = true;
        this.serverOffsetMs = msg.serverTime - Date.now();
        const me = msg.room.players.find((p) => p.id === msg.playerId);
        this.saveSession({
          roomCode: msg.roomCode,
          resumeToken: msg.resumeToken,
          nickname: me?.nickname ?? '干员',
        });
        this.callbacks.onWelcome(msg);
        break;
      }
      case 'room_state':
        this.serverOffsetMs = msg.room.serverTime - Date.now();
        this.callbacks.onRoomState(msg.room);
        break;
      case 'player_pose':
        this.callbacks.onPlayerPose(msg);
        break;
      case 'fire_broadcast':
        this.callbacks.onFireBroadcast(msg);
        break;
      case 'damage_event':
        this.callbacks.onDamageEvent(msg);
        break;
      case 'kill_event':
        this.callbacks.onKillEvent(msg);
        break;
      case 'respawn_event':
        this.callbacks.onRespawnEvent(msg);
        break;
      case 'quick_chat_broadcast':
        this.callbacks.onQuickChat(msg);
        break;
      case 'pong': {
        const rtt = Math.max(0, Date.now() - msg.clientTime);
        this.rttMs = this.rttMs === 0 ? rtt : this.rttMs * 0.7 + rtt * 0.3;
        this.oneWayMs = Math.round(this.rttMs * 0.5);
        this.serverOffsetMs = msg.serverTime - (msg.clientTime + this.oneWayMs);
        break;
      }
      case 'error':
        if (msg.code === 'room_not_found') {
          this.shouldReconnect = false;
          this.clearSavedSession();
        }
        this.callbacks.onError(msg.code, msg.message);
        break;
    }
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.send({ type: 'ping', clientTime: Date.now() });
    this.pingTimer = setInterval(() => {
      this.send({ type: 'ping', clientTime: Date.now() });
    }, 1000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  public send(msg: ClientMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
  }

  public async createRoom(nickname: string, mode: GameMode): Promise<void> {
    this.clearSavedSession();
    await this.ensureConnected(() => {
      this.send({
        type: 'create_room',
        protocol: PROTOCOL_VERSION,
        nickname,
        mode,
      });
    });
  }

  public async joinRoom(
    roomCode: string,
    nickname: string,
    resumeToken?: string
  ): Promise<void> {
    await this.ensureConnected(() => {
      this.send({
        type: 'join_room',
        protocol: PROTOCOL_VERSION,
        roomCode: roomCode.trim().toUpperCase(),
        nickname,
        resumeToken,
      });
    });
  }

  public disconnectAndLeave(): void {
    this.shouldReconnect = false;
    this.clearSavedSession();
    this.stopPingLoop();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.playerId = null;
    this.roomCode = null;
    this.setStatus('disconnected');
  }
}
