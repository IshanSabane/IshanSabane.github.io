import * as THREE from 'three';

/** Piecewise colormap stops (deep teal → cyan → emerald → amber → coral). */
const HEIGHT_STOPS: ReadonlyArray<{ t: number; hex: number }> = [
  { t: 0, hex: 0x086874 },
  { t: 0.2, hex: 0x0f9db5 },
  { t: 0.4, hex: 0x159a5c },
  { t: 0.62, hex: 0xd9890a },
  { t: 0.82, hex: 0xe85a2a },
  { t: 1, hex: 0xde3d48 },
];

const _stopA = new THREE.Color();
const _stopB = new THREE.Color();

function colorByHeight(out: THREE.Color, t: number) {
  const x = THREE.MathUtils.clamp(t, 0, 1);
  let i = 0;
  while (i < HEIGHT_STOPS.length - 2 && x > HEIGHT_STOPS[i + 1].t) i++;
  const a = HEIGHT_STOPS[i];
  const b = HEIGHT_STOPS[i + 1];
  const u = (x - a.t) / Math.max(1e-6, b.t - a.t);
  _stopA.setHex(a.hex);
  _stopB.setHex(b.hex);
  out.copy(_stopA).lerp(_stopB, u);
}

export interface LidarConfig {
  maxPoints: number;
  raysPerSweep: number;
  range: number;
  /** How many world samples convert gray geometry into colored map points. */
  hitStride: number;
}

export class LidarMapper {
  readonly points: THREE.Points;
  readonly trajectory: THREE.Line;
  readonly sweepLine: THREE.Line;
  readonly loopFlash: THREE.Mesh;

  private positions: Float32Array;
  private colors: Float32Array;
  private writeIndex = 0;
  private filled = 0;
  private trajPositions: Float32Array;
  private trajIndex = 0;
  private trajFilled = 0;
  private raycaster = new THREE.Raycaster();
  private sweepAngle = 0;
  private loopFlashAge = 1;
  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly color = new THREE.Color();
  private readonly config: LidarConfig;
  private lastClosureZ = -999;

