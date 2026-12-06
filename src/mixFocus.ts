// Awesome Mix's focus forms on top of Core's standard (coreFocus.ts, a copy of Core's file that stays equal to it).
//
// Core 3.4.15 (Vonn's photo feedback, queue items 3, 12, 14, 16, 22 to 25): "We should always be choosing positions that
// look the best." Two forms only:
//   row   : wide, text-led rows (list rows, settings rows, the scrubber and the volume slider): Core's row form, the grey
//           fill with the crimson bar in its own gutter at the left (the row's padding keeps the text clear of it).
//   short : everything compact (tabs, icon buttons, transport buttons, small buttons, tiles and art): the grey fill and a
//           SHORT crimson line underneath, inside the box, centred (Core's open-tab marker: 28 x 3 px). Art keeps no
//           fill (the picture is never covered) and takes the line over its bottom edge. No ring, no white outline, no
//           left bar, never two markers on one item: a selected tab or choice shows the same short line on its raised
//           fill, and focus only swaps the fill.
//
// Core reads the colours of every element in Quick Access and on pages it hosts and paints what it finds (its
// "palette" marks, html[...] [data-core-pal-seen]:is(.gpfocus) with !important: the row form). MIX_BOOST adds two id
// weights so the plugin's own focus rules win over those marks, as corePalette.ts already does for its root.
import { CORE_FOCUS } from "./coreFocus";

export const MIX_BOOST = ":not(#am-core-boost-a):not(#am-core-boost-b)";
export const MIX_FOCUS = ":is(:focus,.gpfocus)";

// The short line: Core's open-tab marker (28 px wide, 3 px tall), 4 px up from the bottom edge, rounded ends.
export const MIX_SHORT_LINE = { widthPx: 28, heightPx: 3, bottomPx: 4 } as const;

const imp = (important: boolean) => (important ? "!important" : "");

/** The short line as a pseudo-element's declarations (`color` "transparent" hides it, keeping its box). */
export function shortLineMarker(color: string, important = true): string {
  const bang = imp(important);
  const { widthPx, heightPx, bottomPx } = MIX_SHORT_LINE;
  return [
    `content:""${bang}`, `position:absolute${bang}`, `left:50%${bang}`, `bottom:${bottomPx}px${bang}`, `width:${widthPx}px${bang}`,
    `height:${heightPx}px${bang}`, `margin-left:-${widthPx / 2}px${bang}`, `border-radius:${heightPx}px${bang}`, `background:${color}${bang}`,
    `pointer-events:none${bang}`, `z-index:3${bang}`, `display:block${bang}`,
  ].join(";");
}

/** The fill a focused compact item takes (and what clears another rule's focus look). */
export function shortFocusFill(fill: string = CORE_FOCUS.fill, text: string = CORE_FOCUS.text, important = true): string {
  const bang = imp(important);
  return [`background-color:${fill}${bang}`, `background-image:none${bang}`, `color:${text}${bang}`, `box-shadow:none${bang}`, `outline:none${bang}`,
    `filter:none${bang}`, `transform:none${bang}`, `text-shadow:none${bang}`].join(";");
}

export type ShortFocusOptions = {
  /** Art: no fill on focus (the picture shows), only the line. */
  art?: boolean;
  fill?: string;
  bar?: string;
  text?: string;
  /** Selector suffix for a selected item at rest (raised fill + the same line). */
  selected?: string;
  /** Fill for the selected item at rest. */
  selectedFill?: string;
};

/**
 * The rules of the short form for `selectors` (each boosted): position for the marker, the hidden marker, the focus
 * fill and the crimson marker, and optionally the selected state's raised fill with the same marker.
 */
export function shortFocusRules(selectors: string | string[], options: ShortFocusOptions = {}): string {
  const list = (Array.isArray(selectors) ? selectors : [selectors]).filter(Boolean);
  if (!list.length) return "";
  const bar = options.bar ?? CORE_FOCUS.bar;
  const at = (tail: string) => list.map((sel) => `${sel}${MIX_BOOST}${tail}`).join(",");
  const rules = [
    `${at("")}{position:relative}`,
    `${at("::after")}{${shortLineMarker("transparent")}}`,
    options.art
      ? `${at(MIX_FOCUS)}{box-shadow:none!important;outline:none!important;filter:none!important;transform:none!important}`
      : `${at(MIX_FOCUS)}{${shortFocusFill(options.fill, options.text)}}`,
    `${at(`${MIX_FOCUS}::after`)}{background:${bar}!important}`,
  ];
  if (options.selected) {
    const selected = list.map((sel) => `${sel}${MIX_BOOST}${options.selected}`).join(",");
    if (options.selectedFill) rules.push(`${selected}:not(:focus):not(.gpfocus){background-color:${options.selectedFill}!important;background-image:none!important}`);
    rules.push(list.map((sel) => `${sel}${MIX_BOOST}${options.selected}::after`).join(",") + `{background:${bar}!important}`);
  }
  return rules.join("\n");
}

// Awesome Mix 1.3.4 (owner decision for Core's three plugins): primary buttons (the play button, Add this folder) are
// gunmetal at rest, the same resting look as the plugin's other buttons (raised gunmetal, platinum), with no crimson
// fill. Focused, they turn flat crimson and show the short white line (28 x 3 px, centred, 4 px up from the bottom,
// inside the button: MIX_SHORT_LINE). The line is a solid ::after; no gradient and no ring or outline.
export const MIX_PRIMARY = { fill: CORE_FOCUS.bar, line: "#FFFFFF", text: "#FFFFFF" } as const;

export type PrimaryFocusOptions = {
  /** The resting fill: the plugin's button plate (raised gunmetal). */
  restFill: string;
  /** The resting text and glyph colour (platinum). */
  restText: string;
};

/** The rules of a primary button for `selectors` (each boosted): the button's resting plate, then crimson and the white
 * short line on focus. */
export function primaryFocusRules(selectors: string | string[], options: PrimaryFocusOptions): string {
  const list = (Array.isArray(selectors) ? selectors : [selectors]).filter(Boolean);
  if (!list.length) return "";
  const rest = list.map((sel) => `${sel}${MIX_BOOST}`).join(",");
  return [
    `${rest}{background-color:${options.restFill}!important;background-image:none!important;color:${options.restText}!important;border:0!important;box-shadow:none!important;outline:none!important}`,
    shortFocusRules(list, { fill: MIX_PRIMARY.fill, bar: MIX_PRIMARY.line, text: MIX_PRIMARY.text }),
  ].join("\n");
}
