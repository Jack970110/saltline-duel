export type WeaponId = 'rifle' | 'shotgun';

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  shortName: string;
  damage: number;
  headshotMultiplier: number;
  fireIntervalMs: number;
  pellets: number;
  spreadRad: number;
  adsSpreadRad: number;
  adsFov: number;
  magSize: number;
  reloadMs: number;
  range: number;
  falloffStart: number;
  falloffEnd: number;
  minFalloffScale: number;
  automatic: boolean;
  recoilPitch: number;
  recoilYaw: number;
}

export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  rifle: {
    id: 'rifle',
    name: 'M4-S 脉冲步枪',
    shortName: 'M4-S',
    damage: 24,
    headshotMultiplier: 2.0,
    fireIntervalMs: 115,
    pellets: 1,
    spreadRad: 0.012,
    adsSpreadRad: 0.0018,
    adsFov: 52,
    magSize: 28,
    reloadMs: 1600,
    range: 95,
    falloffStart: 30,
    falloffEnd: 70,
    minFalloffScale: 0.72,
    automatic: true,
    recoilPitch: 0.014,
    recoilYaw: 0.0048,
  },
  shotgun: {
    id: 'shotgun',
    name: 'SG-8 战术霰弹',
    shortName: 'SG-8',
    damage: 14,
    headshotMultiplier: 1.5,
    fireIntervalMs: 740,
    pellets: 8,
    spreadRad: 0.068,
    adsSpreadRad: 0.042,
    adsFov: 62,
    magSize: 6,
    reloadMs: 1850,
    range: 34,
    falloffStart: 8,
    falloffEnd: 24,
    minFalloffScale: 0.3,
    automatic: false,
    recoilPitch: 0.046,
    recoilYaw: 0.013,
  },
};

export const WEAPON_ORDER: WeaponId[] = ['rifle', 'shotgun'];

export function computeWeaponDamage(
  weapon: WeaponSpec,
  distance: number,
  headshot: boolean
): number {
  let scale = 1.0;
  if (distance > weapon.falloffStart) {
    const t = Math.min(
      1,
      (distance - weapon.falloffStart) /
        Math.max(0.001, weapon.falloffEnd - weapon.falloffStart)
    );
    scale = 1 - t * (1 - weapon.minFalloffScale);
  }
  const raw = weapon.damage * scale * (headshot ? weapon.headshotMultiplier : 1);
  return Math.max(1, Math.round(raw));
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-6) return { x: 0, y: 0, z: -1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

/**
 * Generates deterministic pellet directions around `baseDir` from a shared `shotSeed`,
 * tightening spread cleanly when aiming down sights (ADS).
 */
export function generatePelletDirections(
  baseDir: Vec3,
  weapon: WeaponSpec,
  shotSeed: number,
  ads = false
): Vec3[] {
  const fwd = normalizeVec3(baseDir);
  const spread = ads ? weapon.adsSpreadRad : weapon.spreadRad;
  if (weapon.pellets <= 1 && spread <= 0.0001) {
    return [fwd];
  }

  const upRef = Math.abs(fwd.y) > 0.92 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  const right = normalizeVec3({
    x: fwd.y * upRef.z - fwd.z * upRef.y,
    y: fwd.z * upRef.x - fwd.x * upRef.z,
    z: fwd.x * upRef.y - fwd.y * upRef.x,
  });
  const up = normalizeVec3({
    x: right.y * fwd.z - right.z * fwd.y,
    y: right.z * fwd.x - right.x * fwd.z,
    z: right.x * fwd.y - right.y * fwd.x,
  });

  const rand = mulberry32(shotSeed);
  const dirs: Vec3[] = [];
  for (let i = 0; i < weapon.pellets; i++) {
    let radius: number;
    let angle: number;
    if (weapon.pellets > 1) {
      if (i === 0) {
        radius = rand() * spread * 0.25;
        angle = rand() * Math.PI * 2;
      } else {
        const ringIndex = i - 1;
        const ringTotal = weapon.pellets - 1;
        angle = (ringIndex / ringTotal) * Math.PI * 2 + (rand() - 0.5) * 0.35;
        radius = spread * (0.45 + rand() * 0.55);
      }
    } else {
      angle = rand() * Math.PI * 2;
      radius = Math.sqrt(rand()) * spread;
    }

    const sx = Math.cos(angle) * Math.tan(radius);
    const sy = Math.sin(angle) * Math.tan(radius);
    dirs.push(
      normalizeVec3({
        x: fwd.x + right.x * sx + up.x * sy,
        y: fwd.y + right.y * sx + up.y * sy,
        z: fwd.z + right.z * sx + up.z * sy,
      })
    );
  }
  return dirs;
}
