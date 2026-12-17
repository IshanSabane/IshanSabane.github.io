import * as THREE from 'three';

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
        size: 0.09,
        vertexColors: true,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    );
    this.points.frustumCulled = false;

    this.trajPositions = new Float32Array(512 * 3);
    const trajGeo = new THREE.BufferGeometry();
    trajGeo.setAttribute('position', new THREE.BufferAttribute(this.trajPositions, 3));
    trajGeo.setDrawRange(0, 0);
    this.trajectory = new THREE.Line(
      trajGeo,
      new THREE.LineBasicMaterial({ color: 0x0f8f84, transparent: true, opacity: 0.55 }),
    );
    this.trajectory.frustumCulled = false;

    const sweepGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, config.range),
    ]);
    this.sweepLine = new THREE.Line(
      sweepGeo,
      new THREE.LineBasicMaterial({
        color: 0x2a7a9b,
        transparent: true,
        opacity: 0.45,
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

    const rays = this.config.raysPerSweep;
    for (let i = 0; i < rays; i += this.config.hitStride) {
      const a = this.sweepAngle + (i / rays) * Math.PI * 2;
      this.tmpDir.set(Math.sin(a), -0.08 + (i % 5) * 0.02, Math.cos(a)).normalize();
      this.tmpOrigin.copy(origin);
      this.tmpOrigin.y += 1.25;
      this.raycaster.set(this.tmpOrigin, this.tmpDir);
      this.raycaster.far = this.config.range;
      const hits = this.raycaster.intersectObjects(colliders, true);
      if (!hits.length) continue;
      const hit = hits[0];
      if (hit.distance < 0.4 || hit.distance > this.config.range) continue;
      this.addPoint(hit.point, hit.distance);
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

    // Color by height blended with distance — darker hues for light backdrop.
    const h = THREE.MathUtils.clamp(point.y / 12, 0, 1);
    const d = THREE.MathUtils.clamp(distance / this.config.range, 0, 1);
    this.color.setHSL(0.52 - h * 0.28, 0.55, 0.32 + (1 - d) * 0.18);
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
