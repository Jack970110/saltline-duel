import { type Vec3, normalizeVec3 } from './weapons.js';

export type BoxKind =
  | 'container'
  | 'barricade'
  | 'crate'
  | 'platform'
  | 'pad'
  | 'seawall'
  | 'parapet';

export type ColorVariant =
  | 'crimson'
  | 'navy'
  | 'ochre'
  | 'slate'
  | 'concrete'
  | 'hazard'
  | 'steel';

export interface MapBox {
  id: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  kind: BoxKind;
  color: ColorVariant;
  code?: string;
}

export interface MapRamp {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  yStart: number; // height at start edge
  yEnd: number; // height at end edge
  /** 'z+' means y goes from yStart at minZ to yEnd at maxZ; 'z-' means yStart at maxZ to yEnd at minZ */
  slopeDir: 'z+' | 'z-';
}

export interface SpawnPoint {
  x: number;
  y: number;
  z: number;
  yaw: number;
  label: string;
}

export const ARENA_BOUNDS = {
  minX: -17,
  maxX: 17,
  minZ: -22,
  maxZ: 22,
  minY: -1,
  maxY: 16,
} as const;

export const PLAYER_PHYSICS = {
  radius: 0.42,
  standHeight: 1.82,
  crouchHeight: 1.24,
  standEyeHeight: 1.62,
  crouchEyeHeight: 1.06,
  walkSpeed: 6.4,
  sprintSpeed: 8.6,
  adsSpeed: 3.9,
  crouchSpeed: 3.6,
  jumpVelocity: 6.7,
  gravity: 19.5,
  stepHeight: 0.45,
} as const;

export const BEACON_ZONE = {
  x: 0,
  y: 0.26,
  z: 0,
  radius: 3.3,
  activateAfterSec: 12,
  captureDurationSec: 2.5,
  shieldReward: 35,
  pulseDurationSec: 2.8,
  deathmatchRespawnSec: 24,
} as const;

export const SPAWN_POINTS: SpawnPoint[] = [
  { x: 0, y: 0, z: -19.2, yaw: Math.PI, label: '北码头 A' },
  { x: 0, y: 0, z: 19.2, yaw: 0, label: '南码头 B' },
  { x: -13.8, y: 0, z: -18.5, yaw: Math.PI * 0.82, label: '西北锚位 C' },
  { x: 13.8, y: 0, z: 18.5, yaw: -Math.PI * 0.18, label: '东南锚位 D' },
];

