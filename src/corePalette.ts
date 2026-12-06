import type { CSSProperties } from "react";
import { CORE_FOCUS, focusCssText, focusEdgeLayers, focusRingValue } from "./coreFocus";

// The Core palette (Core by Eternal), shared by every view of the plugin.
// Colours are applied as CSS variables on each view's root while the Core
// theme is active; every themed rule reads `var(--mix-*, <legacy value>)`, so
// the other themes keep their own look when the variables are absent.
export const CORE = {
  black: "#000000",
  gunmetal: "#1A1D21",
  gunmetalRaised: "#2A2F36",
  // Mark IV: platinum (#D6DCE4) replaced the old steel for secondary text, marks and knobs.
  steel: "#D6DCE4",
  platinum: "#D6DCE4",
  hint: "#9AA4AE",
  white: "#FFFFFF",
  text: "#E6EAEE",
  // Core crimson (Mark IV, was #E0314A).
  crimson: "#E0314A",
  // Crimson words: #E0314A as text on gunmetal is under 4.5:1. Keep
  // `crimson` for fills, bars, dots and rings.
  crimsonText: "#EA5A68",
  green: "#6FA37F",
  amber: "#C98B4A",
} as const;

// Core's "middle ground" corners (Core 3.4.6+, px): cards and panels 10, buttons, rows and
// tabs 9, cover art 10; toggles are pills.
export const CORE_RADII = { card: 10, control: 9, art: 10 } as const;

export const CORE_VARS = {
  "--mix-accent": CORE.crimson,
  "--mix-on-accent": CORE.white,
  "--mix-accent-text": CORE.crimsonText,
  "--mix-bg": CORE.black,
  "--mix-surface": CORE.gunmetal,
  "--mix-surface-2": CORE.gunmetalRaised,
  "--mix-line": CORE.gunmetalRaised,
  "--mix-text": CORE.text,
  "--mix-steel": CORE.steel,
  "--mix-hint": CORE.hint,
  // Unfilled part of every track and progress bar; the filled part is crimson.
  "--mix-track": CORE.gunmetal,
  // Focus (Core's standard, coreFocus.ts): the focus grey with a crimson bar at the left; no lift, no
  // shadow, never an outline ring. Views that draw focus through these variables get the bar as an
  // inset edge; the shared parts (coreParts.tsx) draw the standard's exact bar.
  "--mix-focus": `inset 3px 0 0 ${CORE_FOCUS.bar}`,
  "--mix-focus-bg": CORE_FOCUS.fill,
  "--mix-shadow": "none",
  "--mix-divider": CORE.gunmetalRaised,
  // Art: Core's ring, following the art's corners.
  "--mix-cover-focus": focusRingValue(),
  "--mix-filter-glow": "none",
  "--mix-backdrop": "none",
  "--mix-glow-warm": CORE.crimson,
  "--mix-glow-cool": CORE.steel,
  "--mix-error": CORE.crimson,
  // Problems: crimson text in its readable tint, beside a crimson bar.
  "--mix-error-text": CORE.crimsonText,
  "--mix-error-bar": `inset 3px 0 0 ${CORE.crimson}`,
  "--mix-error-pad": "9px",
  "--mix-ok": CORE.green,
  "--mix-warn": CORE.amber,
  // Update available: amber bar beside white text.
  "--mix-warn-bar": `inset 3px 0 0 ${CORE.amber}`,
  "--mix-warn-pad": "9px",
} as unknown as CSSProperties;

export const CORE_ROOT_CLASS = "npCore";

// Two id-weight no-ops: Steam's own DialogButton rules (three classes) and Core UI's Quick
// Access rows (one id weight) would otherwise win over the plugin's Core look.
const BOOST = ":not(#am-core-boost-a):not(#am-core-boost-b)";
const ROOT = `.${CORE_ROOT_CLASS}${BOOST}`;
const FOCUS = ":is(:hover,:focus,.gpfocus)";
const ROW_FOCUS = focusCssText("row", { important: true });
const UNDER_FOCUS = focusCssText("under", { important: true });
const SELECTED = Object.entries({ "background-color": CORE.gunmetalRaised, ...focusEdgeLayers() }).map(([key, value]) => `${key}:${value}!important`).join(";");

