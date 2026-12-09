// Core-styled building blocks shared by the Quick Access panel and the full-screen pages
// (the approved Core boards): rows, the action row, the compact now-playing block,
// the thin progress bar, the single control row, the slim volume row and the sign-in
// message. Sizes follow the approved boards in "board units": `u(n)` is n units, and each
// page sets --amu (px per unit) on its root (the QAM from its measured width, the full
// screen from the viewport), so the proportions match the drawings at any size.
// Core's look (Mark IV): gunmetal surfaces, Core crimson accents, the "middle ground" corners
// (rows and buttons 9 px, art 10 px). Focus (mixFocus.ts, on Core's standard): wide rows the grey fill with the
// crimson bar in their own gutter at the left; everything compact (tabs, icon and transport buttons, tiles, art) the
// grey fill and a short crimson line underneath, inside the box. Never a ring, a lift, a glow or an outline.
// Core 3.4.15 (Vonn): no large gunmetal container boxes: items sit straight on the starfield under small grey caps
// headings, and only the focused item gets the grey plate with its crimson marker (the Now Playing card stays a card).
import { Focusable, GamepadButton } from "@decky/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { FiChevronRight, FiMusic, FiRepeat, FiShuffle, FiSkipBack, FiSkipForward, FiVolume2 } from "react-icons/fi";
import * as python from "./python";
import { COVER_STALL_MS, isBlankImage, nextCoverStep, proxyCandidates, type RequestState } from "./coverChain";
import { CORE, CORE_RADII } from "./corePalette";
import { CORE_FOCUS, focusCssText } from "./coreFocus";
import { MIX_BOOST, primaryFocusRules, shortFocusRules } from "./mixFocus";
import { formatClock, type AuthState } from "./qamModel";
import { SmoothProgressFill, SmoothProgressTime } from "./smoothProgress";

/** n board units as a CSS length (see the file comment). */
export function u(n: number): string {
  return `calc(var(--amu, 0.62px) * ${n})`;
}

/** Sets --amu on `ref`'s element so `boardWidth` units fill its width. */
export function useBoardUnit(ref: { current: HTMLElement | null }, boardWidth: number) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const apply = () => {
      const width = element.getBoundingClientRect().width;
      if (width > 0) element.style.setProperty("--amu", `${(width / boardWidth).toFixed(4)}px`);
    };
    apply();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(apply) : null;
    observer?.observe(element);
    window.addEventListener("resize", apply);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", apply);
    };
  }, [boardWidth]);
}

const R = CORE_RADII;
// Boosted (MIX_BOOST) so Core's palette marks, which paint every element it reads in Quick Access with the row form,
// never win over the plugin's own focus forms.
const B = MIX_BOOST;
const FOCUS = `${B}:is(:focus,.gpfocus)`;
const ROW_FOCUS = focusCssText("row", { important: true });

/**
 * n board units, never below `minPx` CSS px. Quick Access is narrow (its board unit is about half a pixel), so
 * every text size there takes the floor: body text 13-15 px, labels and times at least 12 px (Core's type scale).
 */
export function uMin(n: number, minPx: number): string {
  return `max(${minPx}px, ${u(n)})`;
}

