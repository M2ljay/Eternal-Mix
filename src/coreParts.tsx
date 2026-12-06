// Core-styled building blocks shared by the Quick Access panel and the full-screen pages
// (the approved Core boards): rows, the action row, the compact now-playing block,
// the thin progress bar, the single control row, the slim volume row and the sign-in
// message. Sizes follow the approved boards in "board units": `u(n)` is n units, and each
// page sets --amu (px per unit) on its root (the QAM from its measured width, the full
// screen from the viewport), so the proportions match the drawings at any size.
// Core's look (Mark IV): gunmetal surfaces, Core crimson accents, the "middle ground" corners
// (cards 10 px, rows and buttons 9 px, art 10 px); focus is Core's one standard (coreFocus.ts): rows the grey fill
// with the crimson bar at the left, tabs and buttons the grey fill with the crimson line underneath, art the
// crimson ring. Never a lift, a glow or an outline.
import { Focusable, GamepadButton } from "@decky/ui";
import { useLayoutEffect } from "react";
import type { CSSProperties, ReactNode } from "react";
import { FiChevronRight, FiMusic, FiRepeat, FiShuffle, FiSkipBack, FiSkipForward, FiVolume2 } from "react-icons/fi";
import { CORE, CORE_RADII } from "./corePalette";
import { focusCssText, focusEdgeLayers } from "./coreFocus";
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
const FOCUS = ":is(:focus,.gpfocus)";
const ROW_FOCUS = focusCssText("row", { important: true });
const UNDER_FOCUS = focusCssText("under", { important: true });
// A crimson button keeps its crimson fill on focus and takes a white line (Core's primary button).
const PRIMARY_FOCUS = focusCssText("under", { fill: CORE.crimson, bar: CORE.white, important: true });
const TILE_FOCUS = focusCssText("tile", { important: true });
// A selected choice at rest: its raised fill with the crimson bar (the row form's bar, not its focus fill).
const SELECTED = Object.entries({ "background-color": CORE.gunmetalRaised, ...focusEdgeLayers() }).map(([key, value]) => `${key}:${value}`).join(";");

/**
 * n board units, never below `minPx` CSS px. Quick Access is narrow (its board unit is about half a pixel), so
 * every text size there takes the floor: body text 13-15 px, labels and times at least 12 px (Core's type scale).
 */
export function uMin(n: number, minPx: number): string {
  return `max(${minPx}px, ${u(n)})`;
}

