import * as THREE from 'three';
import type { ColorVariant } from '@shared/map';

const PALETTE: Record<
  ColorVariant,
  { base: string; dark: string; light: string; accent: string }
> = {
  crimson: {
    base: '#9b2c2c',
    dark: '#611717',
    light: '#c94c4c',
    accent: '#f3e5d0',
  },
  navy: {
    base: '#1f4166',
    dark: '#11263e',
    light: '#35669a',
    accent: '#dce8f5',
  },
  ochre: {
    base: '#b87624',
    dark: '#754710',
    light: '#dfa04b',
    accent: '#232830',
  },
  slate: {
    base: '#3f4c59',
    dark: '#232c36',
    light: '#5f7082',
    accent: '#e2a93b',
  },
  concrete: {
    base: '#7a838c',
    dark: '#525a63',
    light: '#9ba4ad',
    accent: '#d9a441',
  },
  hazard: {
    base: '#68717a',
    dark: '#202429',
    light: '#88929b',
    accent: '#e6b12e',
  },
  steel: {
    base: '#4b5561',
    dark: '#2b323b',
    light: '#72808f',
    accent: '#38bdf8',
  },
};

// Deterministic pseudo-random generator for reproducible crisp textures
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

function makeCanvas(
  w: number,
  h: number
): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  isColor = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

export function createContainerMaterial(
  variant: ColorVariant,
  code?: string
): THREE.MeshStandardMaterial {
  const pal = PALETTE[variant];
  const rand = mulberry32(
    variant.charCodeAt(0) * 131 + (code ? code.charCodeAt(code.length - 1) : 7)
  );
  const [c, ctx] = makeCanvas(512, 256);
  const [bc, bctx] = makeCanvas(512, 256);
  const [rc, rctx] = makeCanvas(512, 256);

  ctx.fillStyle = pal.base;
  ctx.fillRect(0, 0, 512, 256);

  // Base metallic paint roughness (~0.45 -> #747474)
  rctx.fillStyle = '#747474';
  rctx.fillRect(0, 0, 512, 256);

  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, 512, 256);

  // Corrugated vertical steel ribs
  const ribWidth = 16;
  for (let x = 0; x < 512; x += ribWidth) {
    const grad = ctx.createLinearGradient(x, 0, x + ribWidth, 0);
    grad.addColorStop(0, pal.dark);
    grad.addColorStop(0.24, pal.light);
    grad.addColorStop(0.62, pal.base);
    grad.addColorStop(1, pal.dark);
    ctx.fillStyle = grad;
    ctx.fillRect(x, 18, ribWidth, 220);

    bctx.fillStyle = '#303030';
    bctx.fillRect(x, 18, 4, 220);
    bctx.fillStyle = '#dcdcdc';
    bctx.fillRect(x + 4, 18, 6, 220);
  }

  // Top & bottom structural steel beams + corner casting boxes
  ctx.fillStyle = pal.dark;
  ctx.fillRect(0, 0, 512, 20);
  ctx.fillRect(0, 236, 512, 20);
  ctx.fillStyle = pal.light;
  ctx.fillRect(0, 18, 512, 3);
  ctx.fillRect(0, 234, 512, 2);

  // Corner twist-lock steel castings
  ctx.fillStyle = '#1e242c';
  for (const [cx, cy] of [
    [0, 0],
    [486, 0],
    [0, 232],
    [486, 232],
  ]) {
    ctx.fillRect(cx, cy, 26, 24);
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(cx + 7, cy + 7, 12, 10);
    ctx.fillStyle = '#1e242c';
  }

  // Vertical rain-wash & salt-rust streaks from top rail
  for (let i = 0; i < 24; i++) {
    const sx = Math.floor(rand() * 500);
    const sh = 35 + rand() * 110;
    const sw = 2 + rand() * 5;
    const sg = ctx.createLinearGradient(0, 18, 0, 18 + sh);
    sg.addColorStop(0, 'rgba(68, 36, 18, 0.36)');
    sg.addColorStop(1, 'rgba(68, 36, 18, 0)');
    ctx.fillStyle = sg;
    ctx.fillRect(sx, 18, sw, sh);

    rctx.fillStyle = 'rgba(225, 225, 225, 0.55)';
    rctx.fillRect(sx, 18, sw, sh * 0.7);
  }

  // Ground-contact Ambient Occlusion + coastal rust band near bottom
  const aoGrad = ctx.createLinearGradient(0, 184, 0, 256);
  aoGrad.addColorStop(0, 'rgba(30, 18, 12, 0)');
  aoGrad.addColorStop(0.65, 'rgba(54, 30, 16, 0.36)');
  aoGrad.addColorStop(1, 'rgba(12, 14, 18, 0.62)');
  ctx.fillStyle = aoGrad;
  ctx.fillRect(0, 184, 512, 72);

  // Rust bottom is rough (#d8d8d8 -> roughness ~0.85)
  const roughRust = rctx.createLinearGradient(0, 195, 0, 256);
  roughRust.addColorStop(0, 'rgba(220,220,220,0)');
  roughRust.addColorStop(1, 'rgba(235,235,235,0.85)');
  rctx.fillStyle = roughRust;
  rctx.fillRect(0, 195, 512, 61);

  // Scuffed paint scratches & micro-grit
  for (let i = 0; i < 700; i++) {
    const gx = rand() * 512;
    const gy = rand() * 256;
    ctx.fillStyle =
      i % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.075)';
    ctx.fillRect(gx, gy, 2, 2);
  }

  // Paint peel patches: irregular base-metal islands with highlight lips
  for (let i = 0; i < 7; i++) {
    const px = 60 + rand() * 400;
    const py = 60 + rand() * 150;
    const pw = 14 + rand() * 30;
    const ph = 10 + rand() * 22;
    ctx.fillStyle = 'rgba(96, 66, 44, 0.75)';
    ctx.beginPath();
    ctx.ellipse(px, py, pw / 2, ph / 2, rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    rctx.fillStyle = 'rgba(240,240,240,0.8)';
    rctx.beginPath();
    rctx.ellipse(px, py, pw / 2, ph / 2, 0, 0, Math.PI * 2);
    rctx.fill();
  }

  // Stenciled shipyard markings & ISO hazard tag
  if (code) {
    ctx.fillStyle = pal.accent;
    ctx.globalAlpha = 0.88;
    ctx.font = 'bold 34px "SF Mono", Menlo, monospace';
    ctx.fillText(code, 38, 72);
    ctx.font = 'bold 13px "SF Mono", Menlo, monospace';
    ctx.fillText('SALTLINE DRYDOCK 07 // ISO-40HC', 38, 94);
    ctx.fillRect(38, 102, 188, 3);
    // Yellow/black corner shipping badge
    ctx.fillStyle = '#eab308';
    ctx.fillRect(420, 42, 46, 18);
    ctx.fillStyle = '#181c22';
    ctx.font = 'bold 11px "SF Mono", Menlo, monospace';
    ctx.fillText('22G1', 428, 55);
    ctx.globalAlpha = 1;
  }

  return new THREE.MeshStandardMaterial({
    map: finalizeTexture(c, 1, 1, true),
    bumpMap: finalizeTexture(bc, 1, 1, false),
    bumpScale: 0.055,
    roughnessMap: finalizeTexture(rc, 1, 1, false),
    roughness: 0.92,
    metalness: 0.42,
    envMapIntensity: 1.15,
  });
}

