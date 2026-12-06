// Awesome Mix 1.3.4 (owner rule): every black background has a starfield, and it is Core's high-resolution (Gemini)
// starfield: Core's generator (coreStarfield.ts, a verbatim copy of Core's) drawn on a canvas at devicePixelRatio,
// never a tiled or upscaled image. Adapted from Core's CoreStars.tsx, which draws at CSS pixels: here the backing
// store is the canvas's size in device pixels and the field draws in CSS pixels through the scale, so the star count
// and sizes match Core's pages and every star is rasterised at the screen's own resolution.
//
// Used only where Core's starfield is not already behind the page: Core hosts the YouTube Music page
// (.awesome-mix-core-page, marked data-core-ui-host="1") with its own canvas, and MIX_STARS_CSS hides this one there.
// The full-screen roots are fixed with a z-index (their own stacking context), so z-index -1 puts the stars above
// the root's black and under all of its content. Holds still while a game runs, while the page is hidden and under
// reduced motion; draws at most STARFIELD_FPS frames a second.
import { useEffect, useRef } from "react";
import { sharedStarfield, STARFIELD_FPS } from "./coreStarfield";

export const MIX_STARS_ATTRIBUTE = "data-mix-stars";
export const MIX_STARS_CSS = `[data-core-ui-host="1"]>[${MIX_STARS_ATTRIBUTE}]{display:none!important}`;

/** Device pixels for a CSS size at `ratio` (never below 1, and a missing or bad ratio counts as 1). */
export function starCanvasSize(cssWidth: number, cssHeight: number, ratio: number): { width: number; height: number; scaleX: number; scaleY: number } {
  const r = Math.max(1, Number(ratio) || 1);
  const width = Math.max(1, Math.round(Math.max(0, cssWidth) * r));
  const height = Math.max(1, Math.round(Math.max(0, cssHeight) * r));
  return { width, height, scaleX: cssWidth > 0 ? width / cssWidth : r, scaleY: cssHeight > 0 ? height / cssHeight : r };
}

export function MixStars() {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const view = element.ownerDocument?.defaultView ?? window;
    const field = sharedStarfield();
    let frame: number | undefined, last: number | undefined, stopped = false;
    const still = () => {
      try {
        const running = Number((window as any).SteamUIStore?.MainRunningAppID ?? 0) > 0;
        return running || view.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
      } catch { return false; }
    };
    const paint = () => {
      const width = element.clientWidth, height = element.clientHeight;
      // Hidden (Core's starfield is behind the page): nothing to draw.
      if (!(width > 0) || !(height > 0)) return;
      const size = starCanvasSize(width, height, view.devicePixelRatio);
      if (element.width !== size.width) element.width = size.width;
      if (element.height !== size.height) element.height = size.height;
      const context = element.getContext("2d");
      if (!context) return;
      context.setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0);
      field.draw(context, width, height);
    };
    const tick = (time: number) => {
      frame = undefined;
      if (stopped) return;
      if (element.ownerDocument?.visibilityState === "hidden") { frame = view.requestAnimationFrame(tick); return; }
      if (last === undefined || time - last >= 1000 / STARFIELD_FPS - 1) {
        last = time;
        if (!still()) field.advanceTo(time);
        paint();
      }
      // Held still: check again twice a second instead of every frame.
      if (still()) { const timer = view.setTimeout(() => { if (!stopped) frame = view.requestAnimationFrame(tick); }, 500); frame = -timer; }
      else frame = view.requestAnimationFrame(tick);
    };
    frame = view.requestAnimationFrame(tick);
    return () => {
      stopped = true;
      if (frame !== undefined) { if (frame < 0) view.clearTimeout(-frame); else view.cancelAnimationFrame(frame); }
    };
  }, []);
  return (
    <>
      <style>{MIX_STARS_CSS}</style>
      <canvas ref={canvas} aria-hidden="true" {...{ [MIX_STARS_ATTRIBUTE]: "1" }}
        style={{ position: "fixed", inset: 0, width: "100%", height: "100%", zIndex: -1, pointerEvents: "none", background: "transparent" }} />
    </>
  );
}