export const CORE_PARTS_CSS = [
  ".amFocus{outline:none;position:relative;cursor:pointer;transition:background-color 120ms ease,color 120ms ease}",
  // Rows: no box at rest (they sit on the starfield), 9 px corners; focus is Core's row form (grey fill, the crimson bar
  // in the row's left gutter: the padding keeps the text clear of it).
  `.amRow{display:flex;align-items:center;gap:${u(14)};width:100%;box-sizing:border-box;min-height:${uMin(56, 44)};padding:0 ${uMin(20, 16)};border-radius:${R.control}px;color:${CORE.steel};font-size:${uMin(17, 14)};line-height:1.2}`,
  `.amRow${B}{background-color:transparent!important;background-image:none!important}`,
  `.amRow${FOCUS},.amRow${B}:focus-within{${ROW_FOCUS}}`,
  // Buttons (Back, the library's section choices): raised gunmetal, a button's own plate.
  `.amButton${B}{background-color:${CORE.gunmetalRaised}!important}`,
  `.amRow.amSelected${B}:not(:focus):not(.gpfocus){color:${CORE.white}}`,
  `.amRow.amChoice:not(.amSelected){color:${CORE.hint}}`,
  // Choices laid out as buttons in a grid (the library's sections) are compact: the short line, on the raised fill when
  // selected (one marker), never the left bar.
  shortFocusRules(".amRow.amChoice", { selected: ".amSelected", selectedFill: CORE.gunmetalRaised }),
  `.amRowRight{margin-left:auto;display:inline-flex;align-items:center;gap:${u(6)};font-size:${uMin(14, 12)};color:${CORE.hint};white-space:nowrap}`,
  `.amLabel{font-size:${uMin(13, 12)};font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:${CORE.hint}}`,
  // The peer tab bar: icons only (each keeps its name as aria-label), equal tabs (9 px corners) straight on the
  // starfield, no strip behind them. One marker per tab: the open tab is white on raised gunmetal with the short crimson
  // line inside it; a focused tab takes the grey fill with the same line (focused and open: the grey and its one line).
  `.amTabs{display:flex;gap:${u(4)};width:100%;box-sizing:border-box;padding:0}`,
  `.amAction{flex:1;min-width:0;display:flex;align-items:center;justify-content:center;padding:${uMin(12, 10)} 0 ${uMin(14, 13)};border-radius:${R.control}px;color:${CORE.hint}}`,
  `.amAction${B}{background-color:transparent!important;background-image:none!important}`,
  `.amAction.amTabActive${B}{color:${CORE.white}}`,
  // 1.4.1 (Vonn's TV review, AC11: "two tabs light up at once"): the open tab has no plate of its own, only the short
  // line, and Quick Access's tabs open on focus, so the focused tab is the open one: one marker on the row.
  shortFocusRules(".amAction", { selected: ".amTabActive" }),
  // The heading under the tab bar: the open section's name in small grey caps.
  `.amSectionTitle{margin:${uMin(12, 10)} 0 ${uMin(4, 4)};font-size:${uMin(13, 12)};font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:${CORE.hint}}`,
  // The control row: platinum icons on 9 px plates (the short line on focus) and the play button (9 px corners, the
  // control radius). 1.3.4: the play button rests on the raised gunmetal plate like every other button (no crimson
  // fill) and turns crimson only on focus, with the short white line (primaryFocusRules: no gradient, no ring).
  `.amIcon{display:inline-flex;align-items:center;justify-content:center;color:${CORE.steel};padding:${uMin(8, 8)} ${uMin(8, 8)} ${uMin(12, 12)};border-radius:${R.control}px}`,
  `.amIcon${B}{background-color:transparent!important;background-image:none!important}`,
  shortFocusRules(".amIcon"),
  `.amIconDim{color:${CORE.steel}}`,
  `.amIconOn{color:${CORE.crimsonText}}`,
  `.amIconOff{opacity:.55}`,
  `.amPlay{border-radius:${R.control}px;background:${CORE.gunmetalRaised};color:${CORE.steel};display:inline-flex;align-items:center;justify-content:center;flex:none;box-shadow:none}`,
  primaryFocusRules(".amPlay", { restFill: CORE.gunmetalRaised, restText: CORE.steel }),
  // Art that takes focus (the hero cover, a now-playing cover): no fill over the picture, the short crimson line over
  // its bottom edge.
  `.amTile{border-radius:${R.art}px}`,
  shortFocusRules(".amTile", { art: true }),
  // Wide buttons (Sign in): a button's raised plate; the short line on focus.
  `.amWide{display:flex;align-items:center;justify-content:center;gap:${u(12)};border-radius:${R.control}px;color:${CORE.steel};font-size:${uMin(17, 15)};min-height:${uMin(52, 44)};padding:0 ${uMin(18, 16)};box-sizing:border-box}`,
  `.amWide${B}{background-color:${CORE.gunmetalRaised}!important;background-image:none!important}`,
  shortFocusRules(".amWide"),
  // The hero card: gunmetal, 10 px corners; art 10 px (the full-screen Now Playing card).
  `.amHero{position:relative;box-sizing:border-box;width:100%;border-radius:${R.card}px;background:${CORE.gunmetal};display:flex;flex-direction:column}`,
  // 1.4.1 (AC11): Quick Access's Now Playing sits straight on the starfield, no big grey card around it.
  `.amHero.amHeroCompact{background:transparent}`,
  // Like: the heart, platinum outline at rest, filled crimson when liked; the short line on focus (compact item).
  `.amLike{color:${CORE.steel}}`,
  `.amLike.amLiked{color:${CORE.crimson}}`,
  `.amArt{border-radius:${R.art}px;overflow:hidden}`,
  // Three crimson bars beside "Now playing"; they move only while music plays.
  "@keyframes amEq{0%,100%{transform:scaleY(.35)}50%{transform:scaleY(1)}}",
  `.amEq{display:inline-flex;align-items:flex-end;gap:2px;height:.9em}`,
  `.amEq i{display:block;width:3px;height:100%;border-radius:1.5px;background:${CORE.crimson};transform-origin:bottom;transform:scaleY(.35)}`,
  ".amEqOn i{animation:amEq 900ms ease-in-out infinite}",
  ".amEqOn i:nth-child(2){animation-duration:700ms;animation-delay:-200ms}",
  ".amEqOn i:nth-child(3){animation-duration:1100ms;animation-delay:-450ms}",
  // The scrubber and the volume slider are Core's slider: a crimson fill up to the value on a raised track, a platinum
  // knob. Focused, the row takes Core's row form (grey fill, the crimson bar in the 16 px gutter at its left).
  `.amScrub{position:relative;border-radius:${R.control}px;padding:${uMin(8, 6)} 16px}`,
  `.amScrub${B}:not(:focus):not(.gpfocus):not(.amScrubFocused){background-color:transparent!important;background-image:none!important}`,
  `.amScrub${FOCUS},.amScrubFocused${B}{${ROW_FOCUS}}`,
  `.amScrubTrack{position:relative;height:6px;border-radius:999px;background:${CORE.gunmetalRaised}}`,
  `.amScrubTrack${B}{background-color:${CORE.gunmetalRaised}!important}`,
  `.amScrubKnob{position:absolute;top:50%;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;background:${CORE.steel};opacity:0;transition:opacity 120ms ease}`,
  `.amScrub:focus .amScrubKnob,.amScrub.gpfocus .amScrubKnob,.amScrubFocused .amScrubKnob{opacity:1}`,
  // Volume: the speaker icon, the slider (it takes the width) and the value. The crimson fill is drawn above the track
  // and the knob is small, so a low value still shows crimson beside the knob.
  `.amVolume{display:flex;align-items:center;gap:${uMin(12, 10)};color:${CORE.hint};min-height:${uMin(40, 40)};padding:0 16px;border-radius:${R.control}px}`,
  `.amVolume${B}:not(:focus):not(.gpfocus):not(.amVolumeFocused){background-color:transparent!important;background-image:none!important}`,
  `.amVolume${FOCUS},.amVolumeFocused${B}{${ROW_FOCUS}}`,
  `.amVolumeTrack{flex:1 1 auto;min-width:0;height:6px;border-radius:999px;background:${CORE.gunmetalRaised};position:relative}`,
  `.amVolumeTrack${B}{background-color:${CORE.gunmetalRaised}!important}`,
  `.amVolumeFill${B}{position:absolute;left:0;top:0;bottom:0;border-radius:999px;background-color:${CORE.crimson}!important;background-image:none!important;min-width:6px;z-index:1}`,
  `.amVolumeKnob{position:absolute;top:50%;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:${CORE.steel};z-index:2}`,
  // Clamp to two lines, no ellipsis for ordinary names.
  ".amTwoLines{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}",
  ".amOneLine{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
  // A Core placeholder for art that has no picture or whose picture failed to load: Core's gunmetal gradient and a
  // platinum glyph (never the browser's broken-image box).
  `.amArtPlaceholder{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#2E3A48 0%,#0E1216 100%);color:rgba(214,220,228,.42)}`,
  // 1.4.0 (Option B). Text tabs (the full-screen pages' top row): uppercase words straight on the starfield, no L1 / R1
  // glyphs beside them. One marker per tab: the open tab is white with the short crimson line inside it (no plate); a
  // focused tab takes the grey plate with the same line.
  `.amTextTabs{display:flex;align-items:center;gap:${u(6)};box-sizing:border-box}`,
  `.amTextTab{display:inline-flex;align-items:center;justify-content:center;padding:${uMin(12, 10)} ${uMin(20, 14)} ${uMin(17, 15)};border-radius:${R.control}px;color:${CORE.hint};font-size:${uMin(17, 14)};font-weight:650;letter-spacing:.1em;text-transform:uppercase;white-space:nowrap}`,
  `.amTextTab${B}{background-color:transparent!important;background-image:none!important}`,
  `.amTextTab.amTabActive${B}{color:${CORE.white}}`,
  shortFocusRules(".amTextTab", { selected: ".amTabActive" }),
  // 1.6.0 (AM9): one marker per row: while focus is in the row only the focused tab shows the line (the open tab's line
  // comes back when focus leaves the row). The row's own focus-within state carries it (no parent selector).
  `.amTextTabs:is(:focus-within,.gpfocuswithin) .amTextTab${B}.amTabActive:not(:focus):not(.gpfocus)::after{background:transparent!important}`,
  // 1.6.1 (Core AS11, tour 3.4.26 69-71: the open tab read as a grey pill). Core's tab: no plate for the open tab, only
  // white text and the 28 x 3 crimson line under it (the tab's bottom padding keeps the line 8 px or more below the
  // words). The #4B545D plate shows only once the controller has moved focus: the page puts focus on the open tab when
  // it opens, and the row stays "quiet" (data-am-quiet, set before the first paint) until a button is pressed in it.
  // Nothing animates on these tabs (the marker and plate swap at once, so a switch never shows two lines).
  `.amFocus.amTextTab,.amFocus.amSubTab{transition:none}`,
  `.amTextTabs[data-am-quiet] .amTextTab${B}:is(:focus,.gpfocus){background-color:transparent!important;background-image:none!important}`,
  // Ghost links (the Now Playing page's top bar): icon and word, no box at rest; focused, the grey plate and the short
  // line.
  `.amGhost{display:inline-flex;align-items:center;gap:${u(10)};padding:${uMin(10, 8)} ${uMin(16, 12)} ${uMin(15, 13)};border-radius:${R.control}px;color:${CORE.steel};font-size:${uMin(18, 14)};font-weight:600;white-space:nowrap}`,
  `.amGhost${B}{background-color:transparent!important;background-image:none!important}`,
  shortFocusRules(".amGhost"),
  // Pills (filters, sort, recent searches, the Like-less heart's neighbours): pill-shaped, raised gunmetal when chosen
  // (one marker: the same short line), otherwise only their words until focused.
  `.amPill{display:inline-flex;align-items:center;justify-content:center;gap:${u(8)};min-height:${uMin(44, 34)};padding:0 ${uMin(20, 14)};border-radius:999px;color:${CORE.hint};font-size:${uMin(16, 13)};font-weight:600;white-space:nowrap;box-sizing:border-box}`,
  // 1.4.1 (AC11): no outline at rest. The chosen pill is white on the raised fill with no line; only the focused pill
  // shows the short crimson line (one marker per row).
  `.amPill${B}{background-color:transparent!important;background-image:none!important;box-shadow:none!important}`,
  `.amPill.amSelected${B}{color:${CORE.white}}`,
  `.amPill.amSelected${B}:not(:focus):not(.gpfocus){background-color:${CORE.gunmetalRaised}!important}`,
  shortFocusRules(".amPill"),
  // 1.6.1 (Core AS11): sub-tabs (Library's Playlists / Songs / ..., the Uploads switch, Podcasts' Your shows / Episodes)
  // are Core tabs, not chosen pills: the open one is white with the crimson line under its words and no plate; the
  // focused one takes the #4B545D plate with the line (9 px corners, the tab's); while focus is in their row only the
  // focused tab shows a line (one marker).
  `.amPill.amSubTab{border-radius:${R.control}px;padding-bottom:8px}`,
  `.amPill.amSubTab.amSelected${B}:not(:focus):not(.gpfocus){background-color:transparent!important;background-image:none!important}`,
  `.amPill.amSubTab.amSelected${B}::after{background:${CORE_FOCUS.bar}!important}`,
  `.amSubTabs:is(:focus-within,.gpfocuswithin) .amPill.amSubTab${B}.amSelected:not(:focus):not(.gpfocus)::after{background:transparent!important}`,
  `.amSubTabs{display:flex;flex-wrap:wrap;align-items:center;gap:${u(10)}}`,
  // Hairline lists: rows straight on the starfield, a 1 px line between them.
  `.amHairList>*{box-shadow:inset 0 -1px 0 rgba(214,220,228,.08)}`,
  `.amHairList>*:last-child{box-shadow:none}`,
  // A small speed badge (1.5x) beside an episode's time.
  `.amBadge{display:inline-flex;align-items:center;height:${uMin(22, 18)};padding:0 ${uMin(8, 6)};border-radius:6px;background:${CORE.gunmetalRaised};color:${CORE.steel};font-size:${uMin(13, 12)};font-weight:650;font-variant-numeric:tabular-nums}`,
  // The persistent mini player (full-screen pages): a slim translucent black strip, the crimson progress line along its
  // top edge, the cover and names at the left, the transport at the right.
  `.amMini{position:absolute;left:0;right:0;bottom:0;z-index:300;height:${u(108)};display:flex;align-items:center;gap:${u(20)};padding:0 ${u(64)};box-sizing:border-box;background:rgba(0,0,0,.72)}`,
  `.amMiniLine{position:absolute;left:0;right:0;top:0;height:3px;background:rgba(214,220,228,.12);overflow:hidden}`,
  `.amMiniCover{width:${u(68)};height:${u(68)};flex:none;padding:0;border-radius:${R.art}px}`,
].join("\n");

