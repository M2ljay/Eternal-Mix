// Awesome Mix 1.4.1 (Vonn's TV review of Core 3.4.22: queue AC5, AC11, AB9).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync as readFileSyncRaw } from "node:fs";
const readFileSync = (path, ...rest) => { const text = readFileSyncRaw(path, ...rest); return typeof text === "string" ? text.replace(/\r\n/g, "\n") : text; }; // sources are read line-ending agnostic (a CRLF checkout, core.autocrlf=true)

const read = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
const index = read("index.tsx");
const parts = read("coreParts.tsx");
const ytm = read("youtubeMusic.tsx");
const palette = read("corePalette.ts");
const content = index.slice(index.indexOf("function Content()"), index.indexOf("function NowPlayingTitle()"));

test("AC5: the cassette is sized by CSS and clamped, never through the SVG width / height attributes", () => {
  const icon = parts.slice(parts.indexOf("export function CassetteIcon("), parts.indexOf("export function ExpandGlyph("));
  assert.doesNotMatch(icon, /width=\{size\}|height=\{size\}/, "SVG attributes do not take calc()");
  assert.match(icon, /const box = `clamp\(18px, \$\{size\}, 24px\)`;/);
  assert.match(icon, /width: box, height: box/);
  // The brand is its own slot before the tabs on every full-screen page.
  assert.match(ytm, /`\.npYtmBrand\{flex:none;/);
  assert.match(read("localMusic.tsx"), /`\.npLocalBrand\{flex:none;/);
  assert.match(index, /`\.npFsBrand\{flex:none;/);
  for (const source of [ytm, read("localMusic.tsx"), index]) assert.doesNotMatch(source, /<CassetteIcon size=\{u\((2[5-9]|[3-9]\d)\)\}/);
});

test("AC5: smaller grids, podcast show art, no grey boxes in Settings or behind cards", () => {
  assert.match(read("speedDial.ts"), /export const FULL_COLUMNS = 6;/);
  assert.doesNotMatch(ytm, /repeat\(4,minmax\(0,1fr\)\)", gap: u\(20\), alignItems/);
  // Pictures that do not load: the show's own page art, then the backend's copy, then Core's placeholder.
  assert.match(read("mediaRows.tsx"), /export function podcastArtLoader\(item: any\)/);
  assert.match(read("mediaRows.tsx"), /<CoverImage urls=\{imageCandidates\(item\)\} more=\{podcastArtLoader\(item\)\}/);
  const cover = parts.slice(parts.indexOf("export function CoverImage("), parts.indexOf("function Art("));
  assert.ok(cover.indexOf("moreRef.current().then") < cover.indexOf("firstProxied(listRef.current)"), "page art before the backend copy");
  assert.match(parts, /python\.youtubeMusicGetImage\(url\)/);
  // Settings: Option B rows (the Your Music panel has no box), cards on the starfield.
  assert.match(palette, /\.npSettingsCard \.npLocalSettingsBox\{background:transparent!important/);
  assert.match(palette, /\.DialogButton\.npMediaTvCard:not\(:focus\):not\(\.gpfocus\)\{background:transparent!important\}/);
  assert.match(read("localMusic.tsx"), /className="npLocalSettingsBox"/);
  assert.doesNotMatch(ytm, /npYtmExplore\$\{MIX_BOOST\}\{[^`]*inset 0 0 0 1px/, "no outline on the Explore tiles");
});

