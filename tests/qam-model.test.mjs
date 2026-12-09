import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync as readFileSyncRaw } from "node:fs";
const readFileSync = (path, ...rest) => { const text = readFileSyncRaw(path, ...rest); return typeof text === "string" ? text.replace(/\r\n/g, "\n") : text; }; // sources are read line-ending agnostic (a CRLF checkout, core.autocrlf=true)
import ts from "typescript";

const source = readFileSync(new URL("../src/qamModel.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const mod = { exports: {} };
new Function("module", "exports", js)(mod, mod.exports);
const m = mod.exports;
const read = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");

function store() {
  const map = new Map();
  return { map, getItem: (key) => (map.has(key) ? map.get(key) : null), setItem: (key, value) => map.set(key, String(value)) };
}

test("speed dial pages: 3 x 3, at most 3 pages, L1 / R1 wrap", () => {
  assert.equal(m.DIAL_PAGE_SIZE, 9);
  assert.equal(m.dialPageCount(0), 0);
  assert.equal(m.dialPageCount(9), 1);
  assert.equal(m.dialPageCount(10), 2);
  assert.equal(m.dialPageCount(40), 3);
  const items = Array.from({ length: 22 }, (_, index) => index);
  assert.deepEqual(m.dialPage(items, 0), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(m.dialPage(items, 2), [18, 19, 20, 21]);
  assert.deepEqual(m.dialPage(items, 7), [18, 19, 20, 21]);
  assert.equal(m.stepPage(0, 1, 3), 1);
  assert.equal(m.stepPage(2, 1, 3), 0);
  assert.equal(m.stepPage(0, -1, 3), 2);
  assert.equal(m.stepPage(0, 1, 1), 0);
  assert.equal(m.pageLabel(0, 3), "1 / 3");
  assert.equal(m.pageLabel(0, 1), "");
  // Focus keeps its slot, or moves to the last tile of a shorter page.
  assert.equal(m.focusSlotAfterPaging(7, 9), 7);
  assert.equal(m.focusSlotAfterPaging(7, 4), 3);
  assert.equal(m.focusSlotAfterPaging(0, 0), -1);
});

test("sign-in state: account rows hide while signed out, public ones stay", () => {
  assert.equal(m.normalizeAuthState({ state: "expired" }), "expired");
  assert.equal(m.normalizeAuthState("bogus"), "unknown");
  assert.equal(m.needsSignIn("expired"), true);
  assert.equal(m.needsSignIn("signed_out"), true);
  assert.equal(m.needsSignIn("unknown"), false);
  const out = m.ytmVisibility("expired");
  assert.deepEqual([out.playlists, out.home, out.library, out.podcasts, out.newEpisodes], [false, false, false, false, false]);
  assert.deepEqual([out.search, out.newReleases, out.continueListening], [true, true, true]);
  const inside = m.ytmVisibility("signed_in");
  assert.ok(Object.values(inside).every(Boolean));
});

test("Resume: the last song per source, under the nowPlaying prefix, never the whole queue", () => {
  const storage = store();
  assert.match(m.LAST_PLAYED_PREFIX, /^nowPlaying\./);
  assert.equal(m.recallLastPlayed(storage, "youtubeMusic"), null);
  const track = { id: "v1", videoId: "v1", name: "Song", sourceKey: "youtubeMusic", artists: [{ name: "Artist", id: "UC1" }],
    album: { id: "MPRE1", name: "Album", images: [{ url: "https://x/a.jpg", width: 60, height: 60 }] },
    images: [{ url: "https://x/s.jpg", width: 120, height: 120 }, { url: "https://x/l.jpg", width: 544, height: 544 }], queue: ["nope"] };
  m.rememberLastPlayed(storage, track);
  const record = m.recallLastPlayed(storage, "youtubeMusic");
  assert.deepEqual([record.name, record.artist, record.album, record.image], ["Song", "Artist", "Album", "https://x/l.jpg"]);
  assert.equal(record.track.queue, undefined);
  assert.equal(m.recallLastPlayed(storage, "localMusic"), null);
  assert.deepEqual(m.resumeText(record), { song: "Song", artist: "Artist" });
  assert.equal(m.lastPlayedFrom({ id: "", name: "x" }), null);
  storage.setItem(`${m.LAST_PLAYED_PREFIX}youtubeMusic`, "{broken");
  assert.equal(m.recallLastPlayed(storage, "youtubeMusic"), null);
});

test("Resume times: the known length, and the saved position when one is known", () => {
  assert.deepEqual(m.resumeTiming(null), { position: 0, length: 0 });
  const song = { track: { duration_ms: 213000 } };
  assert.deepEqual(m.resumeTiming(song), { position: 0, length: 213000 });
  assert.deepEqual(m.resumeTiming(song, null), { position: 0, length: 213000 });
  const episode = { track: { duration_ms: 0, isPodcast: true } };
  assert.deepEqual(m.resumeTiming(episode, { played: false, positionMs: 61000, lengthMs: 3600000 }), { position: 61000, length: 3600000 });
  assert.deepEqual(m.resumeTiming({ track: { duration_ms: 1000 } }, { positionMs: 5000 }), { position: 1000, length: 1000 });
  assert.deepEqual(m.resumeTiming(song, { played: true, positionMs: 0, lengthMs: 0 }), { position: 0, length: 213000 });
  assert.deepEqual(m.resumeTiming({ track: {} }, { positionMs: 9000 }), { position: 0, length: 0 });
  // The record keeps the length it was given.
  const storage = store();
  m.rememberLastPlayed(storage, { id: "v2", name: "Plug Walk", sourceKey: "youtubeMusic", duration_ms: 172000, artists: [{ name: "Rich The Kid" }] });
  assert.deepEqual(m.resumeTiming(m.recallLastPlayed(storage, "youtubeMusic")), { position: 0, length: 172000 });
});

test("Resume keeps the full now-playing hero at the top (no collapsed row) in the panel and the full view", () => {
  const index = read("index.tsx");
  const content = index.slice(index.indexOf("function Content()"), index.indexOf("function NowPlayingTitle()"));
  assert.doesNotMatch(content, /ResumeRow|\{hasTrack \? \(\s*</);
  assert.doesNotMatch(read("coreParts.tsx"), /export function ResumeRow/);
  const root = content.slice(content.indexOf('className={`npQamRoot'));
  assert.ok(root.indexOf("<NowPlayingHero") < root.indexOf("<PeerTabs"));
  assert.match(content, /if \(!hasTrack\) \{ resumeLast\(\); return; \}/);
  assert.match(content, /const trackLength = hasTrack \? Number\(current\?\.length \|\| 0\) : resumeTimes\.length;/);
  assert.match(read("youtubeMusic.tsx"), /: resumeTimes\.length;/);
  // The tracker keeps the audio's length when the track has none.
  assert.match(index, /duration_ms: length \}\)/);
});

test("Up next: the tracks after the current one", () => {
  assert.deepEqual(m.upNext([1, 2, 3, 4], 1, 8), [3, 4]);
  assert.deepEqual(m.upNext([1, 2, 3], 2), []);
  assert.deepEqual(m.upNext(null, 0), []);
  assert.equal(m.formatClock(221000), "3:41");
});

test("Quick Access (1.4.0): Now Playing hero, then the five peer tabs (Up next first); no Settings tab, no Big Picture row", () => {
  const index = read("index.tsx");
  const content = index.slice(index.indexOf("function Content()"), index.indexOf("function NowPlayingTitle()"));
  const root = content.slice(content.indexOf('className={`npQamRoot'));
  const order = ["<NowPlayingHero", "progress={{", "controls={{", "volume={{", "<PeerTabs", "{tabBody()}"];
  let at = -1;
  for (const marker of order) {
    const next = root.indexOf(marker);
    assert.ok(next > at, `${marker} out of order`);
    at = next;
  }
  // Core's 3.4.11 tour 53: the hero is as tall as what it holds (a 55vh minimum left ~85 px of empty card between the
  // track's text and the scrubber); Music volume sits right under the controls.
  assert.doesNotMatch(root, /minHeight=/);
  assert.match(root, /label: qT\.musicVolume/);
  // Game soundtrack is not in the panel any more (the user asked); the toast stays.
  assert.doesNotMatch(content, /GameSoundtrack/);
  assert.doesNotMatch(read("gameSoundtrackPanel.tsx"), /export function GameSoundtrackEntry/);
  assert.match(index, /startGameSoundtrack\(/);
  // The peer tabs (Option B): Up next (first and open by default), Speed Dial, Search, Library, Podcasts. Settings is
  // not a Quick Access tab any more: it is a tab of the full-screen pages, which carry every setting (Appearance too).
  const tabs = content.slice(content.indexOf("const tabs: PeerTab[]"), content.indexOf("const shownTab"));
  const keys = [...tabs.slice(0, tabs.indexOf("] : activeServiceKey")).matchAll(/key: "([a-zA-Z]+)"/g)].map((match) => match[1]);
  // 1.4.1 (AC11): Search is part of Library: four tabs.
  assert.deepEqual(keys, ["upNext", "speedDial", "library", "podcasts"]);
  assert.match(content, /useState<QamTab>\("upNext"\)/);
  assert.doesNotMatch(tabs, /key: "settings"/);
  assert.doesNotMatch(index, /function SettingsView\(|<SettingsView/);
  assert.doesNotMatch(content, /showSettings|setShowSettings/);
  const settings = index.slice(index.indexOf("function FullscreenSettingsBody("), index.indexOf("type QamTab"));
  assert.match(settings, /<h2 style=\{heading\}>\{t\.appearanceSection\}<\/h2>/);
  assert.match(settings, /onSelect=\{\(key\) => setMixTheme\(key as MixTheme\)\}/);
  // No fullscreen icon in the player and no Big Picture row at the bottom; the cover opens the full-screen page.
  assert.doesNotMatch(content, /FiMaximize2|FiTv|ytT\.bigPicture|key: "fullscreen"|<ActionRow/);
  assert.match(content, /onCover: navigateToYouTubeMusicBigPicture, label: qT\.fullScreen/);
  assert.match(content, /snapshot\.players\.length > 1/);
  assert.match(content, /qT\.otherSources|externalApps\.map/);
  assert.doesNotMatch(content, /<CoverBox|wideButtonStyle|splitWideButtonStyle/);
});

test("Search shows Recent music before anything is typed (panel and full-screen page)", () => {
  const storage = store();
  assert.match(m.RECENT_TRACKS_PREFIX, /^nowPlaying\./);
  assert.deepEqual(m.recallRecentTracks(storage, "youtubeMusic"), []);
  for (let i = 0; i < 15; i += 1) m.rememberRecentTrack(storage, { id: `v${i}`, name: `Song ${i}`, sourceKey: "youtubeMusic", artists: [{ name: "A" }] });
  m.rememberRecentTrack(storage, { id: "v3", name: "Song 3", sourceKey: "youtubeMusic", artists: [{ name: "A" }] });
  const recent = m.recallRecentTracks(storage, "youtubeMusic");
  assert.equal(recent.length, m.RECENT_TRACKS_MAX);
  assert.deepEqual(recent.slice(0, 3).map((record) => record.id), ["v3", "v14", "v13"]);
  assert.equal(m.recallRecentTracks(storage, "localMusic").length, 0);
  storage.setItem(`${m.RECENT_TRACKS_PREFIX}youtubeMusic`, "{broken");
  assert.deepEqual(m.recallRecentTracks(storage, "youtubeMusic"), []);
  const ytm = read("youtubeMusic.tsx");
  assert.equal((ytm.match(/recallRecentTracks\(storage\(\), "youtubeMusic"\)/g) ?? []).length, 2);
  assert.equal((ytm.match(/q\.recentMusic\b/g) ?? []).length, 2);
  assert.match(read("index.tsx"), /rememberRecentTrack\(safeStorage\(\)/);
});

test("the full-screen page (1.4.0): four text tabs, no L1 / R1 glyphs on them, the mini player, Settings inline", () => {
  const ytm = read("youtubeMusic.tsx");
  const page = ytm.slice(ytm.indexOf("export function YouTubeMusicBigPicture"));
  assert.match(ytm, /const PAGE_TABS: BrowserTab\[\] = \["home", "library", "podcasts", "settings"\];/);
  assert.match(page, /<TextTabs tabs=\{pageTabs\}/);
  assert.doesNotMatch(page, /npYtmPadHint|>L1<|>R1</, "no glyphs on the tab row");
  assert.match(page, /\{miniPlayer\(\)\}/);
  assert.match(page, /renderSettings \? renderSettings\(\)/);
  assert.doesNotMatch(page, /amWide[^\n]*onOpenVisualizer|FaExpandArrowsAlt|className="npYtmHeroColumn"/);
  // Home: Speed Dial, Keep listening (16:9 cards), YouTube Music's own shelves, Explore, then the rest.
  const home = page.slice(page.indexOf("const renderHome = () =>"), page.indexOf("const searchFor ="));
  const order = ["speedDial(signedOut)", "t.keepListening", "homeSections.map", "t.explore", "t.yourPlaylists", "t.newReleases, newReleases", "q.recentMusic"];
  let at = -1;
  for (const marker of order) { const next = home.indexOf(marker); assert.ok(next > at, `${marker} out of order`); at = next; }
  // Library: the five filters, the sort toggle and the search field in one row; recent searches under the empty field.
  const library = page.slice(page.indexOf("const renderLibrary = () =>"), page.indexOf("const renderPodcasts = () =>"));
  assert.match(library, /\["playlists", "tracks", "albums", "artists", "podcasts"\]/);
  assert.match(library, /\{sortPill\(\)\}/);
  assert.match(library, /className="npYtmSearchBox"/);
  assert.match(library, /!searchResults && !query\.trim\(\) && recentSearches\.length/);
  assert.match(library, /\.\.\.pinned, \.\.\.liked, \.\.\.rest\.filter\(\(item\) => !isLiked\(item\)\)/, "Liked Music and New episodes pinned");
  assert.match(read("index.tsx"), /renderSettings=\{\(\) => <FullscreenSettingsBody inline/);
});

test("Your Music's full-screen page has the same layout: text tabs, the mini player, Settings inline", () => {
  const local = read("localMusic.tsx");
  const page = local.slice(local.indexOf("export function LocalMusicBigPicture"));
  assert.match(local, /const PAGE_TABS: PageTab\[\] = \["home", "library", "queue", "settings"\];/);
  assert.match(page, /<TextTabs tabs=\{pageTabs\}/);
  assert.match(page, /\{miniPlayer\(\)\}/);
  assert.match(page, /renderSettings \? renderSettings\(\)/);
  assert.match(page, /q\.recentMusic/);
  assert.match(page, /className="npLocalSearchBox"/);
  // No homemade player card, hero column, Fullscreen button, L1 / R1 glyphs or square-ish pills left; no fade-in on mount.
  assert.doesNotMatch(page, /function playerCard|FaExpandArrowsAlt|npLocalAppVolume"|borderRadius: 999, opacity|npLocalHeroColumn|npLocalPadHint|npLocalTabEnter/);
  assert.match(read("index.tsx"), /<LocalMusicBigPicture[^\n]*renderSettings=\{\(\) => <FullscreenSettingsBody inline/);
});

test("Core look: no outline ring on focus, Core page class kept, Core Starfield is the default effect", () => {
  const parts = read("coreParts.tsx");
  assert.doesNotMatch(parts, /outline:\s*\d+px solid/);
  assert.doesNotMatch(parts, /box-shadow:0 0 0 2px/);
  // Core's one focus standard (coreFocus.ts, copied from Core): no lift, no brightness filter, no glow.
  assert.doesNotMatch(parts, /translateY\(|brightness\(/);
  assert.match(parts, /from "\.\/coreFocus"/);
  for (const color of ["#1A1D21", "#2A2F36", "#E0314A", "#EA5A68", "#D6DCE4", "#9AA4AE"]) {
    assert.ok(read("corePalette.ts").includes(color), color);
  }
  // Mark IV: the old crimson and steel are gone from every view.
  for (const name of ["index.tsx", "youtubeMusic.tsx", "localMusic.tsx", "mediaRows.tsx", "coreParts.tsx", "corePalette.ts", "speedDialPanel.tsx"]) {
    assert.doesNotMatch(read(name), /#D7263D|#C9D1D9/i, name);
  }
  // The middle-ground corners: cards 10, buttons and rows 9, art 10; toggles are pills.
  assert.match(read("corePalette.ts"), /CORE_RADII = \{ card: 10, control: 9, art: 10 \}/);
  assert.match(read("corePalette.ts"), /\.amToggleRail\{[^`]*border-radius:999px/);
  assert.match(parts, /\.amRow\{[^`]*border-radius:\$\{R\.control\}px/);
  assert.match(parts, /\.amHero\{[^`]*border-radius:\$\{R\.card\}px/);
  assert.match(read("youtubeMusic.tsx"), /npYtmTvRoot npFullscreenRoot awesome-mix-core-page/);
  // 1.4.0: Core's starfield is the default backdrop; Glow and the particles stay as choices.
  assert.match(read("index.tsx"), /const defaultFullscreenEffect: FullscreenEffectKey = "starfield";/);
  assert.match(read("index.tsx"), /\{ key: "starfield" \},\r?\n\s*\{ key: "particleField" \}/);
  assert.match(read("index.tsx"), /\{ key: "glow" \}/);
  assert.doesNotMatch(read("corePalette.ts"), /"--mix-focus": `0 0 0 2px/);
});

test("the sign-in message: plain words, a sign-in button, both in the panel and the full view", () => {
  const locales = JSON.parse(read("locales.json"));
  assert.equal(locales.en.qam.signInExpired, "YouTube Music sign-in expired — sign in again in Settings");
  for (const name of ["index.tsx", "youtubeMusic.tsx"]) assert.match(read(name), /<SignInNotice/, name);
  assert.match(read("ytmAuth.ts"), /startYouTubeMusicBrowserAuth/);
  // Nothing in the interface reads cookies or the auth file.
  for (const name of ["ytmAuth.ts", "coreParts.tsx", "qamModel.ts"]) assert.doesNotMatch(read(name), /cookie|headers_raw|youtube-music\.json/i, name);
});

test("full-screen now playing keeps every button shortcut", () => {
  const index = read("index.tsx");
  const route = index.slice(index.indexOf("function FullscreenRoute()"), index.indexOf("function LocalMusicBigPictureRoute()"));
  // 1.6.1 (AV4): L1 / R1 volume, Y lyrics; the D-pad is Steam's (no layouts that take it over; the drawer keeps Left).
  for (const button of ["BUMPER_LEFT", "BUMPER_RIGHT", "SECONDARY", "OPTIONS", "TRIGGER_LEFT", "TRIGGER_RIGHT", "RSTICK_CLICK", "DIR_LEFT"]) {
    assert.match(route, new RegExp(`GamepadButton\\.${button}`), button);
  }
  assert.match(route, /ms: IDLE_MS,/, "1.5.0 (AJ1): the 12 s idle timer");
  assert.match(route, /npFsDrawer/);
  assert.match(route, /isPodcastEpisode\(audio\.track\) \? 15 : 10/);
  assert.match(route, /isPodcastEpisode\(audio\.track\) \? 30 : 10/);
});

test("uploaded videos: an 'Artist - Title' name is shown split; other tracks unchanged", () => {
  const upload = { name: "Mario Judah - I Miss the Rage", artists: [{ name: "732zachary" }], videoType: "MUSIC_VIDEO_TYPE_UGC", sourceKey: "youtubeMusic" };
  assert.deepEqual(m.displayTrackNames(upload), { title: "I Miss the Rage", artist: "Mario Judah" });
  // No type and no album: treated as an upload too.
  assert.deepEqual(m.displayTrackNames({ name: "A – B", artists: [{ name: "x" }], sourceKey: "youtubeMusic", album: { id: "", name: "" } }), { title: "B", artist: "A" });
  // A song keeps its own name, dash and all.
  const song = { name: "Song - Remastered", artists: [{ name: "Band" }], videoType: "MUSIC_VIDEO_TYPE_ATV", sourceKey: "youtubeMusic", album: { id: "MPRE1", name: "Album" } };
  assert.deepEqual(m.displayTrackNames(song), { title: "Song - Remastered", artist: "Band" });
  assert.deepEqual(m.displayTrackNames({ name: "No dash here", artists: [{ name: "u" }], videoType: "MUSIC_VIDEO_TYPE_UGC" }), { title: "No dash here", artist: "u" });
  // Your Music and podcast episodes are never split.
  assert.deepEqual(m.displayTrackNames({ name: "A - B", artists: [{ name: "c" }], sourceKey: "localMusic" }), { title: "A - B", artist: "c" });
  assert.deepEqual(m.displayTrackNames({ name: "A - B", artists: [{ name: "c" }], sourceKey: "youtubeMusic", isPodcast: true }), { title: "A - B", artist: "c" });
  assert.deepEqual(m.displayTrackNames(null), { title: "", artist: "" });
});

test("recent searches: newest first, no duplicates, at most 8, local only", () => {
  const s = store();
  assert.deepEqual(m.recallRecentSearches(s), []);
  m.rememberSearch(s, "drake");
  m.rememberSearch(s, "x");
  m.rememberSearch(s, "Future");
  assert.deepEqual(m.rememberSearch(s, "DRAKE"), ["DRAKE", "Future"]);
  for (let i = 0; i < 12; i += 1) m.rememberSearch(s, `query ${i}`);
  const recent = m.recallRecentSearches(s);
  assert.equal(recent.length, 8);
  assert.equal(recent[0], "query 11");
  assert.ok([...s.map.keys()].every((key) => key.startsWith("nowPlaying:")));
  s.setItem(m.RECENT_SEARCHES_KEY, "not json");
  assert.deepEqual(m.recallRecentSearches(s), []);
});

test("tab title never grows: Core puts it in the Quick Access tab's column, above the player", () => {
  // CSS `flex` shorthand -> flex-grow: a bare number is the grow factor.
  const grow = (flex) => {
    if (flex === undefined || flex === "none" || flex === "auto" || flex === "initial") return flex === "auto" ? 1 : 0;
    if (typeof flex === "number") return flex;
    const first = String(flex).trim().split(/\s+/)[0];
    return /^[\d.]+$/.test(first) ? Number(first) : 0;
  };
  const style = m.QAM_TITLE_STYLE;
  assert.equal(grow(style.flex), 0);
  assert.equal(style.flexGrow ?? 0, 0);
  assert.equal(style.minWidth, 0);
  assert.equal(style.textOverflow, "ellipsis");
  // The 1.1.6 layout: a 705px tab column, content flex 1 (basis 0). A growing title took
  // 0.9 / 1.9 of it (334px, the snapshot's empty band); a fixed one leaves only its text.
  const column = 705;
  assert.equal(Math.round(column * grow(0.9) / (grow(0.9) + 1)), 334);
  assert.equal(column * grow(style.flex) / (grow(style.flex) + 1), 0);
  const index = read("index.tsx");
  const title = index.slice(index.indexOf("function NowPlayingTitle()"), index.indexOf("function duckForGamesEnabled()"));
  assert.match(title, /style=\{QAM_TITLE_STYLE\}/);
  assert.doesNotMatch(title, /\bflex(Grow)?:/);
});

test("tour 47: the tab's title is Awesome Mix; the source is a quieter label after it, never instead", () => {
  assert.deepEqual({ ...m.qamTitleParts("Awesome Mix", "YouTube Music") }, { title: "Awesome Mix", source: "YouTube Music" });
  assert.deepEqual({ ...m.qamTitleParts("Awesome Mix", "") }, { title: "Awesome Mix", source: "" });
  assert.deepEqual({ ...m.qamTitleParts("Awesome Mix", "awesome mix") }, { title: "Awesome Mix", source: "" }, "never the name twice");
  assert.ok(m.QAM_TITLE_SOURCE_STYLE.color !== m.QAM_TITLE_NAME_STYLE.color && /em$/.test(m.QAM_TITLE_SOURCE_STYLE.fontSize), "quieter (grey) and smaller than the title");
  const index = read("index.tsx");
  const title = index.slice(index.indexOf("function NowPlayingTitle()"), index.indexOf("function duckForGamesEnabled()"));
  assert.match(title, /qamTitleParts\(PLUGIN_DISPLAY_NAME, app \? appDisplayLabel\(app, t\) : ""\)/);
  assert.match(title, /<span style=\{QAM_TITLE_NAME_STYLE\}><CassetteIcon size="0\.95em" style=\{QAM_TITLE_ICON_STYLE\} \/>\{title\}<\/span>\{source \? <span style=\{QAM_TITLE_SOURCE_STYLE\}>\{source\}<\/span> : null\}/);
  assert.doesNotMatch(title, /: PLUGIN_DISPLAY_NAME;/, "the source no longer replaces the name");
});

test("tour 47: the L1 / R1 page hints are shoulder pills (radius half the height), in every view", () => {
  const parts = read("coreParts.tsx");
  assert.match(parts, /export function coreShoulderCss\(selector: string\): string \{/);
  assert.match(parts, /border-radius:\$\{Math\.round\(height \/ 2\)\}px/);
  assert.match(parts, /Math\.round\(chip\.fontPx \* 1\.6\)/, "the pill is sized to its text, never taller than the chip");
  for (const [file, selector] of [["speedDialPanel.tsx", ".npSpeedDialPadHint"]]) {
    const text = read(file);
    assert.ok(text.includes(`<style>{coreShoulderCss("${selector}")}</style>`), `${file}: ${selector} is a pill`);
    assert.ok(!text.includes(`coreChipCss("${selector}")`), `${file}: no square chip`);
  }
  // 1.4.0: no L1 / R1 glyphs on tab rows (the shelf's page badges stay).
  for (const [file, selector] of [["localMusic.tsx", "npLocalPadHint"], ["youtubeMusic.tsx", "npYtmPadHint"]]) assert.ok(!read(file).includes(selector), file);
});

test("tour 53: Core's focus standard, crimson accent, readable sizes, Back and title on one row", () => {
  const focusSource = read("coreFocus.ts");
  const coreCopy = focusSource.split("\n").slice(3).join("\n");
  assert.match(focusSource, /fill: "#4B545D"/);
  assert.match(focusSource, /bar: "#E0314A"/);
  assert.ok(coreCopy.includes("export function focusDeclarations(kind: CoreFocusKind"), "the standard's builder is Core's");
  const parts = read("coreParts.tsx");
  // Rows and sliders: the row form (left bar in its gutter); everything compact: the short line (Core 3.4.15).
  for (const selector of [".amRow", ".amScrub", ".amVolume"]) assert.ok(parts.includes("`" + selector + "${FOCUS}") && parts.includes("{${ROW_FOCUS}}"), `${selector} uses the row form`);
  for (const selector of [".amAction", ".amIcon", ".amTile", ".amWide", ".amRow.amChoice"]) assert.ok(parts.includes(`shortFocusRules("${selector}"`), `${selector} uses the short form`);
  // 1.3.4: the play button is a primary button (gunmetal at rest, crimson and the white short line on focus).
  assert.match(parts, /primaryFocusRules\("\.amPlay", \{ restFill: CORE\.gunmetalRaised, restText: CORE\.steel \}\)/);
  assert.match(parts, /shortFocusRules\("\.amTile", \{ art: true \}\)/);
  assert.match(parts, /className="amFocus amTile amHeroCover"/);
  // The play button: the control radius, the raised gunmetal plate at rest, no glow.
  assert.match(parts, /\.amPlay\{border-radius:\$\{R\.control\}px;background:\$\{CORE\.gunmetalRaised\}[^`]*box-shadow:none\}/);
  assert.doesNotMatch(parts, /rgba\(224,49,74/);
  // Text never shrinks below Core's floors in Quick Access (12 px labels and times, 13 px body).
  assert.match(parts, /export function uMin\(n: number, minPx: number\): string \{\n  return `max\(\$\{minPx\}px, \$\{u\(n\)\}\)`;/);
  for (const name of ["coreParts.tsx", "speedDialPanel.tsx"]) {
    for (const match of read(name).matchAll(/font-?[sS]ize:? ?\$?\{?uMin\([\d.* a-zA-Z+]+, (\d+)\)/g)) assert.ok(Number(match[1]) >= 10, `${name}: ${match[0]}`);
    assert.doesNotMatch(read(name), /font-?[sS]ize:? ?\$?\{?u\(\d+\)/, `${name}: a text size without a floor`);
  }
  assert.match(parts, /fontSize: uMin\(13, 12\), color: CORE\.hint, fontVariantNumeric: "tabular-nums"/, "the times");
  // Speed Dial tiles: the short line over the art, no ring, no lift.
  const dial = read("speedDialPanel.tsx");
  assert.match(dial, /shortFocusRules\("\.npSpeedDialTile", \{ art: true \}\)/);
  assert.doesNotMatch(dial, /focusCssText\("tile"/);
  assert.doesNotMatch(dial, /translateY|brightness\(1/);
  // The Core palette: one crimson, no pink, the standard's grey for focus.
  for (const name of ["index.tsx", "youtubeMusic.tsx", "localMusic.tsx", "mediaRows.tsx", "coreParts.tsx", "corePalette.ts", "speedDialPanel.tsx"]) {
    assert.doesNotMatch(read(name), /#FF567D|255,\s*86,\s*125/i, name);
  }
  const palette = read("corePalette.ts");
  assert.match(palette, /"--mix-focus-bg": CORE_FOCUS\.fill/);
  assert.match(palette, /"--mix-cover-focus": "none"/);
  assert.doesNotMatch(palette, /translateY|0 6px 14px/);
  // Back and title on one row: the title leaves room for the Back button; 1.4.1 (AB9): 17 px bold like Core's other
  // Quick Access titles, so "Awesome Mix" fits beside the Expand button.
  assert.equal(m.QAM_TITLE_STYLE.maxWidth, `calc(100% - ${m.QAM_TITLE_BACK_ROOM_PX}px)`);
  assert.equal(m.QAM_TITLE_STYLE.fontSize, "17px");
  assert.ok(m.QAM_TITLE_BACK_ROOM_PX >= 56);
});

test("1.3.5 (photo V21): the header is left-aligned like Core's Quick Access header, in every view", () => {
  const style = m.QAM_TITLE_STYLE;
  // alignSelf center in the tab's column flex box centred the whole header; it stretches across the column now.
  assert.notEqual(style.alignSelf, "center");
  assert.equal(style.alignSelf, "stretch");
  assert.equal(style.alignItems, "stretch", "both lines span the box, so textAlign left puts them at the left");
  assert.equal(style.flexDirection, "column");
  assert.equal(style.textAlign, "left");
  // Core's own Quick Access title: paddingInline 16, border-box.
  assert.equal(m.QAM_TITLE_INSET_PX, 16);
  assert.equal(style.paddingInline, 16);
  assert.equal(style.boxSizing, "border-box");
  // Same size and weight as Steam's / Core's title; white title; small grey source line, left.
  assert.equal(style.fontSize, `${m.QAM_TITLE_FONT_PX}px`);
  assert.ok(m.QAM_TITLE_FONT_PX >= 17 && m.QAM_TITLE_FONT_PX <= 18);
  assert.equal(style.fontWeight, "bold");
  const palette = read("corePalette.ts");
  const hex = (name) => (palette.match(new RegExp(`\\b${name}: "(#[0-9A-F]{6})"`, "i")) || [])[1];
  assert.equal(m.QAM_TITLE_NAME_STYLE.color, hex("white"));
  assert.equal(m.QAM_TITLE_NAME_STYLE.textAlign, "left");
  assert.equal(m.QAM_TITLE_SOURCE_STYLE.color, hex("hint"));
  assert.equal(m.QAM_TITLE_SOURCE_STYLE.textAlign, "left");
  assert.equal(m.QAM_TITLE_SOURCE_STYLE.opacity, undefined, "grey, not a faded copy of the title");
  const sourcePx = parseFloat(m.QAM_TITLE_SOURCE_STYLE.fontSize) * m.QAM_TITLE_FONT_PX;
  assert.ok(sourcePx <= 13 && sourcePx >= 12, "small, never under 12 px");
  // One tab title serves every view (YouTube Music, Your Music, podcasts, settings): it is the plugin's titleView,
  // and nothing in it centres.
  const index = read("index.tsx");
  assert.match(index, /titleView: <NowPlayingTitle \/>/);
  assert.equal((index.match(/titleView:/g) || []).length, 1);
  const title = index.slice(index.indexOf("function NowPlayingTitle()"), index.indexOf("function duckForGamesEnabled()"));
  assert.doesNotMatch(title, /center/i);
});
