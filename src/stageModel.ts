// 1.5.0 (Core 3.4.25, queue AJ): the full-screen Now Playing page's "Centered Stage". The rules live here as plain
// functions (no imports) so the page and the tests share them:
//   AJ1  the 12 s idle timer and its holds, and "Just Listening" (any press while idle only wakes the controls);
//   AJ2  the stage geometry: the cover centred in the Circle visualizer's halo, the controls stacked under it;
//   AJ3  the album words at the top left, never wider than ~28 % of the screen;
//   AJ4  the Up Next drawer at the right: which buttons open and close it, and where focus lands.
// Sizes are board units (the page is drawn on a 1920 x 1080 board).

// ---- AJ1: idle ----

/** The controls fade after this long without input (was 5 s). */
export const IDLE_MS = 12_000;

/** Why the countdown is held: focus in the Up Next drawer, seeking or changing the volume, playback paused, or the
 *  lyrics' full view open (1.6.0). */
export type IdleHold = "drawer" | "adjusting" | "paused" | "lyrics";

export type IdleScheduler = { set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void };

export type IdleTimer = {
  /** Arm the countdown (on page open and after a dispose). */
  start: () => void;
  /** Any input (a controller button, a stick, the pointer): restarts the countdown. True when it woke the controls
   *  from Just Listening; that press must then do nothing else. */
  activity: () => boolean;
  /** Hold or release the countdown for `reason`; while anything holds it, it does not run. */
  hold: (reason: IdleHold, on: boolean) => void;
  isIdle: () => boolean;
  holds: () => IdleHold[];
  dispose: () => void;
};

export function createIdleTimer(options: { ms?: number; scheduler: IdleScheduler; onIdle: () => void; onWake: () => void }): IdleTimer {
  const ms = Math.max(1, Number(options.ms ?? IDLE_MS));
  const held = new Set<IdleHold>();
  let handle: unknown = null;
  let idle = false;
  const clear = () => {
    if (handle !== null) options.scheduler.clear(handle);
    handle = null;
  };
  const arm = () => {
    clear();
    if (idle || held.size) return;
    handle = options.scheduler.set(() => {
      handle = null;
      if (held.size) return;
      idle = true;
      options.onIdle();
    }, ms);
  };
  return {
    start: arm,
    activity() {
      const woke = idle;
      if (woke) {
        idle = false;
        options.onWake();
      }
      arm();
      return woke;
    },
    hold(reason, on) {
      const had = held.has(reason);
      if (on === had) return;
      if (on) held.add(reason);
      else held.delete(reason);
      if (held.size) clear();
      else arm();
    },
    isIdle: () => idle,
    holds: () => Array.from(held),
    dispose: clear,
  };
}

// ---- AJ2 / AJ3 / AJ4: geometry ----

export type Rect = { left: number; top: number; width: number; height: number };

export const STAGE = {
  boardWidth: 1920,
  boardHeight: 1080,
  /** The cover's side. */
  cover: 320,
  /** The cover's centre, from the top: with the controls, and in Just Listening. */
  coverCenterY: 0.41,
  listeningCenterY: 0.48,
  /** Just Listening grows the cover by this much (transform only). */
  listeningScale: 1.11,
  /** The stage's centre, from the left: closed drawer, open drawer. */
  centerX: 0.5,
  drawerCenterX: 0.39,
  /** The controls under the cover: their width and the gap above them. */
  controlsWidth: 560,
  controlsGap: 28,
  /** The Up Next drawer at the right edge. */
  drawerWidth: 480,
  /** The album words at the top left, under the AWESOME MIX header (max ~28 % of the width). */
  wordsLeft: 64,
  wordsTop: 112,
  wordsMaxWidth: 520,
  wordsHeight: 230,
  /** 1.6.0 (AN4): the lyrics panel at the left under the album words (lyricsPanel.tsx). */
  lyricsLeft: 64,
  lyricsTop: 380,
  lyricsWidth: 520,
  lyricsHeight: 420,
  /** The button hints' row at the bottom right (top edge, board units): the drawer's list ends above it. */
  hintsTop: 1010,
  /** The drawer's list stops this far above the hints. */
  drawerHintGap: 24,
} as const;

/** 1.6.0 (AN4: "the Up Next drawer appears and leaves without a smooth slide"): the drawer and the stage move with one
 *  transform, ease-out, in this time; nothing else animates with them. */
export const DRAWER_MOTION_MS = 280;
export const DRAWER_EASE = "cubic-bezier(.22,.61,.36,1)";

/** The drawer's bottom padding: its list never reaches the hint row. */
export function drawerBottomPadding(): number {
  return STAGE.boardHeight - STAGE.hintsTop + STAGE.drawerHintGap;
}

export type StageState = { drawerOpen: boolean; listening: boolean };

/** The stage's centre (the cover's, and the halo's) as fractions of the screen. */
export function stageCenter(state: StageState): { x: number; y: number } {
  return {
    x: state.drawerOpen ? STAGE.drawerCenterX : STAGE.centerX,
    y: state.listening && !state.drawerOpen ? STAGE.listeningCenterY : STAGE.coverCenterY,
  };
}

