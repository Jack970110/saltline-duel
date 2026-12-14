import * as THREE from 'three';
import {
  ARENA_BOUNDS,
  BEACON_ZONE,
  MAP_BOXES,
  MAP_RAMPS,
  type MapBox,
  type MapRamp,
} from '@shared/map';
import type { BeaconSnapshot } from '@shared/protocol';
import {
  createContainerMaterial,
  createCrateMaterial,
  createDeckConcreteMaterial,
  createHazardBarricadeMaterial,
  createSeawallMaterial,
  createSteelDeckMaterial,
} from './textures';
import { createChamferedBox, createCornerCasting } from './geometry';

export interface ShipyardWorld {
  update(
    timeSec: number,
    beacon: BeaconSnapshot | null,
    holderColor?: string
  ): void;
  dispose(): void;
}

const SUN_DIR = new THREE.Vector3(0.58, 0.34, -0.74).normalize();

/**
 * Generates an offscreen golden-hour coastal sky/ocean cubemap via PMREMGenerator
 * so every metallic gun receiver, holo sight, shipping container, and wet concrete
 * puddle reflects authentic Saltline harbor lighting with zero external HDR assets.
 */
export function buildCoastalEnvironment(
  renderer: THREE.WebGLRenderer
): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();

  // Sky + warm sun + ocean hemisphere dome
  const domeGeo = new THREE.SphereGeometry(40, 32, 20);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      sunDir: { value: SUN_DIR.clone() },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 sunDir;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 col;
        if (d.y >= 0.0) {
          float h = clamp(d.y, 0.0, 1.0);
          vec3 horizon = vec3(1.05, 0.84, 0.64);
          vec3 mid = vec3(0.48, 0.66, 0.80);
          vec3 zenith = vec3(0.14, 0.28, 0.44);
          col = mix(horizon, mid, smoothstep(0.0, 0.28, h));
          col = mix(col, zenith, smoothstep(0.24, 0.85, h));
          float sunAmt = max(dot(d, sunDir), 0.0);
          col += vec3(2.4, 1.85, 1.2) * pow(sunAmt, 20.0);
          col += vec3(6.0, 5.2, 4.2) * pow(sunAmt, 180.0);
        } else {
          // Deep ocean + dock bounce underneath
          float below = clamp(-d.y, 0.0, 1.0);
          col = mix(vec3(0.28, 0.36, 0.42), vec3(0.07, 0.14, 0.20), smoothstep(0.0, 0.6, below));
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  // Subtle warm floodlight bounce strips on horizon for rich metal glints
  const stripMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.4, 2.0, 1.5),
  });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    const strip = new THREE.Mesh(new THREE.BoxGeometry(5, 1.2, 0.5), stripMat);
    strip.position.set(Math.cos(a) * 24, 6.5, Math.sin(a) * 24);
    strip.lookAt(0, 2, 0);
    envScene.add(strip);
  }

  const rt = pmrem.fromScene(envScene, 0.035);
  domeGeo.dispose();
  domeMat.dispose();
  stripMat.dispose();
  pmrem.dispose();
  return rt.texture;
}

function buildRampGeometry(ramp: MapRamp): THREE.BufferGeometry {
  const { minX, maxX, minZ, maxZ, yStart, yEnd, slopeDir } = ramp;
  const yMinZ = slopeDir === 'z+' ? yStart : yEnd;
  const yMaxZ = slopeDir === 'z+' ? yEnd : yStart;

  const v = {
    b0: [minX, 0, minZ],
    b1: [maxX, 0, minZ],
    b2: [maxX, 0, maxZ],
    b3: [minX, 0, maxZ],
    t0: [minX, yMinZ, minZ],
    t1: [maxX, yMinZ, minZ],
    t2: [maxX, yMaxZ, maxZ],
    t3: [minX, yMaxZ, maxZ],
  };

  const positions: number[] = [];
  const uvs: number[] = [];

  const pushTri = (
    a: number[],
    b: number[],
    c: number[],
    ua: [number, number],
    ub: [number, number],
    uc: [number, number]
  ) => {
    positions.push(...a, ...b, ...c);
    uvs.push(...ua, ...ub, ...uc);
  };

  pushTri(v.t0, v.t3, v.t2, [0, 0], [0, 1], [1, 1]);
  pushTri(v.t0, v.t2, v.t1, [0, 0], [1, 1], [1, 0]);

  pushTri(v.b0, v.b3, v.t3, [0, 0], [1, 0], [1, 1]);
  pushTri(v.b0, v.t3, v.t0, [0, 0], [1, 1], [0, 1]);

  pushTri(v.b1, v.t1, v.t2, [0, 0], [0, 1], [1, 1]);
  pushTri(v.b1, v.t2, v.b2, [0, 0], [1, 1], [1, 0]);

  pushTri(v.b3, v.b2, v.t2, [0, 0], [1, 0], [1, 1]);
  pushTri(v.b3, v.t2, v.t3, [0, 0], [1, 1], [0, 1]);

  pushTri(v.b1, v.b0, v.t0, [0, 0], [1, 0], [1, 1]);
  pushTri(v.b1, v.t0, v.t1, [0, 0], [1, 1], [0, 1]);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  return geom;
}

