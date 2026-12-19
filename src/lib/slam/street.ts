import * as THREE from 'three';

/**
 * Full-color daylight low-poly street palette.
 * Vibrant and cohesive — not washed gray, not neon.
 */
const BUILDINGS = [
  0xc4785a, // terracotta
  0xe8d5b7, // cream / sand
  0xd4a85c, // soft ochre
  0x8fad8a, // muted sage
  0x6d8ba8, // slate blue
  0xb45a4a, // brick red
  0xd9c4a8, // warm limestone
  0x7a9e9a, // soft teal-stone
];

const TREE_CROWNS = [0x3d8b4f, 0x4fa05c, 0x2f7a42, 0x5cb06a, 0x3a6e3c];
const TRUNK_COLORS = [0x6b4a2e, 0x8a5e3b, 0x5a3d24];
const POLE_COLOR = 0x5c6670;
const PARKED_COLORS = [
  0xd4a017, // mustard
  0x7a9e7e, // sage
  0x2a9d8f, // teal
  0xf2f2f0, // white
  0x7a2e3a, // burgundy
  0x1e3a5f, // navy
  0xc45c3a, // coral-orange
];

const WINDOW_GLASS = 0x7eb6d4;
const WINDOW_EMISSIVE = 0xa8d4ea;

function seeded(n: number) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Build a procedural low-poly street corridor along +Z. */
export function createStreet(length = 220): THREE.Group {
  const root = new THREE.Group();
  root.name = 'street';

  // Charcoal / slate asphalt
  const road = new THREE.Mesh(
    new THREE.BoxGeometry(10, 0.12, length),
    new THREE.MeshStandardMaterial({ color: 0x3a4048, roughness: 0.92, metalness: 0.04 }),
  );
  road.position.set(0, -0.06, length / 2);
  root.add(road);

  // Warm stone sidewalks
  const sidewalkMat = new THREE.MeshStandardMaterial({
    color: 0xd4c4a8,
    roughness: 0.9,
    metalness: 0.02,
  });
  for (const x of [-7.2, 7.2]) {
    const walk = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.18, length), sidewalkMat);
    walk.position.set(x, 0.02, length / 2);
    root.add(walk);
  }

  // Green grass strips between sidewalk and buildings
  const grassMat = new THREE.MeshStandardMaterial({
    color: 0x5a9e4a,
    roughness: 0.95,
    metalness: 0,
  });
  for (const x of [-9.6, 9.6]) {
    const grass = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, length), grassMat);
    grass.position.set(x, 0.01, length / 2);
    root.add(grass);
  }

  // Crisp yellow center dashes + white edge lines
  const laneYellow = new THREE.MeshStandardMaterial({
    color: 0xf0c000,
    roughness: 0.55,
    metalness: 0.05,
    emissive: 0xf0c000,
    emissiveIntensity: 0.08,
  });
  const laneWhite = new THREE.MeshStandardMaterial({
    color: 0xeef2f6,
    roughness: 0.6,
    metalness: 0.02,
  });
  for (let z = 4; z < length - 4; z += 6) {
    const dash = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.025, 2.2), laneYellow);
    dash.position.set(0, 0.02, z);
    root.add(dash);
  }
  for (const x of [-4.6, 4.6]) {
    const edge = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, length - 8), laneWhite);
    edge.position.set(x, 0.02, length / 2);
    root.add(edge);
  }

  const buildingGeo = new THREE.BoxGeometry(1, 1, 1);
  const treeCrown = new THREE.ConeGeometry(0.95, 2.4, 5);
  const trunkGeo = new THREE.CylinderGeometry(0.12, 0.16, 0.9, 5);
  const poleGeo = new THREE.CylinderGeometry(0.07, 0.07, 3.2, 5);
  const carBody = new THREE.BoxGeometry(1.6, 0.55, 3.1);
  const carCabin = new THREE.BoxGeometry(1.35, 0.45, 1.5);
  const wheelGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.18, 8);

  let seed = 1;
  for (let z = 4; z < length - 6; z += 7 + seeded(seed++) * 3) {
    for (const side of [-1, 1] as const) {
      const h = 4 + seeded(seed++) * 10;
      const w = 3.5 + seeded(seed++) * 2.5;
      const d = 4 + seeded(seed++) * 3;
      const facade = BUILDINGS[Math.floor(seeded(seed++) * BUILDINGS.length)];
      const building = new THREE.Mesh(
        buildingGeo,
        new THREE.MeshStandardMaterial({
          color: facade,
          roughness: 0.88,
          metalness: 0.04,
        }),
      );
      building.scale.set(w, h, d);
      building.position.set(side * (10 + w * 0.35), h / 2, z + seeded(seed++) * 2);
      root.add(building);

      // Distinct window panes (grid of glass rectangles)
      if (seeded(seed++) > 0.2) {
        const cols = 2 + Math.floor(seeded(seed++) * 2);
        const rows = 2 + Math.floor(seeded(seed++) * 3);
        const paneW = (w * 0.62) / cols;
        const paneH = (h * 0.55) / rows;
        const gapX = paneW * 0.22;
        const gapY = paneH * 0.28;
        const faceX = side * (10 + w * 0.35 - side * (w * 0.5 + 0.04));
        const baseZ = building.position.z;
        for (let row = 0; row < rows; row++) {
          for (let col = 0; col < cols; col++) {
            const pane = new THREE.Mesh(
              new THREE.BoxGeometry(paneW * 0.78, paneH * 0.72, 0.06),
              new THREE.MeshStandardMaterial({
                color: WINDOW_GLASS,
                emissive: WINDOW_EMISSIVE,
                emissiveIntensity: 0.22 + seeded(seed++) * 0.18,
                roughness: 0.35,
                metalness: 0.15,
              }),
            );
            const offsetX = (col - (cols - 1) / 2) * (paneW + gapX);
            const offsetY = h * 0.28 + row * (paneH + gapY);
            pane.position.set(faceX + side * offsetX * 0.15, offsetY, baseZ + offsetX * 0.02);
            // Keep panes on the street-facing façade
            pane.position.x = faceX;
            pane.position.z = baseZ + (col - (cols - 1) / 2) * (paneW + gapX) * 0.85;
            root.add(pane);
          }
        }
      }

      if (seeded(seed++) > 0.35) {
        const trunk = new THREE.Mesh(
          trunkGeo,
          new THREE.MeshStandardMaterial({
            color: TRUNK_COLORS[Math.floor(seeded(seed++) * TRUNK_COLORS.length)],
            roughness: 1,
          }),
        );
        trunk.position.set(side * 8.2, 0.45, z + 2);
        const crown = new THREE.Mesh(
          treeCrown,
          new THREE.MeshStandardMaterial({
            color: TREE_CROWNS[Math.floor(seeded(seed++) * TREE_CROWNS.length)],
            roughness: 0.92,
          }),
        );
        crown.position.set(side * 8.2, 2.0, z + 2);
        // Occasional second crown tone for multi-tone foliage
        if (seeded(seed++) > 0.55) {
          const crown2 = new THREE.Mesh(
            new THREE.ConeGeometry(0.55, 1.4, 5),
            new THREE.MeshStandardMaterial({
              color: TREE_CROWNS[Math.floor(seeded(seed++) * TREE_CROWNS.length)],
              roughness: 0.92,
            }),
          );
          crown2.position.set(side * 8.2 + side * 0.15, 2.7, z + 2.05);
          root.add(crown2);
        }
        root.add(trunk, crown);
      }

      if (seeded(seed++) > 0.55) {
        const pole = new THREE.Mesh(
          poleGeo,
          new THREE.MeshStandardMaterial({ color: POLE_COLOR, metalness: 0.45, roughness: 0.4 }),
        );
        pole.position.set(side * 5.6, 1.6, z + 3.5);
        // Soft amber street lamp glow
        const lamp = new THREE.Mesh(
          new THREE.SphereGeometry(0.14, 8, 8),
          new THREE.MeshStandardMaterial({
            color: 0xffe08a,
            emissive: 0xffc857,
            emissiveIntensity: 0.55,
            roughness: 0.4,
          }),
        );
        lamp.position.set(side * 5.6, 3.15, z + 3.5);
        root.add(pole, lamp);
      }

      if (seeded(seed++) > 0.62) {
        const bodyColor = PARKED_COLORS[Math.floor(seeded(seed++) * PARKED_COLORS.length)];
        const body = new THREE.Mesh(
          carBody,
          new THREE.MeshStandardMaterial({
            color: bodyColor,
            roughness: 0.45,
            metalness: 0.25,
          }),
        );
        const cabin = new THREE.Mesh(
          carCabin,
          new THREE.MeshStandardMaterial({
            color: 0x1a2430,
            roughness: 0.25,
            metalness: 0.35,
          }),
        );
        cabin.position.y = 0.42;
        cabin.position.z = -0.2;
        const parked = new THREE.Group();
        parked.add(body, cabin);
        // Simple wheels
        for (const [wx, wz] of [
          [-0.7, 0.9],
          [0.7, 0.9],
          [-0.7, -0.9],
          [0.7, -0.9],
        ] as const) {
          const wheel = new THREE.Mesh(
            wheelGeo,
            new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.85, metalness: 0.1 }),
          );
          wheel.rotation.z = Math.PI / 2;
          wheel.position.set(wx, -0.18, wz);
          parked.add(wheel);
        }
        parked.position.set(side * 6.4, 0.35, z + 1.5);
        parked.rotation.y = side > 0 ? Math.PI : 0;
        root.add(parked);
      }
    }
  }

  return root;
}

