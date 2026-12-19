import * as THREE from 'three';
import { buildEgoCarPoints, buildPointCloudStreet } from './pointCloudStreet';
import type { SlamControlMode, SlamController, SlamOptions } from './types';

const STREET_LENGTH = 200;
/** Mild yaw so the corridor still reads with depth in the right panel. */
const STREET_YAW = THREE.MathUtils.degToRad(8);

/** Desktop view-offset: place optical center ~81% across (open right third). */
const DESKTOP_BREAKPOINT = 1024;
const VIEW_CENTER_X = 0.835;

/** Local lidar capsule — finite range + vertical FOV around the car / recent path. */
const LIDAR_RANGE = 30;
const LIDAR_LATERAL = 20;
const LIDAR_MAX_HEIGHT = 7.0;
const LIDAR_FORWARD = 22;
const LIDAR_TRAIL = 42;
const LIDAR_SOFT = 4.5;

const revealVertex = /* glsl */ `
  attribute vec3 color;
  varying vec3 vColor;
  varying vec3 vLocal;
  void main() {
    vColor = color;
    vLocal = position;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    float dist = length(mvPosition.xyz);
    gl_PointSize = clamp(200.0 / max(dist, 1.0), 1.5, 3.8);
  }
`;

const revealFragment = /* glsl */ `
  uniform vec3 uCarPos;
  uniform float uRange;
  uniform float uLateral;
  uniform float uMaxHeight;
  uniform float uForward;
  uniform float uTrail;
  uniform float uSoft;
  uniform float uGhost;
  varying vec3 vColor;
  varying vec3 vLocal;
  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float d = dot(c, c);
    if (d > 0.25) discard;

    float dx = vLocal.x - uCarPos.x;
    float dz = vLocal.z - uCarPos.z;
    float ahead = max(dz, 0.0);
    float behind = max(-dz, 0.0);

    // Horizontal reach: full radius ahead, stretched trail behind along the path.
    float horizAhead = length(vec2(dx, ahead));
    float horizBehind = length(vec2(dx * 0.7, behind * (uRange / max(uTrail, 1.0))));
    float horiz = mix(horizBehind, horizAhead, step(0.0, dz));
    float rangeF = 1.0 - smoothstep(uRange * 0.55, uRange + uSoft * 0.25, horiz);

    // Corridor band — wide enough to catch street-facing façades.
    float lateralF = 1.0 - smoothstep(uLateral * 0.55, uLateral, abs(vLocal.x));

    // Along-path window: recent trail + limited look-ahead (not the whole block).
    float alongF =
      smoothstep(-uTrail - uSoft, -uTrail + uSoft, dz) *
      (1.0 - smoothstep(uForward, uForward + uSoft * 1.2, dz));

    // Vertical FOV: lower/mid façade near the car; upper stories fall off hard.
    float distXZ = length(vec2(dx, dz * 0.4));
    float maxH = mix(uMaxHeight, uMaxHeight * 0.45, smoothstep(4.0, uRange, distXZ));
    float heightF = 1.0 - smoothstep(maxH * 0.4, maxH, vLocal.y);

    float mapped = rangeF * lateralF * alongF * heightF;
    mapped = smoothstep(0.04, 0.42, mapped);

    float ghost = (1.0 - mapped) * uGhost * lateralF * heightF *
      (1.0 - smoothstep(uForward * 0.6, uForward + uSoft * 2.0, ahead));
    if (mapped < 0.025 && ghost < 0.01) discard;

    float edge = 1.0 - smoothstep(0.12, 0.25, d);
    vec3 col = mix(vec3(0.07, 0.09, 0.12), vColor, mapped);
    float alpha = max(mapped * 0.97, ghost * 0.2) * edge;
    gl_FragColor = vec4(col, alpha);
  }
`;