/** Where the cover, the album words and the drawer sit, in board units. */
export function stageRects(state: StageState): { cover: Rect; controls: Rect; words: Rect; drawer: Rect | null; lyrics: Rect | null } {
  const center = stageCenter(state);
  const side = STAGE.cover * (state.listening && !state.drawerOpen ? STAGE.listeningScale : 1);
  const cx = center.x * STAGE.boardWidth;
  const cy = center.y * STAGE.boardHeight;
  const cover = { left: cx - side / 2, top: cy - side / 2, width: side, height: side };
  const baseBottom = STAGE.coverCenterY * STAGE.boardHeight + STAGE.cover / 2;
  const controls = { left: cx - STAGE.controlsWidth / 2, top: baseBottom + STAGE.controlsGap, width: STAGE.controlsWidth, height: 250 };
  const words = { left: STAGE.wordsLeft, top: STAGE.wordsTop, width: STAGE.wordsMaxWidth, height: STAGE.wordsHeight };
  const drawer = state.drawerOpen ? { left: STAGE.boardWidth - STAGE.drawerWidth, top: 0, width: STAGE.drawerWidth, height: STAGE.boardHeight } : null;
  // The lyrics fade while the drawer is open (the stage moves left under them).
  const lyrics = state.drawerOpen ? null : { left: STAGE.lyricsLeft, top: STAGE.lyricsTop, width: STAGE.lyricsWidth, height: STAGE.lyricsHeight };
  return { cover, controls, words, drawer, lyrics };
}

export function overlaps(a: Rect | null, b: Rect | null): boolean {
  if (!a || !b) return false;
  return a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
}

/** The stage's horizontal shift when the drawer opens, in board units (a transform, never a layout change). */
export function drawerShift(): number {
  return (STAGE.drawerCenterX - STAGE.centerX) * STAGE.boardWidth;
}

/** Just Listening's downward move of the cover, in board units. */
export function listeningDrop(): number {
  return (STAGE.listeningCenterY - STAGE.coverCenterY) * STAGE.boardHeight;
}

// ---- AJ4: the Up Next drawer ----

export type DrawerButton = "secondary" | "right" | "left" | "cancel";
export type DrawerAction = "open" | "close" | "none";

/**
 * X opens the drawer (or closes it); D-pad Right opens it only from the rightmost transport control; Left and B close
 * it. Nothing opens without a queue.
 */
export function drawerAction(button: DrawerButton, state: { open: boolean; atRightmostTransport: boolean; hasRows: boolean }): DrawerAction {
  if (button === "secondary") return state.open ? "close" : state.hasRows ? "open" : "none";
  if (button === "right") return !state.open && state.atRightmostTransport && state.hasRows ? "open" : "none";
  return state.open ? "close" : "none";
}

export type DrawerRow = { track: any; queueIndex: number; playing: boolean };

/** The drawer's rows: the playing track, then what follows it in the queue (at most `max` rows in all). */
export function drawerRows(queue: any[], index: number, max = 30): DrawerRow[] {
  const list = Array.isArray(queue) ? queue : [];
  if (!list.length) return [];
  const start = Math.max(0, Math.min(Math.floor(Number(index) || 0), list.length - 1));
  return list.slice(start, start + Math.max(1, max)).map((track, offset) => ({ track, queueIndex: start + offset, playing: offset === 0 }));
}

/** The row focus lands on when the drawer opens: the next track, or the playing one when nothing follows; -1 when empty. */
export function drawerFocusRow(rows: readonly DrawerRow[]): number {
  if (!rows.length) return -1;
  const next = rows.findIndex((row) => !row.playing);
  return next >= 0 ? next : 0;
}

// ---- 1.6.1 (Core AV4, supersedes AT2): the controller map and its legend ----
// L1 / R1 step the volume (with the readout over the stage), L2 / R2 previous / next, X Up Next, Y shows or hides the
// lyrics, B back. The Layout button and Y's layout cycle are gone; Just Listening stays automatic after IDLE_MS.

/** How long the volume readout stays after an L1 / R1 press. */
export const VOLUME_READOUT_MS = 1400;

// Core 3.4.28 (BA2 / BC6): Select (View) steps through the visual effects Settings offers, in Settings' order, and the
// readout names the new one; the choice is saved as Settings saves it. Its hint ("Select Effect") sits before B.
export type LegendLabels = { volume: string; previous: string; next: string; upNext: string; lyrics: string; back: string; effect?: string };

/** The pad name Select is drawn with in the legend (a wide chip: the word does not fit the round one). */
export const SELECT_PAD = "Select";

/** The effect after `current` in `keys` (`step` -1 for the one before), wrapping; an unknown `current` gives the first. */
export function steppedEffect<T>(keys: readonly T[], current: T, step = 1): T {
  if (!keys.length) return current;
  const at = keys.indexOf(current);
  if (at < 0) return keys[0];
  const move = step < 0 ? -1 : 1;
  return keys[(at + move + keys.length) % keys.length];
}

/** The bottom-right button hints, in order. X and Y show where they act (the in-app player: Up Next and lyrics). */
export function fullscreenLegend(options: { upNext: boolean; lyrics?: boolean; labels: LegendLabels }): Array<[string[], string]> {
  const { labels } = options;
  const lyrics = options.lyrics ?? options.upNext;
  return [
    [["L1", "R1"], labels.volume],
    [["L2"], labels.previous],
    [["R2"], labels.next],
    ...(options.upNext ? [[["X"], labels.upNext] as [string[], string]] : []),
    ...(lyrics ? [[["Y"], labels.lyrics] as [string[], string]] : []),
    ...(labels.effect ? [[[SELECT_PAD], labels.effect] as [string[], string]] : []),
    [["B"], labels.back],
  ];
}
