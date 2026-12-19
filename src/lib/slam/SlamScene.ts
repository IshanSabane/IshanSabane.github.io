import * as THREE from 'three';
import { buildEgoCarPoints, buildPointCloudStreet } from './pointCloudStreet';
import type { SlamControlMode, SlamController, SlamOptions } from './types';

const STREET_LENGTH = 200;
const REVEAL_RANGE = 22;
const REVEAL_SOFT = 3.2;
/** Gentle yaw so the corridor reads bottom-left → center-right. */
const STREET_YAW = THREE.MathUtils.degToRad(18);
/** Street-local chase rig: left of centerline, aiming right of the far road so
 *  the vanishing point lands ~78–85% across / mid-height on a 1440×900 desktop.
 *  Reveal range is long enough that mapped road/façade points reach that VP
 *  in the open right margin (not only behind the frosted column). */
const CAM_LOCAL_X = -16;
const CAM_HEIGHT = 2.85;
const CAM_BACK = 12;
const LOOK_LOCAL_X = 75;
const LOOK_HEIGHT = 1.15;
const LOOK_AHEAD = 110;

const revealVertex = /* glsl */ `
  attribute vec3 color;
  varying vec3 vColor;
  varying float vStreetZ;
  void main() {
    vColor = color;
    // Reveal is driven by street-local Z so world yaw does not break the frontier.
    vStreetZ = position.z;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    float dist = length(mvPosition.xyz);
    gl_PointSize = clamp(180.0 / max(dist, 1.0), 1.4, 3.6);
  }
`;

const revealFragment = /* glsl */ `
  uniform float uRevealZ;
  uniform float uSoft;
  uniform float uGhost;
  varying vec3 vColor;
  varying float vStreetZ;
  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float d = dot(c, c);
    if (d > 0.25) discard;

    float mapped = 1.0 - smoothstep(uRevealZ - uSoft * 0.35, uRevealZ + uSoft, vStreetZ);
    float ahead = smoothstep(uRevealZ, uRevealZ + uSoft * 2.2, vStreetZ);
    float ghost = (1.0 - mapped) * uGhost * (1.0 - ahead * 0.85);

    if (mapped < 0.02 && ghost < 0.01) discard;

    float edge = 1.0 - smoothstep(0.12, 0.25, d);
    vec3 col = mix(vec3(0.08, 0.1, 0.14), vColor, mapped);
    float alpha = max(mapped * 0.95, ghost * 0.22) * edge;
    gl_FragColor = vec4(col, alpha);
  }
`;

/**
 * Pure point-cloud visual-SLAM street scene.
 * Street is gently yawed so the road enters bottom-left and converges to a
 * vanishing point in the open center-right margin; scroll maps color from darkness.
 * Drive progress stays along street-local +Z for future keyboard controls.
 */
export class SlamScene implements SlamController {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private world: THREE.Group;
  private streetPoints: THREE.Points;
  private egoPoints: THREE.Points;
  private sweepRing: THREE.Points;
  private frontierRing: THREE.Points;
  private sweepBeam: THREE.Line;
  private revealUniforms: {
    uRevealZ: { value: number };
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
    this.scene.fog = new THREE.FogExp2(0x05070c, 0.012);

    this.camera = new THREE.PerspectiveCamera(56, w / h, 0.1, 320);

    this.world = new THREE.Group();
    this.world.rotation.y = STREET_YAW;
    this.scene.add(this.world);

    const density = this.reducedMotion ? 0.55 : isMobile ? 0.75 : 1;
    const cloud = buildPointCloudStreet(STREET_LENGTH, density);
    const streetGeo = new THREE.BufferGeometry();
    streetGeo.setAttribute('position', new THREE.BufferAttribute(cloud.positions, 3));
    streetGeo.setAttribute('color', new THREE.BufferAttribute(cloud.colors, 3));

    this.revealUniforms = {
      uRevealZ: { value: 10 + REVEAL_RANGE },
      uSoft: { value: REVEAL_SOFT },
      uGhost: { value: 0.14 },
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
      size: 0.16,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      fog: false,
    });
    this.egoPoints = new THREE.Points(egoGeo, egoMat);
    this.world.add(this.egoPoints);