/**
 * Wet coastal drydock concrete with rainwater / sea-spray puddles!
 * Dry slabs stay matte (roughness ~0.88), while dark puddle pockets drop
 * roughness to ~0.12 so they vividly reflect the golden-hour PMREM sky & lights.
 */
export function createDeckConcreteMaterial(): THREE.MeshStandardMaterial {
  const rand = mulberry32(4207);
  const [c, ctx] = makeCanvas(512, 512);
  const [rc, rctx] = makeCanvas(512, 512);
  const [bc, bctx] = makeCanvas(512, 512);

  // Base concrete albedo
  ctx.fillStyle = '#6c757f';
  ctx.fillRect(0, 0, 512, 512);

  // Base dry concrete roughness (~0.88 -> #e2e2e2)
  rctx.fillStyle = '#e0e0e0';
  rctx.fillRect(0, 0, 512, 512);

  // Base bump
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, 512, 512);

  // Concrete aggregate variation
  for (let i = 0; i < 8500; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const s = 1 + rand() * 2.8;
    const light = i % 3 === 0;
    ctx.fillStyle = light
      ? 'rgba(255,255,255,0.055)'
      : 'rgba(20,26,34,0.075)';
    ctx.fillRect(x, y, s, s);
    bctx.fillStyle = light ? 'rgba(210,210,210,0.22)' : 'rgba(55,55,55,0.22)';
    bctx.fillRect(x, y, s, s);
  }

  // Subtle tire/forklift skid marks
  ctx.strokeStyle = 'rgba(24, 30, 38, 0.08)';
  ctx.lineWidth = 10;
  for (let i = 0; i < 4; i++) {
    const y = 70 + i * 115;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(170, y + 14, 340, y - 14, 512, y);
    ctx.stroke();
  }

  // Rainwater / sea-spray wet puddles (darker albedo + glossy low roughness!)
  for (let i = 0; i < 9; i++) {
    const px = 45 + rand() * 422;
    const py = 45 + rand() * 422;
    const rx = 28 + rand() * 58;
    const ry = 22 + rand() * 46;
    const angle = rand() * Math.PI;

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angle);
    const ag = ctx.createRadialGradient(0, 0, rx * 0.15, 0, 0, rx);
    ag.addColorStop(0, 'rgba(28, 36, 46, 0.36)');
    ag.addColorStop(0.65, 'rgba(32, 42, 54, 0.22)');
    ag.addColorStop(1, 'rgba(32, 42, 54, 0)');
    ctx.fillStyle = ag;
    ctx.scale(1, ry / rx);
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Smooth glossy mirror center in roughnessMap (#1c1c1c -> roughness ~0.11)
    rctx.save();
    rctx.translate(px, py);
    rctx.rotate(angle);
    const rg = rctx.createRadialGradient(0, 0, rx * 0.12, 0, 0, rx);
    rg.addColorStop(0, 'rgba(24, 24, 24, 0.96)');
    rg.addColorStop(0.6, 'rgba(46, 46, 46, 0.82)');
    rg.addColorStop(1, 'rgba(224, 224, 224, 0)');
    rctx.fillStyle = rg;
    rctx.scale(1, ry / rx);
    rctx.beginPath();
    rctx.arc(0, 0, rx, 0, Math.PI * 2);
    rctx.fill();
    rctx.restore();

    // Flatten bump inside puddle water surface
    bctx.save();
    bctx.translate(px, py);
    bctx.rotate(angle);
    bctx.fillStyle = 'rgba(128, 128, 128, 0.85)';
    bctx.scale(1, ry / rx);
    bctx.beginPath();
    bctx.arc(0, 0, rx * 0.72, 0, Math.PI * 2);
    bctx.fill();
    bctx.restore();
  }

  // Expansion slab joints & drainage channels
  ctx.strokeStyle = 'rgba(24, 30, 38, 0.62)';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, 509, 509);
  ctx.beginPath();
  ctx.moveTo(256, 0);
  ctx.lineTo(256, 512);
  ctx.moveTo(0, 256);
  ctx.lineTo(512, 256);
  ctx.stroke();

  bctx.strokeStyle = '#202020';
  bctx.lineWidth = 4;
  bctx.strokeRect(1.5, 1.5, 509, 509);
  bctx.beginPath();
  bctx.moveTo(256, 0);
  bctx.lineTo(256, 512);
  bctx.moveTo(0, 256);
  bctx.lineTo(512, 256);
  bctx.stroke();

  return new THREE.MeshStandardMaterial({
    map: finalizeTexture(c, 9, 12, true),
    roughnessMap: finalizeTexture(rc, 9, 12, false),
    bumpMap: finalizeTexture(bc, 9, 12, false),
    bumpScale: 0.025,
    roughness: 1.0,
    metalness: 0.14,
    envMapIntensity: 1.35,
  });
}