export const MAP_BOXES: MapBox[] = [
  // Perimeter seawalls (concrete harbor bulkhead)
  {
    id: 'wall_west',
    minX: -18.0,
    maxX: -17.0,
    minY: 0,
    maxY: 3.2,
    minZ: -23.0,
    maxZ: 23.0,
    kind: 'seawall',
    color: 'concrete',
  },
  {
    id: 'wall_east',
    minX: 17.0,
    maxX: 18.0,
    minY: 0,
    maxY: 3.2,
    minZ: -23.0,
    maxZ: 23.0,
    kind: 'seawall',
    color: 'concrete',
  },
  {
    id: 'wall_north',
    minX: -17.0,
    maxX: 17.0,
    minY: 0,
    maxY: 3.2,
    minZ: -23.0,
    maxZ: -22.0,
    kind: 'seawall',
    color: 'concrete',
  },
  {
    id: 'wall_south',
    minX: -17.0,
    maxX: 17.0,
    minY: 0,
    maxY: 3.2,
    minZ: 22.0,
    maxZ: 23.0,
    kind: 'seawall',
    color: 'concrete',
  },

  // North & South Spawn Shield Containers (prevent spawn-to-spawn instakills)
  {
    id: 'spawn_shield_north',
    minX: -3.8,
    maxX: 3.8,
    minY: 0,
    maxY: 2.8,
    minZ: -16.2,
    maxZ: -13.6,
    kind: 'container',
    color: 'navy',
    code: 'SL-01N',
  },
  {
    id: 'spawn_shield_south',
    minX: -3.8,
    maxX: 3.8,
    minY: 0,
    maxY: 2.8,
    minZ: 13.6,
    maxZ: 16.2,
    kind: 'container',
    color: 'crimson',
    code: 'SL-02S',
  },

  // Central Beacon Concrete Pad (step-up enabled)
  {
    id: 'beacon_pad',
    minX: -3.4,
    maxX: 3.4,
    minY: 0,
    maxY: 0.26,
    minZ: -3.4,
    maxZ: 3.4,
    kind: 'pad',
    color: 'concrete',
  },

  // Four Mid-Plaza Waist-High Tactical Barricades (crouch hides, stand peeks)
  {
    id: 'mid_barricade_nw',
    minX: -6.2,
    maxX: -3.9,
    minY: 0,
    maxY: 1.18,
    minZ: -4.4,
    maxZ: -3.55,
    kind: 'barricade',
    color: 'hazard',
  },
  {
    id: 'mid_barricade_ne',
    minX: 3.9,
    maxX: 6.2,
    minY: 0,
    maxY: 1.18,
    minZ: -4.4,
    maxZ: -3.55,
    kind: 'barricade',
    color: 'hazard',
  },
  {
    id: 'mid_barricade_sw',
    minX: -6.2,
    maxX: -3.9,
    minY: 0,
    maxY: 1.18,
    minZ: 3.55,
    maxZ: 4.4,
    kind: 'barricade',
    color: 'hazard',
  },
  {
    id: 'mid_barricade_se',
    minX: 3.9,
    maxX: 6.2,
    minY: 0,
    maxY: 1.18,
    minZ: 3.55,
    maxZ: 4.4,
    kind: 'barricade',
    color: 'hazard',
  },

  // Offset Mid-Lane Industrial Crates (break straight mid sightlines)
  {
    id: 'mid_crate_north',
    minX: -3.4,
    maxX: -0.6,
    minY: 0,
    maxY: 1.52,
    minZ: -9.4,
    maxZ: -7.6,
    kind: 'crate',
    color: 'ochre',
  },
  {
    id: 'mid_crate_south',
    minX: 0.6,
    maxX: 3.4,
    minY: 0,
    maxY: 1.52,
    minZ: 7.6,
    maxZ: 9.4,
    kind: 'crate',
    color: 'ochre',
  },
  {
    id: 'mid_crate_north_low',
    minX: 2.1,
    maxX: 4.2,
    minY: 0,
    maxY: 1.15,
    minZ: -10.2,
    maxZ: -8.6,
    kind: 'barricade',
    color: 'steel',
  },
  {
    id: 'mid_crate_south_low',
    minX: -4.2,
    maxX: -2.1,
    minY: 0,
    maxY: 1.15,
    minZ: 8.6,
    maxZ: 10.2,
    kind: 'barricade',
    color: 'steel',
  },

  // West & East Mid Shipping Containers (3-lane separation)
  {
    id: 'mid_container_west',
    minX: -10.6,
    maxX: -7.8,
    minY: 0,
    maxY: 2.85,
    minZ: -3.4,
    maxZ: 3.4,
    kind: 'container',
    color: 'crimson',
    code: 'SL-07W',
  },
  {
    id: 'mid_container_east',
    minX: 7.8,
    maxX: 10.6,
    minY: 0,
    maxY: 2.85,
    minZ: -3.4,
    maxZ: 3.4,
    kind: 'container',
    color: 'navy',
    code: 'SL-07E',
  },

  // Elevated High-Ground Container Platforms (North-West & South-East, point-symmetric)
  {
    id: 'platform_nw',
    minX: -14.8,
    maxX: -10.6,
    minY: 0,
    maxY: 2.4,
    minZ: -11.4,
    maxZ: -6.0,
    kind: 'platform',
    color: 'slate',
    code: 'DECK-A',
  },
  {
    id: 'parapet_nw',
    minX: -11.0,
    maxX: -10.6,
    minY: 2.4,
    maxY: 3.48,
    minZ: -10.6,
    maxZ: -6.4,
    kind: 'parapet',
    color: 'hazard',
  },
  {
    id: 'platform_se',
    minX: 10.6,
    maxX: 14.8,
    minY: 0,
    maxY: 2.4,
    minZ: 6.0,
    maxZ: 11.4,
    kind: 'platform',
    color: 'slate',
    code: 'DECK-B',
  },
  {
    id: 'parapet_se',
    minX: 10.6,
    maxX: 11.0,
    minY: 2.4,
    maxY: 3.48,
    minZ: 6.4,
    maxZ: 10.6,
    kind: 'parapet',
    color: 'hazard',
  },

  // Opposite Flank Shipping Containers (North-East & South-West)
  {
    id: 'flank_container_ne',
    minX: 9.2,
    maxX: 14.2,
    minY: 0,
    maxY: 2.8,
    minZ: -11.2,
    maxZ: -8.4,
    kind: 'container',
    color: 'ochre',
    code: 'SL-04',
  },
  {
    id: 'flank_container_sw',
    minX: -14.2,
    maxX: -9.2,
    minY: 0,
    maxY: 2.8,
    minZ: 8.4,
    maxZ: 11.2,
    kind: 'container',
    color: 'ochre',
    code: 'SL-05',
  },

  // Outer Alley Cover Crates (for CQB flank peeks)
  {
    id: 'alley_crate_west',
    minX: -15.6,
    maxX: -13.4,
    minY: 0,
    maxY: 1.35,
    minZ: -0.9,
    maxZ: 1.1,
    kind: 'crate',
    color: 'steel',
  },
  {
    id: 'alley_crate_east',
    minX: 13.4,
    maxX: 15.6,
    minY: 0,
    maxY: 1.35,
    minZ: -1.1,
    maxZ: 0.9,
    kind: 'crate',
    color: 'steel',
  },
];