    this.sweepRing = this.createSweepRing(72, 1.05);
    this.frontierRing = this.createSweepRing(120, REVEAL_RANGE * 0.55);
    this.sweepBeam = this.createSweepBeam();
    this.world.add(this.sweepRing, this.frontierRing, this.sweepBeam);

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
    this.sweepRing.geometry.dispose();
    (this.sweepRing.material as THREE.Material).dispose();
    this.frontierRing.geometry.dispose();
    (this.frontierRing.material as THREE.Material).dispose();
    this.sweepBeam.geometry.dispose();
    (this.sweepBeam.material as THREE.Material).dispose();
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
    this.sweepAngle = (this.sweepAngle + dt * 2.8) % (Math.PI * 2);
    this.updateSweepVisuals();
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Chase along street-local +Z. Camera sits right of the corridor and aims
   * left of the far road so: near road reads bottom-left, and the road's
   * vanishing point sits in the open center-right margin (~80% x, mid y).
   */
  private placeAtProgress(t: number) {
    const zStart = 8;
    const zEnd = STREET_LENGTH - 48;
    this.carZ = zStart + t * (zEnd - zStart);
    this.egoPoints.position.set(0, 0, this.carZ);
    this.egoPoints.rotation.y = Math.sin(t * Math.PI * 2) * 0.02;

    // Long enough that mapped points reach the right-margin VP; still dark beyond.
    const range = THREE.MathUtils.lerp(55, 85, t);
    this.revealUniforms.uRevealZ.value = this.carZ + range;
    this.revealUniforms.uSoft.value = REVEAL_SOFT;

    // Left-rear chase looking across/right: near road + ego in the bottom-left
    // margin; far road VP in the open center-right margin.
    this._camLocal.set(CAM_LOCAL_X, CAM_HEIGHT, this.carZ - CAM_BACK);
    this._lookLocal.set(LOOK_LOCAL_X, LOOK_HEIGHT, this.carZ + LOOK_AHEAD);

    this.localToWorldXZ(this._camLocal, this._camWorld);
    this.localToWorldXZ(this._lookLocal, this._lookWorld);
    this.camera.position.copy(this._camWorld);
    this.camera.lookAt(this._lookWorld);
  }

  /** Apply STREET_YAW to a street-local point (y unchanged). */
  private localToWorldXZ(local: THREE.Vector3, out: THREE.Vector3) {
    const cos = Math.cos(STREET_YAW);
    const sin = Math.sin(STREET_YAW);
    out.set(local.x * cos + local.z * sin, local.y, -local.x * sin + local.z * cos);
  }

  private createSweepRing(n: number, radius: number): THREE.Points {
    const positions = new Float32Array(n * 3);
    const colors = new Float32Array(n * 3);
    const cyan = new THREE.Color(0x7af0ff);
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const r = radius + (i % 3) * 0.06;
      positions[i * 3] = Math.cos(a) * r;
      positions[i * 3 + 1] = 1.2 + (i % 5) * 0.08;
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
      size: radius > 5 ? 0.22 : 0.13,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
    });
    return new THREE.Points(geo, mat);
  }

  private createSweepBeam(): THREE.Line {
    const positions = new Float32Array(6);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0xa8f7ff,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
    });
    return new THREE.Line(geo, mat);
  }

  private updateSweepVisuals() {
    const z = this.carZ;
    const y = 1.25;
    this.sweepRing.position.set(0, 0, z);
    this.sweepRing.rotation.y = this.sweepAngle;

    // Bright mapping frontier: vertical scan curtain across the corridor at reveal Z
    const frontierZ = this.revealUniforms.uRevealZ.value;
    this.frontierRing.position.set(0, 0, frontierZ);
    const fPos = this.frontierRing.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < fPos.count; i++) {
      const t = i / Math.max(1, fPos.count - 1);
      const sweep = (this.sweepAngle / (Math.PI * 2) + t) % 1;
      const rx = THREE.MathUtils.lerp(-12, 12, sweep);
      const ry = 0.15 + (i % 11) * 0.85;
      const rz = Math.sin(this.sweepAngle + i * 0.2) * 0.8;
      fPos.setXYZ(i, rx, ry, rz);
    }
    fPos.needsUpdate = true;

    const beam = this.sweepBeam.geometry.getAttribute('position') as THREE.BufferAttribute;
    const sweepX = Math.cos(this.sweepAngle) * 11;
    const by = 0.4 + Math.abs(Math.sin(this.sweepAngle)) * 7;
    beam.setXYZ(0, 0, y, z);
    beam.setXYZ(1, sweepX, by, frontierZ);
    beam.needsUpdate = true;
  }
}

export async function createSlamScene(options: SlamOptions): Promise<SlamController> {
  return new SlamScene(options);
}
