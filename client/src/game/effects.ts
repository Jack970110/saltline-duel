import * as THREE from 'three';
import type { Vec3 } from '@shared/weapons';

interface TimedEffect {
  obj: THREE.Object3D;
  life: number;
  maxLife: number;
  velocity?: THREE.Vector3;
  rotVel?: THREE.Vector3;
  gravity?: number;
  bounceFloor?: boolean;
  scaleGrow?: number;
  fadeMat?: THREE.Material & { opacity: number };
}

const MAX_DECALS = 72;

function createDecalTexture(surface: 'metal' | 'concrete'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 64, 64);

  // Outer scorch / dust ring
  const grad = ctx.createRadialGradient(32, 32, 3, 32, 32, 26);
  if (surface === 'metal') {
    grad.addColorStop(0, 'rgba(10, 12, 16, 0.95)');
    grad.addColorStop(0.32, 'rgba(28, 32, 38, 0.85)');
    grad.addColorStop(0.5, 'rgba(190, 205, 220, 0.55)'); // bright metallic chip rim
    grad.addColorStop(0.75, 'rgba(25, 28, 34, 0.28)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  } else {
    grad.addColorStop(0, 'rgba(18, 20, 24, 0.92)');
    grad.addColorStop(0.4, 'rgba(55, 60, 66, 0.72)');
    grad.addColorStop(0.7, 'rgba(160, 168, 175, 0.32)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(32, 32, 26, 0, Math.PI * 2);
  ctx.fill();

  // Radial fracture ticks
  ctx.strokeStyle =
    surface === 'metal' ? 'rgba(210, 224, 236, 0.45)' : 'rgba(25, 28, 32, 0.55)';
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    ctx.beginPath();
    ctx.moveTo(32 + Math.cos(a) * 6, 32 + Math.sin(a) * 6);
    ctx.lineTo(32 + Math.cos(a) * 19, 32 + Math.sin(a) * 19);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class EffectsManager {
  private readonly scene: THREE.Scene;
  private readonly effects: TimedEffect[] = [];
  private readonly decals: THREE.Mesh[] = [];
  private readonly metalDecalMat: THREE.MeshBasicMaterial;
  private readonly concreteDecalMat: THREE.MeshBasicMaterial;
  private readonly decalGeo = new THREE.PlaneGeometry(0.16, 0.16);
  private readonly brassMat = new THREE.MeshStandardMaterial({
    color: '#d9a94e',
    roughness: 0.28,
    metalness: 0.88,
  });
  private readonly shellRedMat = new THREE.MeshStandardMaterial({
    color: '#b91c1c',
    roughness: 0.5,
    metalness: 0.25,
  });

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.metalDecalMat = new THREE.MeshBasicMaterial({
      map: createDecalTexture('metal'),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.concreteDecalMat = new THREE.MeshBasicMaterial({
      map: createDecalTexture('concrete'),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
  }

  public spawnTracer(start: Vec3, end: Vec3, hitPlayer: boolean): void {
    const p0 = new THREE.Vector3(start.x, start.y, start.z);
    const p1 = new THREE.Vector3(end.x, end.y, end.z);
    const dist = p0.distanceTo(p1);
    if (dist < 0.05) return;

    const geo = new THREE.CylinderGeometry(0.011, 0.011, dist, 5, 1, true);
    geo.rotateX(Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: hitPlayer ? '#ff7b54' : '#ffe6a3',
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(p0).lerp(p1, 0.5);
    mesh.lookAt(p1);
    this.scene.add(mesh);

    this.effects.push({
      obj: mesh,
      life: 0.09,
      maxLife: 0.09,
      fadeMat: mat,
    });
  }

  public spawnImpact(
    point: Vec3,
    isPlayerHit: boolean,
    normal?: Vec3,
    surface?: 'metal' | 'concrete'
  ): void {
    const count = isPlayerHit ? 6 : surface === 'metal' ? 7 : 5;
    const color = isPlayerHit
      ? '#ff4d4f'
      : surface === 'metal'
        ? '#ffd875'
        : '#cbd5e1';

    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.95,
      });
      const spark = new THREE.Mesh(
        new THREE.BoxGeometry(0.05, 0.05, 0.05),
        mat
      );
      spark.position.set(point.x, point.y, point.z);
      const nx = normal ? normal.x * 2.2 : 0;
      const ny = normal ? normal.y * 2.2 : 1.5;
      const nz = normal ? normal.z * 2.2 : 0;
      const vel = new THREE.Vector3(
        nx + (Math.random() - 0.5) * 3.8,
        ny + 0.8 + Math.random() * 2.4,
        nz + (Math.random() - 0.5) * 3.8
      );
      this.scene.add(spark);
      this.effects.push({
        obj: spark,
        life: 0.25,
        maxLife: 0.25,
        velocity: vel,
        gravity: 11.5,
        fadeMat: mat,
      });
    }

    if (!isPlayerHit && normal) {
      this.spawnBulletDecal(point, normal, surface ?? 'concrete');
    }
  }

  public spawnBulletDecal(
    point: Vec3,
    normal: Vec3,
    surface: 'metal' | 'concrete'
  ): void {
    const mat =
      surface === 'metal' ? this.metalDecalMat : this.concreteDecalMat;
    const decal = new THREE.Mesh(this.decalGeo, mat);
    decal.position.set(
      point.x + normal.x * 0.012,
      point.y + normal.y * 0.012,
      point.z + normal.z * 0.012
    );
    decal.lookAt(
      decal.position.x + normal.x,
      decal.position.y + normal.y,
      decal.position.z + normal.z
    );
    decal.rotateZ(Math.random() * Math.PI * 2);
    const scale = 0.85 + Math.random() * 0.45;
    decal.scale.setScalar(scale);

    this.scene.add(decal);
    this.decals.push(decal);

    while (this.decals.length > MAX_DECALS) {
      const oldest = this.decals.shift();
      if (oldest) this.scene.remove(oldest);
    }
  }

  public clearDecals(): void {
    for (const d of this.decals) {
      this.scene.remove(d);
    }
    this.decals.length = 0;
  }

  public spawnShellCasing(
    origin: THREE.Vector3,
    right: THREE.Vector3,
    up: THREE.Vector3,
    forward: THREE.Vector3,
    isShotgun: boolean
  ): void {
    const geo = isShotgun
      ? new THREE.CylinderGeometry(0.0085, 0.0085, 0.044, 6)
      : new THREE.CylinderGeometry(0.005, 0.005, 0.032, 6);
    geo.rotateZ(Math.PI / 2);
    const mesh = new THREE.Mesh(
      geo,
      isShotgun ? this.shellRedMat : this.brassMat
    );
    mesh.position.copy(origin);

    const vel = new THREE.Vector3()
      .addScaledVector(right, 1.55 + Math.random() * 0.65)
      .addScaledVector(up, 0.95 + Math.random() * 0.45)
      .addScaledVector(forward, -0.35 + Math.random() * 0.3);

    const rotVel = new THREE.Vector3(
      (Math.random() - 0.5) * 18,
      (Math.random() - 0.5) * 18,
      10 + Math.random() * 14
    );

    this.scene.add(mesh);
    this.effects.push({
      obj: mesh,
      life: 1.45,
      maxLife: 1.45,
      velocity: vel,
      rotVel,
      gravity: 13.5,
      bounceFloor: true,
    });
  }

  public spawnMuzzleSmoke(origin: THREE.Vector3, forward: THREE.Vector3): void {
    const mat = new THREE.MeshBasicMaterial({
      color: '#cbd5e1',
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    });
    const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(0.055, 0), mat);
    puff.position.copy(origin);
    const vel = new THREE.Vector3(
      forward.x * 1.1 + (Math.random() - 0.5) * 0.35,
      0.55 + Math.random() * 0.3,
      forward.z * 1.1 + (Math.random() - 0.5) * 0.35
    );
    this.scene.add(puff);
    this.effects.push({
      obj: puff,
      life: 0.36,
      maxLife: 0.36,
      velocity: vel,
      scaleGrow: 3.2,
      fadeMat: mat,
    });
  }

  public update(dt: number): void {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const e = this.effects[i];
      e.life -= dt;
      if (e.life <= 0) {
        this.scene.remove(e.obj);
        if (e.obj instanceof THREE.Mesh) {
          e.obj.geometry.dispose();
          if (
            e.obj.material !== this.brassMat &&
            e.obj.material !== this.shellRedMat
          ) {
            if (Array.isArray(e.obj.material)) {
              e.obj.material.forEach((m) => m.dispose());
            } else {
              e.obj.material.dispose();
            }
          }
        }
        this.effects.splice(i, 1);
        continue;
      }

      if (e.velocity) {
        if (e.gravity) {
          e.velocity.y -= e.gravity * dt;
        }
        e.obj.position.addScaledVector(e.velocity, dt);
        if (e.bounceFloor && e.obj.position.y < 0.02) {
          e.obj.position.y = 0.02;
          e.velocity.y = Math.abs(e.velocity.y) * 0.35;
          e.velocity.x *= 0.65;
          e.velocity.z *= 0.65;
          if (e.rotVel) e.rotVel.multiplyScalar(0.5);
        }
      }

      if (e.rotVel) {
        e.obj.rotation.x += e.rotVel.x * dt;
        e.obj.rotation.y += e.rotVel.y * dt;
        e.obj.rotation.z += e.rotVel.z * dt;
      }

      if (e.scaleGrow) {
        e.obj.scale.addScalar(e.scaleGrow * dt);
      }

      if (e.fadeMat) {
        const ratio = Math.max(0, e.life / e.maxLife);
        e.fadeMat.opacity = ratio * (e.scaleGrow ? 0.26 : 0.9);
      }
    }
  }
}