function createSkyDome(): THREE.Mesh {
  const skyGeo = new THREE.SphereGeometry(260, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color('#213f5c') },
      midColor: { value: new THREE.Color('#7aa0ba') },
      horizonColor: { value: new THREE.Color('#ecc69d') },
      sunDir: { value: SUN_DIR.clone() },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      uniform vec3 sunDir;
      varying vec3 vWorldPos;
      void main() {
        vec3 dir = normalize(vWorldPos);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(horizonColor, midColor, smoothstep(0.0, 0.28, h));
        col = mix(col, topColor, smoothstep(0.24, 0.85, h));

        // Soft wispy coastal cloud bands
        float cloud = sin(dir.x * 7.5 + dir.z * 4.2) * cos(dir.z * 6.0 - dir.x * 3.1);
        float cloudMask = smoothstep(0.08, 0.35, h) * smoothstep(0.65, 0.22, h);
        col += vec3(0.14, 0.12, 0.10) * smoothstep(0.15, 0.85, cloud) * cloudMask;

        float sunAmt = max(dot(dir, sunDir), 0.0);
        col += vec3(1.0, 0.84, 0.60) * pow(sunAmt, 20.0) * 0.45;
        col += vec3(1.35, 1.25, 1.05) * pow(sunAmt, 260.0) * 1.15;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(skyGeo, skyMat);
}

function createOceanMesh(): {
  mesh: THREE.Mesh;
  uniforms: { uTime: { value: number } };
} {
  const uniforms = {
    uTime: { value: 0 },
    uDeepColor: { value: new THREE.Color('#0d2639') },
    uShallowColor: { value: new THREE.Color('#235470') },
    uSunColor: { value: new THREE.Color('#ffe0ad') },
    uSunDir: { value: SUN_DIR.clone() },
  };

  const geo = new THREE.PlaneGeometry(420, 420, 76, 76);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying float vWave;
      void main() {
        vec3 p = position;
        float w1 = sin(p.x * 0.14 + uTime * 1.25) * cos(p.z * 0.11 + uTime * 0.9);
        float w2 = sin(p.x * 0.27 - p.z * 0.21 + uTime * 1.7) * 0.45;
        p.y += (w1 + w2) * 0.22;
        vWave = w1 + w2;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      varying vec3 vWorldPos;
      varying float vWave;
      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 normal = normalize(vec3(
          cos(vWorldPos.x * 0.16 + uTime * 1.2) * 0.15 + sin(vWorldPos.z * 0.45 + uTime * 2.1) * 0.04,
          1.0,
          sin(vWorldPos.z * 0.14 + uTime * 1.0) * 0.15 + cos(vWorldPos.x * 0.42 - uTime * 1.9) * 0.04
        ));
        float fresnel = pow(1.0 - max(dot(viewDir, normal), 0.0), 3.0);
        vec3 base = mix(uDeepColor, uShallowColor, clamp(vWave * 0.35 + 0.5, 0.0, 1.0));
        vec3 skyTint = vec3(0.68, 0.80, 0.88);
        vec3 col = mix(base, skyTint, fresnel * 0.62);

        vec3 halfVec = normalize(uSunDir + viewDir);
        float spec = pow(max(dot(normal, halfVec), 0.0), 110.0);
        col += uSunColor * spec * 1.2;

        float dx = max(abs(vWorldPos.x) - 18.4, 0.0);
        float dz = max(abs(vWorldPos.z) - 23.4, 0.0);
        float edgeDist = length(vec2(dx, dz));
        float foam = smoothstep(2.8, 0.0, edgeDist) * (0.48 + 0.3 * sin(uTime * 2.4 + vWorldPos.x + vWorldPos.z));
        col = mix(col, vec3(0.88, 0.94, 0.97), clamp(foam, 0.0, 0.68));

        float dist = length(vWorldPos.xz);
        float fogF = smoothstep(45.0, 195.0, dist);
        col = mix(col, vec3(0.71, 0.79, 0.85), fogF);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = -2.2;
  return { mesh, uniforms };
}

/**
 * Adds architectural non-colliding details to each shipping container:
 * twin steel door locking rods on end faces & top structural trim caps.
 */
function addContainerDetails(
  scene: THREE.Scene,
  box: MapBox,
  rodMat: THREE.Material
): void {
  const w = box.maxX - box.minX;
  const h = box.maxY - box.minY;
  const d = box.maxZ - box.minZ;
  const cx = (box.minX + box.maxX) * 0.5;
  const cy = (box.minY + box.maxY) * 0.5;
  const cz = (box.minZ + box.maxZ) * 0.5;

  const rodGeo = new THREE.CylinderGeometry(0.032, 0.032, h - 0.18, 6);

  // Cast-steel corner fittings at all 8 corners (ISO container signature)
  const castingMat = new THREE.MeshStandardMaterial({
    color: '#3a4149',
    roughness: 0.55,
    metalness: 0.85,
  });
  const casting = createCornerCasting(0.17);
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (const sx of [-1, 1]) {
        const c = new THREE.Mesh(casting, castingMat);
        c.position.set(
          cx + sx * (w * 0.5 + 0.015),
          cy + sy * (h * 0.5 - 0.015),
          cz + sz * (d * 0.5 + 0.015)
        );
        c.castShadow = true;
        scene.add(c);
      }
    }
  }

  // Put locking rods on the narrow ends of the container (doors)
  if (w >= d) {
    // Narrow ends face -X and +X
    for (const signX of [-1, 1]) {
      const ex = cx + signX * (w * 0.5 + 0.03);
      for (const dz of [-d * 0.22, -d * 0.07, d * 0.07, d * 0.22]) {
        const rod = new THREE.Mesh(rodGeo, rodMat);
        rod.position.set(ex, cy, cz + dz);
        scene.add(rod);
      }
    }
  } else {
    // Narrow ends face -Z and +Z
    for (const signZ of [-1, 1]) {
      const ez = cz + signZ * (d * 0.5 + 0.03);
      for (const dx of [-w * 0.22, -w * 0.07, w * 0.07, w * 0.22]) {
        const rod = new THREE.Mesh(rodGeo, rodMat);
        rod.position.set(cx + dx, cy, ez);
        scene.add(rod);
      }
    }
  }
}

