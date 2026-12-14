import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * Saltline-style parametric chamfered box: every hard-edged prop reads as
 * "cheap 3D" — a subtle 4-6cm bevel catches rim light and sells physicality.
 * Radius auto-clamps to the smallest half-dimension so tiny boxes stay valid.
 */
export function createChamferedBox(
  w: number,
  h: number,
  d: number,
  radius = 0.05,
  segments = 2
): THREE.BufferGeometry {
  const r = Math.max(
    0.005,
    Math.min(radius, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001)
  );
  return new RoundedBoxGeometry(w, h, d, segments, r);
}

/** Heavy cast-steel corner fitting of a shipping container (8 per box). */
export function createCornerCasting(
  size: number
): THREE.BufferGeometry {
  return new RoundedBoxGeometry(size, size, size, 2, size * 0.18);
}
