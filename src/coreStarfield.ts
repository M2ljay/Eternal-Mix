// Copied verbatim from Core (Eternal Core 3.4.15, Source/GamingModeDeckyPlugin/src/coreStarfield.ts): Core's one
// high-resolution (Gemini) starfield, so Awesome Mix's full-screen black backgrounds drift with the same stars as Core's
// own pages. Keep it equal to Core's copy; only these first lines differ (tests/starfield.test.mjs checks).
//
// Eternal Core: Core's one starfield (docs/eternal/CORE-UI.md, "Black means starfield"; 3.4.6 queue item 14d).
//
// One generator and one depth model for every place stars show: Core UI's backgrounds (coreUi.ts, CoreStars.tsx), the
// boot sequence (coreBootPlayer.ts, and the agent's prelude through the stars tools/gen-core-marks.mjs copies into
// BootPreludeArt.cs) and the screensaver (tools/gen-core-marks.mjs transpiles this file into screensaver/marks.js).
//
// The depth model is Gemini's screensaver (docs/eternal/brand/gemini-screensaver-2026-12-04.html): a seeded field of
// stars at depths z in 0..1 flown through slowly; a star's place, size and brightness follow from its depth, so near
// stars are larger, brighter and move faster than far ones (true depth, with parallax), about 4.8% are Core crimson,
// a few twinkle and a few are larger and softer. Two profiles share it:
// - "show" (boot, screensaver): Gemini's own sizes and brightness, warp streaks on a corner hit.
// - "ui" (behind Core's text): the same stars and drift, slower, never brighter than STARFIELD_MAX_ALPHA so Core's
//   dimmest text (#9AA4AE) keeps 4.5:1 over the brightest star pixel (tests/coreUi.test.mjs checks the sums).
// Nothing stands still (the field keeps flying slowly, so nothing burns in).
//
// Self-contained (no imports, no DOM types at run time): tests load it alone and the screensaver runs it as a script.

export const STARFIELD_SEED = 23;
export const STARFIELD_COLOURS = { crimson: "224,49,74", steel: "214,220,228", white: "234,240,248" } as const;
// Gemini's mix: 4.8% crimson, then white, the rest platinum steel. Of the rest, a few are soft and a few twinkle.
export const STARFIELD_CRIMSON_SHARE = 0.048;
export const STARFIELD_WHITE_SHARE = 0.32;
export const STARFIELD_SOFT_SHARE = 0.03;
export const STARFIELD_TWINKLE_SHARE = 0.12;
// The show profile: Gemini's numbers (depth per second, focal length as a share of the shorter side, the nearest
// depth drawn, star radius and brightness at depth 0 for platinum/white and for crimson, and how fast brightness
// rises from the far end).
export const STARFIELD_SHOW = { speed: 0.036, focal: 0.56, minZ: 0.03, radius: 1.75, radiusRed: 2.1, minRadius: 0.45, alpha: 0.76, alphaRed: 0.88, alphaRamp: 1.25 } as const;
// The UI profile flies slower (no busy motion behind lists).
export const STARFIELD_SPEED = 0.022;
export const STARFIELD_COUNT = 160;
// 3.3.4 (TV: "stars are hard to see on full pages"): density follows the surface's area. A Steam-menu-sized panel
// keeps its 160 stars; a full page gets proportionally more, up to STARFIELD_MAX_COUNT. A surface draws the first N of
// the seeded sequence. Sized for the viewport Big Picture really has on the TV (1348 x 758 CSS px at 4K).
export const STARFIELD_AREA_PER_STAR = 1900;
export const STARFIELD_MIN_COUNT = 60;
export const STARFIELD_MAX_COUNT = 420;
// One star in NEAR_EVERY is "near": larger and always at the readable ceiling, so a big page has a few stars that read
// at TV distance. No star in the UI profile is ever brighter than STARFIELD_MAX_ALPHA.
export const STARFIELD_NEAR_EVERY = 9;
export const STARFIELD_MAX_ALPHA = 0.24;
// 3.4.6: smooth 60 fps where it runs (it still holds still during a game and while hidden).
export const STARFIELD_FPS = 60;
// The longest step one frame may take (seconds). A throttled window still moves at full speed; a long pause does not jump.
export const STARFIELD_MAX_STEP = 0.25;

export type Star = { x: number; y: number; z: number; c: string; red: boolean; soft: boolean; twinkle: number };

// Park-Miller from seed 23: four draws per star (colour, x, y, z: the screensaver's order since Mark III), then one more
// that picks the few soft stars and the twinklers (and a twinkler's phase).
export function makeStars(count = STARFIELD_COUNT, seed = STARFIELD_SEED): Star[] {
  let state = seed;
  const rand = () => { state = (state * 16807) % 2147483647; return (state - 1) / 2147483646; };
  return Array.from({ length: Math.max(0, Math.min(STARFIELD_MAX_COUNT, Math.floor(count))) }, () => {
    const c = rand(), x = rand(), y = rand(), z = rand(), k = rand();
    const red = c < STARFIELD_CRIMSON_SHARE;
    const soft = !red && k < STARFIELD_SOFT_SHARE;
    const twinkle = !soft && k >= STARFIELD_SOFT_SHARE && k < STARFIELD_SOFT_SHARE + STARFIELD_TWINKLE_SHARE ? (k - STARFIELD_SOFT_SHARE) / STARFIELD_TWINKLE_SHARE * Math.PI * 2 : -1;
    return { x, y, z, red, soft, twinkle, c: red ? STARFIELD_COLOURS.crimson : c < STARFIELD_WHITE_SHARE ? STARFIELD_COLOURS.white : STARFIELD_COLOURS.steel };
  });
}