/**
 * Industrial harbor floodlight mast positioned atop the seawall perimeter
 * (zero collision footprint inside arena). Emissive lamp faces trigger subtle Bloom!
 */
function buildFloodlightTower(
  x: number,
  z: number,
  aimTarget: THREE.Vector3
): THREE.Group {
  const g = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({
    color: '#2c3540',
    roughness: 0.45,
    metalness: 0.75,
  });
  const housingMat = new THREE.MeshStandardMaterial({
    color: '#1b222a',
    roughness: 0.5,
    metalness: 0.7,
  });
  // High-luminance emissive lamp lens (> 1.0 triggers UnrealBloomPass cleanly)
  const lampFaceMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.6, 2.3, 1.8),
  });

  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.19, 10.5, 8),
    poleMat
  );
  pole.position.y = 5.25;
  pole.castShadow = true;
  g.add(pole);

  // Ladder rungs on mast
  const rungGeo = new THREE.BoxGeometry(0.36, 0.04, 0.04);
  for (let y = 1.4; y < 9.6; y += 0.75) {
    const rung = new THREE.Mesh(rungGeo, poleMat);
    rung.position.set(0, y, 0.18);
    g.add(rung);
  }

  const headPivot = new THREE.Group();
  headPivot.position.set(0, 10.4, 0);
  const crossBar = new THREE.Mesh(
    new THREE.BoxGeometry(1.75, 0.14, 0.14),
    poleMat
  );
  headPivot.add(crossBar);

  for (const lx of [-0.55, 0.55]) {
    const lampBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.62, 0.38, 0.28),
      housingMat
    );
    lampBox.position.set(lx, 0.15, 0.12);
    headPivot.add(lampBox);

    const lens = new THREE.Mesh(
      new THREE.PlaneGeometry(0.52, 0.28),
      lampFaceMat
    );
    lens.position.set(lx, 0.15, 0.27);
    headPivot.add(lens);
  }

  g.position.set(x, 3.0, z);
  headPivot.lookAt(aimTarget);
  g.add(headPivot);

  return g;
}

