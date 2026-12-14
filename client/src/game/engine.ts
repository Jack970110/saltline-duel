import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {
  PLAYER_PHYSICS,
  stepPlayerPhysics,
  type MoveInput,
} from '@shared/map';
import {
  type RoomSnapshot,
  type ServerMessage,
} from '@shared/protocol';
import { WEAPONS, type Vec3, type WeaponId } from '@shared/weapons';
import { SoundEngine } from '../audio/soundEngine';
import type { NetClient } from '../net/netClient';
import { EffectsManager } from './effects';
import { RemotePlayerAvatar } from './remotePlayer';
import { buildShipyardWorld, type ShipyardWorld } from './scene';
import { WeaponViewmodel } from './viewmodel';

const BASE_FOV = 78;
const SPRINT_FOV = 83;

export interface HudTelemetry {
  hp: number;
  shield: number;
  alive: boolean;
  weapon: WeaponId;
  ammo: number;
  magSize: number;
  reloading: boolean;
  reloadProgress: number;
  crosshairSpread: number;
  adsBlend: number;
  pointerLocked: boolean;
  sprinting: boolean;
  crouching: boolean;
  moving: boolean;
}

export interface EngineCallbacks {
  onHudUpdate: (hud: HudTelemetry) => void;
  onPointerLockChange: (locked: boolean) => void;
  onHitmarker: (damage: number, headshot: boolean) => void;
  onDamaged: (angleRad: number, damage: number) => void;
  onQuickChatKey: (index: number) => void;
  onToggleGuide: () => void;
  onActionEvent: (
    action: 'move' | 'sprint' | 'ads' | 'fire' | 'switch' | 'crouch' | 'reload'
  ) => void;
}