// Steam's DialogButtons inside a Core view: raised gunmetal, platinum text, 9 px corners, no
// border; focused, Core's row form (the focus grey, the crimson bar inside the left edge; never a
// lift or an outline ring). List rows (npMediaResultButton) are gunmetal like Core's rows.
// A selected choice (amSelected) keeps the crimson bar on its raised fill. Cover-art
// glows and blurred backdrops (`npCoreNoGlow`) are left out: Core has no glow backgrounds.
export const CORE_ROOT_CSS = [
  `${ROOT} .DialogButton{background:${CORE.gunmetalRaised}!important;background-image:none!important;color:${CORE.steel}!important;border:0!important;border-radius:${CORE_RADII.control}px!important;box-shadow:none!important;text-shadow:none!important;filter:none!important}`,
  `${ROOT} .DialogButton${FOCUS}{${ROW_FOCUS}}`,
  `${ROOT} .DialogButton.amSelected:not(:hover):not(:focus):not(.gpfocus){${SELECTED};color:${CORE.white}!important;opacity:1!important}`,
  `${ROOT} .DialogButton.amSelected{opacity:1!important}`,
  `${ROOT} .DialogButton.amChoice{opacity:1!important}`,
  `${ROOT} .DialogButton.amChoice:not(.amSelected):not(:hover):not(:focus):not(.gpfocus){color:${CORE.hint}!important}`,
  `${ROOT} .DialogButton.npMediaResultButton{background:${CORE.gunmetal}!important}`,
  `${ROOT} .DialogButton.npMediaResultButton${FOCUS}{${ROW_FOCUS}}`,
  // Text fields: a rounded gunmetal field, platinum text, a hint-grey line under it; focused, Core's
  // line form (the focus grey, the crimson line along the bottom).
  `${ROOT} input:not([type=range]):not([type=checkbox]):not([type=radio]){background:${CORE.gunmetal}!important;color:${CORE.steel}!important;border:0!important;border-radius:${CORE_RADII.control}px!important;box-shadow:inset 0 -1px 0 ${CORE.hint}!important;caret-color:${CORE.crimson}}`,
  `${ROOT} input:not([type=range]):not([type=checkbox]):not([type=radio]):focus{${UNDER_FOCUS}}`,
  `${ROOT} input::placeholder{color:${CORE.hint}!important}`,
  // Settings pages: gunmetal cards (10 px corners) with no border, shadow or blur, and
  // nothing nested in a second bordered box (Surround upmix included).
  `${ROOT} .npSettingsCard{background:${CORE.gunmetal}!important;border:0!important;border-radius:${CORE_RADII.card}px!important;box-shadow:none!important;backdrop-filter:none!important}`,
  `${ROOT} .npSettingsCard [style*="border: 1px"]{border:0!important}`,
  `${ROOT} .npSurroundBox{padding:0!important;border:0!important;border-radius:0!important;background:transparent!important}`,
  // Core's toggle on an on/off row: a pill rail, raised gunmetal with a platinum knob at the
  // left when off, Core crimson with a white knob at the right when on (Steam's toggles as
  // Core skins them).
  `${ROOT} .DialogButton.amToggle:not(:disabled){opacity:1!important}`,
  `.amToggleRail{position:relative;flex:none;display:inline-block;width:44px;height:24px;border-radius:999px;background:${CORE.gunmetalRaised};box-shadow:inset 0 0 0 1px rgba(214,220,228,.18);transition:background 140ms ease}`,
  `.amToggleRail>span{position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:${CORE.steel};box-shadow:0 1px 3px rgba(0,0,0,.45);transition:left 140ms ease,background 140ms ease}`,
  `.amToggleRail.amToggleOn{background:${CORE.crimson};box-shadow:none}`,
  `.amToggleRail.amToggleOn>span{left:23px;background:${CORE.white}}`,
  `${ROOT} .DialogButton.amToggle .amToggleRail{background:${CORE.black}}`,
  `${ROOT} .DialogButton.amToggle .amToggleRail.amToggleOn{background:${CORE.crimson}}`,
  `.${CORE_ROOT_CLASS} input[type=range]{accent-color:${CORE.crimson}}`,
  `.${CORE_ROOT_CLASS} .npCoreNoGlow{display:none!important}`,
].join("\n");

export const CORE_SERVICE_ACCENT = CORE.crimson;
