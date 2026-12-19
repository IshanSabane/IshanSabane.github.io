import * as THREE from 'three';
import { createEgoCar, createStreet } from './street';
import { LidarMapper } from './lidar';
import type { SlamControlMode, SlamController, SlamOptions } from './types';

const STREET_LENGTH = 220;

/**
 * Reusable visual-SLAM street scene.
 * Elevated oblique view: street runs bottom-left → top-right;
 * scroll progress drives the ego car along that diagonal.
 * Future standalone pages can pass `mode: 'keyboard'`.
 */
export class SlamScene implements SlamController {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private world: THREE.Group;
  private car: THREE.Group;
  private street: THREE.Group;
  private lidar: LidarMapper;
  private colliders: THREE.Object3D[] = [];
  private raf = 0;
  private running = false;
  private disposed = false;
  private mode: SlamControlMode;
  private progress = 0;
  private autoT = 0;
  private keys = new Set<string>();
  private reducedMotion: boolean;
  private lastFrameMs = 0;
  private container: HTMLElement;
  private dim: number;
  private onKeyDown?: (e: KeyboardEvent) => void;
  private onKeyUp?: (e: KeyboardEvent) => void;
  private onVisibility?: () => void;
  private staticFallback?: HTMLCanvasElement;
  /** Yaw that aligns street +Z with screen bottom-left → top-right. */
  private readonly worldYaw = -Math.PI / 4;
  private readonly _carWorld = new THREE.Vector3();
  private readonly _ndc = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _up = new THREE.Vector3();
  private readonly _camWorld = new THREE.Vector3();
  private readonly _targetWorld = new THREE.Vector3();

  constructor(options: SlamOptions) {
    this.container = options.container;
    this.mode = options.mode ?? 'scroll';
    this.dim = options.backgroundDim ?? 1;
    this.reducedMotion =
      options.reducedMotion ??
      (typeof matchMedia !== 'undefined' &&
        matchMedia('(prefers-reduced-motion: reduce)').matches);

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(w, h, false);
    this.renderer.setClearColor(0xb8d9f0, 1);
    this.container.appendChild(this.renderer.domElement);
    if (this.dim < 1) {
      this.renderer.domElement.style.opacity = String(this.dim);
    }

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xc5dff0, 60, 175);
    this.scene.background = new THREE.Color(0xb8d9f0);

    this.camera = new THREE.PerspectiveCamera(48, w / h, 0.1, 260);
    this.camera.position.set(-28, 22, -18);

    const hemi = new THREE.HemisphereLight(0xd8ecff, 0xc4a882, 0.72);
    const sun = new THREE.DirectionalLight(0xfff1d6, 1.15);
    sun.position.set(8, 18, 6);
    const bounce = new THREE.DirectionalLight(0xa8c8e8, 0.28);
    bounce.position.set(-10, 6, -4);
    this.scene.add(hemi, sun, bounce);

    this.world = new THREE.Group();
    this.world.rotation.y = this.worldYaw;
    this.scene.add(this.world);

    this.street = createStreet(STREET_LENGTH);
    this.car = createEgoCar();
    this.world.add(this.street, this.car);

