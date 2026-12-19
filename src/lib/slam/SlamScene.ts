import * as THREE from 'three';
import { createEgoCar, createStreet } from './street';
import { LidarMapper } from './lidar';
import type { SlamControlMode, SlamController, SlamOptions } from './types';

const STREET_LENGTH = 220;

/**
 * Reusable visual-SLAM street scene.
 * Designed so a future standalone page/iframe can pass `mode: 'keyboard'`
 * without rewriting the renderer.
 */
export class SlamScene implements SlamController {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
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

  constructor(options: SlamOptions) {
    this.container = options.container;
    this.mode = options.mode ?? 'scroll';
    // Full-color daylight scene — avoid a white veil that washes colors to gray.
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
    // Clean light sky-blue clear color (matches horizon fog).
    this.renderer.setClearColor(0xb8d9f0, 1);
    this.container.appendChild(this.renderer.domElement);
    if (this.dim < 1) {
      this.renderer.domElement.style.opacity = String(this.dim);
    }

    this.scene = new THREE.Scene();
    // Soft distant atmospheric fog matching the sunlit horizon — not a white wash.
    this.scene.fog = new THREE.Fog(0xc5dff0, 55, 160);
    this.scene.background = new THREE.Color(0xb8d9f0);

    this.camera = new THREE.PerspectiveCamera(55, w / h, 0.1, 180);
    this.camera.position.set(0, 4.2, -6);

    // Warm sunlight + sky/ground hemisphere for daylight low-poly look.
    const hemi = new THREE.HemisphereLight(0xd8ecff, 0xc4a882, 0.72);
    const sun = new THREE.DirectionalLight(0xfff1d6, 1.15);
    sun.position.set(8, 18, 6);
    const bounce = new THREE.DirectionalLight(0xa8c8e8, 0.28);
    bounce.position.set(-10, 6, -4);
    this.scene.add(hemi, sun, bounce);

    this.street = createStreet(STREET_LENGTH);
    this.car = createEgoCar();
    this.scene.add(this.street, this.car);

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
    this.scene.add(this.lidar.points, this.lidar.trajectory, this.lidar.sweepLine, this.lidar.loopFlash);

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

  private placeAtProgress(t: number) {
    const z = 4 + t * (STREET_LENGTH - 18);
    this.car.position.set(0, 0, z);
    this.car.rotation.y = Math.sin(t * Math.PI * 2) * 0.04;

    const camOffset = new THREE.Vector3(0.2, 5.2, -9.5);
    const target = new THREE.Vector3(0, 1.1, z + 8);
    this.camera.position.lerp(this.car.position.clone().add(camOffset), 0.18);
    this.camera.lookAt(target);
  }

  private drawStaticFallback() {
    // Keep a single rendered frame as the static background.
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