/** Distinct cobalt ego car with dark glass, lights, wheels, and roof lidar. */
export function createEgoCar(): THREE.Group {
  const car = new THREE.Group();
  car.name = 'ego-car';

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(1.8, 0.6, 3.4),
    new THREE.MeshStandardMaterial({
      color: 0x1f5eff,
      roughness: 0.35,
      metalness: 0.4,
    }),
  );
  body.position.y = 0.45;

  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.5, 1.7),
    new THREE.MeshStandardMaterial({
      color: 0x121820,
      roughness: 0.2,
      metalness: 0.45,
    }),
  );
  cabin.position.set(0, 0.9, -0.15);

  // Headlights
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xfff4d0,
    emissive: 0xffe9a8,
    emissiveIntensity: 0.7,
    roughness: 0.3,
  });
  for (const x of [-0.55, 0.55]) {
    const light = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.08), headMat);
    light.position.set(x, 0.48, 1.68);
    car.add(light);
  }

  // Taillights
  const tailMat = new THREE.MeshStandardMaterial({
    color: 0xff3b3b,
    emissive: 0xff2020,
    emissiveIntensity: 0.55,
    roughness: 0.35,
  });
  for (const x of [-0.55, 0.55]) {
    const light = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.08), tailMat);
    light.position.set(x, 0.48, -1.68);
    car.add(light);
  }

  // Wheels
  const wheelGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.22, 10);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.8, metalness: 0.15 });
  for (const [x, z] of [
    [-0.85, 1.05],
    [0.85, 1.05],
    [-0.85, -1.05],
    [0.85, -1.05],
  ] as const) {
    const wheel = new THREE.Mesh(wheelGeo, wheelMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(x, 0.28, z);
    car.add(wheel);
  }

  const roofLidar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.22, 0.18, 10),
    new THREE.MeshStandardMaterial({
      color: 0xe8eef4,
      emissive: 0x4aa3ff,
      emissiveIntensity: 0.4,
      metalness: 0.55,
      roughness: 0.28,
    }),
  );
  roofLidar.position.set(0, 1.25, 0.1);

  car.add(body, cabin, roofLidar);
  return car;
}