test("AC5: Like in Now Playing, the mini player and Quick Access, filled crimson when liked", () => {
  const python = read("python.ts");
  assert.match(python, /call<[^(]*>\("youtube_music_rate_song", videoId, liked, upload\)/, "1.5.0: an upload goes to Liked Uploads");
  assert.match(python, /call<[^(]*>\("youtube_music_get_like_status", videoId, upload\)/);
  const backend = readFileSync(new URL("../mix_backend.py", import.meta.url), "utf8");
  assert.match(backend, /async def youtube_music_rate_song\(self, video_id: str, liked: bool, upload: bool = False\)/);
  const service = readFileSync(new URL("../ytmusic_service.py", import.meta.url), "utf8");
  assert.match(service, /client\.rate_song\(vid, LikeStatus\.LIKE if wanted else LikeStatus\.INDIFFERENT\)/);
  assert.match(parts, /`\.amLike\.amLiked\{color:\$\{CORE\.crimson\}\}`/);
  assert.match(parts, /fill=\{filled \? "currentColor" : "none"\}/);
  assert.match(parts, /\{props\.like \? <LikeButton like=\{props\.like\} size=\{24\} minPx=\{20\} \/> : null\}\n\s*\{button\("previous"/, "mini player");
  // 1.5.0 (AJ1): in Just Listening the press only wakes the controls, so Now Playing's heart is guarded.
  assert.match(index, /like=\{like\.show \? \{ liked: like\.liked, onToggle: guarded\(like\.toggle\), label: qT\.like, labelLiked: qT\.unlike \} : undefined\}\n/, "Now Playing");
  assert.match(content, /like=\{like\.show \?/, "Quick Access hero");
  assert.match(ytm, /<MiniPlayer\n\s*like=\{like\.show \?/);
  const likeState = read("likeState.ts");
  assert.match(likeState, /String\(track\?\.sourceKey \?\? ""\) !== "youtubeMusic"/, "YouTube Music songs only");
  assert.match(likeState, /ratings\.set\(videoId, before\);/, "a refused rating goes back");
});

test("AC11: Quick Access has four tabs that open on focus, one marker each, and memoized tab bodies", () => {
  const tabs = content.slice(content.indexOf("const tabs: PeerTab[]"), content.indexOf("const shownTab"));
  const keys = [...tabs.slice(0, tabs.indexOf("] : activeServiceKey")).matchAll(/key: "([a-zA-Z]+)"/g)].map((match) => match[1]);
  assert.deepEqual(keys, ["upNext", "speedDial", "library", "podcasts"]);
  assert.match(content, /<PeerTabs tabs=\{tabs\} current=\{shownTab\} onSelect=\{selectTab\} selectOnFocus \/>/);
  // 1.4.2: still on focus, once focus rests on the tab (tests/qam-speed-1.4.2.test.mjs).
  assert.match(parts, /if \(selectOnFocus && tab\.key !== current\) settle\.current = window\.setTimeout\(/);
  assert.match(parts, /shortFocusRules\("\.amAction", \{ selected: "\.amTabActive" \}\)/, "the open tab: line only, no plate");
  assert.doesNotMatch(parts, /shortFocusRules\("\.amAction", \{[^}]*selectedFill/);
  // Memoized body; Up next follows the queue, not every timeupdate.
  assert.match(index, /const QamTabBody = memo\(function QamTabBody\(/);
  assert.match(index, /const QamUpNext = memo\(function QamUpNext\(/);
  assert.match(index, /useSyncExternalStore\(localAudioPlayer\.subscribe, readQueueSlice, readQueueSlice\)/);
  // Speed Dial alone; Search inside Library.
  assert.doesNotMatch(index + ytm, /YouTubeMusicQamRows/);
  assert.match(ytm, /\{renderSearchField\(\)\}/);
  // No big grey card, no outlined pills.
  assert.match(parts, /`\.amHero\.amHeroCompact\{background:transparent\}`/);
  assert.match(parts, /`\.amPill\$\{B\}\{background-color:transparent!important;background-image:none!important;box-shadow:none!important\}`/);
  assert.match(parts, /shortFocusRules\("\.amPill"\)/);
});

test("AB9: the Quick Access title is 17 px so it fits beside the Expand button", () => {
  assert.match(read("qamModel.ts"), /export const QAM_TITLE_FONT_PX = 17;/);
  assert.match(read("qamModel.ts"), /fontSize: `\$\{QAM_TITLE_FONT_PX\}px`/);
});