    this.street.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) this.colliders.push(obj);
    });

    const isMobile = w < 720;
    this.lidar = new LidarMapper({
      maxPoints: this.reducedMotion ? 1200 : isMobile ? 4500 : 12000,
      raysPerSweep: this.reducedMotion ? 12 : isMobile ? 28 : 48,
      range: 28,
      hitStride: this.reducedMotion ? 3 : isMobile ? 2 : 1,
    });
    this.world.add(this.lidar.points, this.lidar.trajectory, this.lidar.sweepLine, this.lidar.loopFlash);

    if (this.mode === 'keyboard') {
      this.onKeyDown = (e) => this.keys.add(e.key.toLowerCase());
      this.onKeyUp = (e) => this.keys.delete(e.key.toLowerCase());
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('keyup', this.onKeyUp);
    }

    this.onVisibility = () => {
      if (document.hidden) this.pause();
      else this.resume();
    };
    document.addEventListener('visibilitychange', this.onVisibility);

    this.placeAtProgress(0);
    this.renderer.render(this.scene, this.camera);
    options.onReady?.();

    if (this.reducedMotion) {
      this.drawStaticFallback();
      return;
    }

    this.resume();
  }

  setScrollProgress(t: number) {
    this.progress = THREE.MathUtils.clamp(t, 0, 1);
  }

  setMode(mode: SlamControlMode) {
    this.mode = mode;
  }

  resize() {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    if (this.reducedMotion && this.staticFallback) {
      this.drawStaticFallback();
    }
  }

  pause() {
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  resume() {
    if (this.disposed || this.reducedMotion || this.running) return;
    this.running = true;
    this.lastFrameMs = performance.now();
    const tick = (now: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(tick);
      const dt = Math.min((now - this.lastFrameMs) / 1000, 0.05);
      this.lastFrameMs = now;
      this.update(dt);
    };
    this.raf = requestAnimationFrame(tick);
  }

  dispose() {
    this.disposed = true;
    this.pause();
    if (this.onKeyDown) window.removeEventListener('keydown', this.onKeyDown);
    if (this.onKeyUp) window.removeEventListener('keyup', this.onKeyUp);
    if (this.onVisibility) document.removeEventListener('visibilitychange', this.onVisibility);
    this.lidar.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.staticFallback?.remove();
  }

  private update(dt: number) {
    if (this.mode === 'auto') {
      this.autoT = (this.autoT + dt * 0.03) % 1;
      this.progress = this.autoT;
    } else if (this.mode === 'keyboard') {
      let delta = 0;
      if (this.keys.has('arrowup') || this.keys.has('w')) delta += dt * 0.12;
      if (this.keys.has('arrowdown') || this.keys.has('s')) delta -= dt * 0.12;
      this.progress = THREE.MathUtils.clamp(this.progress + delta, 0, 1);
    }

    this.placeAtProgress(this.progress);
    this.lidar.pushTrajectory(this.car.position.x, this.car.position.y, this.car.position.z);
    this.lidar.updateSweep(this.car.position, this.car.rotation.y, this.colliders, dt);
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Scroll 0 → car framed in the bottom-left open margin.
   * Scroll 1 → car framed in the top-right open margin.
   * Close elevated 3/4 follow + one NDC correction so the cobalt car
   * lands in the requested margin regardless of yaw.
   */
  private placeAtProgress(t: number) {
    const zStart = 12;
    const zEnd = STREET_LENGTH - 30;
    const z = zStart + t * (zEnd - zStart);
    this.car.position.set(0, 0, z);
    this.car.rotation.y = Math.sin(t * Math.PI * 2) * 0.035;

    // Close elevated 3/4 follow (pre-yaw). World yaw makes the street read BL→TR.
    const lx = -14;
    const ly = 12;
    const lz = z - 11;
    const tx = 0.4;
    const ty = 1.0;
    const tz = z + 12;

    const yaw = this.worldYaw;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    this._camWorld.set(lx * cos + lz * sin, ly, -lx * sin + lz * cos);
    this._targetWorld.set(tx * cos + tz * sin, ty, -tx * sin + tz * cos);

    this.car.getWorldPosition(this._carWorld);
    this._carWorld.y += 0.85;

    this.camera.position.copy(this._camWorld);
    // Look at the car itself so NDC framing is stable (not a far look-ahead).
    this.camera.lookAt(this._carWorld);

    // Desired NDC for the car: BL at scroll 0 → TR at scroll 1.
    const wantX = THREE.MathUtils.lerp(-0.58, 0.58, t);
    const wantY = THREE.MathUtils.lerp(-0.4, 0.36, t);

    for (let i = 0; i < 2; i++) {
      this.camera.updateMatrixWorld(true);
      this._ndc.copy(this._carWorld).project(this.camera);
      this._right.setFromMatrixColumn(this.camera.matrixWorld, 0);
      this._up.setFromMatrixColumn(this.camera.matrixWorld, 1);
      const dist = Math.max(8, this.camera.position.distanceTo(this._carWorld));
      const k = dist * 0.55;
      this.camera.position.addScaledVector(this._right, (this._ndc.x - wantX) * k);
      this.camera.position.addScaledVector(this._up, (this._ndc.y - wantY) * k);
      this.camera.lookAt(this._carWorld);
    }
  }

  private drawStaticFallback() {
    this.placeAtProgress(0.28);
    for (let i = 0; i < 40; i++) {
      this.lidar.updateSweep(this.car.position, 0, this.colliders, 0.05);
    }
    this.lidar.pushTrajectory(this.car.position.x, this.car.position.y, this.car.position.z);
    this.renderer.render(this.scene, this.camera);
  }
}

export async function createSlamScene(options: SlamOptions): Promise<SlamController> {
  return new SlamScene(options);
}
