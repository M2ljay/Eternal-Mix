// Core-styled building blocks shared by the Quick Access panel and the full-screen pages
// (the approved Core boards): rows, the action row, the Resume row, the compact now-playing block,
// the thin progress bar, the single control row, the slim volume row and the sign-in
// message. Sizes follow the approved boards in "board units": `u(n)` is n units, and each
// page sets --amu (px per unit) on its root (the QAM from its measured width, the full
// screen from the viewport), so the proportions match the drawings at any size.
// Core's look: gunmetal surfaces, crimson accents, square corners; focus is a lift with a
// crimson bar, never an outline ring.
import { Focusable, GamepadButton } from "@decky/ui";
import { useLayoutEffect } from "react";
import type { CSSProperties, ReactNode } from "react";
import { FiChevronRight, FiMusic, FiRepeat, FiShuffle, FiSkipBack, FiSkipForward, FiVolume2 } from "react-icons/fi";
import { CORE } from "./corePalette";
import { formatClock, type AuthState, type LastPlayed } from "./qamModel";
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

const lift = "transform:translateY(-3px);box-shadow:0 8px 18px rgba(0,0,0,.6);filter:brightness(1.12)";

export const CORE_PARTS_CSS = [
  ".amFocus{outline:none;position:relative;cursor:pointer;transition:transform 120ms ease,box-shadow 120ms ease,background 120ms ease,filter 120ms ease,color 120ms ease}",
  // Rows: gunmetal; focus lifts to raised gunmetal with a crimson bar on the left.
  `.amRow{display:flex;align-items:center;gap:${u(14)};width:100%;box-sizing:border-box;min-height:${u(54)};padding:0 ${u(18)};background:${CORE.gunmetal};color:${CORE.steel};font-size:${u(17)};line-height:1.2}`,
  `.amRow:focus,.amRow.gpfocus,.amRow:focus-within{background:${CORE.gunmetalRaised};color:${CORE.white};${lift}}`,
  `.amRow::before{content:"";position:absolute;left:0;top:0;bottom:0;width:${u(4)};background:transparent}`,
  `.amRow:focus::before,.amRow.gpfocus::before{background:${CORE.crimson}}`,
  // Buttons (Back, the library's section choices): raised gunmetal; focused, the lift and the
  // bar. A selected choice (amSelected) shows the bar on its raised fill without the lift; its
  // text is white, the others' grey.
  `.amButton{background:${CORE.gunmetalRaised}}`,
  `.amButton:focus,.amButton.gpfocus,.amButton:focus-within,.amRow.amSelected{background:${CORE.gunmetalRaised};color:${CORE.white}}`,
  `.amRow.amSelected::before{background:${CORE.crimson}}`,
  `.amRow.amChoice:not(.amSelected){color:${CORE.hint}}`,
  `.amRow.amChoice:not(.amSelected):focus,.amRow.amChoice:not(.amSelected).gpfocus{color:${CORE.white}}`,
  `.amRowRight{margin-left:auto;display:inline-flex;align-items:center;gap:${u(6)};font-size:${u(14)};color:${CORE.hint};white-space:nowrap}`,
  `.amLabel{font-size:${u(13)};font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:${CORE.hint}}`,
  // Action row: plain icons with a short label; focus lifts the cell and draws the bar under it.
  `.amAction{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;gap:${u(8)};padding:${u(12)} 0 ${u(10)};color:${CORE.steel}}`,
  `.amAction span{font-size:${u(13)};line-height:1.2;color:${CORE.hint};text-align:center}`,
  `.amAction:focus,.amAction.gpfocus{background:${CORE.gunmetal};color:${CORE.white};${lift}}`,
  `.amAction:focus span,.amAction.gpfocus span{color:${CORE.steel}}`,
  `.amAction::after,.amIcon::after,.amWide::after{content:"";position:absolute;left:20%;right:20%;bottom:0;height:${u(3)};background:transparent}`,
  `.amAction:focus::after,.amAction.gpfocus::after,.amWide:focus::after,.amWide.gpfocus::after{background:${CORE.crimson}}`,
  // Control row icons and the crimson play circle.
  `.amIcon{display:inline-flex;align-items:center;justify-content:center;color:${CORE.steel};padding:${u(8)}}`,
  `.amIcon:focus,.amIcon.gpfocus{color:${CORE.white};background:${CORE.gunmetalRaised};${lift}}`,
  `.amIcon:focus::after,.amIcon.gpfocus::after{background:${CORE.crimson}}`,
  `.amIconDim{color:${CORE.hint}}`,
  `.amIconOn{color:${CORE.crimsonText}}`,
  `.amIconOff{opacity:.42}`,
  `.amPlay{border-radius:50%;background:${CORE.crimson};color:${CORE.white};display:inline-flex;align-items:center;justify-content:center;flex:none}`,
  `.amPlay:focus,.amPlay.gpfocus{background:${CORE.crimson};${lift}}`,
  `.amPlay::after{content:"";position:absolute;left:50%;bottom:${u(-12)};width:${u(30)};margin-left:${u(-15)};height:${u(4)};background:transparent}`,
  `.amPlay:focus::after,.amPlay.gpfocus::after{background:${CORE.crimson}}`,
  // Wide buttons (Fullscreen, Sign in).
  `.amWide{display:flex;align-items:center;justify-content:center;gap:${u(12)};background:${CORE.gunmetalRaised};color:${CORE.steel};font-size:${u(17)};min-height:${u(52)};padding:0 ${u(18)};box-sizing:border-box}`,
  `.amWide:focus,.amWide.gpfocus{color:${CORE.white};${lift}}`,
  // Slim volume.
  `.amVolume{display:flex;align-items:center;gap:${u(14)};color:${CORE.hint};height:${u(34)};padding:0 ${u(4)}}`,
  `.amVolume:focus,.amVolume.gpfocus,.amVolumeFocused{background:${CORE.gunmetal};${lift}}`,
  `.amVolume:focus .amVolumeKnob,.amVolume.gpfocus .amVolumeKnob,.amVolumeFocused .amVolumeKnob{background:${CORE.white};box-shadow:0 0 0 ${u(3)} ${CORE.crimson}}`,
  `.amVolumeTrack{flex:1;height:${u(3)};background:${CORE.gunmetal};position:relative}`,
  `.amVolumeKnob{position:absolute;top:50%;width:${u(13)};height:${u(13)};margin:${u(-6.5)} 0 0 ${u(-6.5)};border-radius:50%;background:${CORE.steel}}`,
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
      {icon ? <span style={{ display: "inline-flex", color: CORE.hint, fontSize: u(20) }}>{icon}</span> : null}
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
          <i style={{ display: "inline-flex", fontSize: u(26), fontStyle: "normal" }}>{item.icon}</i>
          <span>{item.label}</span>
        </Focusable>
      ))}
    </Focusable>
  );
}