export const MAP_RAMPS: MapRamp[] = [
  // Ramp up to North-West Deck from North (-16.2 -> -11.4, y: 0 -> 2.4)
  {
    id: 'ramp_nw',
    minX: -14.4,
    maxX: -11.0,
    minZ: -16.2,
    maxZ: -11.4,
    yStart: 0,
    yEnd: 2.4,
    slopeDir: 'z+',
  },
  // Ramp up to South-East Deck from South (16.2 -> 11.4, y: 0 -> 2.4)
  {
    id: 'ramp_se',
    minX: 11.0,
    maxX: 14.4,
    minZ: 11.4,
    maxZ: 16.2,
    yStart: 0,
    yEnd: 2.4,
    slopeDir: 'z-',
  },
];

export function sampleRampHeight(ramp: MapRamp, x: number, z: number): number | null {
  if (x < ramp.minX || x > ramp.maxX || z < ramp.minZ || z > ramp.maxZ) {
    return null;
  }
  const span = Math.max(0.001, ramp.maxZ - ramp.minZ);
  const t =
    ramp.slopeDir === 'z+'
      ? (z - ramp.minZ) / span
      : (ramp.maxZ - z) / span;
  const clamped = Math.max(0, Math.min(1, t));
  return ramp.yStart + (ramp.yEnd - ramp.yStart) * clamped;
}

export interface MoveInput {
  forward: number; // -1..1
  strafe: number; // -1..1
  yaw: number;
  jump: boolean;
  crouching: boolean;
  sprinting?: boolean;
  ads?: boolean;
}

export interface PlayerMoveResult {
  pos: Vec3;
  vel: Vec3;
  grounded: boolean;
}

export function getFloorHeightAt(x: number, z: number, currentY: number): number {
  const r = PLAYER_PHYSICS.radius * 0.85;
  let floorY = 0;

  for (const ramp of MAP_RAMPS) {
    const h = sampleRampHeight(ramp, x, z);
    if (h !== null && h <= currentY + PLAYER_PHYSICS.stepHeight + 0.35) {
      if (h > floorY) floorY = h;
    }
  }

  for (const box of MAP_BOXES) {
    if (
      x + r > box.minX &&
      x - r < box.maxX &&
      z + r > box.minZ &&
      z - r < box.maxZ
    ) {
      if (box.maxY <= currentY + PLAYER_PHYSICS.stepHeight) {
        if (box.maxY > floorY) floorY = box.maxY;
      }
    }
  }
  return floorY;
}

