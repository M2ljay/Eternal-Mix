// Awesome Mix 1.6.1 (Core 3.4.27: AS11, AV3, AV4, AV5): Core's tab marker on the full-screen tabs and sub-tabs; Podcasts'
// New episodes and Episodes; L1 / R1 volume and Y lyrics on Now Playing; Quick Access lists as a window of rows.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync as readFileSyncRaw } from "node:fs";
import ts from "typescript";

const readFileSync = (path, ...rest) => { const text = readFileSyncRaw(path, ...rest); return typeof text === "string" ? text.replace(/\r\n/g, "\n") : text; };
const read = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
function load(name) {
  const js = ts.transpileModule(read(name), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", js)(mod, mod.exports);
  return mod.exports;
}
const stage = load("stageModel.ts");
const qam = load("qamModel.ts");
const focus = load("coreFocus.ts");
const index = read("index.tsx");
const parts = read("coreParts.tsx");
const ytm = read("youtubeMusic.tsx");
const local = read("localMusic.tsx");
const mixFocus = read("mixFocus.ts");
const catalog = JSON.parse(read("locales.json"));
const route = index.slice(index.indexOf("function FullscreenRoute()"), index.indexOf("function LocalMusicBigPictureRoute()"));
const partsCss = parts.slice(parts.indexOf("export const CORE_PARTS_CSS = ["), parts.indexOf('].join("\\n");'));

// ---- AS11 ----

test("AS11: the open tab is white with the 28 x 3 crimson line, no plate; the plate only on controller focus", () => {
  assert.match(mixFocus, /export const MIX_SHORT_LINE = \{ widthPx: 28, heightPx: 3, bottomPx: 4 \} as const;/);
  assert.equal(focus.CORE_FOCUS.fill, "#4B545D");
  assert.equal(focus.CORE_FOCUS.bar, "#E0314A");
  // Text tabs: transparent at rest, the open tab white with the line (no selectedFill: no plate).
  assert.match(partsCss, /`\.amTextTab\$\{B\}\{background-color:transparent!important;background-image:none!important\}`/);
  assert.match(partsCss, /`\.amTextTab\.amTabActive\$\{B\}\{color:\$\{CORE\.white\}\}`/);
  assert.match(partsCss, /shortFocusRules\("\.amTextTab", \{ selected: "\.amTabActive" \}\)/);
  // The line sits under the words with room: bottom padding >= 15 px, the line's top 7 px up, so >= 8 px between.
  const tab = partsCss.split("\n").find((line) => line.includes("`.amTextTab{"));
  const bottom = tab.match(/padding:\$\{uMin\(\d+, \d+\)\} \$\{uMin\(\d+, \d+\)\} \$\{uMin\(\d+, (\d+)\)\}/);
  assert.ok(bottom && Number(bottom[1]) - 7 >= 8, tab);
  // Quiet until a controller press in the row: the page's own focus on the open tab shows the line only.
  assert.match(partsCss, /`\.amTextTabs\[data-am-quiet\] \.amTextTab\$\{B\}:is\(:focus,\.gpfocus\)\{background-color:transparent!important;background-image:none!important\}`/);
  const tabs = parts.slice(parts.indexOf("export function TextTabs("), parts.indexOf("export function CassetteIcon("));
  assert.match(tabs, /useLayoutEffect\(\(\) => \{ rowRef\.current\?\.setAttribute\?\.\("data-am-quiet", ""\); \}, \[\]\);/);
  assert.match(tabs, /onButtonDown=\{wake\} onPointerDown=\{wake\}/);
  // One marker: the open tab's line goes while focus is elsewhere in the row; nothing animates on these tabs.
  assert.match(partsCss, /`\.amTextTabs:is\(:focus-within,\.gpfocuswithin\) \.amTextTab\$\{B\}\.amTabActive:not\(:focus\):not\(\.gpfocus\)::after\{background:transparent!important\}`/);
  assert.match(partsCss, /`\.amFocus\.amTextTab,\.amFocus\.amSubTab\{transition:none\}`/);
});

test("AS11: sub-tabs are Core tabs (no grey pill for the open one), one marker per row, in both pages and Quick Access", () => {
  assert.match(partsCss, /`\.amPill\.amSubTab\{border-radius:\$\{R\.control\}px;padding-bottom:8px\}`/);
  assert.match(partsCss, /`\.amPill\.amSubTab\.amSelected\$\{B\}:not\(:focus\):not\(\.gpfocus\)\{background-color:transparent!important;background-image:none!important\}`/);
  assert.match(partsCss, /`\.amPill\.amSubTab\.amSelected\$\{B\}::after\{background:\$\{CORE_FOCUS\.bar\}!important\}`/);
  assert.match(partsCss, /`\.amSubTabs:is\(:focus-within,\.gpfocuswithin\) \.amPill\.amSubTab\$\{B\}\.amSelected:not\(:focus\):not\(\.gpfocus\)::after\{background:transparent!important\}`/);
  // The sub-tab rules come after the generic pill rules (the raised fill of a chosen pill), so they win.
  assert.ok(partsCss.indexOf("amPill.amSubTab.amSelected") > partsCss.indexOf("`.amPill.amSelected${B}:not(:focus)"));
  // Every tab-like pill row: Library's sections, the Uploads switch, Podcasts' Your shows / Episodes, Your Music's sections.
  assert.equal((ytm.match(/className="(npUploadsSwitch )?amSubTabs" flow-children="horizontal" role="tablist"/g) || []).length, 5);
  assert.equal((local.match(/className="amSubTabs" flow-children="horizontal" role="tablist"/g) || []).length, 1);
  for (const [name, code] of [["youtubeMusic.tsx", ytm], ["localMusic.tsx", local]]) {
    for (const line of code.split("\n").filter((text) => text.includes('role="tab"'))) assert.match(line, /amPill amSubTab/, `${name}: ${line.trim().slice(0, 120)}`);
  }
});

// ---- AV3 ----

test("AV3: YouTube Music's New Episodes item opens Mix's new-episodes list; one tile; empty answers are never kept", () => {
  assert.match(ytm, /export function isNewEpisodesItem\(item: any\): boolean \{\n\s*const id = String\(item\?\.id \?\? item\?\.browseId \?\? ""\)\.trim\(\);\n\s*return id === "RDPN" \|\| id === "VLRDPN";/);
  assert.match(ytm, /if \(isNewEpisodesItem\(item\)\) \{ openNewEpisodes\(\); return; \}/);
  assert.match(ytm, /const rest = pinned\.length \? items\.filter\(\(item\) => !isNewEpisodesItem\(item\)\) : items;/);
  // The list loads on demand (an empty or stale one is read again) and an empty answer replaces nothing.
  assert.match(ytm, /if \(newEpisodesCache\?\.length && !force && Date\.now\(\) - newEpisodesAt < NEW_EPISODES_STALE_MS\) return Promise\.resolve\(newEpisodesCache\);/);
  assert.match(ytm, /if \(found\.length \|\| !newEpisodesCache\?\.length\) newEpisodesCache = found;/);
  assert.match(ytm, /void loadNewEpisodes\(force \|\| !known\)\.then/);
  // The Episodes section: an empty answer is not kept in the session cache.
  assert.match(ytm, /if \(section === "episodes" && !libraryItems\(value, section\)\.length\) \{\n\s*youtubeMusicLibrarySessionCache\.delete\(section\);/);
});

test("AV3: a branded empty state with Refresh where YouTube Music returns no episodes", () => {
  assert.match(ytm, /export function EpisodesEmptyState\(/);
  assert.match(ytm, /<CassetteIcon size=\{compact \? "22px" : u\(24\)\} \/>/);
  assert.match(ytm, /detail\.id === "RDPN" \? <EpisodesEmptyState title=\{t\.newEpisodesEmpty\}/);
  assert.match(ytm, /librarySection === "episodes"\n\s*\? <EpisodesEmptyState title=\{t\.episodesEmpty\}/);
  assert.match(ytm, /case "newEpisodes":\n\s*return newEpisodes\?\.length \? <>\{renderRows\(newEpisodes, true\)\}<\/> : newEpisodesEmpty\(\);/);
  for (const locale of Object.keys(catalog)) {
    for (const key of ["newEpisodesEmpty", "newEpisodesEmptyHint", "episodesEmpty", "episodesEmptyHint", "refresh"]) assert.ok(catalog[locale].youtubeMusic[key], `${locale}.${key}`);
  }
  assert.equal(catalog.en.youtubeMusic.newEpisodesEmpty, "No new episodes right now");
});

// ---- AV4 ----

test("AV4: L1 / R1 volume with the readout, Y lyrics, no Layout; the legend says so", () => {
  const handler = route.slice(route.indexOf("onButtonDown={(event: any) => {"), route.indexOf("style={{"));
  assert.match(handler, /if \(button === GamepadButton\.BUMPER_LEFT \|\| button === GamepadButton\.BUMPER_RIGHT\) \{\n\s*event\?\.preventDefault\?\.\(\);\n\s*bumpVolume\(button === GamepadButton\.BUMPER_RIGHT \? 1 : -1\);/);
  assert.match(handler, /else if \(button === GamepadButton\.OPTIONS\) \{\n\s*event\?\.preventDefault\?\.\(\);\n\s*toggleLyrics\(\);/);
  // Any press while idle only wakes (AJ1 unchanged, 12 s).
  assert.ok(handler.indexOf("if (wakeOnInput()) {") < handler.indexOf("GamepadButton.BUMPER_LEFT"));
  assert.equal(stage.IDLE_MS, 12_000);
  assert.match(route, /const next = steppedVolume\(volumeValueRef\.current, direction\);\n\s*changeVolume\(next\);\n\s*showReadout\(`\$\{qT\.musicVolume\} \$\{clamp\(Math\.round\(next\), 0, 100\)\}%`\);/);
  assert.ok(stage.VOLUME_READOUT_MS >= 1000 && stage.VOLUME_READOUT_MS <= 2500);
  assert.doesNotMatch(index, /cycleFullscreenEffect|cycleViewMode|fullscreenViewModes|qT\.layout/);
  for (const locale of Object.keys(catalog)) assert.equal(catalog[locale].qam.layout, undefined, locale);
  const labels = { volume: "Volume", previous: "Previous", next: "Next", upNext: "Up next", lyrics: "Lyrics", back: "Back" };
  assert.deepEqual(stage.fullscreenLegend({ upNext: true, labels }), [[["L1", "R1"], "Volume"], [["L2"], "Previous"], [["R2"], "Next"], [["X"], "Up next"], [["Y"], "Lyrics"], [["B"], "Back"]]);
  assert.deepEqual(stage.fullscreenLegend({ upNext: false, labels }).map(([pads]) => pads.join("")), ["L1R1", "L2", "R2", "B"]);
  assert.match(route, /<div className="npFullscreenFooter npFullscreenControlsFade">\n\s*\{fullscreenLegend\(/);
  // The settings page's legend lists the same map.
  const legend = index.slice(index.indexOf("function FullscreenControlsLegend()"), index.indexOf("// An on/off setting's state"));
  for (const entry of ['[["L1", "R1"], t.fsLegendVolume]', '[["X"], t.fsLegendUpNext]', '[["Y"], t.fsLegendLyrics]', '[["B"], t.back]']) assert.ok(legend.includes(entry), entry);
});

test("AV4: lyrics hidden by default, the choice kept; the toggle at the far right opposite the heart", () => {
  assert.match(index, /const FS_LYRICS_SHOWN_KEY = "nowPlaying\.fsLyricsShown";/);
  assert.match(index, /try \{ return window\.localStorage\.getItem\(FS_LYRICS_SHOWN_KEY\) === "1"; \} catch \{ return false; \}/);
  assert.match(route, /const \[lyricsShown, setLyricsShown\] = useState<boolean>\(loadLyricsShown\);/);
  assert.match(route, /\{localMusicFullscreen && lyricsShown \? \(\n\s*<LyricsPanel/);
  assert.match(route, /lyrics=\{localMusicFullscreen && lyricsVideoId\(audio\.track\) \? \{ shown: lyricsShown, onToggle: guarded\(toggleLyrics\), label: qT\.lyricsShow, labelShown: qT\.lyricsHide \} : undefined\}/);
  // Hiding never leaves the full view's hold on the idle countdown or focus on a removed button.
  assert.match(route, /if \(lyricsShown\) return;\n\s*idleRef\.current!\.hold\("lyrics", false\);/);
  const row = parts.slice(parts.indexOf("export function ControlRow("), parts.indexOf("export function SlimVolume("));
  // The heart is the first child, the lyrics toggle the last; Play stays in the middle.
  assert.ok(row.indexOf("<LikeButton") < row.indexOf('icon("shuffle"') && row.indexOf('icon("repeat"') < row.indexOf('icon("lyrics"'));
  assert.match(row, /props\.lyrics\.shown \? " amIconOn npLyricsToggle" : " amIconDim npLyricsToggle"/);
  for (const locale of Object.keys(catalog)) for (const key of ["lyricsShow", "lyricsHide"]) assert.ok(catalog[locale].qam[key], `${locale}.${key}`);
});

// ---- AV5 ----

test("AV5: Quick Access lists are a window that grows near its end (one state change per step, none per scroll)", () => {
  assert.equal(qam.firstListWindow(500), qam.QAM_LIST_FIRST);
  assert.equal(qam.firstListWindow(7), 7);
  assert.equal(qam.grownListWindow(30, 5, 500), 30, "far from the end: unchanged");
  assert.equal(qam.grownListWindow(30, 30 - qam.QAM_LIST_LEAD, 500), 30 + qam.QAM_LIST_STEP);
  assert.equal(qam.grownListWindow(480, 479, 500), 500, "never past the list");
  assert.equal(qam.grownListWindow(500, 499, 500), 500);
  assert.equal(qam.grownListWindow(0, -1, 500), qam.QAM_LIST_FIRST);
  assert.ok(qam.QAM_LIST_FIRST <= 40 && qam.QAM_LIST_STEP <= 40);
  const list = ytm.slice(ytm.indexOf("const QamList = memo("), ytm.indexOf("/**\n * The list a row or a tab opens, inside Quick Access"));
  assert.match(list, /if \(next !== shownRef\.current\) \{ shownRef\.current = next; setShown\(next\); \}/);
  assert.match(list, /<Focusable className="npQamList amHairList" flow-children="vertical">/);
  assert.doesNotMatch(ytm, /requestAnimationFrame\(\(\) => setVisibleRows/);
});

test("AV5: rows are memoised on plain values with stable keys; pictures lazy in a fixed box; the D-pad walks the list", () => {
  assert.match(ytm, /const QamListRow = memo\(function QamListRow\(/);
  assert.match(ytm, /const QamList = memo\(function QamList\(/);
  assert.match(ytm, /<CoverImage urls=\{imageCandidates\(item\)\} more=\{itemArtLoader\(item\)\} lazy glyph=/);
  assert.match(ytm, /`\.npQamListArt\{position:relative;flex:none;width:40px;height:40px;[^`]*contain:strict\}`/);
  assert.match(ytm, /key=\{`\$\{item\?\.type\}-\$\{item\?\.id \?\? item\?\.videoId\}-\$\{index\}`\}/);
  // The rows are Focusable (as Up Next's), the activation one stable callback reading the latest handlers.
  assert.match(ytm, /className="amFocus amRow npQamListRow npMediaResultButton"/);
  assert.match(ytm, /const activateRow = useCallback\(\(items: any\[\], index: number, asQueue: boolean, pick: PickKind, playlistId: string\) => \{/);
  assert.match(ytm, /<QamList key=\{listKey \|\| undefined\} items=\{limit === Infinity \? items : items\.slice\(0, limit\)\}/);
  // The progress bar moves by transform only.
  assert.match(ytm, /style=\{\{ transform: `scaleX\(\$\{listened\}\)` \}\}/);
});

test("rules: no :has() anywhere; new transitions are transform / opacity only", () => {
  for (const name of readdirSync(new URL("../src/", import.meta.url)).filter((file) => /\.tsx?$/.test(file))) assert.ok(!read(name).includes(":has("), name);
  const listCss = ytm.slice(ytm.indexOf("export const QAM_LIST_CSS = ["), ytm.indexOf("type QamRowActivate"));
  assert.doesNotMatch(listCss, /transition/);
});