// Core's chip (small square raised key, steel text), as Core publishes it in its game view
// contract (window[Symbol.for("core.gameView")].style.chip, px). Read when drawn; anything
// missing or out of range falls back to the same values.
type CoreChip = { background: string; color: string; fontPx: number; heightPx: number; paddingXPx: number; radiusPx: number };
const CHIP_DEFAULT: CoreChip = { background: CORE.gunmetalRaised, color: CORE.steel, fontPx: 12, heightPx: 22, paddingXPx: 8, radiusPx: 0 };

function chipColor(value: unknown, fallback: string): string {
  return typeof value === "string" && /^#[0-9a-f]{3,8}$/i.test(value) ? value : fallback;
}

function chipNumber(value: unknown, min: number, max: number, fallback: number): number {
  const number = Number(value);
  return typeof value === "number" && Number.isFinite(number) && number >= min && number <= max ? number : fallback;
}

export function coreChipStyle(): CoreChip {
  let chip: any = null;
  try { chip = (window as any)?.[Symbol.for("core.gameView")]?.style?.chip ?? null; } catch { chip = null; }
  if (!chip || typeof chip !== "object") return CHIP_DEFAULT;
  return {
    background: chipColor(chip.background, CHIP_DEFAULT.background),
    color: chipColor(chip.color, CHIP_DEFAULT.color),
    fontPx: chipNumber(chip.fontPx, 8, 24, CHIP_DEFAULT.fontPx),
    heightPx: chipNumber(chip.heightPx, 14, 40, CHIP_DEFAULT.heightPx),
    paddingXPx: chipNumber(chip.paddingXPx, 0, 20, CHIP_DEFAULT.paddingXPx),
    radiusPx: chipNumber(chip.radiusPx, 0, 12, CHIP_DEFAULT.radiusPx),
  };
}

/** CSS for `selector` drawn as Core's L1 / R1 chip. */
export function coreChipCss(selector: string): string {
  const chip = coreChipStyle();
  return `${selector}{height:${chip.heightPx}px;min-width:${chip.heightPx}px;padding:0 ${chip.paddingXPx}px;box-sizing:border-box;border:0;border-radius:${chip.radiusPx}px;background:${chip.background};color:${chip.color};display:inline-flex;align-items:center;justify-content:center;font-size:${chip.fontPx}px;font-weight:600;line-height:1;cursor:pointer}`;
}

/** The shoulder pill's height: the chip's text with a little air (about 1.6 lines of it), never taller than the chip. */
export function shoulderHeightPx(chip: CoreChip = coreChipStyle()): number {
  return Math.max(16, Math.min(chip.heightPx, Math.round(chip.fontPx * 1.6)));
}

/**
 * The L1 / R1 page hints: Core's chip as a shoulder-button pill (corner radius half its height, like Steam's own L1 / R1
 * glyphs and Core's keys), never a square badge (Core's 3.4.9 tour 47). Sized to the words beside it (the page count
 * and the 12 px label): 1.3.1's pill stood a full chip tall over them (Core's 3.4.11 tour 53).
 */
export function coreShoulderCss(selector: string): string {
  const chip = coreChipStyle();
  const height = shoulderHeightPx(chip);
  return coreChipCss(selector) + `${selector}{height:${height}px;min-width:${Math.round(height * 1.5)}px;border-radius:${Math.round(height / 2)}px;padding:0 7px;letter-spacing:.02em}`;
}

function scrollOnFocus(event: any) {
  try { event?.currentTarget?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "smooth" }); } catch { /* best effort */ }
}