/**
 * Deterministic fixed-step local player physics against shared MAP_BOXES and MAP_RAMPS.
 */
export function stepPlayerPhysics(
  pos: Vec3,
  vel: Vec3,
  grounded: boolean,
  input: MoveInput,
  dt: number
): PlayerMoveResult {
  const canSprint =
    Boolean(input.sprinting) &&
    !input.crouching &&
    !input.ads &&
    input.forward > 0.1;
  const speed = input.crouching
    ? PLAYER_PHYSICS.crouchSpeed
    : input.ads
      ? PLAYER_PHYSICS.adsSpeed
      : canSprint
        ? PLAYER_PHYSICS.sprintSpeed
        : PLAYER_PHYSICS.walkSpeed;

  // Forward (-sin(yaw), 0, -cos(yaw)), Right (cos(yaw), 0, -sin(yaw))
  const fwdX = -Math.sin(input.yaw);
  const fwdZ = -Math.cos(input.yaw);
  const rightX = Math.cos(input.yaw);
  const rightZ = -Math.sin(input.yaw);

  let wishX = fwdX * input.forward + rightX * input.strafe;
  let wishZ = fwdZ * input.forward + rightZ * input.strafe;
  const wishLen = Math.hypot(wishX, wishZ);
  if (wishLen > 1e-4) {
    wishX /= wishLen;
    wishZ /= wishLen;
  }

  const targetVx = wishX * speed;
  const targetVz = wishZ * speed;
  const accel = grounded ? 18 : 6.5;
  const blend = Math.min(1, accel * dt);

  let vx = vel.x + (targetVx - vel.x) * blend;
  let vz = vel.z + (targetVz - vel.z) * blend;
  let vy = vel.y;

  if (grounded && input.jump) {
    vy = PLAYER_PHYSICS.jumpVelocity;
    grounded = false;
  }
  vy -= PLAYER_PHYSICS.gravity * dt;

  let x = pos.x + vx * dt;
  let z = pos.z + vz * dt;
  let y = pos.y + vy * dt;

  const r = PLAYER_PHYSICS.radius;
  const height = input.crouching
    ? PLAYER_PHYSICS.crouchHeight
    : PLAYER_PHYSICS.standHeight;

  // Resolve horizontal collisions against boxes whose top is above stepHeight
  for (let pass = 0; pass < 2; pass++) {
    for (const box of MAP_BOXES) {
      // Skip boxes entirely below our step-up threshold or above our head
      if (box.maxY <= pos.y + PLAYER_PHYSICS.stepHeight) continue;
      if (box.minY >= y + height) continue;

      const closestX = Math.max(box.minX, Math.min(x, box.maxX));
      const closestZ = Math.max(box.minZ, Math.min(z, box.maxZ));
      const dx = x - closestX;
      const dz = z - closestZ;
      const distSq = dx * dx + dz * dz;
      if (distSq < r * r) {
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const push = r - dist;
          const nx = dx / dist;
          const nz = dz / dist;
          x += nx * push;
          z += nz * push;
          const vn = vx * nx + vz * nz;
          if (vn < 0) {
            vx -= vn * nx;
            vz -= vn * nz;
          }
        } else {
          // Center inside AABB: push out along shallowest axis
          const penLeft = Math.abs(x - box.minX);
          const penRight = Math.abs(box.maxX - x);
          const penFront = Math.abs(z - box.minZ);
          const penBack = Math.abs(box.maxZ - z);
          const m = Math.min(penLeft, penRight, penFront, penBack);
          if (m === penLeft) {
            x = box.minX - r;
            vx = Math.min(0, vx);
          } else if (m === penRight) {
            x = box.maxX + r;
            vx = Math.max(0, vx);
          } else if (m === penFront) {
            z = box.minZ - r;
            vz = Math.min(0, vz);
          } else {
            z = box.maxZ + r;
            vz = Math.max(0, vz);
          }
        }
      }
    }
  }

  // Clamp strictly inside playable arena
  x = Math.max(ARENA_BOUNDS.minX + r, Math.min(ARENA_BOUNDS.maxX - r, x));
  z = Math.max(ARENA_BOUNDS.minZ + r, Math.min(ARENA_BOUNDS.maxZ - r, z));

  // Resolve floor / ramps / step-up
  const floorY = getFloorHeightAt(x, z, pos.y);
  if (y <= floorY + 0.02 && vy <= 0) {
    y = floorY;
    vy = 0;
    grounded = true;
  } else if (grounded && y - floorY <= 0.32 && y > floorY) {
    // Stick smoothly when walking down ramps
    y = floorY;
    vy = 0;
    grounded = true;
  } else {
    grounded = false;
  }

  return {
    pos: { x, y, z },
    vel: { x: vx, y: vy, z: vz },
    grounded,
  };
}

