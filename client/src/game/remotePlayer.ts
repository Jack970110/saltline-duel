import * as THREE from 'three';
import type { PlayerPublicState } from '@shared/protocol';
import type { Vec3, WeaponId } from '@shared/weapons';

const MAX_LEAD_SEC = 0.18;
const SMOOTH_TIME_SEC = 0.06;
const SNAP_DISTANCE = 1.85;
const DEATH_HOLD_SEC = 1.65;

function makeLabelTexture(name: string, color: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 64);

  ctx.fillStyle = 'rgba(13, 19, 26, 0.8)';
  ctx.fillRect(16, 12, 224, 40);
  ctx.fillStyle = color;
  ctx.fillRect(16, 12, 6, 40);

  ctx.fillStyle = '#f1f5f9';
  ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name.slice(0, 12), 132, 33);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class RemotePlayerAvatar {
  public readonly id: string;
  public readonly group = new THREE.Group();

  // Root pivot that collapses on death without breaking world position
  private readonly characterPivot = new THREE.Group();
  private readonly upperBodyPivot = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly gunPivot = new THREE.Group();
  private readonly leftHip = new THREE.Group();
  private readonly rightHip = new THREE.Group();
  private readonly muzzleFlash: THREE.Mesh;
  private readonly nameSprite: THREE.Sprite;
  private readonly sonarBeacon: THREE.Mesh;
  private readonly rifleGroup = new THREE.Group();
  private readonly shotgunGroup = new THREE.Group();

  // Netcode projection + exponential offset smoothing state
  private lastSeq = -1;
  private basePos: Vec3 = { x: 0, y: 0, z: 0 };
  private baseVel: Vec3 = { x: 0, y: 0, z: 0 };
  private baseReceivedAt = 0;
  private baseLeadMs = 0;
  private drawnOffset: Vec3 = { x: 0, y: 0, z: 0 };
  private targetYaw = 0;
  private currentYaw = 0;
  private targetPitch = 0;
  private currentPitch = 0;
  private crouching = false;
  private crouchBlend = 0;
  private moving = false;
  private stridePhase = 0;
  private lastStepSign = 1;
  private flashTimer = 0;

  // Hit flinch & death fall animation states
  private hitFlashTimer = 0;
  private flinchPitch = 0;
  private flinchTwist = 0;
  private flinchVel = 0;
  private dying = false;
  private deathTimer = 0;
  private deathFallDir = 1;

  private alive = true;
  private torsoMat: THREE.MeshStandardMaterial;

  constructor(initial: PlayerPublicState) {
    this.id = initial.id;
    const teamColor = new THREE.Color(initial.color);

    const armorDark = new THREE.MeshStandardMaterial({
      color: '#1e252e',
      roughness: 0.52,
      metalness: 0.45,
    });
    const clothMat = new THREE.MeshStandardMaterial({
      color: '#2b3642',
      roughness: 0.78,
      metalness: 0.12,
    });
    this.torsoMat = new THREE.MeshStandardMaterial({
      color: '#2e3b4a',
      roughness: 0.48,
      metalness: 0.38,
    });
    const pouchMat = new THREE.MeshStandardMaterial({
      color: '#394552',
      roughness: 0.72,
      metalness: 0.18,
    });
    const teamMat = new THREE.MeshStandardMaterial({
      color: teamColor,
      emissive: teamColor,
      emissiveIntensity: 0.42,
      roughness: 0.34,
      metalness: 0.32,
    });
    // Slightly emissive visor catches UnrealBloomPass for sharp tactical silhouette
    const visorMat = new THREE.MeshBasicMaterial({
      color: teamColor.clone().multiplyScalar(1.35),
    });

    // === Articulated Legs (hip pivot at y=0.76) ===
    const buildLeg = (hipGroup: THREE.Group, xPos: number) => {
      hipGroup.position.set(xPos, 0.76, 0);
      const thigh = new THREE.Mesh(
        new THREE.BoxGeometry(0.17, 0.38, 0.19),
        clothMat
      );
      thigh.position.y = -0.19;
      thigh.castShadow = true;
      hipGroup.add(thigh);

      const kneePad = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.13, 0.08),
        armorDark
      );
      kneePad.position.set(0, -0.38, -0.09);
      hipGroup.add(kneePad);

      const shin = new THREE.Mesh(
        new THREE.BoxGeometry(0.15, 0.32, 0.17),
        clothMat
      );
      shin.position.y = -0.54;
      shin.castShadow = true;
      hipGroup.add(shin);

      const boot = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.12, 0.25),
        armorDark
      );
      boot.position.set(0, -0.7, -0.03);
      boot.castShadow = true;
      hipGroup.add(boot);

      this.characterPivot.add(hipGroup);
    };
    buildLeg(this.leftHip, -0.13);
    buildLeg(this.rightHip, 0.13);

    // === Upper Body Pivot (at waist y=0.76 so flinch & crouch articulate cleanly) ===
    this.upperBodyPivot.position.set(0, 0.76, 0);

    // Tactical belt & waist
    const belt = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.1, 0.28),
      armorDark
    );
    belt.position.set(0, 0.05, 0);
    this.upperBodyPivot.add(belt);

    // Plate carrier torso
    const torso = new THREE.Mesh(
      new THREE.BoxGeometry(0.48, 0.56, 0.29),
      this.torsoMat
    );
    torso.position.set(0, 0.36, 0);
    torso.castShadow = true;
    this.upperBodyPivot.add(torso);

    // Chest armor plate + 3 mag pouches on front
    const chestPlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 0.34, 0.06),
      armorDark
    );
    chestPlate.position.set(0, 0.4, -0.155);
    this.upperBodyPivot.add(chestPlate);

    for (const px of [-0.11, 0, 0.11]) {
      const pouch = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.14, 0.06),
        pouchMat
      );
      pouch.position.set(px, 0.24, -0.175);
      this.upperBodyPivot.add(pouch);
    }

    // High-contrast team shoulder & chest identification strip
    const chestStripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.08, 0.32),
      teamMat
    );
    chestStripe.position.set(0, 0.54, 0);
    this.upperBodyPivot.add(chestStripe);

    // Rear tactical comms pack + whip antenna
    const backpack = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.42, 0.16),
      pouchMat
    );
    backpack.position.set(0, 0.38, 0.21);
    backpack.castShadow = true;
    this.upperBodyPivot.add(backpack);

    const antenna = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.012, 0.48, 5),
      armorDark
    );
    antenna.position.set(-0.11, 0.72, 0.23);
    antenna.rotation.x = 0.12;
    this.upperBodyPivot.add(antenna);

    // Armored shoulder pads & upper arms
    for (const sx of [-0.31, 0.31]) {
      const shoulder = new THREE.Mesh(
        new THREE.BoxGeometry(0.15, 0.2, 0.22),
        teamMat
      );
      shoulder.position.set(sx, 0.52, 0);
      shoulder.castShadow = true;
      this.upperBodyPivot.add(shoulder);

      const upperArm = new THREE.Mesh(
        new THREE.BoxGeometry(0.13, 0.32, 0.14),
        clothMat
      );
      upperArm.position.set(sx, 0.33, -0.05);
      upperArm.rotation.x = 0.45;
      upperArm.castShadow = true;
      this.upperBodyPivot.add(upperArm);
    }

    // === Tactical Helmet + Comms Headset + Glowing Visor (Headshot Target) ===
    this.headGroup.position.set(0, 0.84, 0);
    const neck = new THREE.Mesh(
      new THREE.CylinderGeometry(0.075, 0.09, 0.12, 8),
      clothMat
    );
    neck.position.y = -0.14;
    this.headGroup.add(neck);

    const helmet = new THREE.Mesh(
      new THREE.BoxGeometry(0.3, 0.3, 0.33),
      armorDark
    );
    helmet.castShadow = true;
    this.headGroup.add(helmet);

    // Helmet top ridge & front visor brim
    const brim = new THREE.Mesh(
      new THREE.BoxGeometry(0.31, 0.045, 0.1),
      armorDark
    );
    brim.position.set(0, 0.11, -0.17);
    this.headGroup.add(brim);

    // Tactical ear-pro headset cups
    for (const hx of [-0.165, 0.165]) {
      const cup = new THREE.Mesh(
        new THREE.CylinderGeometry(0.065, 0.065, 0.05, 10),
        pouchMat
      );
      cup.rotation.z = Math.PI / 2;
      cup.position.set(hx, -0.01, 0.01);
      this.headGroup.add(cup);
    }

    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.27, 0.095, 0.06),
      visorMat
    );
    visor.position.set(0, 0.01, -0.155);
    this.headGroup.add(visor);
    this.upperBodyPivot.add(this.headGroup);

    // === Detailed Held Weapon Pivot (faces -Z) ===
    this.gunPivot.position.set(0.24, 0.41, -0.2);
    const gunMetal = new THREE.MeshStandardMaterial({
      color: '#1b222a',
      roughness: 0.36,
      metalness: 0.78,
    });
    const woodMat = new THREE.MeshStandardMaterial({
      color: '#753c1d',
      roughness: 0.52,
      metalness: 0.15,
    });

    // Forearms reaching to grip the weapon
    const rForearm = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.1, 0.28),
      clothMat
    );
    rForearm.position.set(0.02, -0.04, 0.05);
    this.gunPivot.add(rForearm);
    const lForearm = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.1, 0.36),
      clothMat
    );
    lForearm.position.set(-0.22, -0.05, -0.16);
    lForearm.rotation.y = -0.58;
    this.gunPivot.add(lForearm);

    // M4-S Rifle silhouette
    const rBody = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.1, 0.46), gunMetal);
    rBody.position.set(0, 0, -0.16);
    this.rifleGroup.add(rBody);
    const rBarrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.018, 0.36, 8),
      gunMetal
    );
    rBarrel.rotation.x = Math.PI / 2;
    rBarrel.position.set(0, 0.015, -0.54);
    this.rifleGroup.add(rBarrel);
    const rMag = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.18, 0.08), gunMetal);
    rMag.position.set(0, -0.11, -0.18);
    rMag.rotation.x = 0.15;
    this.rifleGroup.add(rMag);
    const rOptic = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.06, 0.1), armorDark);
    rOptic.position.set(0, 0.08, -0.12);
    this.rifleGroup.add(rOptic);
    this.gunPivot.add(this.rifleGroup);

    // SG-8 Shotgun silhouette
    const sBody = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.1, 0.34), gunMetal);
    sBody.position.set(0, 0, -0.12);
    this.shotgunGroup.add(sBody);
    const sBarrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.026, 0.026, 0.48, 8),
      gunMetal
    );
    sBarrel.rotation.x = Math.PI / 2;
    sBarrel.position.set(0, 0.02, -0.46);
    this.shotgunGroup.add(sBarrel);
    const sPump = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.085, 0.24), woodMat);
    sPump.position.set(0, -0.025, -0.44);
    this.shotgunGroup.add(sPump);
    this.shotgunGroup.visible = false;
    this.gunPivot.add(this.shotgunGroup);

    this.muzzleFlash = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.13, 0),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.3, 1.0) })
    );
    this.muzzleFlash.position.set(0, 0.02, -0.74);
    this.muzzleFlash.visible = false;
    this.gunPivot.add(this.muzzleFlash);

    this.upperBodyPivot.add(this.gunPivot);
    this.characterPivot.add(this.upperBodyPivot);
    this.group.add(this.characterPivot);

    // Floating name badge
    const labelTex = makeLabelTexture(initial.nickname, initial.color);
    this.nameSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: labelTex,
        transparent: true,
        depthTest: true,
      })
    );
    this.nameSprite.position.set(0, 2.15, 0);
    this.nameSprite.scale.set(1.35, 0.34, 1);
    this.group.add(this.nameSprite);

    // Radar pulse X-ray wireframe box
    this.sonarBeacon = new THREE.Mesh(
      new THREE.BoxGeometry(0.62, 1.82, 0.48),
      new THREE.MeshBasicMaterial({
        color: '#ef4444',
        wireframe: true,
        transparent: true,
        opacity: 0.85,
        depthTest: false,
      })
    );
    this.sonarBeacon.position.set(0, 0.91, 0);
    this.sonarBeacon.renderOrder = 999;
    this.sonarBeacon.visible = false;
    this.group.add(this.sonarBeacon);

    this.snapTo(initial.pos, initial.yaw, initial.pitch, initial.crouching);
    this.setAlive(initial.alive);
  }

  public getWorldPos(): Vec3 {
    return {
      x: this.group.position.x,
      y: this.group.position.y,
      z: this.group.position.z,
    };
  }

  public snapTo(pos: Vec3, yaw: number, pitch = 0, crouching = false): void {
    this.basePos = { ...pos };
    this.baseVel = { x: 0, y: 0, z: 0 };
    this.baseReceivedAt = performance.now();
    this.baseLeadMs = 0;
    this.drawnOffset = { x: 0, y: 0, z: 0 };
    this.targetYaw = yaw;
    this.currentYaw = yaw;
    this.targetPitch = pitch;
    this.currentPitch = pitch;
    this.crouching = crouching;
    this.group.position.set(pos.x, pos.y, pos.z);
    this.group.rotation.y = yaw;
  }

  public applyPose(
    seq: number,
    pos: Vec3,
    vel: Vec3,
    yaw: number,
    pitch: number,
    crouching: boolean,
    weapon: WeaponId,
    moving: boolean,
    senderOneWayMs: number,
    ownOneWayMs: number
  ): void {
    if (seq <= this.lastSeq) return;
    this.lastSeq = seq;

    const now = performance.now();
    const oldEst = this.computeProjectedPos(now);

    this.basePos = { ...pos };
    this.baseVel = { ...vel };
    this.baseReceivedAt = now;
    this.baseLeadMs = Math.max(0, Math.min(200, senderOneWayMs + ownOneWayMs));

    const newEst = this.computeProjectedPos(now);
    const errX = oldEst.x + this.drawnOffset.x - newEst.x;
    const errY = oldEst.y + this.drawnOffset.y - newEst.y;
    const errZ = oldEst.z + this.drawnOffset.z - newEst.z;
    const errDist = Math.hypot(errX, errY, errZ);

    if (errDist > SNAP_DISTANCE) {
      this.drawnOffset = { x: 0, y: 0, z: 0 };
    } else {
      this.drawnOffset = { x: errX, y: errY, z: errZ };
    }

    this.targetYaw = yaw;
    this.targetPitch = pitch;
    this.crouching = crouching;
    this.moving = moving;
    this.rifleGroup.visible = weapon === 'rifle';
    this.shotgunGroup.visible = weapon === 'shotgun';
  }

  private computeProjectedPos(nowMs: number): Vec3 {
    const elapsedSec = Math.max(0, (nowMs - this.baseReceivedAt) / 1000);
    const leadSec = Math.min(MAX_LEAD_SEC, this.baseLeadMs / 1000 + elapsedSec);
    return {
      x: this.basePos.x + this.baseVel.x * leadSec,
      y: this.basePos.y + this.baseVel.y * Math.min(leadSec, 0.08),
      z: this.basePos.z + this.baseVel.z * leadSec,
    };
  }

  public setAlive(alive: boolean): void {
    if (alive) {
      this.alive = true;
      this.dying = false;
      this.deathTimer = 0;
      this.characterPivot.rotation.set(0, 0, 0);
      this.characterPivot.position.set(0, 0, 0);
      this.nameSprite.visible = true;
      this.group.visible = true;
    } else if (!this.dying) {
      this.alive = false;
      this.group.visible = false;
    }
  }

  /**
   * Plays a smooth collapse-to-deck death animation instead of popping out instantly.
   */
  public triggerDeath(): void {
    if (this.dying) return;
    this.alive = false;
    this.dying = true;
    this.deathTimer = 0;
    this.deathFallDir = Math.random() < 0.7 ? 1 : -1;
    this.nameSprite.visible = false;
    this.sonarBeacon.visible = false;
    this.muzzleFlash.visible = false;
    this.group.visible = true;
  }

  public setPulsed(pulsed: boolean): void {
    this.sonarBeacon.visible = pulsed && this.alive;
  }

  public triggerMuzzleFlash(): void {
    this.flashTimer = 0.06;
    this.muzzleFlash.visible = true;
  }

  /**
   * Triggers visual armor flash + crisp spring-damped torso/head hit flinch!
   */
  public triggerHitFlinch(headshot = false): void {
    this.hitFlashTimer = headshot ? 0.2 : 0.14;
    this.torsoMat.emissive.set(headshot ? '#fbbf24' : '#ef4444');
    this.torsoMat.emissiveIntensity = headshot ? 1.35 : 0.95;
    this.flinchVel = headshot ? 6.4 : 3.8;
    this.flinchTwist = (Math.random() < 0.5 ? -1 : 1) * (headshot ? 0.24 : 0.14);
  }

  /**
   * Updates avatar smoothing, flinch/death animation, and invokes onFootstep
   * whenever a moving opponent plants a boot on concrete or elevated steel!
   */
  public update(
    dt: number,
    onFootstep?: (pos: Vec3, onMetal: boolean) => void
  ): void {
    if (this.dying) {
      this.deathTimer += dt;
      // Gravity-accelerated fall over 0.34s with subtle bounce on deck
      const fallT = Math.min(1, this.deathTimer / 0.34);
      const eased = fallT * fallT;
      const bounce =
        fallT >= 1
          ? Math.exp(-(this.deathTimer - 0.34) * 14) *
            Math.abs(Math.sin((this.deathTimer - 0.34) * 24)) *
            0.09
          : 0;
      const targetAngle = (Math.PI * 0.48 - bounce) * this.deathFallDir;
      this.characterPivot.rotation.x = eased * targetAngle;
      this.characterPivot.rotation.z = eased * 0.18 * this.deathFallDir;
      this.characterPivot.position.y = eased * 0.14;

      if (this.hitFlashTimer > 0) {
        this.hitFlashTimer -= dt;
        if (this.hitFlashTimer <= 0) {
          this.torsoMat.emissive.set('#000000');
          this.torsoMat.emissiveIntensity = 0;
        }
      }

      if (this.deathTimer > DEATH_HOLD_SEC) {
        this.dying = false;
        this.group.visible = false;
      }
      return;
    }

    if (!this.alive) return;

    const now = performance.now();
    const fade = Math.exp(-dt / SMOOTH_TIME_SEC);
    this.drawnOffset.x *= fade;
    this.drawnOffset.y *= fade;
    this.drawnOffset.z *= fade;

    const proj = this.computeProjectedPos(now);
    this.group.position.set(
      proj.x + this.drawnOffset.x,
      proj.y + this.drawnOffset.y,
      proj.z + this.drawnOffset.z
    );

    // Shortest-angle yaw interpolation
    let dYaw = this.targetYaw - this.currentYaw;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    this.currentYaw += dYaw * Math.min(1, dt * 18);
    this.group.rotation.y = this.currentYaw;

    this.currentPitch +=
      (this.targetPitch - this.currentPitch) * Math.min(1, dt * 18);

    // Spring-damped hit flinch on upper body & head
    this.flinchPitch += this.flinchVel * dt;
    this.flinchVel += (-this.flinchPitch * 110 - this.flinchVel * 14) * dt;
    this.flinchPitch = Math.max(-0.15, Math.min(0.45, this.flinchPitch));
    this.flinchTwist *= Math.exp(-dt * 12);

    this.upperBodyPivot.rotation.x = this.flinchPitch;
    this.upperBodyPivot.rotation.y = this.flinchTwist;
    this.gunPivot.rotation.x = this.currentPitch;
    this.headGroup.rotation.x = this.currentPitch * 0.55 + this.flinchPitch * 0.7;

    // Crouch stance blend
    const targetCrouch = this.crouching ? 1 : 0;
    this.crouchBlend += (targetCrouch - this.crouchBlend) * Math.min(1, dt * 14);
    this.upperBodyPivot.position.y = 0.76 - this.crouchBlend * 0.36;
    this.leftHip.position.y = 0.76 - this.crouchBlend * 0.16;
    this.rightHip.position.y = 0.76 - this.crouchBlend * 0.16;
    this.nameSprite.position.y = 2.15 - this.crouchBlend * 0.4;

    // Articulated leg walk/sprint cycle + 3D spatial footstep trigger!
    const horizSpeed = Math.hypot(this.baseVel.x, this.baseVel.z);
    if (this.moving || horizSpeed > 0.45) {
      const rate = horizSpeed > 6.5 ? 14.5 : 10.8;
      this.stridePhase += dt * rate;
      const swing = Math.sin(this.stridePhase) * 0.52;
      this.leftHip.rotation.x = swing;
      this.rightHip.rotation.x = -swing;

      const curSign = swing >= 0 ? 1 : -1;
      if (curSign !== this.lastStepSign && onFootstep && !this.crouching) {
        this.lastStepSign = curSign;
        const pos = this.getWorldPos();
        onFootstep(pos, pos.y > 0.35);
      }
    } else {
      this.leftHip.rotation.x *= Math.exp(-dt * 12);
      this.rightHip.rotation.x *= Math.exp(-dt * 12);
    }

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) this.muzzleFlash.visible = false;
    }

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer -= dt;
      if (this.hitFlashTimer <= 0) {
        this.torsoMat.emissive.set('#000000');
        this.torsoMat.emissiveIntensity = 0;
      }
    }
  }
}