export function CoreLabel({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div className="amLabel" style={style}>{children}</div>;
}

/** A gunmetal row with an icon, a label, an optional right-hand note and a chevron. */
export function CoreRow({ icon, label, right, chevron = true, onActivate, preferredFocus, className }: {
  icon?: ReactNode;
  label: ReactNode;
  right?: ReactNode;
  chevron?: boolean;
  onActivate: () => void;
  preferredFocus?: boolean;
  className?: string;
}) {
  return (
    <Focusable
      className={`amFocus amRow${className ? ` ${className}` : ""}`}
      noFocusRing
      role="button"
      preferredFocus={preferredFocus}
      onActivate={onActivate}
      onFocus={scrollOnFocus}
    >
      {icon ? <span style={{ display: "inline-flex", color: CORE.hint, fontSize: uMin(20, 18) }}>{icon}</span> : null}
      <span className="amOneLine" style={{ minWidth: 0 }}>{label}</span>
      {right !== undefined || chevron ? (
        <span className="amRowRight">{right}{chevron ? <FiChevronRight size="1em" /> : null}</span>
      ) : null}
    </Focusable>
  );
}

export type ActionItem = { key: string; icon: ReactNode; label: string; onActivate: () => void };

/** One row of plain icon actions with short labels. */
export function ActionRow({ items }: { items: ActionItem[] }) {
  return (
    <Focusable flow-children="horizontal" style={{ display: "flex", width: "100%" }}>
      {items.map((item) => (
        <Focusable key={item.key} className="amFocus amAction" noFocusRing role="button" onActivate={item.onActivate} onFocus={scrollOnFocus}>
          <i style={{ display: "inline-flex", fontSize: uMin(26, 20), fontStyle: "normal" }}>{item.icon}</i>
          <span>{item.label}</span>
        </Focusable>
      ))}
    </Focusable>
  );
}

/** Solid play / pause glyphs for the play button. */
export function PlayGlyph({ playing, size, minPx = 0 }: { playing: boolean; size: number; minPx?: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="1em" height="1em" style={{ fontSize: minPx ? uMin(size, minPx) : u(size), display: "block" }} fill="currentColor">
      {playing ? <><rect x="6" y="4.5" width="4" height="15" rx="0.6" /><rect x="14" y="4.5" width="4" height="15" rx="0.6" /></> : <path d="M8 4.8v14.4a.8.8 0 0 0 1.2.7l11.2-7.2a.8.8 0 0 0 0-1.4L9.2 4.1A.8.8 0 0 0 8 4.8z" />}
    </svg>
  );
}

// 1.4.1 (AC5, podcast show art): pictures the page itself could not load are fetched once by the backend (YouTube's
// picture hosts only, no sign-in sent) and shown as data URLs; one request per picture for the session.
const PROXY_HOST = /^(?:https:)?\/\/(?:[^/]+\.)?(?:googleusercontent\.com|ggpht\.com|ytimg\.com)\//i;
const proxiedImages = new Map<string, Promise<string>>();

function proxiedImage(url: string): Promise<string> {
  let request = proxiedImages.get(url);
  if (!request) {
    request = python.youtubeMusicGetImage(url).then((result) => (result?.ok ? String(result.data ?? "") : "")).catch(() => "");
    proxiedImages.set(url, request);
  }
  return request;
}

async function firstProxied(urls: string[]): Promise<string> {
  for (const url of proxyCandidates(urls, (entry) => PROXY_HOST.test(entry))) {
    const data = await proxiedImage(url);
    if (data.startsWith("data:image/")) return data;
  }
  return "";
}

/**
 * A cover picture that never shows the browser's broken-image box: the candidates are tried in order (a picture host
 * that refuses the first, for instance a resized Google URL, falls back to the next), with no referrer (Google's
 * picture hosts refuse some requests that carry Steam's). When none loads, `more` may name other pictures (a podcast
 * show's page art), then the backend fetches the picture for the page; only when that fails too does Core's
 * placeholder take its place.
 *
 * 1.5.0 (P1, coverChain.ts): each request runs to its end and its answer is kept unless the tile now shows other
 * pictures (1.4.2's effect cleanup threw both answers away); the backend is asked only after the page art came back.
 */
export function CoverImage({ urls, glyph, fit = "cover", lazy = false, more }: { urls: Array<string | undefined | null> | string | undefined; glyph?: ReactNode; fit?: "cover" | "contain"; lazy?: boolean; more?: () => Promise<string[]> }) {
  const base = (Array.isArray(urls) ? urls : [urls]).map((url) => String(url ?? "").trim()).filter((url, index, all) => url && all.indexOf(url) === index);
  const signature = base.join("\n");
  const [extra, setExtra] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [proxied, setProxied] = useState("");
  const [moreState, setMoreState] = useState<RequestState>("idle");
  const [proxyState, setProxyState] = useState<RequestState>("idle");
  const moreRef = useRef(more);
  moreRef.current = more;
  // The pictures an answer was asked for; an answer for other pictures (the tile was reused) is dropped.
  const signatureRef = useRef(signature);
  signatureRef.current = signature;
  const mountedRef = useRef(true);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  useEffect(() => { setIndex(0); setExtra([]); setProxied(""); setMoreState("idle"); setProxyState("idle"); }, [signature]);
  const list = [...base, ...extra.filter((url) => !base.includes(url))];
  const listRef = useRef(list);
  listRef.current = list;
  const exhausted = index >= list.length;
  const step = nextCoverStep({ exhausted, hasMore: Boolean(more), more: moreState, proxy: proxyState, hasCandidates: list.length > 0, proxied: Boolean(proxied) });
  useEffect(() => {
    const asked = signatureRef.current;
    const current = () => mountedRef.current && signatureRef.current === asked;
    if (step === "ask-more" && moreRef.current) {
      setMoreState("pending");
      void moreRef.current().then((found) => {
        if (!current()) return;
        const known = listRef.current;
        const fresh = (found || []).map((url) => String(url ?? "").trim()).filter((url, at, all) => url && !known.includes(url) && all.indexOf(url) === at);
        if (fresh.length) setExtra((existing) => [...existing, ...fresh.filter((url) => !existing.includes(url))]);
        setMoreState("done");
      }).catch(() => { if (current()) setMoreState("done"); });
    } else if (step === "ask-proxy") {
      setProxyState("pending");
      void firstProxied(listRef.current).then((data) => {
        if (!current()) return;
        if (data) setProxied(data);
        setProxyState("done");
      });
    }
  }, [step, signature]);
  const style: CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: fit, display: "block" };
  const url = list[index];
  // 1.6.0 (AM9): a picture that hangs or answers blank moves the chain on like one that fails (coverChain.ts).
  const [loadedUrl, setLoadedUrl] = useState("");
  const skip = (failed: string) => setIndex((current) => (listRef.current[current] === failed ? current + 1 : current));
  useEffect(() => {
    if (lazy || !url || loadedUrl === url || (exhausted && proxied)) return;
    const timer = window.setTimeout(() => skip(url), COVER_STALL_MS);
    return () => window.clearTimeout(timer);
  }, [url, loadedUrl, lazy, exhausted, proxied]);
  if (exhausted && proxied) return <img key="proxied" src={proxied} alt="" draggable={false} onError={() => setProxied("")} style={style} />;
  if (!url) return <span className="amArtPlaceholder" aria-hidden="true">{glyph ?? <FiMusic size="38%" />}</span>;
  return (
    <img
      key={url}
      src={url}
      alt=""
      referrerPolicy="no-referrer"
      loading={lazy ? "lazy" : undefined}
      draggable={false}
      onError={() => setIndex((current) => current + 1)}
      onLoad={(event) => {
        const image = event.currentTarget;
        if (isBlankImage(image.naturalWidth, image.naturalHeight)) skip(url);
        else setLoadedUrl(url);
      }}
      style={style}
    />
  );
}

function Art({ url, size, placeholder = true }: { url?: string; size: string; placeholder?: boolean }) {
  return (
    <div className="amArt" style={{ position: "relative", width: size, height: size, flex: "none", overflow: "hidden", background: `linear-gradient(135deg, #3A4A5A 0%, #101418 100%)`, display: "flex", alignItems: "center", justifyContent: "center", color: "rgba(214,220,228,.4)" }}>
      {url || placeholder ? <CoverImage urls={[url]} /> : null}
    </div>
  );
}

/** Cover beside a crimson label, the title (steel) and "artist · album" (hint). */
export function NowPlayingBlock({ cover, label, title, artist, album, coverSize = 120, titleSize = 22, onCover }: {
  cover?: string;
  label: string;
  title: string;
  artist?: string;
  album?: string;
  coverSize?: number;
  titleSize?: number;
  onCover?: () => void;
}) {
  const art = <Art url={cover} size={u(coverSize)} />;
  return (
    <div style={{ display: "flex", gap: u(20), alignItems: "flex-start", width: "100%" }}>
      {onCover ? <Focusable className="amFocus amTile" noFocusRing role="button" onActivate={onCover} style={{ padding: 0 }}>{art}</Focusable> : art}
      <div style={{ minWidth: 0, flex: 1, paddingTop: u(14) }}>
        <div style={{ fontSize: uMin(13, 12), fontWeight: 600, letterSpacing: ".12em", textTransform: "uppercase", color: CORE.crimsonText }}>{label}</div>
        <div className="amTwoLines" style={{ marginTop: u(8), fontSize: uMin(titleSize, 16), fontWeight: 600, lineHeight: 1.25, color: CORE.steel }}>{title}</div>
        <div className="amOneLine" style={{ marginTop: u(4), fontSize: uMin(titleSize * 0.77, 13), color: CORE.hint }}>{[artist, album].filter((part) => part && part.trim()).join(" · ")}</div>
      </div>
    </div>
  );
}

function seekDirection(event: any): number {
  const key = String(event?.key ?? "");
  const button = event?.detail?.button;
  if (key === "ArrowLeft" || key === "Left" || button === GamepadButton.DIR_LEFT) return -1;
  if (key === "ArrowRight" || key === "Right" || button === GamepadButton.DIR_RIGHT) return 1;
  return 0;
}

/**
 * The progress scrubber: a rounded crimson fill with the times under it. With `onSeek` it is
 * focusable: left / right seek back and forward (the row takes those two presses only), and a
 * press on the track jumps there (`onSeekTo`, a 0-1 ratio). Without it, display only.
 */