/** Solid play / pause glyphs for the crimson circle. */
export function PlayGlyph({ playing, size }: { playing: boolean; size: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="1em" height="1em" style={{ fontSize: u(size), display: "block" }} fill="currentColor">
      {playing ? <><rect x="6" y="4.5" width="4" height="15" rx="0.6" /><rect x="14" y="4.5" width="4" height="15" rx="0.6" /></> : <path d="M8 4.8v14.4a.8.8 0 0 0 1.2.7l11.2-7.2a.8.8 0 0 0 0-1.4L9.2 4.1A.8.8 0 0 0 8 4.8z" />}
    </svg>
  );
}

function Art({ url, size, placeholder = true }: { url?: string; size: string; placeholder?: boolean }) {
  return (
    <div style={{ width: size, height: size, flex: "none", overflow: "hidden", background: `linear-gradient(135deg, #3A4A5A 0%, #101418 100%)`, display: "flex", alignItems: "center", justifyContent: "center", color: "rgba(201,209,217,.4)" }}>
      {url ? <img src={url} alt="" referrerPolicy="no-referrer" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
        : placeholder ? <FiMusic size="38%" /> : null}
    </div>
  );
}

/**
 * Nothing playing: one compact "Resume · <song> — <artist>" row with a small crimson play
 * button (the last song played on this source). Without one, a quiet line and no button.
 */
export function ResumeRow({ record, resumeLabel, emptyText, onResume }: {
  record: LastPlayed | null;
  resumeLabel: string;
  emptyText: string;
  onResume: () => void;
}) {
  const body = (
    <>
      <Art url={record?.image} size={u(44)} />
      <div className="amOneLine" style={{ minWidth: 0, flex: 1, fontSize: u(17), color: CORE.steel }}>
        {record ? <><span style={{ color: CORE.hint }}>{resumeLabel} · </span>{record.name}{record.artist ? <span style={{ color: CORE.hint }}> — {record.artist}</span> : null}</>
          : <span style={{ color: CORE.hint }}>{emptyText}</span>}
      </div>
      {record ? <span className="amPlay" style={{ width: u(40), height: u(40) }}><PlayGlyph playing={false} size={18} /></span> : null}
    </>
  );
  const style: CSSProperties = { display: "flex", alignItems: "center", gap: u(14), height: u(64), padding: `0 ${u(12)} 0 ${u(10)}`, background: CORE.gunmetal, boxSizing: "border-box", width: "100%" };
  if (!record) return <div style={style}>{body}</div>;
  return (
    <Focusable className="amFocus amRow" noFocusRing role="button" onActivate={onResume} onFocus={scrollOnFocus} style={{ ...style, padding: `0 ${u(12)} 0 ${u(10)}` }}>
      {body}
    </Focusable>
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
      {onCover ? <Focusable className="amFocus amIcon" noFocusRing role="button" onActivate={onCover} style={{ padding: 0 }}>{art}</Focusable> : art}
      <div style={{ minWidth: 0, flex: 1, paddingTop: u(14) }}>
        <div style={{ fontSize: u(13), fontWeight: 600, letterSpacing: ".14em", textTransform: "uppercase", color: CORE.crimsonText }}>{label}</div>
        <div className="amTwoLines" style={{ marginTop: u(8), fontSize: u(titleSize), fontWeight: 600, lineHeight: 1.25, color: CORE.steel }}>{title}</div>
        <div className="amOneLine" style={{ marginTop: u(4), fontSize: u(titleSize * 0.77), color: CORE.hint }}>{[artist, album].filter((part) => part && part.trim()).join(" · ")}</div>
      </div>
    </div>
  );
}