/**
 * Pure point-cloud visual-SLAM street scene.
 * Desktop (≥1024): view-offset parks the whole corridor in the open right third.
 * Reveal is a local lidar capsule (range + height FOV) around the car / recent path.
 * Drive progress stays on street-local +Z for future keyboard controls.
 */
export class SlamScene implements SlamController {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private world: THREE.Group;
  private streetPoints: THREE.Points;
  private egoPoints: THREE.Points;
  private lidarAccent: THREE.Points;
  private revealUniforms: {
    uCarPos: { value: THREE.Vector3 };
    uRange: { value: number };
    uLateral: { value: number };
    uMaxHeight: { value: number };
    uForward: { value: number };
    uTrail: { value: number };
    uSoft: { value: number };
    uGhost: { value: number };
  };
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
  private carZ = 12;
  private sweepAngle = 0;
  private readonly _camLocal = new THREE.Vector3();
  private readonly _lookLocal = new THREE.Vector3();
  private readonly _camWorld = new THREE.Vector3();
  private readonly _lookWorld = new THREE.Vector3();
  private onKeyDown?: (e: KeyboardEvent) => void;
  private onKeyUp?: (e: KeyboardEvent) => void;
  private onVisibility?: () => void;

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
    const isMobile = w < 720;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(w, h, false);
    this.renderer.setClearColor(0x05070c, 1);
    this.container.appendChild(this.renderer.domElement);
    if (this.dim < 1) {
      this.renderer.domElement.style.opacity = String(this.dim);
    }

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x05070c);
    this.scene.fog = new THREE.FogExp2(0x05070c, 0.014);

    this.camera = new THREE.PerspectiveCamera(52, w / h, 0.1, 280);

    this.world = new THREE.Group();
    this.world.rotation.y = STREET_YAW;
    this.scene.add(this.world);

    const density = this.reducedMotion ? 0.55 : isMobile ? 0.75 : 1;
    const cloud = buildPointCloudStreet(STREET_LENGTH, density);
    const streetGeo = new THREE.BufferGeometry();
    streetGeo.setAttribute('position', new THREE.BufferAttribute(cloud.positions, 3));
    streetGeo.setAttribute('color', new THREE.BufferAttribute(cloud.colors, 3));

    this.revealUniforms = {
      uCarPos: { value: new THREE.Vector3(0, 1.25, 12) },
      uRange: { value: LIDAR_RANGE },
      uLateral: { value: LIDAR_LATERAL },
      uMaxHeight: { value: LIDAR_MAX_HEIGHT },
      uForward: { value: LIDAR_FORWARD },
      uTrail: { value: LIDAR_TRAIL },
      uSoft: { value: LIDAR_SOFT },
      uGhost: { value: 0.05 },
    };

    const streetMat = new THREE.ShaderMaterial({
      uniforms: this.revealUniforms,
      vertexShader: revealVertex,
      fragmentShader: revealFragment,
      transparent: true,
      depthWrite: false,
      fog: false,
    });
    this.streetPoints = new THREE.Points(streetGeo, streetMat);
    this.world.add(this.streetPoints);

    const ego = buildEgoCarPoints();
    const egoGeo = new THREE.BufferGeometry();
    egoGeo.setAttribute('position', new THREE.BufferAttribute(ego.positions, 3));
    egoGeo.setAttribute('color', new THREE.BufferAttribute(ego.colors, 3));
    const egoMat = new THREE.PointsMaterial({
      size: 0.18,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      fog: false,
    });
    this.egoPoints = new THREE.Points(egoGeo, egoMat);
    this.world.add(this.egoPoints);

    // Tiny point-cloud accent at the roof lidar — returns only, no beam lines.
    this.lidarAccent = this.createLidarAccent();
    this.world.add(this.lidarAccent);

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

    this.applyViewOffset(w, h);
    this.placeAtProgress(0);
    this.renderer.render(this.scene, this.camera);
    options.onReady?.();

    if (this.reducedMotion) {
      this.placeAtProgress(0.35);
      this.renderer.render(this.scene, this.camera);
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
    this.applyViewOffset(w, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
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
    this.streetPoints.geometry.dispose();
    (this.streetPoints.material as THREE.Material).dispose();
    this.egoPoints.geometry.dispose();
    (this.egoPoints.material as THREE.Material).dispose();
    this.lidarAccent.geometry.dispose();
    (this.lidarAccent.material as THREE.Material).dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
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
    this.sweepAngle = (this.sweepAngle + dt * 2.4) % (Math.PI * 2);
    this.lidarAccent.position.set(0, 0, this.carZ);
    this.lidarAccent.rotation.y = this.sweepAngle;
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Shift the projection so the chase framing lands in the open right third on
   * desktop. Mobile/tablet keep a normal centered frustum.
   */
  private applyViewOffset(w: number, h: number) {
    if (w >= DESKTOP_BREAKPOINT) {
      // Negative offsetX shifts rendered content toward the right of the canvas.
      const shift = (VIEW_CENTER_X - 0.5) * w;
      this.camera.setViewOffset(w, h, -shift, 0, w, h);
    } else {
      this.camera.clearViewOffset();
    }
  }

  /**
   * Centered chase along street-local +Z. Screen placement is handled by
   * view-offset on desktop so the whole car + corridor sit in the right third.
   */
  private placeAtProgress(t: number) {
    const zStart = 10;
    const zEnd = STREET_LENGTH - 48;
    this.carZ = zStart + t * (zEnd - zStart);
    this.egoPoints.position.set(0, 0, this.carZ);
    this.egoPoints.rotation.y = Math.sin(t * Math.PI * 2) * 0.02;

    this.revealUniforms.uCarPos.value.set(0, 1.25, this.carZ);
    // Open the capsule as you drive so the mapped trail grows along the path.
    this.revealUniforms.uTrail.value = THREE.MathUtils.lerp(14, LIDAR_TRAIL, t);
    this.revealUniforms.uForward.value = THREE.MathUtils.lerp(14, LIDAR_FORWARD, t);
    this.revealUniforms.uRange.value = THREE.MathUtils.lerp(22, LIDAR_RANGE, t);
    this.revealUniforms.uMaxHeight.value = THREE.MathUtils.lerp(5.2, LIDAR_MAX_HEIGHT, t);

    // Elevated chase — car + near corridor fill the (offset) right-third frame.
    this._camLocal.set(0.6, 3.8, this.carZ - 15);
    this._lookLocal.set(0.2, 1.1, this.carZ + 32);

    this.localToWorldXZ(this._camLocal, this._camWorld);
    this.localToWorldXZ(this._lookLocal, this._lookWorld);
    this.camera.position.copy(this._camWorld);
    this.camera.lookAt(this._lookWorld);
  }

  private localToWorldXZ(local: THREE.Vector3, out: THREE.Vector3) {
    const cos = Math.cos(STREET_YAW);
    const sin = Math.sin(STREET_YAW);
    out.set(local.x * cos + local.z * sin, local.y, -local.x * sin + local.z * cos);
  }

  /** Compact spinning point ring at the roof sensor — no rays/beams. */
  private createLidarAccent(): THREE.Points {
    const n = 36;
    const positions = new Float32Array(n * 3);
    const colors = new Float32Array(n * 3);
    const cyan = new THREE.Color(0x9aefff);
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const r = 0.55 + (i % 3) * 0.05;
      positions[i * 3] = Math.cos(a) * r;
      positions[i * 3 + 1] = 1.25;
      positions[i * 3 + 2] = Math.sin(a) * r;
      const c = i % 2 === 0 ? cyan : white;
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.1,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
    });
    return new THREE.Points(geo, mat);
  }
}

export async function createSlamScene(options: SlamOptions): Promise<SlamController> {
  return new SlamScene(options);
}