// Where a star is at field depth `zoff`, on a surface w x h: x, y, its depth now, and whether it is on the surface.
export function project(star: Star, zoff: number, width: number, height: number): { x: number; y: number; z: number } {
  const z = Math.max(STARFIELD_SHOW.minZ, (((star.z - zoff) % 1) + 1) % 1), f = Math.min(width, height) * STARFIELD_SHOW.focal;
  return { x: width / 2 + (star.x - 0.5) * f / z, y: height / 2 + (star.y - 0.5) * f / z, z };
}

// Gemini's size and brightness at depth z (show profile), with the gentle twinkle (0.78..1) at `time` seconds.
export function showRadius(star: Star, z: number): number {
  return Math.max(STARFIELD_SHOW.minRadius, (1 - z) * (star.red ? STARFIELD_SHOW.radiusRed : STARFIELD_SHOW.radius)) * (star.soft ? 2.1 : 1);
}
export function showAlpha(star: Star, z: number, time = 0): number {
  const base = Math.min(1, (1 - z) * STARFIELD_SHOW.alphaRamp) * (star.red ? STARFIELD_SHOW.alphaRed : STARFIELD_SHOW.alpha);
  return base * twinkleAt(star, time) * (star.soft ? 0.42 : 1);
}
export const twinkleAt = (star: Star, time: number) => star.twinkle < 0 ? 1 : 0.78 + 0.22 * Math.sin(time * 2.1 + star.twinkle);

type Context = {
  clearRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void; arc(x: number, y: number, r: number, a: number, b: number): void; fill(): void;
  fillStyle: any;
  moveTo?(x: number, y: number): void; lineTo?(x: number, y: number): void; stroke?(): void;
  strokeStyle?: any; lineWidth?: number;
};

export type StarfieldProfile = "ui" | "show";
export type DrawOptions = { warp?: number; clear?: boolean; alpha?: number };

export type Starfield = {
  readonly stars: Star[];
  readonly profile: StarfieldProfile;
  // Moves the field on by `seconds` (capped, so a long pause does not jump). `boost` multiplies the speed (a warp).
  advance(seconds: number, boost?: number): void;
  // Moves the field to a point on one shared clock (performance.now() milliseconds). Several surfaces drawing in the
  // same frame move it once; a pause longer than a frame does not jump it.
  advanceTo(time: number): void;
  // Puts the field at an exact depth and twinkle clock (the boot: the same sky on both sides of the hand-over).
  setDepth(zoff: number, seconds?: number): void;
  // Draws the field into one surface of size w x h. Returns how many stars were drawn.
  draw(context: Context, width: number, height: number, options?: DrawOptions): number;
  depth(): number;
};

// How many stars a UI surface of width x height draws.
export function starsForArea(width: number, height: number): number {
  const area = Math.max(0, width) * Math.max(0, height);
  return Math.max(STARFIELD_MIN_COUNT, Math.min(STARFIELD_MAX_COUNT, Math.round(area / STARFIELD_AREA_PER_STAR)));
}

export const isNearStar = (index: number) => index % STARFIELD_NEAR_EVERY === 4;