export function ThinProgress({ position, length, playing, sampledAt, rate = 1, middle, onSeek, onSeekTo, label }: {
  position: number;
  length: number;
  playing: boolean;
  sampledAt: number;
  rate?: number;
  middle?: ReactNode;
  onSeek?: (direction: number) => void;
  onSeekTo?: (ratio: number) => void;
  label?: string;
}) {
  const total = Math.max(0, Number(length || 0));
  const percent = total > 0 ? Math.max(0, Math.min(100, (Number(position || 0) / total) * 100)) : 0;
  const nudge = (event: any) => {
    const direction = seekDirection(event);
    if (!direction || !onSeek) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    onSeek(direction);
  };
  const jump = (event: any) => {
    if (!onSeekTo || total <= 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    onSeekTo(Math.max(0, Math.min(1, (Number(event.clientX) - rect.left) / rect.width)));
  };
  const inner = (
    <>
      <div className="amScrubTrack" onPointerDown={jump}>
        <div style={{ position: "absolute", inset: 0, borderRadius: "inherit", overflow: "hidden" }}>
          {total > 0 ? <SmoothProgressFill position={position} duration={total} playing={playing} sampledAt={sampledAt} rate={rate} style={{ height: "100%", background: CORE.crimson, borderRadius: "999px" }} /> : null}
        </div>
        {onSeek && total > 0 ? <span className="amScrubKnob" style={{ left: `${percent}%` }} /> : null}
      </div>
      <div style={{ display: "flex", alignItems: "center", marginTop: uMin(8, 6), fontSize: uMin(13, 12), color: CORE.hint, fontVariantNumeric: "tabular-nums" }}>
        {total > 0 ? <SmoothProgressTime position={position} duration={total} playing={playing} sampledAt={sampledAt} rate={rate} format={formatClock} /> : <span>0:00</span>}
        <span style={{ margin: "0 auto" }}>{middle}</span>
        <span>{total > 0 ? formatClock(total) : "0:00"}</span>
      </div>
    </>
  );
  if (!onSeek || total <= 0) return <div className="amScrub" style={{ width: "100%", boxSizing: "border-box" }}>{inner}</div>;
  return (
    <Focusable
      className="amFocus amScrub"
      focusClassName="amScrubFocused"
      noFocusRing
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.round(total / 1000)}
      aria-valuenow={Math.round(Number(position || 0) / 1000)}
      onActivate={() => undefined}
      onButtonDown={nudge}
      onKeyDown={nudge}
      onFocus={scrollOnFocus}
      style={{ width: "100%", boxSizing: "border-box" }}
    >
      {inner}
    </Focusable>
  );
}

/** Three crimson bars; they move only while music plays. */
export function Equalizer({ playing }: { playing: boolean }) {
  return <span className={`amEq${playing ? " amEqOn" : ""}`} aria-hidden="true"><i /><i /><i /></span>;
}

export type PeerTab = { key: string; icon: ReactNode; label: string };

/**
 * The peer tab bar: equal icon-only tabs straight on the starfield (each keeps its name as aria-label; the open
 * section's name can show under the bar, `PeerSectionTitle`). Every tab switches the view in place (Settings too: no
 * Back-only subpage). One marker per tab: the open tab's short crimson line, the focused tab's grey fill with it.
 */
/**
 * How long focus must rest on a tab before it opens (Core 3.4.24, Vonn's QAM video): sliding across the bar opened every tab
 * it crossed, each one mounting, fetching and decoding its body inside Steam's focus move. Only the tab focus stays on
 * opens; A still opens a tab at once.
 */
export const TAB_FOCUS_SETTLE_MS = 140;

export function PeerTabs({ tabs, current, onSelect, tabRef, selectOnFocus = false }: { tabs: PeerTab[]; current: string; onSelect: (key: string) => void; tabRef?: (key: string, element: HTMLElement | null) => void; selectOnFocus?: boolean }) {
  const settle = useRef<number | undefined>(undefined);
  const cancelSettle = () => { if (settle.current !== undefined) { window.clearTimeout(settle.current); settle.current = undefined; } };
  useEffect(() => cancelSettle, []);
  return (
    <Focusable className="amTabs" flow-children="horizontal" role="tablist">
      {tabs.map((tab) => (
        <Focusable
          key={tab.key}
          ref={tabRef ? ((element: any) => tabRef(tab.key, element as HTMLElement | null)) : undefined}
          className={`amFocus amAction${tab.key === current ? " amTabActive" : ""}`}
          noFocusRing
          role="tab"
          aria-selected={tab.key === current}
          aria-label={tab.label}
          onActivate={() => { cancelSettle(); onSelect(tab.key); }}
          onOKActionDescription={tab.label}
          onFocus={(event: any) => {
            scrollOnFocus(event);
            // 1.4.1 (AC11): Quick Access's tabs open when focus reaches them; A is not needed. Core 3.4.24: once focus rests.
            cancelSettle();
            if (selectOnFocus && tab.key !== current) settle.current = window.setTimeout(() => { settle.current = undefined; onSelect(tab.key); }, TAB_FOCUS_SETTLE_MS);
          }}
        >
          <i aria-hidden="true" style={{ display: "inline-flex", fontSize: uMin(24, 20), fontStyle: "normal" }}>{tab.icon}</i>
        </Focusable>
      ))}
    </Focusable>
  );
}

export type TextTab = { key: string; label: string };

/**
 * The full-screen pages' top tabs (1.4.0): uppercase words, no L1 / R1 glyphs beside them (L1 / R1 still cycle them).
 * One marker per tab: the open tab's short crimson line, the focused tab's grey plate with it.
 *
 * 1.6.0 (Core 3.4.26 AM9: HOME kept its focus plate while PODCASTS was the open tab, two markers on one row): focus
 * moving along the row opens the tab it rests on (Steam's behaviour; after TAB_FOCUS_SETTLE_MS, A opens at once), when
 * the open tab changes while focus is in the row focus follows it, and while focus is in the row only the focused tab
 * shows a marker. `noFocusSelect` lists tabs that open only with A (one that would leave the page).
 */
export function TextTabs({ tabs, current, onSelect, tabRef, noFocusSelect = [] }: { tabs: TextTab[]; current: string; onSelect: (key: string) => void; tabRef?: (key: string, element: HTMLElement | null) => void; noFocusSelect?: string[] }) {
  const settle = useRef<number | undefined>(undefined);
  const cancelSettle = () => { if (settle.current !== undefined) { window.clearTimeout(settle.current); settle.current = undefined; } };
  useEffect(() => cancelSettle, []);
  const rowRef = useRef<HTMLElement | null>(null);
  const tabEls = useRef<Record<string, HTMLElement | null>>({});
  // 1.6.1 (Core AS11): quiet until the first controller press in the row (see CORE_PARTS_CSS).
  useLayoutEffect(() => { rowRef.current?.setAttribute?.("data-am-quiet", ""); }, []);
  const wake = () => { rowRef.current?.removeAttribute?.("data-am-quiet"); };
  useEffect(() => {
    const row = rowRef.current;
    const target = tabEls.current[current];
    if (!row || !target || typeof document === "undefined") return;
    const active = document.activeElement;
    const inRow = (active !== null && row.contains(active)) || row.classList.contains("gpfocuswithin");
    if (inRow && !target.contains(active) && !target.classList.contains("gpfocus")) {
      try { target.focus(); } catch { /* keep focus */ }
    }
  }, [current]);
  return (
    <Focusable ref={(element: any) => { rowRef.current = element as HTMLElement | null; }} className="amTextTabs" flow-children="horizontal" role="tablist" onButtonDown={wake} onPointerDown={wake}>
      {tabs.map((tab) => (
        <Focusable
          key={tab.key}
          ref={(element: any) => { tabEls.current[tab.key] = element as HTMLElement | null; tabRef?.(tab.key, element as HTMLElement | null); }}
          className={`amFocus amTextTab${tab.key === current ? " amTabActive" : ""}`}
          noFocusRing
          role="tab"
          aria-selected={tab.key === current}
          onActivate={() => { cancelSettle(); onSelect(tab.key); }}
          onOKActionDescription={tab.label}
          onFocus={() => {
            cancelSettle();
            if (tab.key !== current && !noFocusSelect.includes(tab.key)) settle.current = window.setTimeout(() => { settle.current = undefined; onSelect(tab.key); }, TAB_FOCUS_SETTLE_MS);
          }}
          onBlur={cancelSettle}
        >
          {tab.label}
        </Focusable>
      ))}
    </Focusable>
  );
}

