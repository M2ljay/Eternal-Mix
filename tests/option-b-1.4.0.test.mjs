// Awesome Mix 1.4.0: the Option B layout (Full-Screen Now Playing, the full-screen Home / Library / Podcasts pages and
// the Quick Access drawer) on Core's design rules.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync as readFileSyncRaw } from "node:fs";
const readFileSync = (path, ...rest) => { const text = readFileSyncRaw(path, ...rest); return typeof text === "string" ? text.replace(/\r\n/g, "\n") : text; }; // sources are read line-ending agnostic (a CRLF checkout, core.autocrlf=true)
import ts from "typescript";

const read = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
function load(file, modules = {}) {
  const js = ts.transpileModule(read(file), { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", js)(mod, mod.exports, (name) => modules[name]);
  return mod.exports;
}
const B = ":not(#am-core-boost-a):not(#am-core-boost-b)";
const coreFocus = load("coreFocus.ts");
const mixFocus = load("mixFocus.ts", { "./coreFocus": coreFocus });
const index = read("index.tsx");
const route = index.slice(index.indexOf("function FullscreenRoute()"), index.indexOf("function LocalMusicBigPictureRoute()"));
const content = index.slice(index.indexOf("function Content()"), index.indexOf("function NowPlayingTitle()"));
const parts = read("coreParts.tsx");

test("the ghost links' tab request is taken once, and only while fresh", () => {
  const request = load("pageRequest.ts");
  assert.equal(request.takePageTabRequest(1000), null);
  request.requestPageTab("library", true, 1000);
  assert.deepEqual({ ...request.takePageTabRequest(1500) }, { tab: "library", search: true, at: 1000 });
  assert.equal(request.takePageTabRequest(1600), null, "once");
  request.requestPageTab("library", false, 1000);
  assert.equal(request.takePageTabRequest(7001), null, "stale");
  request.requestPageTab("", false, 1000);
  assert.equal(request.takePageTabRequest(1001), null);
  for (const name of ["youtubeMusic.tsx", "localMusic.tsx"]) assert.match(read(name), /const \[entry\] = useState\(\(\) => takePageTabRequest\(\)\);/, name);
});

test("Now Playing: Core Starfield by default, the top bar with the cassette and ghost links beside the clock", () => {
  assert.match(index, /if \(props\.effect === "energySaver" \|\| props\.effect === "starfield"\) return null;/);
  const locales = JSON.parse(read("locales.json"));
  assert.equal(locales.en.core.effectStarfield, "Core Starfield");
  const top = route.slice(route.indexOf('<Focusable className="npFsTop"'), route.indexOf('className="npFullscreenEffectToast'));
  assert.match(top, /<CassetteIcon size=\{u\(22\)\} \/>/, "1.4.1: clamped (AC5)");
  assert.match(top, /\{PLUGIN_DISPLAY_NAME\}\{sourceLabel \?/);
  assert.match(top, /onActivate=\{guarded\(\(\) => openPage\(true\)\)\}[^\n]*<FiSearch size="1em" \/>\{ytT\.search\}/);
  assert.match(top, /onActivate=\{guarded\(\(\) => openPage\(false\)\)\}[^\n]*<FiGrid size="1em" \/>\{ytT\.library\}/);
  assert.match(top, /fullscreenService === "appleMusic" \?[^\n]*\n[^\n]*navigateToFullscreenSettings/, "Apple Music: Settings instead");
  assert.ok(top.indexOf("npFsLinks") < top.indexOf("npFullscreenStatus"), "links beside (before) the weather and clock");
  assert.match(route, /requestPageTab\("library", search\);\n    if \(fullscreenOpenedFromPage\) \{ navigateBackFromFullscreen\(\); return; \}/);
  // Ghost links: no box at rest, the grey plate and the short crimson line on focus.
  assert.match(parts, /`\.amGhost\$\{B\}\{background-color:transparent!important;background-image:none!important\}`/);
  assert.ok(parts.includes('shortFocusRules(".amGhost")'));
});

test("Now Playing: five centred transport buttons, a speaker slider that works, Up next rows straight on the starfield", () => {
  assert.match(route, /padding=\{0\}\n\s*centered\n\s*gap=\{34\}/);
  assert.match(parts, /justifyContent: props\.centered \? "center" : "space-between"/);
  // The play button stays Core's primary form (gunmetal at rest, crimson and the white line on focus).
  assert.match(parts, /primaryFocusRules\("\.amPlay", \{ restFill: CORE\.gunmetalRaised, restText: CORE\.steel \}\)/);
  assert.match(route, /<SlimVolume value=\{shownVolume\} label=\{qT\.musicVolume\} enabled=\{Boolean\(current\)\} onStep=\{\(direction\) => changeVolume\(steppedVolume\(volumeValueRef\.current, direction\)\)\} onSet=\{changeVolume\} \/>/);
  assert.doesNotMatch(route, /focusable=\{false\}/);
  // 1.5.0 (AJ4): Up next is a translucent drawer at the right (no gunmetal panel, the stars show through); A plays a row.
  assert.match(index, /`\.npFsDrawer\{[^`]*background:rgba\(0,0,0,\.62\)/);
  assert.match(route, /<Focusable className="amHairList npFsDrawerList" flow-children="vertical">/);
  assert.match(route, /className=\{`amFocus amRow npFsQueueRow/);
  assert.match(route, /onActivate=\{\(\) => void localAudioPlayer\.playIndex\(row\.queueIndex\)/);
});

test("Now Playing: the D-pad reaches every control while they show (1.6.1: no layouts that take it over)", () => {
  const handler = route.slice(route.indexOf("onButtonDown={(event: any) => {"), route.indexOf("style={{"));
  // 1.6.1 (AV4): the clock-only and effect-only layouts went with the Layout button; the page never takes the D-pad.
  assert.doesNotMatch(handler, /GamepadButton\.DIR_(UP|DOWN|LEFT|RIGHT)/);
  assert.doesNotMatch(route, /viewFaded|cycleViewMode/);
  // 1.5.0 (AJ1): any press restarts the 12 s countdown, and in Just Listening it only wakes the controls.
  assert.ok(handler.indexOf("if (wakeOnInput()) {") < handler.indexOf("GamepadButton.BUMPER_LEFT"));
  assert.doesNotMatch(route, /className="npFullscreenControlChain"\n\s*flow-children="horizontal"\n\s*onButtonDown/, "the control chain no longer swallows up / down");
  assert.match(route, /<Focusable className="npFullscreenControlChain" flow-children="vertical">/);
});

test("full-screen pages: uppercase text tabs with one marker each, no L1 / R1 glyphs; filters and chips are pills", () => {
  const tabs = mixFocus.shortFocusRules(".amTextTab", { selected: ".amTabActive" });
  assert.ok(parts.includes('shortFocusRules(".amTextTab", { selected: ".amTabActive" })'));
  assert.doesNotMatch(tabs, /amTabActive:not\(:focus\)/, "the open tab: the line only, no plate");
  assert.equal((tabs.match(/::after\{/g) || []).length, 3, "one marker element: hidden, focused, open");
  assert.match(parts, /`\.amTextTab\{[^`]*text-transform:uppercase/);
  const textTabs = parts.slice(parts.indexOf("export function TextTabs("), parts.indexOf("export function CassetteIcon("));
  assert.doesNotMatch(textTabs, /L1|R1|PadHint/);
  // 1.4.1 (AC11): the chosen pill keeps its raised fill but no line; only focus draws the line (one marker per row).
  assert.ok(parts.includes('shortFocusRules(".amPill")'));
  assert.match(parts, /`\.amPill\{[^`]*border-radius:999px/);
});

test("YouTube Music's page: Speed Dial with page badges and the soundtrack tag, 16:9 Keep listening, Podcasts", () => {
  assert.match(index, /speedDial=\{\(signedOut\) => <SpeedDialGrid variant="full" signedOut=\{signedOut\} headerExtra=\{<SoundtrackTag \/>\} \/>\}/);
  assert.match(read("gameSoundtrackPanel.tsx"), /export function SoundtrackTag\(\)/);
  const ytm = read("youtubeMusic.tsx");
  const page = ytm.slice(ytm.indexOf("export function YouTubeMusicBigPicture"));
  assert.match(page, /cardRow\(t\.keepListening, continueItems, false, [^\n]*badge: Number\(item\?\.duration_ms\) > 0 \? formatTrackDuration\(item\.duration_ms\)[^\n]*, true\)/);
  assert.match(read("mediaRows.tsx"), /aspectRatio: wide \? "16 \/ 9" : "1 \/ 1"/);
  const podcasts = page.slice(page.indexOf("const renderPodcasts = () =>"), page.indexOf("const backButton ="));
  assert.ok(podcasts.indexOf("t.continueListening") < podcasts.indexOf("renderItems(librarySection, items)"));
  assert.match(podcasts, /badge=\{speed \|\| undefined\}/);
  assert.match(page, /gridTemplateColumns: "repeat\(6,minmax\(0,1fr\)\)"/, "1.4.1: six columns (AC5)");
  // The search field: Core's row form on focus (grey plate, crimson bar at the left).
  assert.match(ytm, /\.npYtmSearchBox input:not\(\[type=range\]\):focus\{\$\{focusCssText\("row", \{ important: true \}\)\}\}/);
  // No large gunmetal boxes and no fade-in on mount.
  assert.doesNotMatch(page, /npYtmHeroColumn|animation:np\w+Enter/);
});

test("the mini player: the crimson progress line along its top edge; Prev, Play / Pause, Next and Expand", () => {
  const mini = parts.slice(parts.indexOf("export function MiniPlayer("), parts.indexOf("/** The open section's name"));
  assert.match(parts, /`\.amMiniLine\{position:absolute;left:0;right:0;top:0;height:3px;/);
  assert.match(mini, /<SmoothProgressFill [^\n]*background: CORE\.crimson/);
  const order = ['button("previous"', "amPlay", 'button("next"', 'button("expand"'];
  let at = -1;
  for (const marker of order) { const next = mini.indexOf(marker); assert.ok(next > at, marker); at = next; }
  assert.match(mini, /<ExpandGlyph \/>/);
});

test("Quick Access: the header row with a 34 px Expand button, the compact hero, Up next as the default tab", () => {
  const model = load("qamModel.ts");
  assert.equal(model.QAM_EXPAND_SIZE_PX, 34);
  assert.equal(model.QAM_EXPAND_STYLE.width, 34);
  assert.equal(model.QAM_EXPAND_STYLE.height, 34);
  assert.equal(model.QAM_EXPAND_STYLE.marginLeft, "auto");
  assert.equal(model.QAM_HEADER_STYLE.flexDirection, "row");
  assert.equal(String(model.QAM_HEADER_STYLE.flex).split(" ")[0], "0", "the header row never grows");
  const title = index.slice(index.indexOf("function NowPlayingTitle()"), index.indexOf("function duckForGamesEnabled()"));
  assert.match(title, /<div style=\{QAM_HEADER_STYLE\}>/);
  assert.match(title, /<QamExpandButton sourceKey=\{key\} \/>/);
  assert.match(index, /<DialogButton className="npQamExpand" aria-label=\{label\}[^\n]*style=\{QAM_EXPAND_STYLE\}>\n\s*<ExpandGlyph size="1em" \/>/);
  assert.doesNotMatch(index, /qT\.fullView|>Full</, "no Full text box");
  assert.match(content, /layout="compact"\n\s*artWidth=\{u\(132\)\}/);
  assert.match(parts, /if \(props\.layout === "compact"\) \{/);
  assert.match(index, /if \(tab === "upNext"\) return <QamUpNext sourceKey=\{sourceKey\} \/>;/);
  assert.match(index, /className="npQamUpNext amHairList"/);
  // One micro-heading per tab: the Speed Dial grid heads itself; no "Browse" label under it.
  assert.doesNotMatch(content, /qT\.browse/);
  // Library pills in Quick Access: Tracks / Albums / Playlists / Artists; Podcasts opens on Continue listening.
  const ytm = read("youtubeMusic.tsx");
  assert.match(ytm, /case "library":\n\s*return <>\n\s*\{renderSearchField\(\)\}\n\s*\{searchResults \? renderSearchResults\(\) : renderLibrary\(\["tracks", "albums", "playlists", "artists"\]\)\}/);
  assert.match(ytm, /\{continueItems\.length \? <>\{label\(t\.continueListening\)\}\{renderRows\(continueItems, true\)\}/);
  assert.match(ytm, /progress=\{status\?\.fraction \?\? 0\}/);
  assert.match(read("mediaRows.tsx"), /className="npEpisodeProgress" aria-hidden="true"/);
});

test("Core's toggle: crimson on, #23282E off, a white knob", () => {
  const palette = read("corePalette.ts");
  assert.match(palette, /export const TOGGLE_OFF = "#23282E";/);
  assert.match(palette, /`\.amToggleRail\{[^`]*background:\$\{TOGGLE_OFF\}/);
  assert.match(palette, /`\.amToggleRail>span\{[^`]*background:\$\{CORE\.white\}/);
  assert.match(palette, /`\.amToggleRail\.amToggleOn\{background:\$\{CORE\.crimson\}/);
});

test("crisp vector icons, no emoji, in the views this release touched", () => {
  const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{2B06}\u{2194}-\u{21FF}\u{2300}-\u{23FF}]/u;
  for (const name of ["index.tsx", "coreParts.tsx", "youtubeMusic.tsx", "localMusic.tsx", "speedDialPanel.tsx", "gameSoundtrackPanel.tsx", "mediaRows.tsx"]) {
    const code = read(name).split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
    assert.doesNotMatch(code.replace(/\[\["↑", "↓"\], t\.fsLegendRotate\],\n\s*\[\["←", "→"\], t\.fsLegendWake\],/, ""), emoji, name);
  }
  assert.match(parts, /export function CassetteIcon\(/);
  assert.match(parts, /export function ExpandGlyph\(/);
});

test("the credit stays in both settings views (the Settings page and the full-screen pages' Settings tab)", () => {
  const settings = index.slice(index.indexOf("function FullscreenSettingsBody("), index.indexOf("type QamTab"));
  const line = settings.split("\n").find((text) => text.includes("{PLUGIN_CREDITS}"));
  assert.ok(line, "the credit is drawn");
  assert.doesNotMatch(line, /inline \?/, "in both the page and the inline tab");
  assert.equal(read("version.ts").includes('PLUGIN_CREDITS = "Based on Now Playing by Andrea Sgarro (LoZazaMastro)"'), true);
  assert.match(read("../README.md"), /Based on \[Now Playing\]\([^)]*\) by Andrea Sgarro \(LoZazaMastro\)/);
});
