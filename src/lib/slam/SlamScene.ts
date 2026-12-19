import * as THREE from 'three';
import { createEgoCarMesh, buildPointCloudStreet } from './pointCloudStreet';
import type { SlamControlMode, SlamController, SlamOptions, SlamTheme } from './types';

const THEME_BG = {
  dark: 0x05070c,
  light: 0xf5f7fa,
} as const;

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
  uniform float uLightMode;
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

    // Light mode: deepen semantic hues for contrast on the pale canvas.
    vec3 pointCol = vColor;
    if (uLightMode > 0.5) {
      pointCol = mix(pointCol * vec3(0.42, 0.48, 0.45), pointCol * 0.62, 0.35);
      pointCol = clamp(pow(pointCol, vec3(1.12)) * 1.05, 0.0, 1.0);
    }

    float edge = 1.0 - smoothstep(0.12, 0.25, d);
    vec3 unmapped = mix(vec3(0.07, 0.09, 0.12), vec3(0.93, 0.95, 0.97), uLightMode);
    vec3 col = mix(unmapped, pointCol, mapped);
    float alpha = max(mapped * 0.97, ghost * mix(0.2, 0.28, uLightMode)) * edge;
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
  private egoCar: THREE.Group;
  private revealUniforms: {
    uCarPos: { value: THREE.Vector3 };
    uRange: { value: number };
    uLateral: { value: number };
    uMaxHeight: { value: number };
    uForward: { value: number };
    uTrail: { value: number };
    uSoft: { value: number };
    uGhost: { value: number };
    uLightMode: { value: number };
  };
  private hemiLight: THREE.HemisphereLight;
  private keyLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private theme: SlamTheme = 'dark';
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
    this.renderer.setClearColor(THEME_BG.dark, 1);
    this.container.appendChild(this.renderer.domElement);
    if (this.dim < 1) {
      this.renderer.domElement.style.opacity = String(this.dim);
    }

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(THEME_BG.dark);
    this.scene.fog = new THREE.FogExp2(THEME_BG.dark, 0.012);

    // Soft fill so the solid ego car reads against the canvas.
    this.hemiLight = new THREE.HemisphereLight(0xc8d8ec, 0x1a1510, 0.7);
    this.keyLight = new THREE.DirectionalLight(0xfff2e0, 1.15);
    this.keyLight.position.set(4, 14, 8);
    this.rimLight = new THREE.DirectionalLight(0x98b8d8, 0.45);
    this.rimLight.position.set(-6, 6, -4);
    this.scene.add(this.hemiLight, this.keyLight, this.rimLight);

    this.camera = new THREE.PerspectiveCamera(48, w / h, 0.1, 320);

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
      uLightMode: { value: 0 },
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

    this.egoCar = createEgoCarMesh();
    this.world.add(this.egoCar);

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
    this.setTheme(options.theme ?? this.readDocumentTheme());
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

  setTheme(theme: SlamTheme) {
    if (this.disposed) return;
    this.theme = theme === 'light' ? 'light' : 'dark';
    const light = this.theme === 'light';
    const bg = THEME_BG[this.theme];

    this.renderer.setClearColor(bg, 1);
    this.scene.background = new THREE.Color(bg);
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.setHex(bg);
      this.scene.fog.density = light ? 0.008 : 0.012;
    }

    this.revealUniforms.uLightMode.value = light ? 1 : 0;
    this.revealUniforms.uGhost.value = light ? 0.08 : 0.05;

    this.hemiLight.color.setHex(light ? 0xffffff : 0xc8d8ec);
    this.hemiLight.groundColor.setHex(light ? 0xc8c2b4 : 0x1a1510);
    this.hemiLight.intensity = light ? 0.95 : 0.7;
    this.keyLight.color.setHex(light ? 0xffffff : 0xfff2e0);
    this.keyLight.intensity = light ? 1.05 : 1.15;
    this.rimLight.color.setHex(light ? 0xa8b8c8 : 0x98b8d8);
    this.rimLight.intensity = light ? 0.4 : 0.45;

    this.egoCar.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || mesh.name !== 'egoBody') return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (!mat?.isMeshStandardMaterial) return;
      mat.color.setHex(light ? 0x5c6570 : 0xd8dee6);
      mat.metalness = light ? 0.4 : 0.48;
      mat.roughness = light ? 0.5 : 0.42;
    });

    if (!this.running) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private readDocumentTheme(): SlamTheme {
    if (typeof document === 'undefined') return 'dark';
    const t = document.documentElement.dataset.theme;
    return t === 'light' ? 'light' : 'dark';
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
    this.egoCar.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry.dispose();
        const mat = mesh.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else (mat as THREE.Material).dispose();
      }
    });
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
   * High / far chase along street-local +Z so the car reads small and both
   * building rows stay visible. Desktop view-offset keeps the frame in the right third.
   */
  private placeAtProgress(t: number) {
    const zStart = 10;
    const zEnd = STREET_LENGTH - 48;
    this.carZ = zStart + t * (zEnd - zStart);
    this.egoCar.position.set(0, 0, this.carZ);
    this.egoCar.rotation.y = Math.sin(t * Math.PI * 2) * 0.02;

    this.revealUniforms.uCarPos.value.set(0, 0.95, this.carZ);
    // Open the capsule as you drive so the mapped trail grows along the path.
    this.revealUniforms.uTrail.value = THREE.MathUtils.lerp(14, LIDAR_TRAIL, t);
    this.revealUniforms.uForward.value = THREE.MathUtils.lerp(14, LIDAR_FORWARD, t);
    this.revealUniforms.uRange.value = THREE.MathUtils.lerp(22, LIDAR_RANGE, t);
    this.revealUniforms.uMaxHeight.value = THREE.MathUtils.lerp(5.2, LIDAR_MAX_HEIGHT, t);

    // Higher + farther back: car smaller, more façade visible in the right panel.
    this._camLocal.set(0.8, 8.5, this.carZ - 28);
    this._lookLocal.set(0.15, 1.4, this.carZ + 22);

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
}

export async function createSlamScene(options: SlamOptions): Promise<SlamController> {
  return new SlamScene(options);
}