/**
 * Decorative industrial oil drums, lifebuoys & coiled ropes placed on top of
 * containers / seawalls (never blocking player movement or server raycasts).
 */
function buildIndustrialProps(scene: THREE.Scene): void {
  const drumGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.92, 14);
  const drumColors = ['#b83227', '#1e4e79', '#d49424', '#394652'];
  const drumMats = drumColors.map(
    (c) =>
      new THREE.MeshStandardMaterial({
        color: c,
        roughness: 0.42,
        metalness: 0.58,
      })
  );

  // Place drums on container tops & seawall corners
  const drumSpots: Array<[number, number, number, number]> = [
    [-17.4, 3.2, -14.5, 0],
    [-17.4, 3.2, -13.7, 2],
    [17.4, 3.2, 13.8, 1],
    [17.4, 3.2, 14.6, 3],
    [-8.2, 2.7, -9.0, 2],
    [8.2, 2.7, 9.0, 0],
    [-12.2, 2.6, 2.8, 1],
    [12.2, 2.6, -2.8, 2],
  ];
  for (const [x, y, z, ci] of drumSpots) {
    const d = new THREE.Mesh(drumGeo, drumMats[ci % drumMats.length]);
    d.position.set(x, y + 0.46, z);
    d.castShadow = true;
    d.receiveShadow = true;
    scene.add(d);
  }

  // Orange maritime lifebuoy rings mounted on inner face of east/west seawalls
  const buoyGeo = new THREE.TorusGeometry(0.36, 0.095, 10, 20);
  const buoyMat = new THREE.MeshStandardMaterial({
    color: '#ea580c',
    roughness: 0.48,
    metalness: 0.1,
  });
  for (const z of [-10, 0, 10]) {
    for (const side of [-1, 1]) {
      const buoy = new THREE.Mesh(buoyGeo, buoyMat);
      buoy.position.set(side * 16.92, 1.55, z);
      buoy.rotation.y = Math.PI / 2;
      scene.add(buoy);
    }
  }

  // Heavy rubber dockside power cables snaking cleanly along seawall base
  const cableMat = new THREE.MeshStandardMaterial({
    color: '#1b2026',
    roughness: 0.72,
    metalness: 0.15,
  });
  for (const side of [-1, 1]) {
    const cable = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.055, 42, 8),
      cableMat
    );
    cable.rotation.x = Math.PI / 2;
    cable.position.set(side * 16.82, 0.055, 0);
    scene.add(cable);
  }

  // Subtle decorative safety handrail on outer edge of elevated platforms
  const railMat = new THREE.MeshStandardMaterial({
    color: '#d99e26',
    roughness: 0.45,
    metalness: 0.55,
  });
  for (const box of MAP_BOXES) {
    if (box.kind !== 'platform') continue;
    const isEast = box.minX > 0;
    const outerX = isEast ? box.maxX - 0.08 : box.minX + 0.08;
    const len = box.maxZ - box.minZ;
    const cz = (box.minZ + box.maxZ) * 0.5;
    const topRail = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 0.06, len),
      railMat
    );
    topRail.position.set(outerX, box.maxY + 0.92, cz);
    scene.add(topRail);

    const midRail = new THREE.Mesh(
      new THREE.BoxGeometry(0.04, 0.04, len),
      railMat
    );
    midRail.position.set(outerX, box.maxY + 0.48, cz);
    scene.add(midRail);

    for (let pz = box.minZ + 0.2; pz <= box.maxZ - 0.1; pz += len / 3) {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 0.94, 0.06),
        railMat
      );
      post.position.set(outerX, box.maxY + 0.47, pz);
      scene.add(post);
    }
  }
}