/** Awesome Mix's mark: a cassette, drawn as a crisp vector (Core crimson by default). */
// 1.4.1 (Vonn's TV review, AC5: the cassette drew about 280 px tall over the tabs): the size is set through CSS, never
// through the SVG width / height attributes, which do not take calc() (the board-unit sizes are calc()), so the mark fell
// back to its default size. Clamped to 18-24 px whatever size is asked.
export function CassetteIcon({ size = "1em", color = CORE.crimson, style }: { size?: string; color?: string; style?: CSSProperties }) {
  const box = `clamp(18px, ${size}, 24px)`;
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" style={{ display: "block", flex: "none", width: box, height: box, minWidth: 18, maxWidth: 24, ...style }} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2.5" y="5" width="19" height="14" rx="2.2" />
      <circle cx="8.3" cy="11" r="2" />
      <circle cx="15.7" cy="11" r="2" />
      <path d="M10.3 11h3.4" />
      <path d="M6.5 19l1.6-3.2h7.8l1.6 3.2" />
    </svg>
  );
}

/** Expand (open full screen): four corner arrows, a crisp vector. */
export function ExpandGlyph({ size = "1em" }: { size?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width={size} height={size} style={{ display: "block", flex: "none" }} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14.5 4H20v5.5" /><path d="M20 4l-6.2 6.2" />
      <path d="M9.5 20H4v-5.5" /><path d="M4 20l6.2-6.2" />
    </svg>
  );
}

/** The Like heart: an outline at rest, filled when liked. */
export function HeartGlyph({ filled }: { filled: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" style={{ display: "block", flex: "none", width: "1em", height: "1em" }} fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 20.3l-1.2-1.1C6.4 15.2 3.5 12.6 3.5 9.3 3.5 6.7 5.5 4.7 8.1 4.7c1.5 0 2.9.7 3.9 1.8 1-1.1 2.4-1.8 3.9-1.8 2.6 0 4.6 2 4.6 4.6 0 3.3-2.9 5.9-7.3 9.9L12 20.3z" />
    </svg>
  );
}

export type LikeProps = { liked: boolean; onToggle: () => void; label: string; labelLiked?: string };

/** Like (1.4.1, ytmusicapi's rate_song): a compact icon button; filled crimson when the song is liked. */
export function LikeButton({ like, size = 22, minPx = 18 }: { like: LikeProps; size?: number; minPx?: number }) {
  const label = like.liked && like.labelLiked ? like.labelLiked : like.label;
  return (
    <Focusable
      className={`amFocus amIcon amLike${like.liked ? " amLiked" : ""}`}
      noFocusRing
      role="button"
      aria-label={label}
      aria-pressed={like.liked}
      onActivate={like.onToggle}
      onOKActionDescription={label}
      onFocus={scrollOnFocus}
    >
      <span style={{ display: "inline-flex", fontSize: uMin(size, minPx) }}><HeartGlyph filled={like.liked} /></span>
    </Focusable>
  );
}

export type MiniPlayerProps = {
  cover?: string;
  title: string;
  subtitle?: string;
  playing: boolean;
  position: number;
  length: number;
  sampledAt: number;
  rate?: number;
  canPrevious: boolean;
  canNext: boolean;
  canPlay: boolean;
  onPrevious: () => void;
  onPlayPause: () => void;
  onNext: () => void;
  onExpand: () => void;
  /** The cover's press (the current album), when there is one. */
  onCover?: () => void;
  labels: { previous: string; playPause: string; next: string; expand: string; cover?: string };
  playRef?: any;
  /** The Like heart (YouTube Music songs). */
  like?: LikeProps;
};

/**
 * The persistent mini player of the full-screen pages (1.4.0): the crimson progress line along its top edge, the cover
 * (A: the album) and the names at the left, Prev / Play-Pause / Next / Expand at the right. Expand opens the Now Playing
 * page (seek, shuffle, repeat and volume live there and in Quick Access).
 */
export function MiniPlayer(props: MiniPlayerProps) {
  const total = Math.max(0, Number(props.length || 0));
  const button = (key: string, glyph: ReactNode, label: string, onActivate: () => void, enabled: boolean) => (
    <Focusable key={key} className={`amFocus amIcon${enabled ? "" : " amIconOff"}`} noFocusRing role="button" aria-label={label} aria-disabled={!enabled} onActivate={() => { if (enabled) onActivate(); }} onOKActionDescription={label}>{glyph}</Focusable>
  );
  const art = (
    <div className="amArt" style={{ position: "relative", width: "100%", height: "100%", background: "linear-gradient(135deg, #3A4A5A 0%, #101418 100%)" }}>
      <CoverImage urls={[props.cover]} glyph={<FiMusic size="40%" />} />
    </div>
  );
  return (
    <Focusable className="amMini" flow-children="horizontal">
      <div className="amMiniLine" aria-hidden="true">
        {total > 0 ? <SmoothProgressFill position={props.position} duration={total} playing={props.playing} sampledAt={props.sampledAt} rate={props.rate ?? 1} style={{ height: "100%", background: CORE.crimson }} /> : null}
      </div>
      {props.onCover ? (
        <Focusable className="amFocus amTile amMiniCover" noFocusRing role="button" aria-label={props.labels.cover} onActivate={props.onCover} onOKActionDescription={props.labels.cover}>{art}</Focusable>
      ) : <div className="amMiniCover">{art}</div>}
      <div style={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", gap: u(4) }}>
        <div className="amOneLine" style={{ fontSize: uMin(19, 15), fontWeight: 650, color: CORE.white }}>{props.title}</div>
        <div className="amOneLine" style={{ fontSize: uMin(15, 13), color: CORE.hint }}>{props.subtitle || " "}</div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: u(10), flex: "none" }}>
        {props.like ? <LikeButton like={props.like} size={24} minPx={20} /> : null}
        {button("previous", <FiSkipBack size="1em" style={{ fontSize: uMin(24, 20) }} />, props.labels.previous, props.onPrevious, props.canPrevious)}
        <Focusable ref={props.playRef} className={`amFocus amPlay${props.canPlay ? "" : " amIconOff"}`} noFocusRing role="button" aria-label={props.labels.playPause} onActivate={() => { if (props.canPlay) props.onPlayPause(); }} onOKActionDescription={props.labels.playPause} style={{ width: uMin(60, 44), height: uMin(60, 44) }}>
          <PlayGlyph playing={props.playing} size={26} minPx={20} />
        </Focusable>
        {button("next", <FiSkipForward size="1em" style={{ fontSize: uMin(24, 20) }} />, props.labels.next, props.onNext, props.canNext)}
        {button("expand", <span style={{ display: "inline-flex", fontSize: uMin(22, 19) }}><ExpandGlyph /></span>, props.labels.expand, props.onExpand, true)}
      </div>
    </Focusable>
  );
}

/** The open section's name under the icon-only tab bar, in small grey caps. */
export function PeerSectionTitle({ tabs, current, style }: { tabs: PeerTab[]; current: string; style?: CSSProperties }) {
  const tab = tabs.find((entry) => entry.key === current);
  return tab ? <div className="amSectionTitle" role="heading" aria-level={2} style={style}>{tab.label}</div> : null;
}

