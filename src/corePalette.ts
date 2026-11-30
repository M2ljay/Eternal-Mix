import type { CSSProperties } from "react";

// The Core palette (Core by Eternal), shared by every view of the plugin.
// Colours are applied as CSS variables on each view's root while the Core
// theme is active; every themed rule reads `var(--mix-*, <legacy value>)`, so
// the other themes keep their own look when the variables are absent.
export const CORE = {
  black: "#000000",
  gunmetal: "#1A1D21",
  gunmetalRaised: "#2A2F36",
  steel: "#C9D1D9",
  hint: "#9AA4AE",
  white: "#FFFFFF",
  text: "#E6EAEE",
  crimson: "#D7263D",
  // Crimson words: #D7263D as text on black/gunmetal is under 4.5:1. Keep
  // `crimson` for fills, bars, dots and rings.
  crimsonText: "#EA5A68",
  green: "#6FA37F",
  amber: "#C98B4A",
} as const;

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
  // Focus: raised gunmetal, lifted, with a crimson bar; never an outline ring.
  "--mix-focus": `inset 3px 0 0 ${CORE.crimson}, 0 6px 14px rgba(0,0,0,.5)`,
  "--mix-focus-bg": CORE.gunmetalRaised,
  "--mix-shadow": "none",
  "--mix-divider": CORE.gunmetalRaised,
  "--mix-cover-focus": `inset 0 -4px 0 ${CORE.crimson}, 0 10px 22px rgba(0,0,0,.6)`,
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
const LIFT = "transform:translateY(-2px)!important";

// Steam's DialogButtons inside a Core view: raised gunmetal, steel text, square, no
// border; focused, a small lift and a crimson bar on the left
// (never an outline ring). List rows (npMediaResultButton) are gunmetal like Core's rows.
// A selected choice (amSelected) keeps the crimson bar on its raised fill. Cover-art
// glows and blurred backdrops (`npCoreNoGlow`) are left out: Core has no glow backgrounds.
export const CORE_ROOT_CSS = [
  `${ROOT} .DialogButton{background:${CORE.gunmetalRaised}!important;background-image:none!important;color:${CORE.steel}!important;border:0!important;border-radius:0!important;box-shadow:none!important;text-shadow:none!important;filter:none!important}`,
  `${ROOT} .DialogButton${FOCUS}{background:${CORE.gunmetalRaised}!important;color:${CORE.white}!important;box-shadow:inset 3px 0 0 ${CORE.crimson},0 6px 14px rgba(0,0,0,.5)!important;${LIFT}}`,
  `${ROOT} .DialogButton.amSelected{background:${CORE.gunmetalRaised}!important;color:${CORE.white}!important;box-shadow:inset 3px 0 0 ${CORE.crimson}!important;opacity:1!important}`,
  `${ROOT} .DialogButton.amSelected${FOCUS}{box-shadow:inset 3px 0 0 ${CORE.crimson},0 6px 14px rgba(0,0,0,.5)!important;${LIFT}}`,
  `${ROOT} .DialogButton.amChoice{opacity:1!important}`,
  `${ROOT} .DialogButton.amChoice:not(.amSelected):not(:hover):not(:focus):not(.gpfocus){color:${CORE.hint}!important}`,
  `${ROOT} .DialogButton.npMediaResultButton{background:${CORE.gunmetal}!important}`,
  `${ROOT} .DialogButton.npMediaResultButton${FOCUS}{background:${CORE.gunmetalRaised}!important}`,
  // Text fields: a square gunmetal field, steel text, a hint-grey line under it that turns
  // into a 2px crimson line when focused.
  `${ROOT} input:not([type=range]):not([type=checkbox]):not([type=radio]){background:${CORE.gunmetal}!important;color:${CORE.steel}!important;border:0!important;border-radius:0!important;box-shadow:inset 0 -1px 0 ${CORE.hint}!important;caret-color:${CORE.crimson}}`,
  `${ROOT} input:not([type=range]):not([type=checkbox]):not([type=radio]):focus{background:${CORE.gunmetalRaised}!important;box-shadow:inset 0 -2px 0 ${CORE.crimson}!important;outline:none!important}`,
  `${ROOT} input::placeholder{color:${CORE.hint}!important}`,
  // Settings pages: square gunmetal panels with no border, shadow or blur, and nothing
  // nested in a second bordered or rounded box (Surround upmix included).
  `${ROOT} .npSettingsCard{background:${CORE.gunmetal}!important;border:0!important;border-radius:0!important;box-shadow:none!important;backdrop-filter:none!important}`,
  `${ROOT} .npSettingsCard [style*="border-radius"]{border-radius:0!important}`,
  `${ROOT} .npSettingsCard [style*="border: 1px"]{border:0!important}`,
  `${ROOT} .npSurroundBox{padding:0!important;border:0!important;border-radius:0!important;background:transparent!important}`,
  // Core's toggle on an on/off row: a square rail, gunmetal with a steel knob at the left
  // when off, crimson with a white knob at the right when on.
  `${ROOT} .DialogButton.amToggle:not(:disabled){opacity:1!important}`,
  `.amToggleRail{position:relative;flex:none;display:inline-block;width:40px;height:20px;background:${CORE.gunmetal};box-shadow:inset 0 0 0 1px ${CORE.hint}}`,
  `.amToggleRail>span{position:absolute;top:4px;left:4px;width:12px;height:12px;background:${CORE.steel};transition:left 120ms ease}`,
  `.amToggleRail.amToggleOn{background:${CORE.crimson};box-shadow:none}`,
  `.amToggleRail.amToggleOn>span{left:24px;background:${CORE.white}}`,
  `.${CORE_ROOT_CLASS} input[type=range]{accent-color:${CORE.crimson}}`,
  `.${CORE_ROOT_CLASS} .npCoreNoGlow{display:none!important}`,
].join("\n");

export const CORE_SERVICE_ACCENT = CORE.crimson;