export function createStarfield(count = STARFIELD_MAX_COUNT, profile: StarfieldProfile = "ui"): Starfield {
  const stars = makeStars(count);
  const speed = profile === "show" ? STARFIELD_SHOW.speed : STARFIELD_SPEED;
  let zoff = 0, seconds = 0, clock: number | undefined;
  const advance = (step: number, boost = 1) => {
    if (!(step > 0)) return;
    const s = Math.min(STARFIELD_MAX_STEP, step);
    seconds += s;
    zoff = (zoff + s * speed * (boost > 0 ? boost : 1)) % 1;
  };
  return {
    stars, profile, advance,
    advanceTo(time: number) {
      if (!Number.isFinite(time)) return;
      if (clock !== undefined && time > clock) advance((time - clock) / 1000);
      if (clock === undefined || time > clock) clock = time;
    },
    setDepth(value: number, at?: number) { if (Number.isFinite(value)) zoff = ((value % 1) + 1) % 1; if (at !== undefined && Number.isFinite(at)) seconds = at; },
    depth: () => zoff,
    draw(context: Context, width: number, height: number, options: DrawOptions = {}) {
      if (!(width > 0) || !(height > 0)) return 0;
      if (options.clear !== false) context.clearRect(0, 0, width, height);
      const show = profile === "show", warp = show ? Math.max(0, Math.min(1, options.warp ?? 0)) : 0, fade = options.alpha ?? 1;
      const limit = show ? stars.length : Math.min(stars.length, starsForArea(width, height));
      const f = Math.min(width, height) * STARFIELD_SHOW.focal;
      let drawn = 0;
      for (let index = 0; index < limit; index++) {
        const s = stars[index], p = project(s, zoff, width, height);
        if (p.x < -10 || p.x > width + 10 || p.y < -10 || p.y > height + 10) continue;
        let r: number, a: number;
        if (show) { r = showRadius(s, p.z); a = showAlpha(s, p.z, seconds); }
        else {
          const near = isNearStar(index);
          a = (near ? STARFIELD_MAX_ALPHA : starAlpha(p.z)) * twinkleAt(s, seconds);
          r = near ? Math.max(1.3, (1 - p.z) * 2.4) : Math.max(0.5, (1 - p.z) * 1.5) * (s.soft ? 1.8 : 1);
          if (s.soft) a *= 0.7;
        }
        a *= fade;
        if (warp > 0.08 && context.moveTo && context.lineTo && context.stroke) {
          // A corner hit: radial speed streaks (the star's path over the last stretch of depth).
          const back = Math.min(1, p.z + 0.045 * warp);
          context.strokeStyle = `rgba(${s.c},${(a * 0.7).toFixed(3)})`;
          context.lineWidth = r * 0.9;
          context.beginPath();
          context.moveTo(width / 2 + (s.x - 0.5) * f / back, height / 2 + (s.y - 0.5) * f / back);
          context.lineTo(p.x, p.y);
          context.stroke();
        } else {
          context.fillStyle = `rgba(${s.c},${a.toFixed(3)})`;
          context.beginPath();
          context.arc(p.x, p.y, r, 0, Math.PI * 2);
          context.fill();
        }
        drawn++;
      }
      return drawn;
    },
  };
}

// 3.4.16 (owner's rule: the high-resolution Gemini starfield everywhere, sharp on a 4K TV): a surface's canvas is backed
// at the window's devicePixelRatio, never upscaled from CSS pixels (3.4.15 sized Core UI's canvases and CoreStars at
// clientWidth x clientHeight, half the TV's pixels at Big Picture's 4K scale of 2). The field is drawn in CSS pixels under
// a transform, so sizes and drift are the same at every scale. A very tall page canvas keeps its backing under
// STARFIELD_MAX_BACKING pixels (the scale steps down for it alone, never below 1).
export const STARFIELD_MAX_DPR = 3;
export const STARFIELD_MAX_BACKING = 4096 * 4096;
export function backingScale(cssWidth: number, cssHeight: number, dpr: number): number {
  let scale = Number.isFinite(dpr) && dpr > 0 ? Math.min(dpr, STARFIELD_MAX_DPR) : 1;
  const area = Math.max(0, cssWidth) * Math.max(0, cssHeight);
  if (area > 0 && area * scale * scale > STARFIELD_MAX_BACKING) scale = Math.max(1, Math.sqrt(STARFIELD_MAX_BACKING / area));
  return scale;
}
type Surface2d = { width: number; height: number; getContext(kind: "2d"): any };
// Sizes the canvas's backing store for `dpr` and answers its context, scaled so drawing uses CSS pixels.
export function prepareSurface(canvas: Surface2d, cssWidth: number, cssHeight: number, dpr: number): any {
  const scale = backingScale(cssWidth, cssHeight, dpr);
  const width = Math.max(0, Math.round(cssWidth * scale)), height = Math.max(0, Math.round(cssHeight * scale));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const context = canvas.getContext("2d");
  if (context && typeof context.setTransform === "function") context.setTransform(scale, 0, 0, scale, 0, 0);
  return context;
}

// One field for every Core UI surface (Core UI's canvases and Core's own black pages).
let shared: Starfield | undefined;
export function sharedStarfield(): Starfield { return shared ??= createStarfield(); }

// The UI profile's brightness with depth: the show curve scaled down to the readable ceiling.
export function starAlpha(z: number): number {
  return Math.max(0, Math.min(1, (1 - z) * 1.5)) * STARFIELD_MAX_ALPHA;
}

// WCAG contrast of text colour `text` ("#RRGGBB") over the brightest possible UI star pixel ("r,g,b" at
// STARFIELD_MAX_ALPHA on black). Used by the tests; kept here so the rule lives next to the numbers.
export function worstStarContrast(text: string): number {
  const lum = (r: number, g: number, b: number) => {
    const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const value = Number.parseInt(text.slice(1, 7), 16);
  const fg = lum((value >> 16) & 255, (value >> 8) & 255, value & 255);
  let worst = Infinity;
  for (const colour of Object.values(STARFIELD_COLOURS)) {
    const [r, g, b] = colour.split(",").map(Number);
    const bg = lum(r * STARFIELD_MAX_ALPHA, g * STARFIELD_MAX_ALPHA, b * STARFIELD_MAX_ALPHA);
    const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    worst = Math.min(worst, ratio);
  }
  return worst;
}