export type ControlRowProps = {
  playing: boolean;
  shuffleActive: boolean;
  repeatMode: string;
  canPrevious: boolean;
  canNext: boolean;
  canPlay: boolean;
  canShuffle?: boolean;
  canRepeat?: boolean;
  onShuffle: () => void;
  onPrevious: () => void;
  onPlayPause: () => void;
  onNext: () => void;
  onRepeat: () => void;
  /** Board units: play circle diameter and icon size. */
  playSize?: number;
  iconSize?: number;
  padding?: number;
  playRef?: any;
  labels?: { shuffle?: string; previous?: string; playPause?: string; next?: string; repeat?: string };
  onButtonDown?: (event: any) => void;
  /** 1.4.0: the five buttons as one centred, symmetrical group (`gap` board units apart) instead of spread edge to edge. */
  centered?: boolean;
  gap?: number;
  /** 1.4.1: the Like heart at the row's left; an equal space at its right keeps play in the middle. */
  like?: LikeProps;
  /** 1.5.0 (AJ4): D-pad Right on the rightmost button (Repeat) calls this instead of leaving the row (Up Next). */
  onRightEdge?: () => void;
  /** 1.6.0 (Core 3.4.26 AN4): D-pad Left from the leftmost button (the heart, else Shuffle), e.g. to the lyrics. */
  onLeftEdge?: () => void;
  /** 1.6.1 (Core AV4): the lyrics toggle at the row's far right, opposite the heart (Y does the same). */
  lyrics?: { shown: boolean; onToggle: () => void; label: string; labelShown: string };
};

/** Lyrics: three lines of text with a speech mark, a crisp vector (the lyrics toggle). */
export function LyricsGlyph() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="1em" height="1em" style={{ display: "block", flex: "none" }} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 6h11" /><path d="M4 11h8" /><path d="M4 16h6" />
      <path d="M15.5 12.5v5.2a2 2 0 1 1-1.6-1.96" /><path d="M15.5 12.5l4 -1.2" />
    </svg>
  );
}

function repeatOne(mode: string) {
  return mode === "Track" || mode === "One";
}

/** One control row: shuffle, previous, play/pause (crimson when focused), next, repeat. */
export function ControlRow(props: ControlRowProps) {
  const { playSize = 56, iconSize = 26, padding = 44, labels = {} } = props;
  const repeatOn = !["", "None", "Off"].includes(props.repeatMode || "Off");
  // The button that last took focus in this row (Repeat is the rightmost one).
  const focusedKey = useRef("");
  const focusOn = (key: string) => (event: any) => { focusedKey.current = key; scrollOnFocus(event); };
  const blurOff = (key: string) => () => { if (focusedKey.current === key) focusedKey.current = ""; };
  const icon = (key: string, glyph: ReactNode, onActivate: () => void, enabled: boolean, extra = "", label?: string) => (
    <Focusable
      key={key}
      className={`amFocus amIcon${extra}${enabled ? "" : " amIconOff"}`}
      noFocusRing
      role="button"
      aria-label={label}
      aria-disabled={!enabled}
      onActivate={() => { if (enabled) onActivate(); }}
      onFocus={focusOn(key)}
      onBlur={blurOff(key)}
    >
      {glyph}
    </Focusable>
  );
  // The heart and the lyrics toggle face each other; when only one of them shows, an equal hidden space stands opposite
  // so Play stays in the middle of the row.
  const twin = <span aria-hidden="true" className="amIcon" style={{ visibility: "hidden" }}><span style={{ display: "inline-flex", fontSize: uMin(iconSize, 20) }}><HeartGlyph filled={false} /></span></span>;
  const rowRef = useRef<HTMLElement | null>(null);
  const atLeftmost = () => {
    const first = rowRef.current?.querySelector(".amFocus") as HTMLElement | null;
    if (!first) return false;
    const active = typeof document !== "undefined" ? document.activeElement : null;
    return first.classList.contains("gpfocus") || (active !== null && first.contains(active));
  };
  // 1.6.1 (AV4): the lyrics toggle, when shown, is the rightmost button.
  const rightmostKey = props.lyrics ? "lyrics" : "repeat";
  const buttonDown = (event: any) => {
    props.onButtonDown?.(event);
    if (props.onRightEdge && event?.detail?.button === GamepadButton.DIR_RIGHT && focusedKey.current === rightmostKey) {
      event?.preventDefault?.();
      event?.stopPropagation?.();
      props.onRightEdge();
    }
    if (props.onLeftEdge && event?.detail?.button === GamepadButton.DIR_LEFT && atLeftmost()) {
      event?.preventDefault?.();
      event?.stopPropagation?.();
      props.onLeftEdge();
    }
  };
  return (
    <Focusable
      flow-children="horizontal"
      ref={(element: any) => { rowRef.current = element as HTMLElement | null; }}
      onButtonDown={props.onRightEdge || props.onLeftEdge ? buttonDown : props.onButtonDown}
      style={{ display: "flex", alignItems: "center", justifyContent: props.centered ? "center" : "space-between", gap: props.centered ? u(props.gap ?? 28) : undefined, width: "100%", boxSizing: "border-box", padding: `0 ${u(padding)}`, minHeight: uMin(playSize + 8, 52) }}
    >
      {props.like ? <LikeButton like={props.like} size={iconSize} minPx={20} /> : props.lyrics ? twin : null}
      {icon("shuffle", <FiShuffle size="1em" style={{ fontSize: uMin(iconSize, 20) }} />, props.onShuffle, props.canShuffle !== false, props.shuffleActive ? " amIconOn" : " amIconDim", labels.shuffle)}
      {icon("previous", <FiSkipBack size="1em" style={{ fontSize: uMin(iconSize + 4, 22) }} />, props.onPrevious, props.canPrevious, "", labels.previous)}
      <Focusable
        ref={props.playRef}
        className={`amFocus amPlay${props.canPlay ? "" : " amIconOff"}`}
        noFocusRing
        role="button"
        aria-label={labels.playPause}
        onActivate={() => { if (props.canPlay) props.onPlayPause(); }}
        onFocus={focusOn("play")}
        onBlur={blurOff("play")}
        style={{ width: uMin(playSize, 44), height: uMin(playSize, 44) }}
      >
        <PlayGlyph playing={props.playing} size={playSize * 0.42} minPx={20} />
      </Focusable>
      {icon("next", <FiSkipForward size="1em" style={{ fontSize: uMin(iconSize + 4, 22) }} />, props.onNext, props.canNext, "", labels.next)}
      {icon("repeat", (
        <span style={{ position: "relative", display: "inline-flex" }}>
          <FiRepeat size="1em" style={{ fontSize: uMin(iconSize, 20) }} />
          {repeatOne(props.repeatMode) ? <b style={{ position: "absolute", right: `${u(-7)}`, bottom: `${u(-7)}`, fontSize: uMin(11, 10), lineHeight: 1 }}>1</b> : null}
        </span>
      ), props.onRepeat, props.canRepeat !== false, repeatOn ? " amIconOn" : " amIconDim", labels.repeat)}
      {props.lyrics
        ? icon("lyrics", <span style={{ display: "inline-flex", fontSize: uMin(iconSize, 20) }}><LyricsGlyph /></span>, props.lyrics.onToggle, true, props.lyrics.shown ? " amIconOn npLyricsToggle" : " amIconDim npLyricsToggle", props.lyrics.shown ? props.lyrics.labelShown : props.lyrics.label)
        : props.like ? twin : null}
    </Focusable>
  );
}

/**
 * The Music volume slider (Core's: crimson fill, platinum knob). Focusable: left / right step it (the row takes those two
 * presses only; up and down leave it). `focusable={false}` draws it for display.
 */