function buildHarborCrane(
  x: number,
  z: number,
  rotY: number
): {
  group: THREE.Group;
  warningLight: THREE.Mesh;
  hookGroup: THREE.Group;
} {
  const group = new THREE.Group();
  const steelMat = new THREE.MeshStandardMaterial({
    color: '#c4522e',
    roughness: 0.55,
    metalness: 0.5,
  });
  const darkSteel = new THREE.MeshStandardMaterial({
    color: '#2c3640',
    roughness: 0.5,
    metalness: 0.65,
  });

  const legGeo = new THREE.BoxGeometry(1.4, 24, 1.4);
  for (const lz of [-5, 5]) {
    const leg = new THREE.Mesh(legGeo, steelMat);
    leg.position.set(0, 10, lz);
    group.add(leg);
  }
  // Diagonal cross-bracing struts
  const braceGeo = new THREE.BoxGeometry(0.45, 14, 0.45);
  const brace1 = new THREE.Mesh(braceGeo, darkSteel);
  brace1.position.set(0, 11, 0);
  brace1.rotation.x = 0.65;
  group.add(brace1);
  const brace2 = new THREE.Mesh(braceGeo, darkSteel);
  brace2.position.set(0, 11, 0);
  brace2.rotation.x = -0.65;
  group.add(brace2);

  const topBeam = new THREE.Mesh(
    new THREE.BoxGeometry(2.2, 2.2, 13),
    steelMat
  );
  topBeam.position.set(0, 21.5, 0);
  group.add(topBeam);

  const boom = new THREE.Mesh(new THREE.BoxGeometry(28, 1.6, 2.0), steelMat);
  boom.position.set(6, 22.8, 0);
  group.add(boom);

  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(3.5, 2.8, 3.2),
    darkSteel
  );
  cabin.position.set(2, 19.2, 0);
  group.add(cabin);

  // Gently swaying spreader hook suspended from boom
  const hookGroup = new THREE.Group();
  hookGroup.position.set(13, 22.0, 0);
  for (const cx of [-0.6, 0.6]) {
    const wire = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 9.5, 6),
      darkSteel
    );
    wire.position.set(cx, -4.75, 0);
    hookGroup.add(wire);
  }
  const spreader = new THREE.Mesh(
    new THREE.BoxGeometry(2.4, 0.55, 1.6),
    new THREE.MeshStandardMaterial({
      color: '#eab308',
      roughness: 0.45,
      metalness: 0.5,
    })
  );
  spreader.position.set(0, -9.6, 0);
  hookGroup.add(spreader);
  group.add(hookGroup);

  // High-intensity aviation beacon on boom tip (catches UnrealBloomPass!)
  const lightMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3.4, 0.35, 0.25),
  });
  const warningLight = new THREE.Mesh(
    new THREE.SphereGeometry(0.42, 10, 10),
    lightMat
  );
  warningLight.position.set(19.6, 24.0, 0);
  group.add(warningLight);

  group.position.set(x, -1.8, z);
  group.rotation.y = rotY;
  return { group, warningLight, hookGroup };
}

function buildDistantShip(x: number, z: number, rotY: number): THREE.Group {
  const g = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({
    color: '#243342',
    roughness: 0.72,
    metalness: 0.3,
  });
  const superMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.68,
    metalness: 0.15,
  });
  const hull = new THREE.Mesh(new THREE.BoxGeometry(14, 7, 56), hullMat);
  hull.position.y = 1;
  g.add(hull);

  const bridge = new THREE.Mesh(new THREE.BoxGeometry(11, 11, 10), superMat);
  bridge.position.set(0, 9, -16);
  g.add(bridge);

  // Glowing bridge deck windows
  const win = new THREE.Mesh(
    new THREE.BoxGeometry(9.2, 1.1, 0.3),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.85, 1.2) })
  );
  win.position.set(0, 12.6, -10.9);
  g.add(win);

  const stackColors = ['#9b2c2c', '#1f4166', '#b87624'];
  for (let i = 0; i < 6; i++) {
    const stack = new THREE.Mesh(
      new THREE.BoxGeometry(9, 4.2, 5.2),
      new THREE.MeshStandardMaterial({
        color: stackColors[i % stackColors.length],
        roughness: 0.64,
        metalness: 0.25,
      })
    );
    stack.position.set(0, 6.2, -3 + i * 6.4);
    g.add(stack);
  }
  g.position.set(x, -2.1, z);
  g.rotation.y = rotY;
  return g;
}

/**
 * Floating sunlit coastal sea-spray / dust motes drifting across the drydock.
 */