export const CORE_PARTS_CSS = [
  ".amFocus{outline:none;position:relative;cursor:pointer;transition:background-color 120ms ease,color 120ms ease}",
  // Rows: gunmetal, 9 px corners; focus is Core's row form (grey fill, the crimson bar inside the left edge).
  `.amRow{display:flex;align-items:center;gap:${u(14)};width:100%;box-sizing:border-box;min-height:${uMin(56, 44)};padding:0 ${uMin(20, 16)};border-radius:${R.control}px;background:${CORE.gunmetal};color:${CORE.steel};font-size:${uMin(17, 14)};line-height:1.2}`,
  `.amRow${FOCUS},.amRow:focus-within{${ROW_FOCUS}}`,
  // Buttons (Back, the library's section choices): raised gunmetal. A selected choice (amSelected) shows the bar on
  // its raised fill; its text is white, the others' grey.
  `.amButton{background:${CORE.gunmetalRaised}}`,
  `.amRow.amSelected:not(:focus):not(.gpfocus){${SELECTED};color:${CORE.white}}`,
  `.amRow.amChoice:not(.amSelected){color:${CORE.hint}}`,
  `.amRowRight{margin-left:auto;display:inline-flex;align-items:center;gap:${u(6)};font-size:${uMin(14, 12)};color:${CORE.hint};white-space:nowrap}`,
  `.amLabel{font-size:${uMin(13, 12)};font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:${CORE.hint}}`,
  // The peer tab bar: one gunmetal strip (10 px corners) of equal tabs (9 px corners), icon over a short name. The
  // current tab sits on raised gunmetal with a short crimson pill under its name; a focused tab takes the line form
  // (grey fill, the crimson line along its bottom).
  `.amTabs{display:flex;gap:${u(4)};width:100%;box-sizing:border-box;padding:${uMin(5, 4)};border-radius:${R.card}px;background:${CORE.gunmetal}}`,
  `.amAction{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${uMin(6, 4)};padding:${uMin(11, 8)} 0 ${uMin(12, 11)};border-radius:${R.control}px;color:${CORE.hint}}`,
  `.amAction span{font-size:${uMin(13, 12)};line-height:1.15;color:inherit;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}`,
  `.amAction.amTabActive{background:${CORE.gunmetalRaised};color:${CORE.white}}`,
  `.amAction${FOCUS}{${UNDER_FOCUS}}`,
  `.amAction::after{content:"";position:absolute;left:32%;right:32%;bottom:4px;height:3px;border-radius:2px;background:transparent}`,
  `.amAction.amTabActive:not(:focus):not(.gpfocus)::after{background:${CORE.crimson}}`,
  // The control row: platinum icons on 9 px plates (the line form on focus) and the crimson play button (9 px corners,
  // the control radius; a white line on focus).
  `.amIcon{display:inline-flex;align-items:center;justify-content:center;color:${CORE.steel};padding:${uMin(8, 8)};border-radius:${R.control}px}`,
  `.amIcon${FOCUS}{${UNDER_FOCUS}}`,
  `.amIconDim{color:${CORE.steel}}`,
  `.amIconOn{color:${CORE.crimsonText}}`,
  `.amIconOff{opacity:.55}`,
  `.amPlay{border-radius:${R.control}px;background:${CORE.crimson};color:${CORE.white};display:inline-flex;align-items:center;justify-content:center;flex:none;box-shadow:none}`,
  `.amPlay${FOCUS}{${PRIMARY_FOCUS}}`,
  // Art that takes focus (the hero cover, a now-playing cover): Core's ring, following the art's corners.
  `.amTile{border-radius:${R.art}px}`,
  `.amTile${FOCUS}{${TILE_FOCUS}}`,
  // Wide buttons (Sign in).
  `.amWide{display:flex;align-items:center;justify-content:center;gap:${u(12)};border-radius:${R.control}px;background:${CORE.gunmetalRaised};color:${CORE.steel};font-size:${uMin(17, 15)};min-height:${uMin(52, 44)};padding:0 ${uMin(18, 16)};box-sizing:border-box}`,
  `.amWide${FOCUS}{${UNDER_FOCUS}}`,
  // The hero card: gunmetal, 10 px corners; art 10 px.
  `.amHero{position:relative;box-sizing:border-box;width:100%;border-radius:${R.card}px;background:${CORE.gunmetal};display:flex;flex-direction:column}`,
  `.amArt{border-radius:${R.art}px;overflow:hidden}`,
  // Three crimson bars beside "Now playing"; they move only while music plays.
  "@keyframes amEq{0%,100%{transform:scaleY(.35)}50%{transform:scaleY(1)}}",
  `.amEq{display:inline-flex;align-items:flex-end;gap:2px;height:.9em}`,
  `.amEq i{display:block;width:3px;height:100%;border-radius:1.5px;background:${CORE.crimson};transform-origin:bottom;transform:scaleY(.35)}`,
  ".amEqOn i{animation:amEq 900ms ease-in-out infinite}",
  ".amEqOn i:nth-child(2){animation-duration:700ms;animation-delay:-200ms}",
  ".amEqOn i:nth-child(3){animation-duration:1100ms;animation-delay:-450ms}",
  // The scrubber and Music volume are Core's slider: a crimson fill up to the value on a raised track, a platinum
  // knob. Focused, the row takes Core's row form (grey fill, the crimson bar at its left).
  `.amScrub{position:relative;border-radius:${R.control}px;padding:${uMin(8, 6)} 16px}`,
  `.amScrub${FOCUS},.amScrubFocused{${ROW_FOCUS}}`,
  `.amScrubTrack{position:relative;height:6px;border-radius:999px;background:${CORE.gunmetalRaised}}`,
  `.amScrubKnob{position:absolute;top:50%;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;background:${CORE.steel};opacity:0;transition:opacity 120ms ease}`,
  `.amScrub:focus .amScrubKnob,.amScrub.gpfocus .amScrubKnob,.amScrubFocused .amScrubKnob{opacity:1}`,
  `.amVolume{display:flex;align-items:center;gap:${uMin(12, 10)};color:${CORE.hint};min-height:${uMin(40, 40)};padding:0 16px;border-radius:${R.control}px}`,
  `.amVolume${FOCUS},.amVolumeFocused{${ROW_FOCUS}}`,
  `.amVolumeTrack{flex:1;height:6px;border-radius:999px;background:${CORE.gunmetalRaised};position:relative}`,
  `.amVolumeKnob{position:absolute;top:50%;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:${CORE.steel}}`,
  // Clamp to two lines, no ellipsis for ordinary names.
  ".amTwoLines{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}",
  ".amOneLine{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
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

/** Solid play / pause glyphs for the crimson circle. */
export function PlayGlyph({ playing, size, minPx = 0 }: { playing: boolean; size: number; minPx?: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="1em" height="1em" style={{ fontSize: minPx ? uMin(size, minPx) : u(size), display: "block" }} fill="currentColor">
      {playing ? <><rect x="6" y="4.5" width="4" height="15" rx="0.6" /><rect x="14" y="4.5" width="4" height="15" rx="0.6" /></> : <path d="M8 4.8v14.4a.8.8 0 0 0 1.2.7l11.2-7.2a.8.8 0 0 0 0-1.4L9.2 4.1A.8.8 0 0 0 8 4.8z" />}
    </svg>
  );
}

function Art({ url, size, placeholder = true }: { url?: string; size: string; placeholder?: boolean }) {
  return (
    <div className="amArt" style={{ width: size, height: size, flex: "none", overflow: "hidden", background: `linear-gradient(135deg, #3A4A5A 0%, #101418 100%)`, display: "flex", alignItems: "center", justifyContent: "center", color: "rgba(214,220,228,.4)" }}>
      {url ? <img src={url} alt="" referrerPolicy="no-referrer" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
        : placeholder ? <FiMusic size="38%" /> : null}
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
 * The peer tab bar: equal tabs in one gunmetal strip. Every tab switches the view in place
 * (Settings too: no Back-only subpage). The current tab carries the crimson pill.
 */
export function PeerTabs({ tabs, current, onSelect, tabRef }: { tabs: PeerTab[]; current: string; onSelect: (key: string) => void; tabRef?: (key: string, element: HTMLElement | null) => void }) {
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
          onActivate={() => onSelect(tab.key)}
          onFocus={scrollOnFocus}
        >
          <i style={{ display: "inline-flex", fontSize: uMin(22, 18), fontStyle: "normal" }}>{tab.icon}</i>
          <span>{tab.label}</span>
        </Focusable>
      ))}
    </Focusable>
  );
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
};