export function createHazardBarricadeMaterial(): THREE.MeshStandardMaterial {
  const rand = mulberry32(991);
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#5c6570';
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 1400; i++) {
    ctx.fillStyle =
      i % 2 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)';
    ctx.fillRect(rand() * 256, rand() * 256, 2, 2);
  }

  // Top hazard stripe band
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 14, 256, 46);
  ctx.clip();
  ctx.fillStyle = '#e5ae2c';
  ctx.fillRect(0, 14, 256, 46);
  ctx.fillStyle = '#1e2227';
  for (let x = -64; x < 320; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 14);
    ctx.lineTo(x + 16, 14);
    ctx.lineTo(x - 10, 60);
    ctx.lineTo(x - 26, 60);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  ctx.fillStyle = '#2a3038';
  ctx.fillRect(0, 0, 256, 14);
  ctx.fillRect(0, 60, 256, 5);

  // Ground contact AO
  const g = ctx.createLinearGradient(0, 200, 0, 256);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 200, 256, 56);

  return new THREE.MeshStandardMaterial({
    map: finalizeTexture(c, 1, 1, true),
    roughness: 0.72,
    metalness: 0.22,
    envMapIntensity: 0.9,
  });
}

export function createSteelDeckMaterial(): THREE.MeshStandardMaterial {
  const [c, ctx] = makeCanvas(256, 256);
  const [bc, bctx] = makeCanvas(256, 256);
  const [rc, rctx] = makeCanvas(256, 256);

  ctx.fillStyle = '#38424d';
  ctx.fillRect(0, 0, 256, 256);
  bctx.fillStyle = '#707070';
  bctx.fillRect(0, 0, 256, 256);
  rctx.fillStyle = '#8e8e8e';
  rctx.fillRect(0, 0, 256, 256);

  // Diamond tread plate pattern
  ctx.strokeStyle = '#606f80';
  ctx.lineWidth = 2.4;
  bctx.strokeStyle = '#ececec';
  bctx.lineWidth = 2.8;
  rctx.strokeStyle = '#3a3a3a'; // Raised worn treads catch bright specular light
  rctx.lineWidth = 2.6;

  for (let y = 16; y < 256; y += 32) {
    for (let x = 16; x < 256; x += 32) {
      for (const tctx of [ctx, bctx, rctx]) {
        tctx.beginPath();
        tctx.moveTo(x - 6, y - 6);
        tctx.lineTo(x + 6, y + 6);
        tctx.stroke();
        tctx.beginPath();
        tctx.moveTo(x + 10, y - 10);
        tctx.lineTo(x + 22, y - 22);
        tctx.stroke();
      }
    }
  }

  ctx.strokeStyle = '#1f262d';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 252);

  return new THREE.MeshStandardMaterial({
    map: finalizeTexture(c, 2, 2, true),
    bumpMap: finalizeTexture(bc, 2, 2, false),
    bumpScale: 0.035,
    roughnessMap: finalizeTexture(rc, 2, 2, false),
    roughness: 0.85,
    metalness: 0.68,
    envMapIntensity: 1.3,
  });
}

