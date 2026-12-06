// Core 3.4.15 (Vonn's photo feedback, queue items 14, 15, 16, 17, 24, 25) and the owner decision on containers.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const read = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
function load(file, modules = {}) {
  const js = ts.transpileModule(read(file), { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", js)(mod, mod.exports, (name) => modules[name]);
  return mod.exports;
}
const coreFocus = load("coreFocus.ts");
const mixFocus = load("mixFocus.ts", { "./coreFocus": coreFocus });

test("the short form: grey fill and a short crimson line underneath, inside the box; never a ring or a left bar", () => {
  assert.deepEqual({ ...mixFocus.MIX_SHORT_LINE }, { widthPx: 28, heightPx: 3, bottomPx: 4 });
  const css = mixFocus.shortFocusRules(".amIcon");
  assert.match(css, /\.amIcon:not\(#am-core-boost-a\):not\(#am-core-boost-b\)::after\{content:""!important;position:absolute!important;left:50%!important;bottom:4px!important;width:28px!important;height:3px!important;margin-left:-14px!important/);
  assert.match(css, /:is\(:focus,\.gpfocus\)\{background-color:#4B545D!important;background-image:none!important;color:#FFFFFF!important;box-shadow:none!important;outline:none!important/);
  assert.match(css, /:is\(:focus,\.gpfocus\)::after\{background:#E0314A!important\}/);
  assert.doesNotMatch(css, /0 0 0 \dpx/, "no ring");
  assert.doesNotMatch(css, /radial-gradient|linear-gradient/, "no left bar layers");
  // Art: the picture is never covered (no fill), only the line.
  const art = mixFocus.shortFocusRules(".amTile", { art: true });
  assert.doesNotMatch(art, /background-color:#4B545D/);
  assert.match(art, /::after\{background:#E0314A!important\}/);
  // A selected tab or choice: the raised fill and the SAME line, so focus never adds a second marker.
  const tabs = mixFocus.shortFocusRules(".amAction", { selected: ".amTabActive", selectedFill: "#2A2F36" });
  assert.match(tabs, /\.amAction:not\(#am-core-boost-a\):not\(#am-core-boost-b\)\.amTabActive:not\(:focus\):not\(\.gpfocus\)\{background-color:#2A2F36!important/);
  assert.match(tabs, /\.amTabActive::after\{background:#E0314A!important\}/);
  assert.equal((tabs.match(/::after\{/g) || []).length, 3, "one marker element: hidden, focused, selected");
});

test("compact items take the short form everywhere; wide rows keep the left bar in their gutter", () => {
  const parts = read("coreParts.tsx");
  for (const selector of [".amAction", ".amIcon", ".amTile", ".amWide"]) assert.ok(parts.includes(`shortFocusRules("${selector}"`), selector);
  assert.ok(parts.includes('primaryFocusRules(".amPlay"'), ".amPlay: the primary form (the short line, white, on crimson)");
  assert.doesNotMatch(parts, /TILE_FOCUS|UNDER_FOCUS|focusCssText\("tile"/);
  assert.match(read("speedDialPanel.tsx"), /shortFocusRules\("\.npSpeedDialTile", \{ art: true \}\)/);
  const full = read("youtubeMusic.tsx");
  assert.match(full, /shortFocusRules\("\.npYtmTvRoot \.npMediaTvCard"\)/);
  assert.doesNotMatch(full, /focusCssText\("tile"/);
  const palette = read("corePalette.ts");
  assert.match(palette, /shortFocusRules\(`\$\{ROOT\} \.DialogButton\.amCompact`, \{ selected: "\.amSelected"/);
  assert.match(palette, /"--mix-cover-focus": "none"/);
  assert.doesNotMatch(palette, /const FOCUS = ":is\(:hover/, "never :hover (a parked pointer)");
  // Core's palette marks (row form, !important, one id weight's worth of attributes) never beat the plugin's focus.
  assert.match(parts, /const FOCUS = `\$\{B\}:is\(:focus,\.gpfocus\)`;/);
  // The rows' text clears the bar: 16 px or more of padding against a bar 6 px in and 3 px wide.
  assert.ok(coreFocus.CORE_FOCUS.edge.insetPx + coreFocus.CORE_FOCUS.edge.widthPx < 16);
  assert.match(parts, /\.amScrub\{position:relative;border-radius:\$\{R\.control\}px;padding:\$\{uMin\(8, 6\)\} 16px\}/);
  assert.match(parts, /\.amVolume\{[^`]*padding:0 16px/);
});

test("no large gunmetal containers: the tab strip, the Speed Dial card and settings cards sit on the starfield", () => {
  const parts = read("coreParts.tsx");
  assert.match(parts, /`\.amTabs\{display:flex;gap:\$\{u\(4\)\};width:100%;box-sizing:border-box;padding:0\}`/);
  assert.match(parts, /`\.amRow\$\{B\}\{background-color:transparent!important;background-image:none!important\}`/);
  assert.match(parts, /\.amHero\{[^`]*background:\$\{CORE\.gunmetal\}/, "the Now Playing card stays a card");
  const dial = read("speedDialPanel.tsx");
  assert.doesNotMatch(dial, /background: CORE\.gunmetal, padding: full/);
  const palette = read("corePalette.ts");
  assert.match(palette, /\.npSettingsCard\{background:transparent!important/);
  assert.match(palette, /\.DialogButton:is\(\.npMediaResultButton,\.npMediaTvTrack,\.npLocalTvTrack\)\{background:transparent!important\}/);
});

test("item 25: the tab bar is icons only; each tab keeps its name for screen readers; the open section is the heading", () => {
  const parts = read("coreParts.tsx");
  const tabs = parts.slice(parts.indexOf("export function PeerTabs("), parts.indexOf("export function PeerSectionTitle("));
  assert.match(tabs, /aria-label=\{tab\.label\}/);
  assert.doesNotMatch(tabs, /<span>\{tab\.label\}<\/span>/);
  assert.match(parts, /export function PeerSectionTitle\(/);
  assert.match(read("index.tsx"), /shownTab !== "speedDial" \? <PeerSectionTitle tabs=\{tabs\} current=\{shownTab\} \/> : null/);
  assert.match(read("youtubeMusic.tsx"), /<PeerSectionTitle tabs=\{pageTabs\} current=\{tab\}/);
  assert.match(read("localMusic.tsx"), /<PeerSectionTitle tabs=\{pageTabs\} current=\{tab\}/);
});

test("items 15 and 24: the speaker alone (no Music volume words), the slider takes the width and its fill shows", () => {
  const parts = read("coreParts.tsx");
  assert.doesNotMatch(parts, /showLabel/);
  const volume = parts.slice(parts.indexOf("export function SlimVolume("), parts.indexOf("export type HeroProps"));
  assert.match(volume, /aria-label=\{label\}/);
  assert.match(volume, /className="amVolumeFill"/);
  assert.match(parts, /\.amVolumeTrack\{flex:1 1 auto;min-width:0/);
  assert.match(parts, /\.amVolumeFill\$\{B\}\{[^`]*background-color:\$\{CORE\.crimson\}!important[^`]*min-width:6px;z-index:1\}/);
  assert.match(parts, /\.amVolumeKnob\{[^`]*width:14px;height:14px[^`]*z-index:2\}/);
  // The QAM title's source has its own line under the name, whole ("YouTube ..." was cut).
  const model = load("qamModel.ts");
  assert.equal(model.QAM_TITLE_SOURCE_STYLE.display, "block");
});

test("items 14 and 16: larger cards, fewer per row, names on two lines; art never shows a broken image", () => {
  const full = read("youtubeMusic.tsx");
  assert.match(full, /gridAutoColumns: u\(216\)/);
  assert.match(full, /gridTemplateColumns: "repeat\(4,minmax\(0,1fr\)\)"/);
  assert.match(full, /-webkit-line-clamp:2/);
  const parts = read("coreParts.tsx");
  const cover = parts.slice(parts.indexOf("export function CoverImage("), parts.indexOf("function Art("));
  assert.match(cover, /referrerPolicy="no-referrer"/);
  assert.match(cover, /onError=\{\(\) => setIndex\(\(current\) => current \+ 1\)\}/);
  assert.match(cover, /className="amArtPlaceholder"/);
  assert.match(read("mediaRows.tsx"), /<CoverImage urls=\{imageCandidates\(item\)\}/);
  const mediaRows = load("mediaRows.tsx", { "@decky/ui": {}, react: {}, "react-icons/fa": {}, "./coreParts": {}, "./i18n": { getTranslations: () => ({}) }, "react/jsx-runtime": {} });
  assert.deepEqual(mediaRows.imageCandidates({ images: [{ url: "a=w1200-h1200", width: 1200, fallback: "a=w120-h120" }, { url: "b" }] }), ["a=w1200-h1200", "a=w120-h120", "b"]);
  assert.deepEqual(mediaRows.imageCandidates({}), []);
});

test("item 17: the Now Playing card is reached from the content and back, and play / pause has a footer button", () => {
  const parts = read("coreParts.tsx");
  assert.match(parts, /export function useHeroBridge\(/);
  assert.match(parts, /export function hasNeighbourToward\(/);
  for (const name of ["youtubeMusic.tsx", "localMusic.tsx"]) {
    const page = read(name);
    assert.match(page, /onButtonDown=\{bridge\.onContentButtonDown\}/, name);
    assert.match(page, /onButtonDown=\{bridge\.onHeroButtonDown\}/, name);
    assert.match(page, /playRef: bridge\.playRef/, name);
    assert.match(page, /onOptionsActionDescription=\{q\.playPause\}/, name);
  }
});

test("item 17: a neighbour is an item past the edge that shares the row; containers and items inside do not count", () => {
  const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  const element = (rect, children = []) => {
    const node = { rect, children, getBoundingClientRect: () => rect };
    node.contains = (other) => other === node || children.some((child) => child.contains(other));
    return node;
  };
  const parts = load("coreParts.tsx", { "@decky/ui": { GamepadButton: {} }, react: {}, "react-icons/fi": {}, "./corePalette": { CORE: {}, CORE_RADII: {} }, "./coreFocus": { focusCssText: () => "" }, "./mixFocus": { MIX_BOOST: "", shortFocusRules: () => "", primaryFocusRules: () => "" }, "./qamModel": {}, "./smoothProgress": {}, "react/jsx-runtime": {} });
  const first = element(box(700, 300, 200, 260));
  const second = element(box(920, 300, 200, 260));
  const below = element(box(700, 600, 1000, 52));
  const scrolledOut = element(box(480, 300, 200, 260));
  const row = element(box(700, 300, 1200, 260), [first, second]);
  const scope = (items) => ({ querySelectorAll: () => items });
  assert.equal(parts.hasNeighbourToward(scope([row, first, second, below]), first, -1), false, "the first card: the card is next");
  assert.equal(parts.hasNeighbourToward(scope([row, first, second, below]), second, -1), true, "a card before it");
  assert.equal(parts.hasNeighbourToward(scope([row, first, second, scrolledOut]), first, -1), true, "a card scrolled out of the shelf");
  assert.equal(parts.hasNeighbourToward(scope([row, first, second, below]), below, -1), false, "a full-width track row");
  assert.equal(parts.hasNeighbourToward(scope([row, first, second]), first, 1), true);
});