function buildCoastalMistParticles(): {
  points: THREE.Points;
  update: (timeSec: number) => void;
} {
  const count = 240;
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 34;
    positions[i * 3 + 1] = 0.4 + Math.random() * 8.5;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 44;
    seeds[i] = Math.random() * Math.PI * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  // Soft circular glow sprite texture
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  grad.addColorStop(0, 'rgba(255, 244, 224, 0.85)');
  grad.addColorStop(0.5, 'rgba(220, 236, 248, 0.35)');
  grad.addColorStop(1, 'rgba(220, 236, 248, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  const spriteTex = new THREE.CanvasTexture(c);

  const mat = new THREE.PointsMaterial({
    map: spriteTex,
    size: 0.26,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    color: '#ffedd5',
  });

  const points = new THREE.Points(geo, mat);
  const basePos = positions.slice();

  return {
    points,
    update(timeSec: number) {
      const attr = geo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < count; i++) {
        const s = seeds[i];
        const bx = basePos[i * 3];
        const by = basePos[i * 3 + 1];
        const bz = basePos[i * 3 + 2];
        // Gentle sea breeze drift along +X / +Z with vertical bob
        const nx = ((((bx + timeSec * 0.42 + 17) % 34) + 34) % 34) - 17;
        const ny = by + Math.sin(timeSec * 0.65 + s) * 0.35;
        const nz = bz + Math.cos(timeSec * 0.4 + s) * 0.55;
        attr.setXYZ(i, nx, ny, nz);
      }
      attr.needsUpdate = true;
    },
  };
}