export function createCrateMaterial(
  variant: ColorVariant
): THREE.MeshStandardMaterial {
  const pal = PALETTE[variant];
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = pal.base;
  ctx.fillRect(0, 0, 256, 256);

  // Heavy reinforced frame
  ctx.strokeStyle = pal.dark;
  ctx.lineWidth = 18;
  ctx.strokeRect(9, 9, 238, 238);

  // Diagonal bracing
  ctx.beginPath();
  ctx.moveTo(18, 18);
  ctx.lineTo(238, 238);
  ctx.moveTo(238, 18);
  ctx.lineTo(18, 238);
  ctx.lineWidth = 10;
  ctx.stroke();

  // Center stencil plate
  ctx.fillStyle = pal.dark;
  ctx.fillRect(72, 102, 112, 52);
  ctx.fillStyle = pal.accent;
  ctx.font = 'bold 20px "SF Mono", Menlo, monospace';
  ctx.fillText('DRYDOCK', 82, 134);

  return new THREE.MeshStandardMaterial({
    map: finalizeTexture(c, 1, 1, true),
    roughness: 0.68,
    metalness: 0.3,
    envMapIntensity: 1.0,
  });
}

export function createSeawallMaterial(): THREE.MeshStandardMaterial {
  const rand = mulberry32(3141);
  const [c, ctx] = makeCanvas(512, 256);
  ctx.fillStyle = '#5a636d';
  ctx.fillRect(0, 0, 512, 256);

  // Heavy precast concrete blocks
  ctx.strokeStyle = 'rgba(24, 30, 38, 0.55)';
  ctx.lineWidth = 3;
  for (let x = 0; x < 512; x += 128) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 256);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(0, 128);
  ctx.lineTo(512, 128);
  ctx.stroke();

  // Weathering streaks & tidal moss near base
  const moss = ctx.createLinearGradient(0, 180, 0, 256);
  moss.addColorStop(0, 'rgba(32, 48, 42, 0)');
  moss.addColorStop(1, 'rgba(24, 36, 32, 0.55)');
  ctx.fillStyle = moss;
  ctx.fillRect(0, 180, 512, 76);

  for (let i = 0; i < 3200; i++) {
    ctx.fillStyle =
      i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.07)';
    ctx.fillRect(rand() * 512, rand() * 256, 2, 2);
  }

  // Painted yellow safety cap along top edge
  ctx.fillStyle = '#d99e26';
  ctx.fillRect(0, 0, 512, 12);

  return new THREE.MeshStandardMaterial({
    map: finalizeTexture(c, 5, 1, true),
    roughness: 0.85,
    metalness: 0.08,
    envMapIntensity: 0.85,
  });
}
