import { useEffect, useRef, useState } from 'react';
import type { SlamController, SlamTheme } from '../lib/slam/types';

function readTheme(): SlamTheme {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

/**
 * Lazily mounts the three.js SLAM scene after first paint.
 * Scroll progress drives the car; themechange updates the canvas live.
 */
export default function SlamBackground() {
  const rootRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    let disposed = false;
    let controller: SlamController | null = null;
    let onScroll: (() => void) | null = null;
    let onResize: (() => void) | null = null;
    let onTheme: ((e: Event) => void) | null = null;

    const boot = async () => {
      try {
        // Defer heavy three.js until after first paint / idle.
        await new Promise<void>((resolve) => {
          if ('requestIdleCallback' in window) {
            (window as Window & { requestIdleCallback: (cb: () => void) => number }).requestIdleCallback(
              () => resolve(),
            );
          } else {
            setTimeout(() => resolve(), 120);
          }
        });
        if (disposed) return;

        const { createSlamScene } = await import('../lib/slam');
        if (disposed) return;

        controller = await createSlamScene({
          container: root,
          mode: 'scroll',
          backgroundDim: 1,
          theme: readTheme(),
        });

        const measure = () => {
          const doc = document.documentElement;
          const max = Math.max(1, doc.scrollHeight - window.innerHeight);
          controller?.setScrollProgress(window.scrollY / max);
        };
        onScroll = measure;
        onResize = () => controller?.resize();
        onTheme = (e: Event) => {
          const detail = (e as CustomEvent<{ theme?: SlamTheme }>).detail;
          const theme = detail?.theme === 'light' ? 'light' : readTheme();
          controller?.setTheme(theme);
        };
        measure();
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onResize);
        window.addEventListener('themechange', onTheme);
      } catch {
        if (!disposed) setFailed(true);
      }
    };

    void boot();

    return () => {
      disposed = true;
      if (onScroll) window.removeEventListener('scroll', onScroll);
      if (onResize) window.removeEventListener('resize', onResize);
      if (onTheme) window.removeEventListener('themechange', onTheme);
      controller?.dispose();
    };
  }, []);

  return (
    <div className="slam-root" aria-hidden="true">
      <div className="slam-fallback" />
      {!failed && <div ref={rootRef} style={{ position: 'absolute', inset: 0 }} />}
    </div>
  );
}
