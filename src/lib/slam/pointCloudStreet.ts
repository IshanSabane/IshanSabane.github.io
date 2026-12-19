import * as THREE from 'three';

/** Semantic / height-style colors for the mapped point cloud. */
const C = {
  road: new THREE.Color(0x2a3038),
  laneYellow: new THREE.Color(0xffd000),
  laneWhite: new THREE.Color(0xf2f5f8),
  curb: new THREE.Color(0xd8cbb0),
  sidewalk: new THREE.Color(0xc9b896),
  grass: new THREE.Color(0x3f8f45),
  trunk: new THREE.Color(0x6b4428),
  foliage: [0x2f9e4a, 0x3cb85a, 0x249040, 0x56c46a].map((h) => new THREE.Color(h)),
  building: [
    0xd4784a, // terracotta
    0xe8d4b0, // cream
    0xd9a84c, // ochre
    0x7eaa7a, // sage
    0x5a7fa0, // slate blue
    0xc24a42, // brick / coral
    0xd2b48c, // sand
  ].map((h) => new THREE.Color(h)),
  window: new THREE.Color(0x7ec8e8),
  windowBright: new THREE.Color(0xb8e4ff),
  pole: new THREE.Color(0x8a94a0),
  lamp: new THREE.Color(0xffe08a),
  parked: [
    0xd4a017, 0x7a9e7e, 0x2a9d8f, 0xe8e8e6, 0x7a2e3a, 0x1e3a5f, 0xe85d3a,
  ].map((h) => new THREE.Color(h)),
  parkedGlass: new THREE.Color(0x1a2430),
  ego: new THREE.Color(0x2a6bff),
  egoGlass: new THREE.Color(0x0e1520),
  egoLight: new THREE.Color(0xfff0c0),
  egoTail: new THREE.Color(0xff3a3a),
  egoLidar: new THREE.Color(0xb8dcff),
};

function seeded(n: number) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

type Push = (x: number, y: number, z: number, color: THREE.Color, jitter?: number) => void;

function sampleBoxSurface(
  push: Push,
  cx: number,
  cy: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
  color: THREE.Color,
  step: number,
  faces: { x?: boolean; y?: boolean; z?: boolean } = { x: true, y: true, z: true },
) {
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;
  if (faces.x) {
    for (let y = -hy; y <= hy; y += step) {
      for (let z = -hz; z <= hz; z += step) {
        push(cx - hx, cy + y, cz + z, color, 0.02);
        push(cx + hx, cy + y, cz + z, color, 0.02);
      }
    }
  }
  if (faces.y) {
    for (let x = -hx; x <= hx; x += step) {
      for (let z = -hz; z <= hz; z += step) {
        push(cx + x, cy + hy, cz + z, color, 0.02);
        if (sy > 0.3) push(cx + x, cy - hy, cz + z, color, 0.02);
      }
    }
  }
  if (faces.z) {
    for (let x = -hx; x <= hx; x += step) {
      for (let y = -hy; y <= hy; y += step) {
        push(cx + x, cy + y, cz - hz, color, 0.02);
        push(cx + x, cy + y, cz + hz, color, 0.02);
      }
    }
  }
}

function sampleVerticalGrid(
  push: Push,
  x: number,
  z0: number,
  z1: number,
  y0: number,
  y1: number,
  color: THREE.Color,
  stepY: number,
  stepZ: number,
) {
  for (let y = y0; y <= y1; y += stepY) {
    for (let z = z0; z <= z1; z += stepZ) {
      push(x, y, z, color, 0.015);
    }
  }
}

export interface PointCloudStreet {
  positions: Float32Array;
  colors: Float32Array;
  count: number;
  length: number;
}

