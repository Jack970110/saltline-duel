import * as THREE from 'three';
import type { WeaponId } from '@shared/weapons';
import { createChamferedBox } from './geometry';

/** Canvas-drawn receiver engraving, Saltline-style: serial + armory stencil. */
function createEngravingTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 96);
  ctx.fillStyle = 'rgba(214, 224, 233, 0.92)';
  ctx.font = 'bold 30px "SF Mono", Menlo, monospace';
  ctx.fillText('M4-S // 0587-A', 10, 36);
  ctx.font = '13px "SF Mono", Menlo, monospace';
  ctx.fillStyle = 'rgba(214, 224, 233, 0.7)';
  ctx.fillText('PROPERTY OF PORT AUTHORITY — BERTH 4 ARMOURY', 10, 62);
  ctx.fillText('CAL 5.8×40  DO NOT DERAIL', 10, 82);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export class WeaponViewmodel {
  public readonly root = new THREE.Group();
  private readonly rifleGroup = new THREE.Group();
  private readonly shotgunGroup = new THREE.Group();
  private readonly muzzleFlash: THREE.Mesh;
  private readonly muzzleLight: THREE.PointLight;

  // Animated mechanical parts
  private rifleMag!: THREE.Mesh;
  private rifleBolt!: THREE.Mesh;
  private holoReticleMat!: THREE.MeshBasicMaterial;
  private shotgunPumpGroup!: THREE.Group;

  private activeWeapon: WeaponId = 'rifle';
  private adsBlend = 0;
  private sprintBlend = 0;
  private recoilKick = 0;
  private recoilPitch = 0;
  private boltKick = 0;
  private pumpTimer = 0;
  private flashTimer = 0;
  private walkPhase = 0;
  private swayX = 0;
  private swayY = 0;
  private landingDip = 0;
  private reloadProgress = 0;
  private reloading = false;
  private switchDrop = 0;

  constructor() {
    this.buildRifle();
    this.buildShotgun();

    this.root.add(this.rifleGroup);
    this.root.add(this.shotgunGroup);
    this.shotgunGroup.visible = false;

    const flashGeo = new THREE.OctahedronGeometry(0.06, 0);
    const flashMat = new THREE.MeshBasicMaterial({
      color: '#ffd27d',
      transparent: true,
      opacity: 0.92,
    });
    this.muzzleFlash = new THREE.Mesh(flashGeo, flashMat);
    this.muzzleFlash.visible = false;
    this.root.add(this.muzzleFlash);

    this.muzzleLight = new THREE.PointLight('#ffbd59', 0, 5.5);
    this.root.add(this.muzzleLight);

    this.root.position.set(0.22, -0.21, -0.44);
  }

  private buildTacticalHands(
    target: THREE.Group,
    leftHandPos: [number, number, number],
    rightHandPos: [number, number, number]
  ): { leftHand: THREE.Group } {
    const sleeveMat = new THREE.MeshStandardMaterial({
      color: '#202934',
      roughness: 0.82,
      metalness: 0.1,
    });
    const gloveMat = new THREE.MeshStandardMaterial({
      color: '#15191f',
      roughness: 0.72,
      metalness: 0.18,
    });
    const knuckleMat = new THREE.MeshStandardMaterial({
      color: '#394654',
      roughness: 0.48,
      metalness: 0.45,
    });

    // Right trigger hand + forearm
    const rightHand = new THREE.Group();
    rightHand.position.set(...rightHandPos);
    const rPalm = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.072, 0.085), gloveMat);
    rightHand.add(rPalm);
    const rKnuckle = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.022, 0.045), knuckleMat);
    rKnuckle.position.set(0, 0.026, -0.015);
    rightHand.add(rKnuckle);
    const rArm = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.078, 0.28), sleeveMat);
    rArm.position.set(0.04, -0.065, 0.16);
    rArm.rotation.set(0.24, -0.18, 0);
    rightHand.add(rArm);
    target.add(rightHand);

    // Left support hand + forearm
    const leftHand = new THREE.Group();
    leftHand.position.set(...leftHandPos);
    const lPalm = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.064, 0.095), gloveMat);
    leftHand.add(lPalm);
    const lKnuckle = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.02, 0.05), knuckleMat);
    lKnuckle.position.set(-0.005, 0.022, 0);
    leftHand.add(lKnuckle);
    const lArm = new THREE.Mesh(new THREE.BoxGeometry(0.076, 0.074, 0.34), sleeveMat);
    lArm.position.set(-0.1, -0.075, 0.19);
    lArm.rotation.set(0.22, 0.46, 0.16);
    leftHand.add(lArm);
    target.add(leftHand);

    return { leftHand };
  }

  private buildRifle(): void {
    const darkMetal = new THREE.MeshStandardMaterial({
      color: '#222a33',
      roughness: 0.36,
      metalness: 0.72,
    });
    const alloyMat = new THREE.MeshStandardMaterial({
      color: '#43505e',
      roughness: 0.44,
      metalness: 0.58,
    });
    const polymerMat = new THREE.MeshStandardMaterial({
      color: '#171c22',
      roughness: 0.75,
      metalness: 0.15,
    });
    const glowCyan = new THREE.MeshBasicMaterial({ color: '#38bdf8' });

    // Upper & lower receiver — chamfered so rim light wraps every edge
    const upper = new THREE.Mesh(createChamferedBox(0.064, 0.056, 0.32, 0.007), darkMetal);
    upper.position.set(0, 0.015, 0);
    this.rifleGroup.add(upper);

    const lower = new THREE.Mesh(createChamferedBox(0.058, 0.044, 0.24, 0.006), alloyMat);
    lower.position.set(0, -0.026, 0.02);
    this.rifleGroup.add(lower);

    // Receiver side engraving (canvas stencil)
    const engravingMat = new THREE.MeshBasicMaterial({
      map: createEngravingTexture(),
      transparent: true,
      opacity: 0.85,
    });
    const engraving = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.028), engravingMat);
    engraving.rotation.y = -Math.PI / 2;
    engraving.position.set(-0.0335, 0.02, 0.03);
    this.rifleGroup.add(engraving);

    // Buttstock: chamfered tapered cheek + recoil pad (fills the rear silhouette)
    const stock = new THREE.Mesh(createChamferedBox(0.046, 0.072, 0.2, 0.009), polymerMat);
    stock.position.set(0, -0.002, 0.26);
    this.rifleGroup.add(stock);
    const stockCheek = new THREE.Mesh(createChamferedBox(0.05, 0.02, 0.14, 0.006), polymerMat);
    stockCheek.position.set(0, 0.036, 0.24);
    this.rifleGroup.add(stockCheek);
    const recoilPad = new THREE.Mesh(createChamferedBox(0.05, 0.08, 0.016, 0.005), polymerMat);
    recoilPad.position.set(0, -0.002, 0.365);
    this.rifleGroup.add(recoilPad);

    // Reciprocating charging bolt on right side
    this.rifleBolt = new THREE.Mesh(createChamferedBox(0.014, 0.018, 0.055, 0.004), alloyMat);
    this.rifleBolt.position.set(0.036, 0.018, -0.01);
    this.rifleGroup.add(this.rifleBolt);

    // Pistol grip — chamfered + finger groove ridge
    const grip = new THREE.Mesh(createChamferedBox(0.042, 0.11, 0.052, 0.008), polymerMat);
    grip.position.set(0, -0.088, 0.095);
    grip.rotation.x = 0.28;
    this.rifleGroup.add(grip);

    // Tactical vented handguard + top Picatinny rail
    const handguard = new THREE.Mesh(createChamferedBox(0.058, 0.062, 0.26, 0.008), alloyMat);
    handguard.position.set(0, 0.008, -0.28);
    this.rifleGroup.add(handguard);

    // M-LOK slots on both handguard sides (7mm slots, 47mm pitch — real standard)
    const mlokMat = polymerMat;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        const slot = new THREE.Mesh(
          createChamferedBox(0.004, 0.009, 0.022, 0.0015),
          mlokMat
        );
        slot.position.set(side * 0.03, 0.006, -0.19 - i * 0.047);
        this.rifleGroup.add(slot);
      }
    }

    // MIL-STD-1913 Picatinny rail: 21.2mm base + repeated cross ribs (10mm pitch)
    const railBase = new THREE.Mesh(createChamferedBox(0.0212, 0.007, 0.52, 0.002), darkMetal);
    railBase.position.set(0, 0.044, -0.14);
    this.rifleGroup.add(railBase);
    const ribGeo = createChamferedBox(0.0232, 0.0045, 0.006, 0.0012);
    const ribMat = alloyMat;
    for (let z = -0.385; z <= 0.105; z += 0.01) {
      const rib = new THREE.Mesh(ribGeo, ribMat);
      rib.position.set(0, 0.0495, z);
      this.rifleGroup.add(rib);
    }

    // Barrel + muzzle compensator
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.013, 0.22, 10),
      darkMetal
    );
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.014, -0.47);
    this.rifleGroup.add(barrel);

    const muzzleBrake = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.016, 0.055, 8),
      alloyMat
    );
    muzzleBrake.rotation.x = Math.PI / 2;
    muzzleBrake.position.set(0, 0.014, -0.58);
    this.rifleGroup.add(muzzleBrake);

    // Detachable curved magazine
    this.rifleMag = new THREE.Mesh(createChamferedBox(0.038, 0.145, 0.062, 0.006), polymerMat);
    this.rifleMag.position.set(0, -0.105, -0.065);
    this.rifleMag.rotation.x = 0.16;
    this.rifleGroup.add(this.rifleMag);

    // Side glowing energy/ammo rail strip
    const railStrip = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.009, 0.21), glowCyan);
    railStrip.position.set(0.032, 0.02, -0.24);
    this.rifleGroup.add(railStrip);

    // === True Open-Window Holographic Reflex Sight centered at (0, 0.088, -0.04) ===
    const sightBase = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.014, 0.082), darkMetal);
    sightBase.position.set(0, 0.055, -0.04);
    this.rifleGroup.add(sightBase);

    const postGeo = new THREE.BoxGeometry(0.007, 0.052, 0.036);
    const leftPost = new THREE.Mesh(postGeo, darkMetal);
    leftPost.position.set(-0.026, 0.086, -0.04);
    const rightPost = new THREE.Mesh(postGeo, darkMetal);
    rightPost.position.set(0.026, 0.086, -0.04);
    const topBridge = new THREE.Mesh(new THREE.BoxGeometry(0.059, 0.007, 0.036), darkMetal);
    topBridge.position.set(0, 0.114, -0.04);
    this.rifleGroup.add(leftPost, rightPost, topBridge);

    // Translucent optic glass lens
    const lensMat = new THREE.MeshBasicMaterial({
      color: '#7dd3fc',
      transparent: true,
      opacity: 0.12,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.045, 0.048), lensMat);
    lens.position.set(0, 0.088, -0.042);
    this.rifleGroup.add(lens);

    // Crisp glowing holographic reticle dot + outer ring at exact (0, 0.088, -0.044)
    this.holoReticleMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });
    const holoDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.0022, 12),
      this.holoReticleMat
    );
    holoDot.position.set(0, 0.088, -0.044);
    holoDot.renderOrder = 20;
    this.rifleGroup.add(holoDot);

    const holoRing = new THREE.Mesh(
      new THREE.RingGeometry(0.0095, 0.0112, 24),
      this.holoReticleMat
    );
    holoRing.position.set(0, 0.088, -0.044);
    holoRing.renderOrder = 20;
    this.rifleGroup.add(holoRing);

    this.buildTacticalHands(
      this.rifleGroup,
      [-0.025, -0.042, -0.25],
      [0.01, -0.09, 0.1]
    );
  }

  private buildShotgun(): void {
    const darkMetal = new THREE.MeshStandardMaterial({
      color: '#1e242c',
      roughness: 0.38,
      metalness: 0.72,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: '#485461',
      roughness: 0.45,
      metalness: 0.6,
    });
    const pumpMat = new THREE.MeshStandardMaterial({
      color: '#8f4722',
      roughness: 0.62,
      metalness: 0.18,
    });
    const amberGlow = new THREE.MeshBasicMaterial({ color: '#fb923c' });

    const receiver = new THREE.Mesh(createChamferedBox(0.074, 0.088, 0.31, 0.008), darkMetal);
    this.shotgunGroup.add(receiver);

    // Side saddle: 4 spare shells on the left receiver face
    const shellMat = new THREE.MeshStandardMaterial({
      color: '#b4322c',
      roughness: 0.55,
      metalness: 0.1,
    });
    const shellBrass = new THREE.MeshStandardMaterial({
      color: '#b98d3c',
      roughness: 0.35,
      metalness: 0.7,
    });
    const shellGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.058, 8);
    for (let i = 0; i < 4; i++) {
      const shell = new THREE.Mesh(shellGeo, shellMat);
      shell.rotation.z = Math.PI / 2;
      shell.position.set(-0.042, 0.012 - i * 0.024, 0.06);
      this.shotgunGroup.add(shell);
      const brass = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0092, 0.0092, 0.012, 8),
        shellBrass
      );
      brass.rotation.z = Math.PI / 2;
      brass.position.set(-0.046, 0.012 - i * 0.024, 0.06);
      this.shotgunGroup.add(brass);
    }

    const grip = new THREE.Mesh(createChamferedBox(0.044, 0.105, 0.056, 0.007), darkMetal);
    grip.position.set(0, -0.082, 0.12);
    grip.rotation.x = 0.36;
    this.shotgunGroup.add(grip);

    // Heavy barrel + ventilated heat shroud + lower shell tube
    const upperBarrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.02, 0.021, 0.46, 12),
      darkMetal
    );
    upperBarrel.rotation.x = Math.PI / 2;
    upperBarrel.position.set(0, 0.022, -0.35);
    this.shotgunGroup.add(upperBarrel);

    const heatShield = new THREE.Mesh(
      new THREE.BoxGeometry(0.044, 0.016, 0.32),
      steelMat
    );
    heatShield.position.set(0, 0.04, -0.3);
    this.shotgunGroup.add(heatShield);

    const lowerTube = new THREE.Mesh(
      new THREE.CylinderGeometry(0.017, 0.017, 0.41, 10),
      steelMat
    );
    lowerTube.rotation.x = Math.PI / 2;
    lowerTube.position.set(0, -0.018, -0.32);
    this.shotgunGroup.add(lowerTube);

    // Ghost-ring rear sight & amber front bead centered at y = 0.072
    const rearRing = new THREE.Mesh(
      new THREE.RingGeometry(0.012, 0.017, 20),
      darkMetal
    );
    rearRing.position.set(0, 0.072, -0.02);
    this.shotgunGroup.add(rearRing);

    const frontPost = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.02, 0.014), darkMetal);
    frontPost.position.set(0, 0.056, -0.52);
    this.shotgunGroup.add(frontPost);

    const frontBead = new THREE.Mesh(new THREE.SphereGeometry(0.0045, 8, 8), amberGlow);
    frontBead.position.set(0, 0.072, -0.52);
    this.shotgunGroup.add(frontBead);

    // Animated pump forend + left support hand
    this.shotgunPumpGroup = new THREE.Group();
    const pump = new THREE.Mesh(createChamferedBox(0.068, 0.058, 0.18, 0.008), pumpMat);
    pump.position.set(0, -0.02, -0.31);
    // Knurling ridges on the pump grip
    const ridgeGeo = createChamferedBox(0.072, 0.005, 0.012, 0.001);
    for (let z = -0.06; z <= 0.06; z += 0.02) {
      const ridge = new THREE.Mesh(ridgeGeo, steelMat);
      ridge.position.set(0, -0.02, z);
      this.shotgunPumpGroup.add(ridge);
    }
    this.shotgunPumpGroup.add(pump);

    const hands = this.buildTacticalHands(
      this.shotgunGroup,
      [-0.018, -0.055, -0.31],
      [0.012, -0.085, 0.12]
    );
    // Attach left hand directly to pump group so it racks with the shotgun!
    this.shotgunGroup.remove(hands.leftHand);
    this.shotgunPumpGroup.add(hands.leftHand);
    this.shotgunGroup.add(this.shotgunPumpGroup);
  }

  public setWeapon(weapon: WeaponId): void {
    if (this.activeWeapon === weapon) return;
    this.activeWeapon = weapon;
    this.rifleGroup.visible = weapon === 'rifle';
    this.shotgunGroup.visible = weapon === 'shotgun';
    this.switchDrop = 0.18;
    this.pumpTimer = 0;
  }

  public triggerFire(weapon: WeaponId): void {
    const adsScale = 1 - this.adsBlend * 0.45;
    this.recoilKick = (weapon === 'shotgun' ? 0.125 : 0.048) * adsScale;
    this.recoilPitch = (weapon === 'shotgun' ? 0.2 : 0.062) * adsScale;
    this.boltKick = 0.045;
    if (weapon === 'shotgun') {
      this.pumpTimer = 0.42;
    }
    this.flashTimer = 0.048;
    const muzzleZ = weapon === 'shotgun' ? -0.6 : -0.62;
    this.muzzleFlash.position.set(0, 0.018, muzzleZ);
    this.muzzleLight.position.set(0, 0.03, muzzleZ - 0.06);
    this.muzzleFlash.rotation.set(
      Math.random() * Math.PI,
      Math.random() * Math.PI,
      Math.random() * Math.PI
    );
    const scale = (weapon === 'shotgun' ? 1.5 : 0.92) * (1 - this.adsBlend * 0.25);
    this.muzzleFlash.scale.setScalar(scale);
    this.muzzleFlash.visible = true;
    this.muzzleLight.intensity = weapon === 'shotgun' ? 4.8 : 3.0;
  }

  public triggerLanding(impactSpeed: number): void {
    const mag = Math.min(0.065, Math.max(0.015, impactSpeed * 0.0075));
    this.landingDip = Math.max(this.landingDip, mag);
  }

  public addLookSway(dx: number, dy: number): void {
    const swayScale = 1 - this.adsBlend * 0.72;
    this.swayX = Math.max(
      -0.042,
      Math.min(0.042, this.swayX - dx * 0.00017 * swayScale)
    );
    this.swayY = Math.max(
      -0.032,
      Math.min(0.032, this.swayY + dy * 0.00017 * swayScale)
    );
  }

  public getAdsBlend(): number {
    return this.adsBlend;
  }

  public getMuzzleWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    const muzzleZ = this.activeWeapon === 'shotgun' ? -0.6 : -0.62;
    target.set(0, 0.018, muzzleZ);
    return this.root.localToWorld(target);
  }

  public getEjectionPortWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    target.set(0.045, 0.022, -0.02);
    return this.root.localToWorld(target);
  }

  public update(
    dt: number,
    moveSpeedRatio: number,
    grounded: boolean,
    reloading: boolean,
    reloadProgress: number,
    wantAds: boolean,
    wantSprint: boolean
  ): void {
    this.reloading = reloading;
    this.reloadProgress = reloadProgress;

    const targetAds = wantAds && !reloading && this.switchDrop < 0.04 ? 1 : 0;
    this.adsBlend += (targetAds - this.adsBlend) * Math.min(1, dt * 15);

    const targetSprint =
      wantSprint && !wantAds && !reloading && grounded ? 1 : 0;
    this.sprintBlend += (targetSprint - this.sprintBlend) * Math.min(1, dt * 11);

    const decay = Math.exp(-dt * 15);
    this.recoilKick *= decay;
    this.recoilPitch *= decay;
    this.boltKick *= Math.exp(-dt * 28);
    this.swayX *= Math.exp(-dt * 11);
    this.swayY *= Math.exp(-dt * 11);
    this.landingDip *= Math.exp(-dt * 13);
    this.switchDrop *= Math.exp(-dt * 12);

    // Bolt & magazine reload animation
    this.rifleBolt.position.z = -0.01 + this.boltKick;
    if (reloading && this.activeWeapon === 'rifle') {
      // Drop mag 0.15..0.5, insert fresh mag 0.5..0.82
      let magDrop = 0;
      if (reloadProgress > 0.12 && reloadProgress < 0.55) {
        magDrop = Math.sin(((reloadProgress - 0.12) / 0.43) * Math.PI) * 0.16;
      }
      this.rifleMag.position.y = -0.105 - magDrop;
      if (reloadProgress > 0.82 && reloadProgress < 0.96) {
        this.rifleBolt.position.z = -0.01 + 0.042;
      }
    } else {
      this.rifleMag.position.y = -0.105;
    }

    // Shotgun pump-action slide animation after shot
    if (this.pumpTimer > 0) {
      this.pumpTimer = Math.max(0, this.pumpTimer - dt);
      const t = 1 - this.pumpTimer / 0.42;
      // Delay slightly then rack back & forward (t = 0.25..0.95)
      if (t > 0.22 && t < 0.96) {
        const phase = (t - 0.22) / 0.74;
        const slide = Math.sin(phase * Math.PI) * 0.085;
        this.shotgunPumpGroup.position.z = slide;
      } else {
        this.shotgunPumpGroup.position.z = 0;
      }
    } else {
      this.shotgunPumpGroup.position.z = 0;
    }

    // Walk / Sprint bob
    if (grounded && moveSpeedRatio > 0.08) {
      this.walkPhase += dt * (8.5 + moveSpeedRatio * 3.8 + this.sprintBlend * 3.2);
    }
    const bobAmp = (1 - this.adsBlend * 0.84) * (1 + this.sprintBlend * 0.55);
    const bobX = Math.cos(this.walkPhase) * 0.011 * moveSpeedRatio * bobAmp;
    const bobY =
      Math.abs(Math.sin(this.walkPhase)) * -0.013 * moveSpeedRatio * bobAmp;

    // Hip vs ADS anchor positions (exact optical sight center alignment!)
    const hipX = 0.22;
    const hipY = -0.21;
    const hipZ = -0.44;
    const adsX = 0;
    const adsY = this.activeWeapon === 'rifle' ? -0.088 : -0.072;
    const adsZ = this.activeWeapon === 'rifle' ? -0.24 : -0.26;

    const baseX = hipX + (adsX - hipX) * this.adsBlend;
    const baseY = hipY + (adsY - hipY) * this.adsBlend;
    const baseZ = hipZ + (adsZ - hipZ) * this.adsBlend;

    // Reload tilt curve
    const reloadCurve = this.reloading
      ? Math.sin(Math.min(1, this.reloadProgress) * Math.PI)
      : 0;

    // Sprint canted chest pose
    const spX = this.sprintBlend * -0.06;
    const spY = this.sprintBlend * -0.055;
    const spZ = this.sprintBlend * 0.04;
    const spRotX = this.sprintBlend * -0.22;
    const spRotY = this.sprintBlend * 0.52;
    const spRotZ = this.sprintBlend * 0.18;

    this.root.position.set(
      baseX + spX + this.swayX + bobX,
      baseY + spY + this.swayY + bobY - this.switchDrop - this.landingDip - reloadCurve * 0.07,
      baseZ + spZ + this.recoilKick
    );
    this.root.rotation.set(
      this.recoilPitch + spRotX - reloadCurve * 0.32,
      spRotY + reloadCurve * 0.26,
      spRotZ - reloadCurve * 0.42 - this.swayX * 1.25
    );

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        this.muzzleFlash.visible = false;
        this.muzzleLight.intensity = 0;
      }
    }
  }
}