export interface RaycastHit {
  hit: boolean;
  distance: number;
  point: Vec3;
  normal: Vec3;
  boxId?: string;
  surface?: 'metal' | 'concrete';
}

function rayIntersectsAABB(
  origin: Vec3,
  dir: Vec3,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
  maxDist: number
): { distance: number; normal: Vec3 } | null {
  let tMin = 0;
  let tMax = maxDist;
  let hitNormal: Vec3 = { x: 0, y: 1, z: 0 };

  const axes: Array<{
    o: number;
    d: number;
    min: number;
    max: number;
    nNeg: Vec3;
    nPos: Vec3;
  }> = [
    {
      o: origin.x,
      d: dir.x,
      min: minX,
      max: maxX,
      nNeg: { x: -1, y: 0, z: 0 },
      nPos: { x: 1, y: 0, z: 0 },
    },
    {
      o: origin.y,
      d: dir.y,
      min: minY,
      max: maxY,
      nNeg: { x: 0, y: -1, z: 0 },
      nPos: { x: 0, y: 1, z: 0 },
    },
    {
      o: origin.z,
      d: dir.z,
      min: minZ,
      max: maxZ,
      nNeg: { x: 0, y: 0, z: -1 },
      nPos: { x: 0, y: 0, z: 1 },
    },
  ];

  for (const ax of axes) {
    if (Math.abs(ax.d) < 1e-8) {
      if (ax.o < ax.min || ax.o > ax.max) return null;
    } else {
      const invD = 1 / ax.d;
      let t1 = (ax.min - ax.o) * invD;
      let t2 = (ax.max - ax.o) * invD;
      let n = ax.nNeg;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
        n = ax.nPos;
      }
      if (t1 > tMin) {
        tMin = t1;
        hitNormal = n;
      }
      if (t2 < tMax) {
        tMax = t2;
      }
      if (tMin > tMax) return null;
    }
  }

  if (tMin < 0 || tMin > maxDist) return null;
  return { distance: tMin, normal: hitNormal };
}

/**
 * Exact raycast against floor (y=0), all MAP_BOXES, and MAP_RAMPS (approximated tightly as stepped wedges).
 */