  constructor(config: LidarConfig) {
    this.config = config;
    this.positions = new Float32Array(config.maxPoints * 3);
    this.colors = new Float32Array(config.maxPoints * 3);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    geo.setDrawRange(0, 0);

    this.points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        // Fixed pixel size so far teal returns stay as legible as near coral.
        size: 2.6,
        vertexColors: true,
        transparent: true,
        opacity: 0.96,
        depthWrite: false,
        sizeAttenuation: false,
        // Keep the height colormap crisp on the white sky (skip scene fog washout).
        fog: false,
      }),
    );
    this.points.frustumCulled = false;

    this.trajPositions = new Float32Array(512 * 3);
    const trajGeo = new THREE.BufferGeometry();
    trajGeo.setAttribute('position', new THREE.BufferAttribute(this.trajPositions, 3));
    trajGeo.setDrawRange(0, 0);
    this.trajectory = new THREE.Line(
      trajGeo,
      new THREE.LineBasicMaterial({
        color: 0x0f8f84,
        transparent: true,
        opacity: 0.65,
        fog: false,
      }),
    );
    this.trajectory.frustumCulled = false;

    const sweepGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, config.range),
    ]);
    this.sweepLine = new THREE.Line(
      sweepGeo,
      new THREE.LineBasicMaterial({
        color: 0x1aa6b8,
        transparent: true,
        opacity: 0.82,
        fog: false,
      }),
    );

    this.loopFlash = new THREE.Mesh(
      new THREE.RingGeometry(0.6, 1.1, 24),
      new THREE.MeshBasicMaterial({
        color: 0x0f8f84,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.loopFlash.rotation.x = -Math.PI / 2;
  }

  pushTrajectory(x: number, y: number, z: number) {
    const i = this.trajIndex % 512;
    this.trajPositions[i * 3] = x;
    this.trajPositions[i * 3 + 1] = y + 0.2;
    this.trajPositions[i * 3 + 2] = z;
    this.trajIndex++;
    this.trajFilled = Math.min(this.trajFilled + 1, 512);
    const attr = this.trajectory.geometry.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;
    this.trajectory.geometry.setDrawRange(0, this.trajFilled);

    // Subtle loop-closure flash when the path revisits an earlier Z band.
    if (z - this.lastClosureZ > 28 && this.trajFilled > 40) {
      this.loopFlash.position.set(x, 0.15, z);
      this.loopFlashAge = 0;
      this.lastClosureZ = z;
    }
  }

  updateSweep(
    origin: THREE.Vector3,
    yaw: number,
    colliders: THREE.Object3D[],
    dt: number,
  ) {
    this.sweepAngle = (this.sweepAngle + dt * 2.8) % (Math.PI * 2);
    this.sweepLine.position.copy(origin);
    this.sweepLine.position.y += 1.25;
    this.sweepLine.rotation.set(0, -yaw + this.sweepAngle, 0);

    // Velodyne-style multi-ring sweep: azimuth × elevation so returns
    // actually span ground → rooftop for the height colormap.
    const rings = 10;
    const azSteps = Math.max(8, Math.floor(this.config.raysPerSweep / rings));
    const elevMin = -0.28; // ~-16°
    const elevMax = 0.32; // ~+18°
    this.tmpOrigin.copy(origin);
    this.tmpOrigin.y += 1.25;

    for (let r = 0; r < rings; r += this.config.hitStride > 1 ? 2 : 1) {
      const elev = elevMin + (r / (rings - 1)) * (elevMax - elevMin);
      const cosE = Math.cos(elev);
      const sinE = Math.sin(elev);
      for (let a = 0; a < azSteps; a += this.config.hitStride) {
        const az = this.sweepAngle + (a / azSteps) * Math.PI * 2;
        this.tmpDir.set(Math.sin(az) * cosE, sinE, Math.cos(az) * cosE).normalize();
        this.raycaster.set(this.tmpOrigin, this.tmpDir);
        this.raycaster.far = this.config.range;
        const hits = this.raycaster.intersectObjects(colliders, true);
        if (!hits.length) continue;
        const hit = hits[0];
        if (hit.distance < 0.4 || hit.distance > this.config.range) continue;
        this.addPoint(hit.point, hit.distance);
      }
    }

    this.loopFlashAge = Math.min(1, this.loopFlashAge + dt * 1.4);
    const mat = this.loopFlash.material as THREE.MeshBasicMaterial;
    mat.opacity = Math.max(0, 0.55 * (1 - this.loopFlashAge));
    const s = 1 + this.loopFlashAge * 1.8;
    this.loopFlash.scale.set(s, s, s);
  }

  private addPoint(point: THREE.Vector3, distance: number) {
    const i = this.writeIndex % this.config.maxPoints;
    this.positions[i * 3] = point.x;
    this.positions[i * 3 + 1] = point.y;
    this.positions[i * 3 + 2] = point.z;

    // ROS / Velodyne-style map tuned for this street width (~6–14m façades):
    // near curb → coral/amber, mid block → emerald, far corridor → teal/cyan.
    const h = THREE.MathUtils.clamp(point.y / 8, 0, 1);
    const dStreet = THREE.MathUtils.clamp((distance - 2.5) / 16, 0, 1);
    const t = THREE.MathUtils.clamp((1 - dStreet) * 0.86 + h * 0.14, 0, 1);
    colorByHeight(this.color, t);
    this.colors[i * 3] = this.color.r;
    this.colors[i * 3 + 1] = this.color.g;
    this.colors[i * 3 + 2] = this.color.b;

    this.writeIndex++;
    this.filled = Math.min(this.filled + 1, this.config.maxPoints);

    const posAttr = this.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    const colAttr = this.points.geometry.getAttribute('color') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    this.points.geometry.setDrawRange(0, this.filled);
  }

  dispose() {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
    this.trajectory.geometry.dispose();
    (this.trajectory.material as THREE.Material).dispose();
    this.sweepLine.geometry.dispose();
    (this.sweepLine.material as THREE.Material).dispose();
    this.loopFlash.geometry.dispose();
    (this.loopFlash.material as THREE.Material).dispose();
  }
}