/** Dense structured streetscape sampled as a semantic point cloud along +Z. */
export function buildPointCloudStreet(length = 200, density = 1): PointCloudStreet {
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  const cs: number[] = [];

  const push: Push = (x, y, z, color, jitter = 0.03) => {
    const j = jitter;
    xs.push(x + (Math.random() - 0.5) * j);
    ys.push(y + (Math.random() - 0.5) * j * 0.5);
    zs.push(z + (Math.random() - 0.5) * j);
    cs.push(color.r, color.g, color.b);
  };

  const stepRoad = 0.48 / density;
  const stepFine = 0.26 / density;
  const stepBuild = 0.34 / density;

  // Road surface — denser near center for vanishing lines
  for (let z = 0; z < length; z += stepRoad) {
    for (let x = -4.8; x <= 4.8; x += stepRoad) {
      push(x, 0.02, z, C.road, 0.035);
    }
  }

  // Center yellow dashes + edge whites (crisp perspective guides)
  for (let z = 2; z < length - 2; z += 4.8) {
    for (let dz = 0; dz < 2.4; dz += stepFine * 0.85) {
      push(0, 0.06, z + dz, C.laneYellow, 0.015);
      push(-0.14, 0.06, z + dz, C.laneYellow, 0.015);
      push(0.14, 0.06, z + dz, C.laneYellow, 0.015);
    }
  }
  for (let z = 0; z < length; z += stepFine * 0.75) {
    push(-4.65, 0.06, z, C.laneWhite, 0.015);
    push(4.65, 0.06, z, C.laneWhite, 0.015);
    push(-4.55, 0.06, z, C.laneWhite, 0.015);
    push(4.55, 0.06, z, C.laneWhite, 0.015);
  }

  // Sidewalks + curbs + grass strips
  for (let z = 0; z < length; z += stepRoad) {
    for (const side of [-1, 1] as const) {
      for (let x = 5.2; x <= 8.6; x += stepRoad) {
        push(side * x, 0.12, z, C.sidewalk, 0.04);
      }
      push(side * 5.05, 0.18, z, C.curb, 0.02);
      for (let x = 8.8; x <= 9.8; x += stepRoad) {
        push(side * x, 0.06, z, C.grass, 0.05);
      }
    }
  }

  let seed = 1;
  // Nearly continuous building walls along +Z for clear one-point façades
  for (let z = 4; z < length - 6; z += 5.2 + seeded(seed++) * 1.4) {
    for (const side of [-1, 1] as const) {
      const h = 5.2 + seeded(seed++) * 10;
      const w = 3.6 + seeded(seed++) * 2.2;
      const d = 4.6 + seeded(seed++) * 1.8;
      const facade = C.building[Math.floor(seeded(seed++) * C.building.length)];
      const cx = side * (9.6 + w * 0.28);
      const cy = h * 0.5;
      const cz = z;

      // Building box surfaces (street-facing denser)
      sampleBoxSurface(push, cx, cy, cz, w, h, d, facade, stepBuild, { x: true, y: true, z: true });
      // Street-facing façade denser window grid
      const faceX = cx - side * (w * 0.5 + 0.02);
      const cols = 2 + Math.floor(seeded(seed++) * 2);
      const rows = 2 + Math.floor(seeded(seed++) * 3);
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const pz = cz + (col - (cols - 1) / 2) * (w * 0.28);
          const py = 1.1 + row * ((h - 1.6) / Math.max(1, rows));
          const win = seeded(seed++) > 0.35 ? C.windowBright : C.window;
          for (let dy = -0.28; dy <= 0.28; dy += stepFine) {
            for (let dz = -0.32; dz <= 0.32; dz += stepFine) {
              push(faceX, py + dy, pz + dz, win, 0.01);
            }
          }
        }
      }
      // Vertical edge accents
      sampleVerticalGrid(push, faceX, cz - d * 0.48, cz + d * 0.48, 0.2, h - 0.1, facade, stepFine, stepFine);

      // Trees
      if (seeded(seed++) > 0.32) {
        const tx = side * 8.15;
        const tz = z + 2.1;
        for (let y = 0.1; y < 1.1; y += stepFine) {
          push(tx, y, tz, C.trunk, 0.03);
        }
        const foliage = C.foliage[Math.floor(seeded(seed++) * C.foliage.length)];
        for (let i = 0; i < 55 * density; i++) {
          const a = Math.random() * Math.PI * 2;
          const r = Math.random() * 0.95;
          const yy = 1.4 + Math.random() * 2.1;
          push(tx + Math.cos(a) * r * (1.1 - yy * 0.12), yy, tz + Math.sin(a) * r * (1.1 - yy * 0.12), foliage, 0.04);
        }
      }

      // Poles + lamps
      if (seeded(seed++) > 0.5) {
        const px = side * 5.55;
        const pz = z + 3.4;
        for (let y = 0.1; y < 3.1; y += stepFine) push(px, y, pz, C.pole, 0.02);
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          push(px + Math.cos(a) * 0.12, 3.2, pz + Math.sin(a) * 0.12, C.lamp, 0.01);
        }
      }

      // Parked cars as point silhouettes
      if (seeded(seed++) > 0.58) {
        const body = C.parked[Math.floor(seeded(seed++) * C.parked.length)];
        const bx = side * 6.35;
        const bz = z + 1.4;
        sampleBoxSurface(push, bx, 0.45, bz, 1.55, 0.5, 3.0, body, stepFine, { x: true, y: true, z: true });
        sampleBoxSurface(push, bx, 0.85, bz - 0.15, 1.25, 0.4, 1.45, C.parkedGlass, stepFine, {
          x: true,
          y: true,
          z: true,
        });
      }
    }
  }

  const count = xs.length;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = xs[i];
    positions[i * 3 + 1] = ys[i];
    positions[i * 3 + 2] = zs[i];
    colors[i * 3] = cs[i * 3];
    colors[i * 3 + 1] = cs[i * 3 + 1];
    colors[i * 3 + 2] = cs[i * 3 + 2];
  }

  return { positions, colors, count, length };
}

/** Minimal point-cloud ego car + roof lidar origin (local space around origin). */
export function buildEgoCarPoints(): { positions: Float32Array; colors: Float32Array; count: number } {
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  const cs: number[] = [];
  const push: Push = (x, y, z, color) => {
    xs.push(x);
    ys.push(y);
    zs.push(z);
    cs.push(color.r, color.g, color.b);
  };

  sampleBoxSurface(push, 0, 0.45, 0, 1.7, 0.55, 3.2, C.ego, 0.22);
  sampleBoxSurface(push, 0, 0.9, -0.1, 1.4, 0.45, 1.6, C.egoGlass, 0.22);
  push(-0.5, 0.48, 1.55, C.egoLight);
  push(0.5, 0.48, 1.55, C.egoLight);
  push(-0.5, 0.48, -1.55, C.egoTail);
  push(0.5, 0.48, -1.55, C.egoTail);
  for (let a = 0; a < Math.PI * 2; a += 0.35) {
    push(Math.cos(a) * 0.2, 1.25, Math.sin(a) * 0.2, C.egoLidar);
  }
  push(0, 1.25, 0, C.egoLidar);

  const count = xs.length;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = xs[i];
    positions[i * 3 + 1] = ys[i];
    positions[i * 3 + 2] = zs[i];
    colors[i * 3] = cs[i * 3];
    colors[i * 3 + 1] = cs[i * 3 + 1];
    colors[i * 3 + 2] = cs[i * 3 + 2];
  }
  return { positions, colors, count };
}