export function SlimVolume({ value, enabled = true, label, onStep, onSet, focusable = true, wrapperRef }: {
  value: number;
  enabled?: boolean;
  label: string;
  onStep?: (direction: number) => void;
  onSet?: (value: number) => void;
  focusable?: boolean;
  wrapperRef?: any;
}) {
  const percent = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  const nudge = (event: any) => {
    const direction = seekDirection(event);
    if (!direction || !onStep) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    onStep(direction);
  };
  const jump = (event: any) => {
    if (!onSet) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    onSet(Math.round(Math.max(0, Math.min(1, (Number(event.clientX) - rect.left) / rect.width)) * 100));
  };
  const inner = (
    <>
      {/* The speaker alone: no "Music volume" words (Core 3.4.15, Vonn); the name stays the slider's aria-label. */}
      <FiVolume2 aria-hidden="true" size="1em" style={{ fontSize: uMin(20, 18), flex: "none" }} />
      <div className="amVolumeTrack" onPointerDown={jump}>
        <div className="amVolumeFill" style={{ width: `${percent}%` }} />
        <span className="amVolumeKnob" style={{ left: `${percent}%` }} />
      </div>
      <span style={{ fontSize: uMin(13, 12), width: uMin(40, 38), textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{percent}%</span>
    </>
  );
  if (!focusable) return <div className="amVolume" role="img" aria-label={`${label} ${percent}%`} style={{ opacity: enabled ? 1 : .46 }}>{inner}</div>;
  return (
    <Focusable
      ref={wrapperRef}
      className="amFocus amVolume"
      focusClassName="amVolumeFocused"
      noFocusRing
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      onActivate={() => undefined}
      onButtonDown={nudge}
      onKeyDown={nudge}
      onFocus={scrollOnFocus}
      style={{ opacity: enabled ? 1 : .46 }}
    >
      {inner}
    </Focusable>
  );
}

export type HeroProps = {
  cover?: string;
  label: string;
  title: string;
  subtitle?: string;
  playing: boolean;
  /** CSS width of the square cover (it keeps 1:1). */
  artWidth: string;
  titleSize?: number;
  padding?: number;
  minHeight?: string;
  onCover?: () => void;
  coverActionLabel?: string;
  onCoverSecondary?: () => void;
  coverSecondaryLabel?: string;
  progress: { position: number; length: number; playing: boolean; sampledAt: number; rate?: number; onSeek?: (direction: number) => void; onSeekTo?: (ratio: number) => void; label?: string };
  controls: ControlRowProps;
  volume: { value: number; enabled?: boolean; label: string; onStep?: (direction: number) => void; onSet?: (value: number) => void; wrapperRef?: any };
  children?: ReactNode;
  /** The card's element and its button handler. */
  heroRef?: any;
  onButtonDown?: (event: any) => void;
  /** 1.4.0 Quick Access: "compact" puts a cover thumb beside the label and names (`artWidth` is then the thumb's). */
  layout?: "stacked" | "compact";
  /** 1.4.1: the Like heart (compact: beside the names; stacked: in the control row). */
  like?: LikeProps;
};

/**
 * Now Playing, the hero: one gunmetal card (10 px corners) with the cover (10 px), the crimson
 * equalizer beside the "Now playing" label, title and artist, the scrubber, Prev / Play-Pause /
 * Next (shuffle and repeat quieter at the ends) and the Music volume slider right under it.
 * Quick Access and the full-screen page draw the same card.
 */
export function NowPlayingHero(props: HeroProps) {
  const { titleSize = 22, padding = 20 } = props;
  const artInner = (
    <div className="amArt" style={{ position: "relative", width: "100%", aspectRatio: "1 / 1", background: "linear-gradient(135deg, #3A4A5A 0%, #101418 100%)", display: "flex", alignItems: "center", justifyContent: "center", color: "rgba(214,220,228,.4)" }}>
      <CoverImage urls={[props.cover]} glyph={<FiMusic size="34%" />} />
    </div>
  );
  const art = props.onCover ? (
    <Focusable
      className="amFocus amTile amHeroCover"
      noFocusRing
      role="button"
      aria-label={props.coverActionLabel}
      onActivate={props.onCover}
      onOKActionDescription={props.coverActionLabel}
      onSecondaryButton={props.onCoverSecondary}
      onSecondaryActionDescription={props.onCoverSecondary ? props.coverSecondaryLabel : undefined}
      onFocus={scrollOnFocus}
      style={{ padding: 0, width: props.artWidth, borderRadius: `${CORE_RADII.art}px` }}
    >
      {artInner}
    </Focusable>
  ) : <div style={{ width: props.artWidth }}>{artInner}</div>;
  const label = (
    <div style={{ display: "inline-flex", alignItems: "center", gap: u(8), fontSize: uMin(13, 12), fontWeight: 600, letterSpacing: ".12em", textTransform: "uppercase", color: CORE.crimsonText }}>
      <Equalizer playing={props.playing} />
      <span>{props.label}</span>
    </div>
  );
  const transport = (
    <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: u(6) }}>
      <ThinProgress {...props.progress} />
      <ControlRow {...props.controls} />
      <SlimVolume {...props.volume} />
    </div>
  );
  if (props.layout === "compact") {
    // The compact hero (Option B Quick Access): the thumb at the left, "Now playing", the title and the artist beside it,
    // then the scrubber, the five transport buttons and the speaker slider.
    return (
      <Focusable ref={props.heroRef} className="amHero amHeroCompact" flow-children="vertical" onButtonDown={props.onButtonDown} style={{ padding: u(padding), gap: u(12), minHeight: props.minHeight }}>
        <Focusable flow-children="horizontal" style={{ display: "flex", alignItems: "center", gap: u(18), minWidth: 0 }}>
          <div style={{ flex: "none" }}>{art}</div>
          <div style={{ minWidth: 0, flex: 1 }}>
            {label}
            <div className="amTwoLines" style={{ marginTop: u(6), fontSize: uMin(titleSize, 15), fontWeight: 650, lineHeight: 1.22, color: CORE.white }}>{props.title}</div>
            <div className="amOneLine" style={{ marginTop: u(4), fontSize: uMin(titleSize * 0.72, 13), color: CORE.hint }}>{props.subtitle || "\u00a0"}</div>
          </div>
          {props.like ? <div style={{ flex: "none" }}><LikeButton like={props.like} size={24} minPx={20} /></div> : null}
        </Focusable>
        {transport}
        {props.children}
      </Focusable>
    );
  }
  return (
    <Focusable ref={props.heroRef} className="amHero" flow-children="vertical" onButtonDown={props.onButtonDown} style={{ padding: u(padding), gap: u(14), minHeight: props.minHeight }}>
      <div style={{ display: "flex", justifyContent: "center" }}>{art}</div>
      <div style={{ minWidth: 0, textAlign: "center" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: u(8), fontSize: uMin(13, 12), fontWeight: 600, letterSpacing: ".12em", textTransform: "uppercase", color: CORE.crimsonText }}>
          <Equalizer playing={props.playing} />
          <span>{props.label}</span>
        </div>
        <div className="amTwoLines" style={{ marginTop: u(8), fontSize: uMin(titleSize, 17), fontWeight: 650, lineHeight: 1.22, color: CORE.white }}>{props.title}</div>
        <div className="amOneLine" style={{ marginTop: u(4), fontSize: uMin(titleSize * 0.7, 14), color: CORE.hint }}>{props.subtitle || "\u00a0"}</div>
      </div>
      <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: u(6) }}>
        <ThinProgress {...props.progress} />
        <ControlRow {...props.controls} like={props.controls.like ?? props.like} />
        <SlimVolume {...props.volume} />
      </div>
      {props.children}
    </Focusable>
  );
}

/** The sign-in message: plain words and one button that starts the sign-in. */
export function SignInNotice({ state, expiredText, signedOutText, buttonText, onSignIn, busyText, busy }: {
  state: AuthState;
  expiredText: string;
  signedOutText: string;
  buttonText: string;
  onSignIn: () => void;
  busy?: boolean;
  busyText?: string;
}) {
  if (state !== "expired" && state !== "signed_out") return null;
  return (
    <div className="amSignIn" role="status" style={{ width: "100%", boxSizing: "border-box", background: CORE.gunmetal, boxShadow: `inset ${u(4)} 0 0 ${CORE.crimson}`, padding: `${u(16)} ${u(18)} ${u(16)} ${u(22)}`, display: "flex", flexDirection: "column", gap: u(12) }}>
      <div style={{ fontSize: uMin(16, 14), lineHeight: 1.35, color: CORE.steel }}>{state === "expired" ? expiredText : signedOutText}</div>
      {busy && busyText ? <div style={{ fontSize: uMin(14, 13), color: CORE.hint }}>{busyText}</div> : null}
      <Focusable className="amFocus amWide" noFocusRing role="button" onActivate={onSignIn} onFocus={scrollOnFocus}>{buttonText}</Focusable>
    </div>
  );
}
