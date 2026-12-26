export type SlamControlMode = 'scroll' | 'keyboard' | 'auto';
export type SlamTheme = 'dark' | 'light';

export interface SlamOptions {
  /** Mount target for the renderer canvas. */
  container: HTMLElement;
  /** How the car progresses through the street. */
  mode?: SlamControlMode;
  /** Canvas opacity (1 = full-color daylight; lower dims for overlay readability). */
  backgroundDim?: number;
  /** Force a reduced-point-count / static mode. */
  reducedMotion?: boolean;
  /** Initial canvas theme (defaults to dark). */
  theme?: SlamTheme;
  /** Called once after the first frame is drawn. */
  onReady?: () => void;
}

export interface SlamController {
  setScrollProgress: (t: number) => void;
  setMode: (mode: SlamControlMode) => void;
  setTheme: (theme: SlamTheme) => void;
  resize: () => void;
  dispose: () => void;
  pause: () => void;
  resume: () => void;
}
