export type SlamControlMode = 'scroll' | 'keyboard' | 'auto';

export interface SlamOptions {
  /** Mount target for the renderer canvas. */
  container: HTMLElement;
  /** How the car progresses through the street. */
  mode?: SlamControlMode;
  /** Dim the scene for readability when used as a page background. */
  backgroundDim?: number;
  /** Force a reduced-point-count / static mode. */
  reducedMotion?: boolean;
  /** Called once after the first frame is drawn. */
  onReady?: () => void;
}

export interface SlamController {
  setScrollProgress: (t: number) => void;
  setMode: (mode: SlamControlMode) => void;
  resize: () => void;
  dispose: () => void;
  pause: () => void;
  resume: () => void;
}