export function raycastMap(
  origin: Vec3,
  direction: Vec3,
  maxDist: number
): RaycastHit {
  const dir = normalizeVec3(direction);
  let bestDist = maxDist;
  let bestNormal: Vec3 = { x: 0, y: 1, z: 0 };
  let bestBoxId: string | undefined;
  let bestSurface: 'metal' | 'concrete' = 'concrete';
  let hitAny = false;

  // Floor plane y = 0
  if (dir.y < -1e-6 && origin.y > 0) {
    const tFloor = -origin.y / dir.y;
    if (tFloor >= 0 && tFloor < bestDist) {
      bestDist = tFloor;
      bestNormal = { x: 0, y: 1, z: 0 };
      bestBoxId = 'floor';
      bestSurface = 'concrete';
      hitAny = true;
    }
  }

  for (const box of MAP_BOXES) {
    const res = rayIntersectsAABB(
      origin,
      dir,
      box.minX,
      box.maxX,
      box.minY,
      box.maxY,
      box.minZ,
      box.maxZ,
      bestDist
    );
    if (res && res.distance < bestDist) {
      bestDist = res.distance;
      bestNormal = res.normal;
      bestBoxId = box.id;
      bestSurface =
        box.kind === 'container' ||
        box.kind === 'crate' ||
        box.kind === 'platform'
          ? 'metal'
          : 'concrete';
      hitAny = true;
    }
  }

  // Check ramps using 6 tight sub-boxes so shooting through solid ramps is also blocked
  for (const ramp of MAP_RAMPS) {
    const steps = 6;
    const dz = (ramp.maxZ - ramp.minZ) / steps;
    for (let i = 0; i < steps; i++) {
      const z0 = ramp.minZ + i * dz;
      const z1 = z0 + dz;
      const midZ = (z0 + z1) * 0.5;
      const h = sampleRampHeight(ramp, (ramp.minX + ramp.maxX) * 0.5, midZ) ?? 0;
      if (h <= 0.05) continue;
      const res = rayIntersectsAABB(
        origin,
        dir,
        ramp.minX,
        ramp.maxX,
        0,
        h,
        z0,
        z1,
        bestDist
      );
      if (res && res.distance < bestDist) {
        bestDist = res.distance;
        bestNormal = res.normal;
        bestBoxId = ramp.id;
        bestSurface = 'metal';
        hitAny = true;
      }
    }
  }

  return {
    hit: hitAny,
    distance: bestDist,
    point: {
      x: origin.x + dir.x * bestDist,
      y: origin.y + dir.y * bestDist,
      z: origin.z + dir.z * bestDist,
    },
    normal: bestNormal,
    boxId: bestBoxId,
    surface: bestSurface,
  };
}

export interface PlayerHitResult {
  distance: number;
  headshot: boolean;
  point: Vec3;
}

/**
 * Exact raycast against a player's Head + Body hitboxes.
 * Headshots are prioritized when the ray hits the head volume.
 */
export function raycastPlayerHitbox(
  origin: Vec3,
  direction: Vec3,
  maxDist: number,
  targetPos: Vec3,
  crouching: boolean
): PlayerHitResult | null {
  const dir = normalizeVec3(direction);
  const headMinY = targetPos.y + (crouching ? 0.94 : 1.44);
  const headMaxY = targetPos.y + (crouching ? 1.32 : 1.84);
  const headHalf = 0.25;

  const bodyMinY = targetPos.y + 0.04;
  const bodyMaxY = headMinY + 0.02;
  const bodyHalf = 0.37;

  const headHit = rayIntersectsAABB(
    origin,
    dir,
    targetPos.x - headHalf,
    targetPos.x + headHalf,
    headMinY,
    headMaxY,
    targetPos.z - headHalf,
    targetPos.z + headHalf,
    maxDist
  );

  const bodyHit = rayIntersectsAABB(
    origin,
    dir,
    targetPos.x - bodyHalf,
    targetPos.x + bodyHalf,
    bodyMinY,
    bodyMaxY,
    targetPos.z - bodyHalf,
    targetPos.z + bodyHalf,
    maxDist
  );

  if (headHit && (!bodyHit || headHit.distance <= bodyHit.distance + 0.12)) {
    return {
      distance: headHit.distance,
      headshot: true,
      point: {
        x: origin.x + dir.x * headHit.distance,
        y: origin.y + dir.y * headHit.distance,
        z: origin.z + dir.z * headHit.distance,
      },
    };
  }

  if (bodyHit) {
    return {
      distance: bodyHit.distance,
      headshot: false,
      point: {
        x: origin.x + dir.x * bodyHit.distance,
        y: origin.y + dir.y * bodyHit.distance,
        z: origin.z + dir.z * bodyHit.distance,
      },
    };
  }

  return null;
}

export function isPoseWithinArena(pos: Vec3): boolean {
  return (
    Number.isFinite(pos.x) &&
    Number.isFinite(pos.y) &&
    Number.isFinite(pos.z) &&
    pos.x >= ARENA_BOUNDS.minX - 0.5 &&
    pos.x <= ARENA_BOUNDS.maxX + 0.5 &&
    pos.z >= ARENA_BOUNDS.minZ - 0.5 &&
    pos.z <= ARENA_BOUNDS.maxZ + 0.5 &&
    pos.y >= ARENA_BOUNDS.minY &&
    pos.y <= ARENA_BOUNDS.maxY
  );
}