export function buildShipyardWorld(
  scene: THREE.Scene,
  renderer?: THREE.WebGLRenderer
): ShipyardWorld {
  scene.fog = new THREE.FogExp2('#8ca3b6', 0.0068);

  // Programmatic PMREM golden-hour coastal reflection map
  let envTex: THREE.Texture | null = null;
  if (renderer) {
    envTex = buildCoastalEnvironment(renderer);
    scene.environment = envTex;
    scene.environmentIntensity = 0.88;
  }

  // Sky & ocean
  scene.add(createSkyDome());
  const ocean = createOceanMesh();
  scene.add(ocean.mesh);

  // Coastal Golden-Hour Lighting (balanced with PMREM IBL)
  const hemi = new THREE.HemisphereLight('#a8cde8', '#2a3440', 0.65);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight('#ffefd4', 2.25);
  sun.position.set(36, 42, -34);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 5;
  sun.shadow.camera.far = 130;
  sun.shadow.camera.left = -32;
  sun.shadow.camera.right = 32;
  sun.shadow.camera.top = 34;
  sun.shadow.camera.bottom = -34;
  sun.shadow.bias = -0.00045;
  scene.add(sun);

  const rim = new THREE.DirectionalLight('#67a8d9', 0.48);
  rim.position.set(-28, 16, 30);
  scene.add(rim);

  // Concrete pier floor with wet puddle reflections
  const deckMat = createDeckConcreteMaterial();
  const floorW = ARENA_BOUNDS.maxX - ARENA_BOUNDS.minX + 2;
  const floorD = ARENA_BOUNDS.maxZ - ARENA_BOUNDS.minZ + 2;
  const deck = new THREE.Mesh(new THREE.BoxGeometry(floorW, 2.8, floorD), deckMat);
  deck.position.set(0, -1.4, 0);
  deck.receiveShadow = true;
  scene.add(deck);

  // Painted tactical lane lines on dock deck
  const lineMat = new THREE.MeshBasicMaterial({
    color: '#e0a938',
    transparent: true,
    opacity: 0.52,
  });
  for (const lz of [-12.5, 12.5]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(31, 0.22), lineMat);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(0, 0.015, lz);
    scene.add(strip);
  }
  const centerLine = new THREE.Mesh(
    new THREE.PlaneGeometry(0.18, 25),
    new THREE.MeshBasicMaterial({
      color: '#dce8f5',
      transparent: true,
      opacity: 0.26,
    })
  );
  centerLine.rotation.x = -Math.PI / 2;
  centerLine.position.set(0, 0.014, 0);
  scene.add(centerLine);

  // Build every shared collider 1:1 from MAP_BOXES
  const seawallMat = createSeawallMaterial();
  const hazardMat = createHazardBarricadeMaterial();
  const steelMat = createSteelDeckMaterial();
  const lockRodMat = new THREE.MeshStandardMaterial({
    color: '#9aa7b5',
    roughness: 0.32,
    metalness: 0.85,
  });

  for (const box of MAP_BOXES) {
    const w = box.maxX - box.minX;
    const h = box.maxY - box.minY;
    const d = box.maxZ - box.minZ;
    let mat: THREE.Material;
    if (box.kind === 'container') {
      mat = createContainerMaterial(box.color, box.code);
    } else if (box.kind === 'barricade' || box.kind === 'parapet') {
      mat = hazardMat;
    } else if (box.kind === 'platform') {
      mat = createContainerMaterial(box.color, box.code);
    } else if (box.kind === 'crate') {
      mat = createCrateMaterial(box.color);
    } else if (box.kind === 'seawall') {
      mat = seawallMat;
    } else {
      mat = steelMat;
    }

    // Containers stay crisp-edged (real ones are); smaller props get a soft
    // chamfer so rim light reads on every bevel — the Saltline "physicality" trick.
    const geo =
      box.kind === 'crate' ||
      box.kind === 'barricade' ||
      box.kind === 'parapet'
        ? createChamferedBox(w, h, d, 0.055)
        : new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(
      (box.minX + box.maxX) * 0.5,
      (box.minY + box.maxY) * 0.5,
      (box.minZ + box.maxZ) * 0.5
    );
    mesh.castShadow = box.kind !== 'pad';
    mesh.receiveShadow = true;
    scene.add(mesh);

    if (box.kind === 'container') {
      addContainerDetails(scene, box, lockRodMat);
    }

    if (box.kind === 'platform') {
      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(w + 0.04, 0.08, d + 0.04),
        steelMat
      );
      cap.position.set(mesh.position.x, box.maxY - 0.02, mesh.position.z);
      cap.receiveShadow = true;
      scene.add(cap);
    }
  }

  // Walkable sloped ramps
  for (const ramp of MAP_RAMPS) {
    const geo = buildRampGeometry(ramp);
    const mesh = new THREE.Mesh(geo, steelMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  // Harbor mooring bollards along top of seawall
  const bollardMat = new THREE.MeshStandardMaterial({
    color: '#29323b',
    roughness: 0.42,
    metalness: 0.78,
  });
  const bollardGeo = new THREE.CylinderGeometry(0.24, 0.3, 0.65, 10);
  for (let z = -18; z <= 18; z += 9) {
    for (const bx of [-17.5, 17.5]) {
      const b = new THREE.Mesh(bollardGeo, bollardMat);
      b.position.set(bx, 3.5, z);
      scene.add(b);
    }
  }

  // Four corner industrial floodlight towers illuminating the drydock
  const centerAim = new THREE.Vector3(0, 1.5, 0);
  scene.add(buildFloodlightTower(-17.6, -21.5, centerAim));
  scene.add(buildFloodlightTower(17.6, -21.5, centerAim));
  scene.add(buildFloodlightTower(-17.6, 21.5, centerAim));
  scene.add(buildFloodlightTower(17.6, 21.5, centerAim));

  // Decorative non-colliding industrial props (drums, lifebuoys, cables, handrails)
  buildIndustrialProps(scene);

  // Drifting sunlit coastal mist / sea-spray particles
  const mist = buildCoastalMistParticles();
  scene.add(mist.points);

  // Background industrial shipyard landmarks
  const crane1 = buildHarborCrane(-33, -18, 0.15);
  const crane2 = buildHarborCrane(34, 16, Math.PI - 0.2);
  scene.add(crane1.group, crane2.group);
  scene.add(buildDistantShip(-54, 48, 0.5));
  scene.add(buildDistantShip(58, -56, -0.35));

  // === Central Saltline Beacon 3D Assembly ===
  const beaconGroup = new THREE.Group();
  beaconGroup.position.set(BEACON_ZONE.x, BEACON_ZONE.y, BEACON_ZONE.z);

  const basePedestal = new THREE.Mesh(
    new THREE.CylinderGeometry(0.62, 0.85, 0.42, 6),
    new THREE.MeshStandardMaterial({
      color: '#2b343e',
      roughness: 0.38,
      metalness: 0.78,
    })
  );
  basePedestal.position.y = 0.21;
  basePedestal.castShadow = true;
  beaconGroup.add(basePedestal);

  const coreMat = new THREE.MeshStandardMaterial({
    color: '#38bdf8',
    emissive: new THREE.Color('#38bdf8'),
    emissiveIntensity: 1.2,
    roughness: 0.15,
    metalness: 0.55,
  });
  const coreMesh = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.42, 0),
    coreMat
  );
  coreMesh.position.y = 1.25;
  beaconGroup.add(coreMesh);

  const ringMat = new THREE.MeshBasicMaterial({
    color: '#38bdf8',
    transparent: true,
    opacity: 0.75,
    side: THREE.DoubleSide,
  });
  const holoRing = new THREE.Mesh(
    new THREE.RingGeometry(0.68, 0.78, 32),
    ringMat
  );
  holoRing.position.y = 1.25;
  beaconGroup.add(holoRing);

  const zoneRingMat = new THREE.MeshBasicMaterial({
    color: '#64748b',
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
  });
  const zoneRing = new THREE.Mesh(
    new THREE.RingGeometry(BEACON_ZONE.radius - 0.14, BEACON_ZONE.radius, 48),
    zoneRingMat
  );
  zoneRing.rotation.x = -Math.PI / 2;
  zoneRing.position.y = 0.03;
  beaconGroup.add(zoneRing);

  const progressMat = new THREE.MeshBasicMaterial({
    color: '#38bdf8',
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
  });
  const progressDisc = new THREE.Mesh(
    new THREE.CircleGeometry(BEACON_ZONE.radius - 0.16, 48),
    progressMat
  );
  progressDisc.rotation.x = -Math.PI / 2;
  progressDisc.position.y = 0.025;
  progressDisc.scale.set(0.001, 0.001, 1);
  beaconGroup.add(progressDisc);

  const beamMat = new THREE.MeshBasicMaterial({
    color: '#38bdf8',
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.44, 24, 16, 1, true),
    beamMat
  );
  beam.position.y = 12.2;
  beaconGroup.add(beam);

  const beaconLight = new THREE.PointLight('#38bdf8', 0.6, 16);
  beaconLight.position.y = 1.8;
  beaconGroup.add(beaconLight);

  scene.add(beaconGroup);

  const warningLights = [crane1.warningLight, crane2.warningLight];
  const hooks = [crane1.hookGroup, crane2.hookGroup];

  return {
    update(
      timeSec: number,
      beacon: BeaconSnapshot | null,
      holderColor?: string
    ): void {
      ocean.uniforms.uTime.value = timeSec;
      mist.update(timeSec);

      // Gentle sea-breeze sway on distant crane hooks
      hooks[0].rotation.z = Math.sin(timeSec * 0.7) * 0.045;
      hooks[1].rotation.z = Math.cos(timeSec * 0.62) * 0.045;

      // Blink distant crane warning beacons
      const blinkOn = Math.sin(timeSec * 3.1) > 0.25;
      for (const wl of warningLights) {
        wl.visible = blinkOn;
      }

      // Animate Saltline Beacon
      coreMesh.rotation.y = timeSec * 1.4;
      coreMesh.position.y = 1.25 + Math.sin(timeSec * 2.6) * 0.1;
      holoRing.rotation.x = Math.PI * 0.42 + Math.sin(timeSec * 1.5) * 0.25;
      holoRing.rotation.z = timeSec * 1.8;

      let accentHex = '#64748b';
      let beamOpacity = 0.0;
      let emissiveIntensity = 0.3;
      let progress = 0;

      if (beacon) {
        progress = beacon.progress;
        if (beacon.state === 'active') {
          accentHex = '#fbbf24';
          beamOpacity = 0.26 + Math.sin(timeSec * 5) * 0.07;
          emissiveIntensity = 2.0 + Math.sin(timeSec * 6) * 0.45;
        } else if (beacon.state === 'contested') {
          accentHex = '#fb7185';
          beamOpacity = 0.34;
          emissiveIntensity = 2.4;
        } else if (beacon.state === 'captured') {
          accentHex = holderColor ?? '#34d399';
          beamOpacity = 0.16;
          emissiveIntensity = 1.4;
        }
      }

      const col = new THREE.Color(accentHex);
      coreMat.color.copy(col);
      coreMat.emissive.copy(col);
      coreMat.emissiveIntensity = emissiveIntensity;
      ringMat.color.copy(col);
      zoneRingMat.color.copy(col);
      progressMat.color.copy(col);
      beamMat.color.copy(col);
      beamMat.opacity = beamOpacity;
      beaconLight.color.copy(col);
      beaconLight.intensity = beamOpacity > 0 ? 3.2 : 0.4;

      const s = Math.max(0.001, progress);
      progressDisc.scale.set(s, s, 1);
      progressDisc.visible = progress > 0.01;
    },
    dispose(): void {
      envTex?.dispose();
    },
  };
}
