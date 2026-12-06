// Copied from Core (Eternal Core 3.4.10+, Source/GamingModeDeckyPlugin/src/coreFocus.ts): the one focus and hover
// standard every page inside Core follows. Keep it equal to Core's copy; only this header differs.
//
//
// Vonn: "The way the power menu looks should be the standard and that design pattern should be used throughout. Black
// starfield background with crimson bar and gray highlights on hover." And: "If it can't do a left bar it should be a
// crimson line underneath."
//
// Every focused or hovered thing Core styles takes its look from here, in one of three forms:
//   row   : list-like items (menu rows, settings rows, toggle and slider rows, list buttons, cards in a list): the soft
//           grey fill, the crimson bar inside the left edge, white text. Nothing else: no ring, no lift, no glow, no
//           underline, no inset shadow.
//   under : what cannot take a left bar (horizontal tabs, segmented controls, buttons in a row, top-bar items, fields):
//           the same grey fill and a crimson line along the bottom, inside the corners.
//   tile  : art (game covers, collection tiles, app icons, window previews): the rounded crimson ring that follows the
//           tile's corner (3.4.8 queue 44); the art is never covered by a fill.
//
// Pure and import-free on purpose: coreUiStyles.ts (Steam's windows) and corePalette.ts (Core's own pages) both build
// on it, and tests load it alone.

// The power menu's focused row as the TV shows it (3.4.9 UI Tour, 37-power-menu.jpg, a capture of Big Picture's frame):
// rgb(75, 84, 93). Inside Steam's context menus Core writes `liftedFill` instead: Steam brightens a focused context-menu
// item on its own (the same tour frame shows every colour in that row lifted about 1.75x: #2A2F36 becomes #4B545D, the
// bar's #E0314A becomes about #FF567D), so writing the target there would land far lighter than the power menu.
export const CORE_FOCUS = {
  fill: "#4B545D",
  liftedFill: "#2A2F36",
  bar: "#E0314A",
  text: "#FFFFFF",
  // The left bar: 3 px wide, 6 px in from the left edge, clear of the top and bottom by 8 px, rounded ends.
  edge: { widthPx: 3, insetPx: 6, endPx: 8 },
  // The line underneath: 3 px tall, 4 px up from the bottom edge, clear of the corners by 10 px, rounded ends.
  line: { heightPx: 3, bottomPx: 4, insetPx: 10 },
  // The ring on art: a 2 px black gap, then 3 px crimson, following the element's own radius.
  ring: { offsetPx: 2, widthPx: 3 },
} as const;

export type CoreFocusKind = "row" | "under" | "tile";
export type CoreFocusOptions = { fill?: string; bar?: string; text?: string };

type Bar = { widthPx: number; insetPx: number; endPx: number };
type Line = { heightPx: number; bottomPx: number; insetPx: number };

// The left bar as background layers (two round caps and the bar between them): no pseudo-element, survives any corner.
export function focusEdgeLayers(color: string = CORE_FOCUS.bar, bar: Bar = CORE_FOCUS.edge): Record<string, string> {
  const r = bar.widthPx / 2, x = bar.insetPx + r, y = bar.endPx + r;
  const cap = (at: string) => `radial-gradient(circle at ${x}px ${at}, ${color} ${r}px, transparent ${r + 0.1}px)`;
  return {
    "background-image": `${cap(`${y}px`)}, ${cap(`calc(100% - ${y}px)`)}, linear-gradient(${color}, ${color})`,
    "background-size": `100% 100%, 100% 100%, ${bar.widthPx}px calc(100% - ${2 * y}px)`,
    "background-position": `0 0, 0 0, ${bar.insetPx}px 50%`,
    "background-repeat": "no-repeat",
    "box-shadow": "none",
  };
}

// The line underneath, the same way (round caps, a bar between them), so a rounded corner never bends it (3.4.9: the
// inset-shadow underline bent at the corners of rounded tabs).
export function focusLineLayers(color: string = CORE_FOCUS.bar, line: Line = CORE_FOCUS.line): Record<string, string> {
  const r = line.heightPx / 2, x = line.insetPx + r, y = line.bottomPx + r;
  const cap = (at: string) => `radial-gradient(circle at ${at} calc(100% - ${y}px), ${color} ${r}px, transparent ${r + 0.1}px)`;
  return {
    "background-image": `${cap(`${x}px`)}, ${cap(`calc(100% - ${x}px)`)}, linear-gradient(${color}, ${color})`,
    "background-size": `100% 100%, 100% 100%, calc(100% - ${2 * x}px) ${line.heightPx}px`,
    "background-position": `0 0, 0 0, 50% calc(100% - ${line.bottomPx}px)`,
    "background-repeat": "no-repeat",
    "box-shadow": "none",
  };
}

// The ring as a box-shadow value.
export function focusRingValue(color: string = CORE_FOCUS.bar, ring: { offsetPx: number; widthPx: number } = CORE_FOCUS.ring): string {
  return `0 0 0 ${ring.offsetPx}px #000000, 0 0 0 ${ring.offsetPx + ring.widthPx}px ${color}`;
}

// What every form clears: whatever another rule (Steam's, a plugin's, an older one of Core's) drew for focus.
const CLEARED = { outline: "none", "outline-offset": "0", filter: "none", animation: "none", transform: "none", translate: "none", scale: "none", "text-shadow": "none" } as const;

// The declarations of one form. `fill`, `bar` and `text` change the colours only (a crimson primary button keeps its
// crimson fill and takes a white line; Steam's context menus take liftedFill).
export function focusDeclarations(kind: CoreFocusKind, options: CoreFocusOptions = {}): Record<string, string> {
  const fill = options.fill ?? CORE_FOCUS.fill, bar = options.bar ?? CORE_FOCUS.bar, text = options.text ?? CORE_FOCUS.text;
  if (kind === "tile") return { outline: "none", "outline-offset": "0", filter: "none", animation: "none", "box-shadow": focusRingValue(bar) };
  const layers = kind === "row" ? focusEdgeLayers(bar) : focusLineLayers(bar);
  return { "background-color": fill, ...layers, color: text, ...CLEARED };
}

// The same as CSS text ("a:b;c:d"), for Core's own pages (style elements in the components).
export function focusCssText(kind: CoreFocusKind, options: CoreFocusOptions & { important?: boolean } = {}): string {
  const bang = options.important ? " !important" : "";
  return Object.entries(focusDeclarations(kind, options)).map(([key, value]) => `${key}:${value}${bang}`).join(";");
}

// One whole rule: `selectors{declarations}`.
export function focusRule(selectors: string | string[], kind: CoreFocusKind, options: CoreFocusOptions & { important?: boolean } = {}): string {
  const list = (Array.isArray(selectors) ? selectors : [selectors]).filter(Boolean);
  return list.length ? `${list.join(",")}{${focusCssText(kind, options)}}` : "";
}