/** Thin progress bar (crimson fill) with small times under it; display only. */
export function ThinProgress({ position, length, playing, sampledAt, rate = 1, middle }: {
  position: number;
  length: number;
  playing: boolean;
  sampledAt: number;
  rate?: number;
  middle?: ReactNode;
}) {
  const total = Math.max(0, Number(length || 0));
  return (
    <div style={{ width: "100%" }}>
      <div style={{ height: u(4), background: CORE.gunmetal, overflow: "hidden" }}>
        {total > 0 ? <SmoothProgressFill position={position} duration={total} playing={playing} sampledAt={sampledAt} rate={rate} style={{ height: "100%", background: CORE.crimson }} /> : null}
      </div>
      <div style={{ display: "flex", alignItems: "center", marginTop: u(8), fontSize: u(13), color: CORE.hint, fontVariantNumeric: "tabular-nums" }}>
        {total > 0 ? <SmoothProgressTime position={position} duration={total} playing={playing} sampledAt={sampledAt} rate={rate} format={formatClock} /> : <span>0:00</span>}
        <span style={{ margin: "0 auto" }}>{middle}</span>
        <span>{total > 0 ? formatClock(total) : "0:00"}</span>
      </div>
    </div>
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
      style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", boxSizing: "border-box", padding: `0 ${u(padding)}`, minHeight: u(playSize + 8) }}
    >
      {icon("shuffle", <FiShuffle size="1em" style={{ fontSize: u(iconSize) }} />, props.onShuffle, props.canShuffle !== false, props.shuffleActive ? " amIconOn" : " amIconDim", labels.shuffle)}
      {icon("previous", <FiSkipBack size="1em" style={{ fontSize: u(iconSize + 4) }} />, props.onPrevious, props.canPrevious, "", labels.previous)}
      <Focusable
        ref={props.playRef}
        className={`amFocus amPlay${props.canPlay ? "" : " amIconOff"}`}
        noFocusRing
        role="button"
        aria-label={labels.playPause}
        onActivate={() => { if (props.canPlay) props.onPlayPause(); }}
        onFocus={scrollOnFocus}
        style={{ width: u(playSize), height: u(playSize) }}
      >
        <PlayGlyph playing={props.playing} size={playSize * 0.42} />
      </Focusable>
      {icon("next", <FiSkipForward size="1em" style={{ fontSize: u(iconSize + 4) }} />, props.onNext, props.canNext, "", labels.next)}
      {icon("repeat", (
        <span style={{ position: "relative", display: "inline-flex" }}>
          <FiRepeat size="1em" style={{ fontSize: u(iconSize) }} />
          {repeatOne(props.repeatMode) ? <b style={{ position: "absolute", right: `${u(-7)}`, bottom: `${u(-7)}`, fontSize: u(11), lineHeight: 1 }}>1</b> : null}
        </span>
      ), props.onRepeat, props.canRepeat !== false, repeatOn ? " amIconOn" : " amIconDim", labels.repeat)}
    </Focusable>
  );
}

function volumeDirection(event: any): number {
  const key = String(event?.key ?? "");
  const button = event?.detail?.button;
  if (key === "ArrowLeft" || key === "Left" || button === GamepadButton.DIR_LEFT) return -1;
  if (key === "ArrowRight" || key === "Right" || button === GamepadButton.DIR_RIGHT) return 1;
  return 0;
}

/**
 * Slim crimson volume row. Focusable: left / right step it (the row takes those two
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
    const direction = volumeDirection(event);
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
      <FiVolume2 size="1em" style={{ fontSize: u(20), flex: "none" }} />
      <div className="amVolumeTrack" onPointerDown={jump}>
        <div style={{ width: `${percent}%`, height: "100%", background: CORE.crimson }} />
        <span className="amVolumeKnob" style={{ left: `${percent}%` }} />
      </div>
      <span style={{ fontSize: u(13), width: u(40), textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{percent}%</span>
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
      <div style={{ fontSize: u(16), lineHeight: 1.35, color: CORE.steel }}>{state === "expired" ? expiredText : signedOutText}</div>
      {busy && busyText ? <div style={{ fontSize: u(14), color: CORE.hint }}>{busyText}</div> : null}
      <Focusable className="amFocus amWide" noFocusRing role="button" onActivate={onSignIn} onFocus={scrollOnFocus}>{buttonText}</Focusable>
    </div>
  );
}
