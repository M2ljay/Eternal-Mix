// Awesome Mix 1.6.0 (Core 3.4.26: AN4, AN7, AM9): Now Playing seek pills, centring, Up Next slide, lyrics; one marker on
// the full-screen tab row; Home tile art; Quick Access Library / Podcasts from cache.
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
const lyrics = load("lyricsModel.ts");
const chain = load("coverChain.ts");
const qam = load("qamModel.ts");
const index = read("index.tsx");
const parts = read("coreParts.tsx");
const panel = read("lyricsPanel.tsx");
const ytm = read("youtubeMusic.tsx");
const rows = read("mediaRows.tsx");
const css = index.slice(index.indexOf("const FULLSCREEN_CORE_CSS = ["), index.indexOf("function queueImage("));
const route = index.slice(index.indexOf("function FullscreenRoute()"), index.indexOf("function LocalMusicBigPictureRoute()"));

test("AN4: the seek pills keep the short line under the label, inside the pill", () => {
  const rule = css.split("\n").find((line) => line.includes(".npFullscreenSeek .amIcon{"));
  assert.ok(rule, "seek pill rule");
  // bottom padding >= 13 px: the 28 x 3 line sits 4 px up, so 7 px of the pill under the text stay clear for it.
  const bottom = rule.match(/padding:max\(\d+px,[^ ]+ max\(\d+px,[^ ]+ max\((\d+)px,/);
  assert.ok(bottom, rule);
  assert.ok(Number(bottom[1]) >= 13, `bottom padding ${bottom[1]} px`);
  // The line itself is Core's short line (28 x 3, centred), not a full-width underline.
  assert.match(read("mixFocus.ts"), /export const MIX_SHORT_LINE = \{ widthPx: 28, heightPx: 3, bottomPx: 4 \} as const;/);
  assert.match(parts, /shortFocusRules\("\.amIcon"\)/);
});

test("AN4: cover, play button and volume track share one centre line", () => {
  // The speaker and the "20%" take the same width, so the track between them is centred.
  assert.match(css, /`\.npFullscreenVolume \.amVolume>svg:first-child\{width:max\(38px,\$\{u\(40\)\}\)!important\}`/);
  assert.match(parts, /width: uMin\(40, 38\), textAlign: "right"/);
  // Cover and controls are both centred on the stage (left: 50% minus half their width).
  assert.match(css, /\.npFullscreenCover\{position:absolute;left:calc\(50% - \$\{u\(STAGE\.cover \/ 2\)\}\)/);
  assert.match(css, /\.npFullscreenControls\{position:absolute;left:calc\(50% - \$\{u\(STAGE\.controlsWidth \/ 2\)\}\)/);
  const rects = stage.stageRects({ drawerOpen: false, listening: false });
  assert.equal(rects.cover.left + rects.cover.width / 2, rects.controls.left + rects.controls.width / 2);
  // The heart has a hidden twin at the right end, so Play is the middle of the row (1.6.1, AV4: the lyrics toggle stands
  // there when it shows, and the twin then stands at the left when there is no heart).
  assert.match(parts, /const twin = <span aria-hidden="true" className="amIcon" style=\{\{ visibility: "hidden" \}\}>/);
  assert.match(parts, /\{props\.like \? <LikeButton like=\{props\.like\} size=\{iconSize\} minPx=\{20\} \/> : props\.lyrics \? twin : null\}/);
  assert.match(parts, /: props\.like \? twin : null\}/);
});

test("AN4: Up Next slides with one transform, ease-out, 240-320 ms, and its list ends above the hints", () => {
  assert.ok(stage.DRAWER_MOTION_MS >= 240 && stage.DRAWER_MOTION_MS <= 320);
  assert.match(stage.DRAWER_EASE, /^cubic-bezier\(/);
  const drawer = css.split("\n").find((line) => line.includes("`.npFsDrawer{"));
  assert.match(drawer, /transition:transform \$\{DRAWER_MOTION_MS\}ms \$\{DRAWER_EASE\}\}/);
  assert.ok(!/opacity/.test(drawer), "no fade");
  assert.match(drawer, /padding:\$\{u\(96\)\} 0 \$\{u\(drawerBottomPadding\(\)\)\}/);
  assert.match(css, /`\.npFsDrawerList\{flex:1 1 auto;min-height:0;/);
  assert.ok(stage.STAGE.boardHeight - stage.drawerBottomPadding() <= stage.STAGE.hintsTop - 16, "the list stops above the hints");
  // The stage moves on the drawer's time.
  assert.match(css, /`\.npFsStage\{[^`]*transition:transform \$\{DRAWER_MOTION_MS\}ms \$\{DRAWER_EASE\}\}`/);
  // The rows stay drawn while it slides out, then go.
  assert.match(route, /drawerLeaveTimer\.current = window\.setTimeout\(\(\) => setDrawerLeaving\(false\), DRAWER_MOTION_MS \+ 60\)/);
  // Focused rows: the row form (#4B545D plate, crimson bar in the gutter).
  assert.match(route, /className=\{`amFocus amRow npFsQueueRow/);
  const focus = load("coreFocus.ts");
  assert.equal(focus.CORE_FOCUS.fill, "#4B545D");
  assert.equal(focus.CORE_FOCUS.edge.widthPx, 3);
});

test("lyrics: the model (timed window, plain preview, Read all, cache)", () => {
  const timed = lyrics.normalizeLyrics({ videoId: "v1", status: "timed", lines: [{ text: "b", start: 3000, end: 4000 }, { text: "a", start: 1000, end: 2000 }] }, "v1");
  assert.deepEqual(timed.lines.map((line) => line.text), ["a", "b"]);
  assert.equal(lyrics.activeLyricLine(timed.lines, 0), -1);
  assert.equal(lyrics.activeLyricLine(timed.lines, 1000), 0);
  assert.equal(lyrics.activeLyricLine(timed.lines, 2900), 1, "leads by LYRICS_LEAD_MS");
  assert.equal(lyrics.lyricsWindowOffset(0, 20), 0);
  assert.equal(lyrics.lyricsWindowOffset(10, 20), 8);
  assert.equal(lyrics.lyricsWindowOffset(19, 20), 20 - lyrics.LYRICS_WINDOW);
  assert.equal(lyrics.normalizeLyrics({ videoId: "other", status: "plain", lines: [{ text: "x" }] }, "v1").status, "none", "an answer for another song");
  assert.equal(lyrics.normalizeLyrics({ videoId: "v1", status: "plain", lines: [{ text: " " }] }, "v1").status, "none");
  const long = { videoId: "v", status: "plain", lines: Array.from({ length: 30 }, (_, i) => ({ text: `l${i}` })) };
  assert.equal(lyrics.needsReadAll(long), true);
  assert.equal(lyrics.lyricsView({ youtubeSong: true, loading: false, lyrics: long }).lines.length, lyrics.LYRICS_PREVIEW);
  assert.equal(lyrics.needsReadAll({ ...long, lines: long.lines.slice(0, 5) }), false);
  assert.equal(lyrics.lyricsView({ youtubeSong: false, loading: false, lyrics: long }).state, "hidden");
  assert.equal(lyrics.lyricsView({ youtubeSong: true, loading: true, lyrics: null }).state, "loading");
  assert.equal(lyrics.lyricsView({ youtubeSong: true, loading: false, lyrics: { videoId: "v", status: "none", lines: [] } }).state, "none");
  const cache = lyrics.createLyricsCache(2);
  cache.set("a", timed); cache.set("b", timed); cache.set("c", timed);
  assert.equal(cache.get("a"), null);
  assert.equal(cache.size(), 2);
});

test("lyrics: the panel on the stage, reachable by the controller, no scroll trap", () => {
  // Left from the heart (the leftmost control) reaches "Read all"; Right comes back.
  assert.match(route, /onLeftEdge=\{\(\) => \{ if \(wakeOnInput\(\)\) return; if \(!lyricsShown\) return; try \{ lyricsReadAllRef\.current\?\.focus\?\.\(\); \}/);
  assert.match(parts, /props\.onLeftEdge && event\?\.detail\?\.button === GamepadButton\.DIR_LEFT && atLeftmost\(\)/);
  assert.match(panel, /onRightEdge: \(\) => void;/);
  // The stage holds no focusable scroller: the only focusable is "Read all"; the full view scrolls by D-pad and B closes.
  assert.match(panel, /className="amFocus amGhost npFsLyricsMore npFullscreenControlsFade"/);
  assert.match(panel, /onCancelButton=\{\(event: any\) => \{ event\?\.stopPropagation\?\.\(\); close\(\); \}\}/);
  assert.match(panel, /box\.scrollBy\(\{ top: \(button === GamepadButton\.DIR_DOWN \? 1 : -1\) \* readAllStep\(box\.clientHeight\)/);
  // The timed window moves with a transform only.
  assert.match(panel, /\.npFsLyricsLines\{transform:translate3d\(0,0,0\);transition:transform \.45s/);
  // The idle countdown holds while the full view is open; the panel fades with the drawer open.
  assert.match(route, /onOpenChange=\{\(open\) => idleRef\.current!\.hold\("lyrics", open\)\}/);
  assert.match(panel, /\.npFsDrawerOpen \.npFsLyrics/);
  // It never overlaps the cover, the words or the controls.
  const rects = stage.stageRects({ drawerOpen: false, listening: false });
  for (const key of ["cover", "controls", "words"]) assert.equal(stage.overlaps(rects.lyrics, rects[key]), false, key);
  assert.equal(stage.stageRects({ drawerOpen: true, listening: false }).lyrics, null);
  // Only YouTube Music songs: not podcasts, uploads, local files.
  assert.match(panel, /String\(track\?\.sourceKey \?\? ""\) !== "youtubeMusic" \|\| track\?\.isPodcast \|\| track\?\.isUpload/);
  // Every locale names the five strings.
  const catalog = JSON.parse(read("locales.json"));
  for (const locale of Object.keys(catalog)) for (const key of ["lyrics", "lyricsReadAll", "lyricsNone", "lyricsLoading", "lyricsClose"]) assert.ok(catalog[locale].qam[key], `${locale}.${key}`);
  assert.equal(catalog.en.qam.lyricsNone, "No lyrics for this song");
});

test("AM9: one marker on the full-screen tab row", () => {
  const tabs = parts.slice(parts.indexOf("export function TextTabs("), parts.indexOf("/** Awesome Mix's mark"));
  // Focus resting on a tab opens it (Steam's behaviour); focus follows the open tab when it changes.
  assert.match(tabs, /settle\.current = window\.setTimeout\(\(\) => \{ settle\.current = undefined; onSelect\(tab\.key\); \}, TAB_FOCUS_SETTLE_MS\)/);
  assert.match(tabs, /if \(inRow && !target\.contains\(active\) && !target\.classList\.contains\("gpfocus"\)\) \{\n\s*try \{ target\.focus\(\); \}/);
  // While focus is in the row, only the focused tab shows the line.
  assert.match(parts, /`\.amTextTabs:is\(:focus-within,\.gpfocuswithin\) \.amTextTab\$\{B\}\.amTabActive:not\(:focus\):not\(\.gpfocus\)::after\{background:transparent!important\}`/);
  // Both full-screen pages use it; a Settings tab that would leave the page opens only with A.
  assert.match(ytm, /noFocusSelect=\{renderSettings \? \[\] : \["settings"\]\}/);
  assert.match(read("localMusic.tsx"), /noFocusSelect=\{renderSettings \? \[\] : \["settings"\]\}/);
});

test("AM9: Home tiles run the cover chain with each kind's own picture source", () => {
  assert.match(rows, /export function itemArtLoader\(item: any\)/);
  assert.match(rows, /python\.youtubeMusicGetItemArt\(kind, id\)/);
  assert.match(rows, /<CoverImage urls=\{imageCandidates\(item\)\} more=\{itemArtLoader\(item\)\}/);
  // A picture that hangs or answers blank moves the chain on.
  assert.equal(chain.isBlankImage(1, 1), true);
  assert.equal(chain.isBlankImage(226, 226), false);
  assert.ok(chain.COVER_STALL_MS >= 4000 && chain.COVER_STALL_MS <= 10000);
  assert.match(parts, /if \(isBlankImage\(image\.naturalWidth, image\.naturalHeight\)\) skip\(url\);/);
  assert.match(parts, /if \(lazy \|\| !url \|\| loadedUrl === url \|\| \(exhausted && proxied\)\) return;/);
});

test("AN7: Quick Access Library / Podcasts draw from what is known at once and refresh behind", () => {
  // 1.6.1 (AV5): the per-frame growth to the whole list is gone; the list is a window (core3427-mix-1.6.1.test.mjs).
  assert.equal(qam.nextVisibleRows, undefined);
  assert.equal(qam.firstListWindow(5), 5);
  const store = new Map();
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) };
  qam.writeLibraryPeek(storage, "tracks", { items: Array.from({ length: 80 }, (_, i) => ({ id: i })), next: "x", total: 400 });
  assert.equal(qam.readLibraryPeek(storage, "tracks").items.length, qam.LIBRARY_PEEK_ITEMS);
  qam.writeLibraryPeek(storage, "artists", { artists: { items: [{ id: "UC1" }] } });
  assert.deepEqual(qam.readLibraryPeek(storage, "artists"), { artists: { items: [{ id: "UC1" }] } });
  qam.clearLibraryPeeks(storage, ["tracks", "artists"]);
  assert.equal(qam.readLibraryPeek(storage, "tracks"), null);
  assert.ok(qam.LIBRARY_PEEK_PREFIX.startsWith("nowPlaying."), "the upstream storage prefix");
  // The view reads the shown section's list in render: session cache, else state for that section, else the peek.
  assert.match(ytm, /const library = youtubeMusicLibrarySessionCache\.get\(shownSection\)\n\s*\?\? \(libraryState\?\.section === shownSection \? libraryState\.value : null\)\n\s*\?\? readLibraryPeek\(storage\(\), shownSection\);/);
  // A known list stays on screen while the refresh runs, silently (no spinner, no toast).
  assert.match(ytm, /void python\.youtubeMusicGetLibrary\(section, 120\)\.then\(\(result\) => \{ if \(result\?\.ok\) apply\(result\.data \?\? \{\}\); \}\)\.catch\(\(\) => undefined\);/);
  // "Nothing here yet" only for a real answer; before one, a loading line.
  assert.match(ytm, /: library \? \(shownSection === "episodes" \? episodesEmpty\(\) : empty\(\)\) : <div style=\{\{ padding: "12px 8px", textAlign: "center", color: CORE\.hint, fontSize: uMin\(15, 13\) \}\}>\{t\.loadingYouTubeMusic\}<\/div>\)/);
  // First rows at once (1.6.1, AV5: a window that grows only as focus nears its end).
  assert.match(ytm, /renderRows\(items, isTrackListSection\(shownSection\), "list", "", Infinity, shownSection\)/);
  assert.doesNotMatch(ytm, /setVisibleRows/);
});

test("rules: no :has(), the new motion is transform / opacity only", () => {
  for (const name of readdirSync(new URL("../src/", import.meta.url)).filter((file) => /\.tsx?$/.test(file))) assert.ok(!read(name).includes(":has("), name);
  const lyricsCss = panel.slice(panel.indexOf("export const LYRICS_CSS"), panel.indexOf("].join"));
  for (const match of lyricsCss.matchAll(/transition:([^;}"`]+)/g)) {
    for (const part of match[1].replace(/\([^)]*\)/g, "()").split(",")) assert.match(part.trim(), /^(transform|opacity)\b/, part);
  }
});
