import * as THREE from 'three';

/** Light-theme palette: soft grays that stay readable on a white page. */
const BUILDINGS = [0xd5dbe3, 0xcfd6de, 0xd9dee5, 0xc8d0d9, 0xd2d8e0];
const TREE_COLOR = 0xa8c4b4;
const TRUNK_COLOR = 0xb7a894;
const POLE_COLOR = 0xb0b8c2;
const PARKED_COLORS = [0xc4ccd6, 0xb8c2ce, 0xcbd3dc, 0xb0bac6];

function seeded(n: number) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Build a procedural low-poly street corridor along +Z. */
export function createStreet(length = 220): THREE.Group {
  const root = new THREE.Group();
  root.name = 'street';

  const road = new THREE.Mesh(
    new THREE.BoxGeometry(10, 0.12, length),
    new THREE.MeshStandardMaterial({ color: 0xc5ccd5, roughness: 0.85, metalness: 0.02 }),
  );
  road.position.set(0, -0.06, length / 2);
  root.add(road);

  const sidewalkMat = new THREE.MeshStandardMaterial({
    color: 0xdde2e8,
    roughness: 0.9,
    metalness: 0.02,
  });
  for (const x of [-7.2, 7.2]) {
    const walk = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.18, length), sidewalkMat);
    walk.position.set(x, 0.02, length / 2);
    root.add(walk);
  }

  const dashMat = new THREE.MeshStandardMaterial({
    color: 0xaeb6c0,
    roughness: 0.7,
  });
  for (let z = 4; z < length - 4; z += 6) {
    const dash = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.02, 2.2), dashMat);
    dash.position.set(0, 0.02, z);
    root.add(dash);
  }

  const buildingGeo = new THREE.BoxGeometry(1, 1, 1);
  const treeCrown = new THREE.ConeGeometry(0.9, 2.2, 5);
  const trunkGeo = new THREE.CylinderGeometry(0.12, 0.16, 0.9, 5);
  const poleGeo = new THREE.CylinderGeometry(0.07, 0.07, 3.2, 5);
  const carBody = new THREE.BoxGeometry(1.6, 0.55, 3.1);
  const carCabin = new THREE.BoxGeometry(1.35, 0.45, 1.5);

  let seed = 1;
  for (let z = 4; z < length - 6; z += 7 + seeded(seed++) * 3) {
    for (const side of [-1, 1] as const) {
      const h = 4 + seeded(seed++) * 10;
      const w = 3.5 + seeded(seed++) * 2.5;
      const d = 4 + seeded(seed++) * 3;
      const building = new THREE.Mesh(
        buildingGeo,
        new THREE.MeshStandardMaterial({
          color: BUILDINGS[Math.floor(seeded(seed++) * BUILDINGS.length)],
          roughness: 0.92,
          metalness: 0.04,
        }),
      );
      building.scale.set(w, h, d);
      building.position.set(side * (10 + w * 0.35), h / 2, z + seeded(seed++) * 2);
      root.add(building);

      if (seeded(seed++) > 0.35) {
        const windows = new THREE.Mesh(
          new THREE.BoxGeometry(w * 0.72, h * 0.7, 0.08),
          new THREE.MeshStandardMaterial({
            color: 0xe8eef4,
            emissive: 0xb8c8d8,
            emissiveIntensity: 0.15 + seeded(seed++) * 0.2,
            roughness: 0.45,
          }),
        );
        windows.position.set(
          side * (10 + w * 0.35 - side * 0.02),
          h * 0.45,
          z + seeded(seed) * 2,
        );
        root.add(windows);
      }

      if (seeded(seed++) > 0.4) {
        const trunk = new THREE.Mesh(
          trunkGeo,
          new THREE.MeshStandardMaterial({ color: TRUNK_COLOR, roughness: 1 }),
        );
        trunk.position.set(side * 8.2, 0.45, z + 2);
        const crown = new THREE.Mesh(
          treeCrown,
          new THREE.MeshStandardMaterial({ color: TREE_COLOR, roughness: 0.95 }),
        );
        crown.position.set(side * 8.2, 1.9, z + 2);
        root.add(trunk, crown);
      }

      if (seeded(seed++) > 0.55) {
        const pole = new THREE.Mesh(
          poleGeo,
          new THREE.MeshStandardMaterial({ color: POLE_COLOR, metalness: 0.35, roughness: 0.45 }),
        );
        pole.position.set(side * 5.6, 1.6, z + 3.5);
        root.add(pole);
      }

      if (seeded(seed++) > 0.62) {
        const body = new THREE.Mesh(
          carBody,
          new THREE.MeshStandardMaterial({
            color: PARKED_COLORS[Math.floor(seeded(seed++) * PARKED_COLORS.length)],
            roughness: 0.55,
            metalness: 0.2,
          }),
        );
        const cabin = new THREE.Mesh(
          carCabin,
          new THREE.MeshStandardMaterial({ color: 0x9aa7b5, roughness: 0.4, metalness: 0.15 }),
        );
        cabin.position.y = 0.42;
        cabin.position.z = -0.2;
        const parked = new THREE.Group();
        parked.add(body, cabin);
        parked.position.set(side * 6.4, 0.35, z + 1.5);
        parked.rotation.y = side > 0 ? Math.PI : 0;
        root.add(parked);
      }
    }
  }

  return root;
}

export function createEgoCar(): THREE.Group {
  const car = new THREE.Group();
  car.name = 'ego-car';

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(1.8, 0.6, 3.4),
    new THREE.MeshStandardMaterial({ color: 0x0f8f84, roughness: 0.4, metalness: 0.3 }),
  );
  body.position.y = 0.45;
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.5, 1.7),
    new THREE.MeshStandardMaterial({ color: 0x6f8798, roughness: 0.3, metalness: 0.35 }),
  );
  cabin.position.set(0, 0.9, -0.15);
  const roofLidar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.22, 0.18, 10),
    new THREE.MeshStandardMaterial({
      color: 0xe8f4f2,
      emissive: 0x0f8f84,
      emissiveIntensity: 0.35,
      metalness: 0.5,
      roughness: 0.3,
    }),
  );
  roofLidar.position.set(0, 1.25, 0.1);
  car.add(body, cabin, roofLidar);
  return car;
}