function repeatOne(mode: string) {
  return mode === "Track" || mode === "One";
}

/** One control row: shuffle, previous, play/pause in a crimson circle, next, repeat. */
export function ControlRow(props: ControlRowProps) {
  const { playSize = 56, iconSize = 26, padding = 44, labels = {} } = props;
  const repeatOn = !["", "None", "Off"].includes(props.repeatMode || "Off");
  const icon = (key: string, glyph: ReactNode, onActivate: () => void, enabled: boolean, extra = "", label?: string) => (
    <Focusable
      key={key}
      className={`amFocus amIcon${extra}${enabled ? "" : " amIconOff"}`}
      noFocusRing
      role="button"
      aria-label={label}
      aria-disabled={!enabled}
      onActivate={() => { if (enabled) onActivate(); }}
      onFocus={scrollOnFocus}
    >
      {glyph}
    </Focusable>
  );
  return (
    <Focusable
      flow-children="horizontal"
      onButtonDown={props.onButtonDown}
      style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", boxSizing: "border-box", padding: `0 ${u(padding)}`, minHeight: uMin(playSize + 8, 52) }}
    >
      {icon("shuffle", <FiShuffle size="1em" style={{ fontSize: uMin(iconSize, 20) }} />, props.onShuffle, props.canShuffle !== false, props.shuffleActive ? " amIconOn" : " amIconDim", labels.shuffle)}
      {icon("previous", <FiSkipBack size="1em" style={{ fontSize: uMin(iconSize + 4, 22) }} />, props.onPrevious, props.canPrevious, "", labels.previous)}
      <Focusable
        ref={props.playRef}
        className={`amFocus amPlay${props.canPlay ? "" : " amIconOff"}`}
        noFocusRing
        role="button"
        aria-label={labels.playPause}
        onActivate={() => { if (props.canPlay) props.onPlayPause(); }}
        onFocus={scrollOnFocus}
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
    </Focusable>
  );
}

/**
 * The Music volume slider (Core's: crimson fill, platinum knob). Focusable: left / right step it (the row takes those two
 * presses only; up and down leave it). `focusable={false}` draws it for display.
 */
export function SlimVolume({ value, enabled = true, label, onStep, onSet, focusable = true, wrapperRef, showLabel = false }: {
  value: number;
  enabled?: boolean;
  label: string;
  onStep?: (direction: number) => void;
  onSet?: (value: number) => void;
  focusable?: boolean;
  wrapperRef?: any;
  /** Write the label ("Music volume") beside the icon. */
  showLabel?: boolean;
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
      <FiVolume2 size="1em" style={{ fontSize: uMin(20, 18), flex: "none" }} />
      {showLabel ? <span style={{ fontSize: uMin(14, 13), whiteSpace: "nowrap", flex: "none" }}>{label}</span> : null}
      <div className="amVolumeTrack" onPointerDown={jump}>
        <div style={{ width: `${percent}%`, height: "100%", borderRadius: "999px", background: CORE.crimson }} />
        <span className="amVolumeKnob" style={{ left: `${percent}%` }} />
      </div>
      <span style={{ fontSize: uMin(13, 12), width: uMin(40, 38), textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{percent}%</span>
    </>
  );
  if (!focusable) return <div className="amVolume" style={{ opacity: enabled ? 1 : .46 }}>{inner}</div>;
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
      {props.cover ? <img src={props.cover} alt="" referrerPolicy="no-referrer" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", display: "block" }} /> : <FiMusic size="34%" />}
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
  return (
    <Focusable className="amHero" flow-children="vertical" style={{ padding: u(padding), gap: u(14), minHeight: props.minHeight }}>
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
        <ControlRow {...props.controls} />
        <SlimVolume showLabel {...props.volume} />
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