export class SaltlineGameEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private bloomEnabled = true;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly world: ShipyardWorld;
  private readonly viewmodel: WeaponViewmodel;
  private readonly effects: EffectsManager;
  private readonly sound: SoundEngine;
  private readonly net: NetClient;
  private readonly callbacks: EngineCallbacks;

  private readonly remotes = new Map<string, RemotePlayerAvatar>();
  private room: RoomSnapshot | null = null;
  private myPlayerId: string | null = null;

  // Local player physics & weapon state
  private pos: Vec3 = { x: 0, y: 0, z: -19.2 };
  private vel: Vec3 = { x: 0, y: 0, z: 0 };
  private grounded = true;
  private yaw = Math.PI;
  private pitch = 0;
  private eyeOffsetY: number = PLAYER_PHYSICS.standEyeHeight;
  private cameraLandingDip = 0;
  private cameraRoll = 0;
  private recoilRecovery = 0;
  private alive = false;
  private hp = 100;
  private shield = 0;
  private weapon: WeaponId = 'rifle';
  private ammo: Record<WeaponId, number> = {
    rifle: WEAPONS.rifle.magSize,
    shotgun: WEAPONS.shotgun.magSize,
  };
  private reloadingUntil = 0;
  private reloadDuration = 1600;
  private lastFireAt = 0;
  private lastDryFireAt = 0;
  private crosshairSpread = 0;
  private footstepDist = 0;
  private isMovingNow = false;
  private isSprintingNow = false;
  private isCrouchingNow = false;

  // Input state
  private readonly keys = new Set<string>();
  private mouseDown = false;
  private fireKeyDown = false;
  private rightMouseDown = false;
  private adsToggled = false;
  private adsToggleMode = false;
  private pointerLocked = false;
  private sensitivity = 0.0022;

  // Net pose publishing
  private poseSeq = 0;
  private shotCounter = 0;
  private lastPoseSentAt = 0;

  // Loop timing
  private rafId: number | null = null;
  private lastFrameMs = performance.now();
  private physicsAccum = 0;
  private lastHudPush = 0;
  private lastCountdownDigit = -1;
  private lastBeaconState: string = 'inactive';

  constructor(
    canvas: HTMLCanvasElement,
    net: NetClient,
    sound: SoundEngine,
    callbacks: EngineCallbacks
  ) {
    this.canvas = canvas;
    this.net = net;
    this.sound = sound;
    this.callbacks = callbacks;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      BASE_FOV,
      window.innerWidth / window.innerHeight,
      0.05,
      460
    );
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    this.world = buildShipyardWorld(this.scene, this.renderer);
    // Post-processing pipeline: RenderPass -> selective UnrealBloomPass -> ACES OutputPass
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.composer.setSize(window.innerWidth, window.innerHeight);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.32,
      0.42,
      0.92
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.viewmodel = new WeaponViewmodel();
    this.camera.add(this.viewmodel.root);
    this.viewmodel.root.visible = false;

    this.effects = new EffectsManager(this.scene);

    this.bindEvents();
    this.startLoop();
  }

  public setSensitivity(sens: number): void {
    this.sensitivity = Math.max(0.0006, Math.min(0.006, sens));
  }

  public getSensitivity(): number {
    return this.sensitivity;
  }

  public setAdsToggleMode(toggle: boolean): void {
    this.adsToggleMode = toggle;
    if (!toggle) this.adsToggled = false;
  }

  public setBloomEnabled(enabled: boolean): void {
    this.bloomEnabled = enabled;
    this.bloomPass.enabled = enabled;
  }

  public requestPointerLock(): void {
    this.sound.unlock();
    if (document.pointerLockElement !== this.canvas) {
      try {
        this.canvas.requestPointerLock();
      } catch {
        // ignore
      }
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement === this.canvas) {
      try {
        document.exitPointerLock();
      } catch {
        // ignore
      }
    }
  }

  public setIdentity(playerId: string | null): void {
    this.myPlayerId = playerId;
    if (!playerId) {
      this.room = null;
      this.clearRemotes();
      this.effects.clearDecals();
      this.viewmodel.root.visible = false;
      this.rightMouseDown = false;
      this.exitPointerLock();
    }
  }

  private clearRemotes(): void {
    for (const avatar of this.remotes.values()) {
      this.scene.remove(avatar.group);
    }
    this.remotes.clear();
  }

  public applyRoomState(room: RoomSnapshot): void {
    const prevPhase = this.room?.phase ?? null;
    const prevRound = this.room?.roundNumber ?? 0;
    this.room = room;

    if (room.roundNumber !== prevRound && room.phase === 'round_active') {
      this.effects.clearDecals();
    }

    if (room.beacon.state !== this.lastBeaconState) {
      if (room.beacon.state === 'active' && this.lastBeaconState === 'inactive') {
        this.sound.playBeaconActive();
      } else if (room.beacon.state === 'captured') {
        this.sound.playBeaconCapture();
      }
      this.lastBeaconState = room.beacon.state;
    }

    if (room.phase === 'match_end' && prevPhase !== 'match_end') {
      this.exitPointerLock();
      this.mouseDown = false;
      this.rightMouseDown = false;
      this.sound.playMatchEnd(room.matchWinnerId === this.myPlayerId);
    }

    if (room.phase === 'lobby') {
      this.exitPointerLock();
      this.mouseDown = false;
      this.rightMouseDown = false;
    }

    const activeIds = new Set<string>();
    const pulseActive =
      room.beacon.pulseUntil !== null &&
      this.net.getServerNow() < room.beacon.pulseUntil &&
      room.beacon.holderPlayerId === this.myPlayerId;

    for (const p of room.players) {
      activeIds.add(p.id);
      if (p.id === this.myPlayerId) {
        const wasAlive = this.alive;
        this.alive = p.alive;
        this.hp = p.hp;
        this.shield = p.shield;
        if (!wasAlive && p.alive) {
          this.pos = { ...p.pos };
          this.vel = { x: 0, y: 0, z: 0 };
          this.yaw = p.yaw;
          this.pitch = 0;
          this.ammo = { ...p.ammo };
          this.weapon = p.weapon;
          this.rightMouseDown = false;
          this.viewmodel.setWeapon(p.weapon);
        }
        if (p.reloadingUntil > this.net.getServerNow()) {
          this.reloadingUntil = p.reloadingUntil;
          this.reloadDuration = WEAPONS[p.weapon].reloadMs;
        } else if (this.reloadingUntil > 0 && p.reloadingUntil === 0) {
          this.reloadingUntil = 0;
          this.ammo = { ...p.ammo };
        }
      } else {
        let avatar = this.remotes.get(p.id);
        if (!avatar) {
          avatar = new RemotePlayerAvatar(p);
          this.remotes.set(p.id, avatar);
          this.scene.add(avatar.group);
        }
        avatar.setAlive(p.alive && p.connected);
        avatar.setPulsed(
          pulseActive && room.beacon.pulsedPlayerIds.includes(p.id)
        );
      }
    }

    for (const [id, avatar] of this.remotes.entries()) {
      if (!activeIds.has(id)) {
        this.scene.remove(avatar.group);
        this.remotes.delete(id);
      }
    }

    this.pushHud();
  }

  public handlePlayerPose(
    msg: Extract<ServerMessage, { type: 'player_pose' }>
  ): void {
    if (msg.playerId === this.myPlayerId) return;
    const avatar = this.remotes.get(msg.playerId);
    if (!avatar) return;
    avatar.applyPose(
      msg.seq,
      { x: msg.x, y: msg.y, z: msg.z },
      { x: msg.vx, y: msg.vy, z: msg.vz },
      msg.yaw,
      msg.pitch,
      msg.crouching,
      msg.weapon,
      msg.moving,
      msg.oneWayMs,
      this.net.getOneWayMs()
    );
  }

  public handleRespawn(
    msg: Extract<ServerMessage, { type: 'respawn_event' }>
  ): void {
    if (msg.playerId === this.myPlayerId) {
      this.pos = { ...msg.pos };
      this.vel = { x: 0, y: 0, z: 0 };
      this.yaw = msg.yaw;
      this.pitch = 0;
      this.alive = true;
      this.hp = msg.hp;
      this.shield = msg.shield;
      this.ammo = { ...msg.ammo };
      this.reloadingUntil = 0;
      this.rightMouseDown = false;
      this.weapon = 'rifle';
      this.viewmodel.setWeapon('rifle');
      this.pushHud();
    } else {
      const avatar = this.remotes.get(msg.playerId);
      if (avatar) {
        avatar.snapTo(msg.pos, msg.yaw, 0, false);
        avatar.setAlive(true);
      }
    }
  }

  public handleFireBroadcast(
    msg: Extract<ServerMessage, { type: 'fire_broadcast' }>
  ): void {
    const isMe = msg.shooterId === this.myPlayerId;
    if (isMe) {
      this.ammo[msg.weapon] = msg.shooterAmmo;
      const muzzle = this.viewmodel.getMuzzleWorldPosition(new THREE.Vector3());
      let impactSfxCount = 0;
      for (const tr of msg.tracers) {
        this.effects.spawnTracer(
          { x: muzzle.x, y: muzzle.y, z: muzzle.z },
          tr.end,
          tr.hitKind === 'player'
        );
        if (tr.hitKind !== 'none') {
          this.effects.spawnImpact(
            tr.end,
            tr.hitKind === 'player',
            tr.normal,
            tr.surface
          );
          if (tr.hitKind === 'wall' && impactSfxCount < 2) {
            this.sound.playSurfaceImpact(tr.surface ?? 'concrete', tr.end);
            impactSfxCount++;
          }
        }
      }
      this.pushHud();
      return;
    }

    const avatar = this.remotes.get(msg.shooterId);
    if (avatar) {
      avatar.triggerMuzzleFlash();
    }
    // 3D HRTF spatialized remote gunfire!
    if (msg.weapon === 'shotgun') {
      this.sound.playShotgunShot(0.92, msg.origin);
    } else {
      this.sound.playRifleShot(0.92, msg.origin);
    }

    let impactSfxCount = 0;
    for (const tr of msg.tracers) {
      this.effects.spawnTracer(msg.origin, tr.end, tr.hitKind === 'player');
      if (tr.hitKind !== 'none') {
        this.effects.spawnImpact(
          tr.end,
          tr.hitKind === 'player',
          tr.normal,
          tr.surface
        );
        if (tr.hitKind === 'wall' && impactSfxCount < 2) {
          this.sound.playSurfaceImpact(tr.surface ?? 'concrete', tr.end);
          impactSfxCount++;
        }
      }
    }
  }

  public handleDamageEvent(
    msg: Extract<ServerMessage, { type: 'damage_event' }>
  ): void {
    if (msg.victimId !== this.myPlayerId) {
      this.remotes.get(msg.victimId)?.triggerHitFlinch(msg.headshot);
    }
    if (msg.attackerId === this.myPlayerId) {
      this.sound.playHitmarker(msg.headshot);
      this.callbacks.onHitmarker(msg.damage, msg.headshot);
    }
    if (msg.victimId === this.myPlayerId) {
      this.hp = msg.remainingHp;
      this.shield = msg.remainingShield;
      this.sound.playDamaged();
      const dx = msg.attackerPos.x - this.pos.x;
      const dz = msg.attackerPos.z - this.pos.z;
      const worldAngle = Math.atan2(dx, -dz);
      const relAngle = worldAngle + this.yaw;
      this.callbacks.onDamaged(relAngle, msg.damage);
      this.pushHud();
    }
  }

  public handleKillEvent(
    msg: Extract<ServerMessage, { type: 'kill_event' }>
  ): void {
    if (msg.killerId === this.myPlayerId) {
      this.sound.playKill();
    }
    if (msg.victimId === this.myPlayerId) {
      this.alive = false;
      this.mouseDown = false;
      this.fireKeyDown = false;
      this.rightMouseDown = false;
      this.adsToggled = false;
      this.pushHud();
    } else {
      const victim = this.remotes.get(msg.victimId);
      if (victim) {
        victim.triggerDeath();
        this.sound.playDeathFall(victim.getWorldPos());
      }
    }
  }

  private bindEvents(): void {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.composer.setSize(window.innerWidth, window.innerHeight);
      this.bloomPass.setSize(window.innerWidth, window.innerHeight);
    });

    // Prevent browser context menu when right-clicking to ADS!
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('contextmenu', (e) => {
      if (this.pointerLocked) e.preventDefault();
    });

    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      if (!this.pointerLocked) {
        this.mouseDown = false;
        this.fireKeyDown = false;
        this.rightMouseDown = false;
        this.adsToggled = false;
        this.keys.clear();
      }
      this.callbacks.onPointerLockChange(this.pointerLocked);
      this.pushHud();
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.pointerLocked) return;
      const phase = this.room?.phase;
      if (phase !== 'round_active' && phase !== 'countdown') return;
      const adsSensScale = 1 - this.viewmodel.getAdsBlend() * 0.44;
      const effSens = this.sensitivity * adsSensScale;
      this.yaw -= e.movementX * effSens;
      this.pitch = Math.max(
        -Math.PI * 0.47,
        Math.min(Math.PI * 0.47, this.pitch - e.movementY * effSens)
      );
      this.viewmodel.addLookSway(e.movementX, e.movementY);
    });

    window.addEventListener('mousedown', (e) => {
      if (!this.pointerLocked) return;
      this.sound.unlock();
      if (e.button === 0) {
        this.mouseDown = true;
        this.tryFire();
      } else if (e.button === 2) {
        if (this.adsToggleMode) {
          this.adsToggled = !this.adsToggled;
        } else {
          this.rightMouseDown = true;
        }
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseDown = false;
      if (e.button === 2) this.rightMouseDown = false;
    });

    window.addEventListener(
      'wheel',
      (e) => {
        if (!this.pointerLocked || !this.alive) return;
        if (Math.abs(e.deltaY) < 4) return;
        this.switchWeapon(this.weapon === 'rifle' ? 'shotgun' : 'rifle');
      },
      { passive: true }
    );

    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      this.keys.add(e.code);

      if (!this.room || !this.myPlayerId) return;

      // Quick tactical chat keys Z / X / V / B (C is now ergonomic Crouch!)
      if (e.code === 'KeyZ') this.callbacks.onQuickChatKey(0);
      if (e.code === 'KeyX') this.callbacks.onQuickChatKey(1);
      if (e.code === 'KeyV') this.callbacks.onQuickChatKey(2);
      if (e.code === 'KeyB') this.callbacks.onQuickChatKey(3);
      if (e.code === 'KeyH') this.callbacks.onToggleGuide();

      if (!this.pointerLocked || !this.alive) return;

      if (e.code === 'Digit1') this.switchWeapon('rifle');
      if (e.code === 'Digit2') this.switchWeapon('shotgun');
      if (e.code === 'KeyQ') {
        this.switchWeapon(this.weapon === 'rifle' ? 'shotgun' : 'rifle');
      }
      if (e.code === 'KeyR') this.tryReload();
      // Trackpad-friendly controls: E toggles 3D Holographic ADS, F fires weapon!
      if (e.code === 'KeyE' && !e.repeat) {
        this.adsToggled = !this.adsToggled;
      }
      if (e.code === 'KeyF') {
        this.sound.unlock();
        if (!this.fireKeyDown) {
          this.fireKeyDown = true;
          this.tryFire();
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'KeyF') {
        this.fireKeyDown = false;
      }
    });
  }

  private switchWeapon(next: WeaponId): void {
    if (this.weapon === next) return;
    this.weapon = next;
    this.reloadingUntil = 0;
    this.adsToggled = false;
    this.viewmodel.setWeapon(next);
    this.sound.playWeaponSwitch();
    this.net.send({ type: 'switch_weapon', weapon: next });
    this.callbacks.onActionEvent('switch');
    this.pushHud();
  }

  private tryReload(): void {
    const now = this.net.getServerNow();
    if (this.reloadingUntil > now) return;
    const spec = WEAPONS[this.weapon];
    if (this.ammo[this.weapon] >= spec.magSize) return;
    this.reloadingUntil = now + spec.reloadMs;
    this.reloadDuration = spec.reloadMs;
    this.adsToggled = false;
    this.sound.playReload();
    this.net.send({ type: 'reload', weapon: this.weapon });
    this.callbacks.onActionEvent('reload');
    this.pushHud();
  }

  private isAdsActive(): boolean {
    return (
      (this.rightMouseDown || this.adsToggled) &&
      this.alive &&
      this.reloadingUntil <= this.net.getServerNow() &&
      this.room?.phase === 'round_active'
    );
  }

  private tryFire(): void {
    if (this.room?.phase !== 'round_active' || !this.alive) return;
    const nowPerf = performance.now();
    const serverNow = this.net.getServerNow();
    const spec = WEAPONS[this.weapon];

    if (this.reloadingUntil > serverNow) return;
    if (nowPerf - this.lastFireAt < spec.fireIntervalMs) return;

    if (this.ammo[this.weapon] <= 0) {
      if (nowPerf - this.lastDryFireAt > 280) {
        this.sound.playDryFire();
        this.lastDryFireAt = nowPerf;
      }
      this.tryReload();
      return;
    }

    this.lastFireAt = nowPerf;
    this.ammo[this.weapon]--;
    this.shotCounter++;
    this.callbacks.onActionEvent('fire');

    const ads = this.isAdsActive();

    if (this.weapon === 'shotgun') {
      this.sound.playShotgunShot(1.0);
    } else {
      this.sound.playRifleShot(1.0);
    }
    this.viewmodel.triggerFire(this.weapon);
    this.crosshairSpread = Math.min(
      1,
      this.crosshairSpread + (this.weapon === 'shotgun' ? 0.78 : 0.3) * (ads ? 0.45 : 1)
    );

    // Eject spinning brass / 12ga shell casing + subtle barrel smoke
    const ejectPos = this.viewmodel.getEjectionPortWorldPosition(
      new THREE.Vector3()
    );
    const muzzlePos = this.viewmodel.getMuzzleWorldPosition(new THREE.Vector3());
    const rightVec = new THREE.Vector3(1, 0, 0).applyQuaternion(
      this.camera.quaternion
    );
    const upVec = new THREE.Vector3(0, 1, 0).applyQuaternion(
      this.camera.quaternion
    );
    const fwdVec = new THREE.Vector3(0, 0, -1).applyQuaternion(
      this.camera.quaternion
    );
    this.effects.spawnShellCasing(
      ejectPos,
      rightVec,
      upVec,
      fwdVec,
      this.weapon === 'shotgun'
    );
    this.effects.spawnMuzzleSmoke(muzzlePos, fwdVec);

    const origin: Vec3 = {
      x: this.pos.x,
      y: this.pos.y + this.eyeOffsetY,
      z: this.pos.z,
    };
    const dir: Vec3 = {
      x: -Math.sin(this.yaw) * Math.cos(this.pitch),
      y: Math.sin(this.pitch),
      z: -Math.cos(this.yaw) * Math.cos(this.pitch),
    };

    this.publishPose(true);

    this.net.send({
      type: 'fire',
      shotId: `${this.myPlayerId ?? 'm'}_${this.shotCounter}`,
      seq: this.poseSeq,
      clientTime: Date.now(),
      weapon: this.weapon,
      ads,
      origin,
      dir,
    });

    // Punchy recoil kick (tighter while ADSing) + smooth recovery reservoir
    const recoilScale = ads ? 0.68 : 1.0;
    const kickPitch = spec.recoilPitch * recoilScale;
    this.pitch = Math.min(Math.PI * 0.47, this.pitch + kickPitch);
    this.recoilRecovery = Math.min(0.08, this.recoilRecovery + kickPitch * 0.55);
    this.yaw += (Math.random() - 0.5) * spec.recoilYaw * 2 * recoilScale;

    if (this.ammo[this.weapon] <= 0) {
      this.tryReload();
    }
    this.pushHud();
  }

  private publishPose(urgent = false): void {
    if (!this.room || this.room.phase !== 'round_active' || !this.alive) return;
    const now = performance.now();
    const minGap = urgent ? 16 : 33;
    if (now - this.lastPoseSentAt < minGap) return;
    this.lastPoseSentAt = now;
    this.poseSeq++;

    const crouching =
      this.keys.has('ControlLeft') ||
      this.keys.has('ControlRight') ||
      this.keys.has('KeyC');
    const moving = Math.hypot(this.vel.x, this.vel.z) > 0.35;

    this.net.send({
      type: 'pose',
      seq: this.poseSeq,
      clientTime: Date.now(),
      x: this.pos.x,
      y: this.pos.y,
      z: this.pos.z,
      vx: this.vel.x,
      vy: this.vel.y,
      vz: this.vel.z,
      yaw: this.yaw,
      pitch: this.pitch,
      crouching,
      ads: this.isAdsActive(),
      weapon: this.weapon,
      moving,
      oneWayMs: this.net.getOneWayMs(),
    });
  }

  private pushHud(): void {
    const serverNow = this.net.getServerNow();
    const reloading = this.reloadingUntil > serverNow;
    const reloadProgress = reloading
      ? Math.max(
          0,
          Math.min(
            1,
            1 -
              (this.reloadingUntil - serverNow) /
                Math.max(1, this.reloadDuration)
          )
        )
      : 0;
    this.callbacks.onHudUpdate({
      hp: this.hp,
      shield: this.shield,
      alive: this.alive,
      weapon: this.weapon,
      ammo: this.ammo[this.weapon],
      magSize: WEAPONS[this.weapon].magSize,
      reloading,
      reloadProgress,
      crosshairSpread: this.crosshairSpread,
      adsBlend: this.viewmodel.getAdsBlend(),
      pointerLocked: this.pointerLocked,
      sprinting: this.isSprintingNow,
      crouching: this.isCrouchingNow,
      moving: this.isMovingNow,
    });
  }

  private startLoop(): void {
    const tick = (nowMs: number) => {
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;
      const timeSec = nowMs * 0.001;

      const phase = this.room?.phase ?? 'lobby';
      const inFirstPerson =
        this.myPlayerId !== null &&
        (phase === 'countdown' || phase === 'round_active' || phase === 'round_end');

      // Countdown audio pips
      if (phase === 'countdown' && this.room?.phaseEndsAt) {
        const remainSec = Math.ceil(
          (this.room.phaseEndsAt - this.net.getServerNow()) / 1000
        );
        if (
          remainSec !== this.lastCountdownDigit &&
          remainSec >= 1 &&
          remainSec <= 3
        ) {
          this.lastCountdownDigit = remainSec;
          this.sound.playCountdownBeep(false);
        }
      } else if (phase === 'round_active' && this.lastCountdownDigit !== 0) {
        this.lastCountdownDigit = 0;
        this.sound.playCountdownBeep(true);
      } else if (phase === 'lobby' || phase === 'match_end') {
        this.lastCountdownDigit = -1;
      }

      if (inFirstPerson && this.alive) {
        this.viewmodel.root.visible = true;
        const serverNow = this.net.getServerNow();
        const reloading = this.reloadingUntil > serverNow;
        const reloadProgress = reloading
          ? Math.max(
              0,
              Math.min(
                1,
                1 -
                  (this.reloadingUntil - serverNow) /
                    Math.max(1, this.reloadDuration)
              )
            )
          : 0;

        const crouching =
          this.keys.has('ControlLeft') ||
          this.keys.has('ControlRight') ||
          this.keys.has('KeyC');
        const forward =
          (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
        const strafe =
          (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
        const sprintKey =
          this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
        if (sprintKey && forward > 0 && !crouching) {
          this.adsToggled = false;
        }
        const firingNow = this.mouseDown || this.fireKeyDown;
        const wantSprint =
          sprintKey &&
          forward > 0 &&
          !crouching &&
          !this.rightMouseDown &&
          !this.adsToggled &&
          !firingNow &&
          !reloading;
        const effectiveAds =
          (this.rightMouseDown || this.adsToggled) &&
          !reloading &&
          phase === 'round_active';
        this.isMovingNow = Math.abs(forward) > 0 || Math.abs(strafe) > 0;
        this.isSprintingNow = wantSprint;
        this.isCrouchingNow = crouching;
        if (phase === 'round_active' && this.pointerLocked) {
          if (this.isMovingNow) this.callbacks.onActionEvent('move');
          if (wantSprint) this.callbacks.onActionEvent('sprint');
          if (effectiveAds) this.callbacks.onActionEvent('ads');
          if (crouching) this.callbacks.onActionEvent('crouch');
        }

        if (phase === 'round_active') {
          this.physicsAccum += dt;
          const fixedStep = 1 / 60;

          const moveInput: MoveInput = {
            forward,
            strafe,
            yaw: this.yaw,
            jump: this.keys.has('Space'),
            crouching,
            sprinting: wantSprint,
            ads: effectiveAds,
          };

          let jumpedThisFrame = false;
          while (this.physicsAccum >= fixedStep) {
            const wasGrounded = this.grounded;
            const prevVy = this.vel.y;
            const prevPos = this.pos;
            const res = stepPlayerPhysics(
              this.pos,
              this.vel,
              this.grounded,
              moveInput,
              fixedStep
            );
            this.pos = res.pos;
            this.vel = res.vel;
            this.grounded = res.grounded;

            if (wasGrounded && !this.grounded && this.vel.y > 1) {
              jumpedThisFrame = true;
            }
            // Landing camera & viewmodel dip when hitting deck from a fall
            if (!wasGrounded && this.grounded && prevVy < -2.4) {
              const impact = Math.abs(prevVy);
              this.cameraLandingDip = Math.min(0.18, impact * 0.018);
              this.viewmodel.triggerLanding(impact);
              this.sound.playFootstep(this.pos.y > 0.35);
            }

            if (this.grounded) {
              const stepDist = Math.hypot(
                this.pos.x - prevPos.x,
                this.pos.z - prevPos.z
              );
              this.footstepDist += stepDist;
              const strideLen = wantSprint ? 2.55 : crouching ? 1.85 : 2.2;
              if (this.footstepDist > strideLen) {
                this.footstepDist = 0;
                this.sound.playFootstep(this.pos.y > 0.35);
              }
            }
            this.physicsAccum -= fixedStep;
          }

          const targetEye = crouching
            ? PLAYER_PHYSICS.crouchEyeHeight
            : PLAYER_PHYSICS.standEyeHeight;
          this.eyeOffsetY += (targetEye - this.eyeOffsetY) * Math.min(1, dt * 16);

          if (firingNow && WEAPONS[this.weapon].automatic) {
            this.tryFire();
          }

          this.publishPose(jumpedThisFrame);
        } else {
          this.physicsAccum = 0;
          this.eyeOffsetY = PLAYER_PHYSICS.standEyeHeight;
        }

        // Smooth camera landing dip, strafe tilt, and recoil recovery
        this.cameraLandingDip *= Math.exp(-dt * 14);
        const targetRoll =
          -strafe * (effectiveAds ? 0.008 : 0.022) * (this.grounded ? 1 : 0.4);
        this.cameraRoll += (targetRoll - this.cameraRoll) * Math.min(1, dt * 11);

        if (this.recoilRecovery > 0.0005 && !firingNow) {
          const recStep = this.recoilRecovery * Math.min(1, dt * 8);
          this.pitch = Math.max(-Math.PI * 0.47, this.pitch - recStep);
          this.recoilRecovery -= recStep;
        }

        const speedRatio = Math.min(
          1.35,
          Math.hypot(this.vel.x, this.vel.z) / PLAYER_PHYSICS.walkSpeed
        );
        this.viewmodel.update(
          dt,
          speedRatio,
          this.grounded,
          reloading,
          reloadProgress,
          effectiveAds,
          wantSprint
        );

        // Smooth dynamic FOV (ADS zoom & Sprint widen)
        const adsB = this.viewmodel.getAdsBlend();
        const targetFov =
          adsB > 0.01
            ? BASE_FOV + (WEAPONS[this.weapon].adsFov - BASE_FOV) * adsB
            : wantSprint && speedRatio > 0.7
              ? SPRINT_FOV
              : BASE_FOV;
        if (Math.abs(this.camera.fov - targetFov) > 0.05) {
          this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 13);
          this.camera.updateProjectionMatrix();
        }

        this.camera.position.set(
          this.pos.x,
          this.pos.y + this.eyeOffsetY - this.cameraLandingDip,
          this.pos.z
        );
        this.camera.rotation.set(this.pitch, this.yaw, this.cameraRoll, 'YXZ');
        this.sound.updateListener(
          {
            x: this.pos.x,
            y: this.pos.y + this.eyeOffsetY,
            z: this.pos.z,
          },
          this.yaw,
          this.pitch
        );
      } else {
        this.viewmodel.root.visible = false;
        if (Math.abs(this.camera.fov - BASE_FOV) > 0.1) {
          this.camera.fov = BASE_FOV;
          this.camera.updateProjectionMatrix();
        }
        const orbitAngle = timeSec * 0.14;
        this.camera.position.set(
          Math.cos(orbitAngle) * 23,
          13.5 + Math.sin(timeSec * 0.25) * 1.4,
          Math.sin(orbitAngle) * 26
        );
        this.camera.lookAt(0, 1.4, 0);
      }

      this.crosshairSpread *= Math.exp(-dt * 11);

      for (const avatar of this.remotes.values()) {
        avatar.update(dt, (footPos, onMetal) => {
          if (this.alive && this.room?.phase === 'round_active') {
            this.sound.playFootstep(onMetal, footPos);
          }
        });
      }
      this.effects.update(dt);

      const holderColor = this.room?.beacon.holderPlayerId
        ? this.room.players.find(
            (p) => p.id === this.room?.beacon.holderPlayerId
          )?.color
        : undefined;
      this.world.update(timeSec, this.room?.beacon ?? null, holderColor);

      if (this.bloomEnabled) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }

      if (nowMs - this.lastHudPush > 55) {
        this.lastHudPush = nowMs;
        this.pushHud();
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public dispose(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.world.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
