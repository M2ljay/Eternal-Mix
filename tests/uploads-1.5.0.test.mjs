// Awesome Mix 1.5.0 (Core 3.4.25): YouTube Music Uploads and Liked Uploads (queue AI), podcast show art (P1).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync as readFileSyncRaw } from "node:fs";
import ts from "typescript";

const readFileSync = (path, ...rest) => { const text = readFileSyncRaw(path, ...rest); return typeof text === "string" ? text.replace(/\r\n/g, "\n") : text; };
const read = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
function load(name) {
  const js = ts.transpileModule(read(name), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", js)(mod, mod.exports);
  return mod.exports;
}
const uploads = load("uploadsModel.ts");
const upNext = load("upNext.ts");
const chain = load("coverChain.ts");
const ytm = read("youtubeMusic.tsx");
const python = read("python.ts");

const upload = (id, extra = {}) => ({ id, videoId: id, type: "track", name: `Upload ${id}`, sourceKey: "youtubeMusic", isUpload: true, ...extra });
const song = (id) => ({ id, videoId: id, type: "track", name: `Song ${id}`, sourceKey: "youtubeMusic" });

test("AI7: the Uploads pill sits right after Artists; its switch is Songs | Albums | Artists", () => {
  assert.deepEqual(uploads.withUploadsPill(["playlists", "tracks", "albums", "artists", "podcasts"]), ["playlists", "tracks", "albums", "artists", "uploads", "podcasts"]);
  assert.deepEqual(uploads.withUploadsPill(["tracks", "albums", "playlists", "artists"]), ["tracks", "albums", "playlists", "artists", "uploads"]);
  assert.deepEqual(uploads.withUploadsPill(["artists", "uploads"]), ["artists", "uploads"], "never twice");
  assert.deepEqual([...uploads.UPLOAD_SECTIONS], ["uploaded_tracks", "uploaded_albums", "uploaded_artists"]);
  assert.deepEqual(uploads.UPLOAD_SECTIONS.map(uploads.uploadSwitchLabelKey), ["songs", "albums", "artists"]);
  assert.equal(uploads.uploadsPillTarget("playlists", undefined), "uploaded_tracks", "Songs first");
  assert.equal(uploads.uploadsPillTarget("playlists", "uploaded_albums"), "uploaded_albums", "the switch's last choice");
  assert.equal(uploads.uploadsPillTarget("uploaded_artists", "uploaded_albums"), "uploaded_artists");
  assert.equal(uploads.isUploadSection("tracks"), false);
});

test("AI7: both Library views carry the pill, the switch and an empty state; Podcasts stays its own tab", () => {
  assert.match(ytm, /const pills = sections\.includes\("artists"\) \? withUploadsPill\(sections\) : sections;/, "Quick Access > Library");
  assert.match(ytm, /const sections = withUploadsPill<LibrarySection>\(\["playlists", "tracks", "albums", "artists", "podcasts"\]\);/, "full screen");
  assert.equal((ytm.match(/className="npUploadsSwitch"/g) || []).length, 2);
  assert.equal((ytm.match(/UPLOAD_SECTIONS\.map\(\(section\) =>/g) || []).length, 2);
  assert.match(ytm, /\{uploadsOpen \? t\.uploadsEmpty : t\.nothingHere\}/);
  assert.match(ytm, /\{t\.uploadsEmpty\}<\/div>/);
  assert.match(ytm, /const PAGE_TABS: BrowserTab\[\] = \["home", "library", "podcasts", "settings"\];/);
  // Pills: one short bar per row (the focused pill's), a raised fill for the selected one, no ring.
  assert.match(read("coreParts.tsx"), /shortFocusRules\("\.amPill"\)/);
  const locales = JSON.parse(read("locales.json"));
  for (const [locale, sections] of Object.entries(locales)) {
    assert.ok(sections.youtubeMusic.uploads && sections.youtubeMusic.uploadsEmpty, locale);
  }
  assert.equal(locales.en.youtubeMusic.uploads, "Uploads");
  // Upload songs play as a list; upload artists are rows like artists.
  assert.match(ytm, /const isTrackListSection = \(section: string\) => section === "tracks" \|\| section === "episodes" \|\| section === "uploaded_tracks";/);
  assert.match(ytm, /if \(section === "artists" \|\| section === "uploaded_artists"\) return/);
  assert.match(python, /"uploaded_tracks" \| "uploaded_albums" \| "uploaded_artists"/);
});

test("AI4: an upload's Up next is the rest of its album or list, in order, with no radio", () => {
  const list = [upload("u1"), upload("u2"), upload("u3")];
  const fromList = upNext.startPlan(list, 1, "list", "MLPRb_po_album");
  assert.deepEqual(fromList.tracks.map((track) => track.id), ["u1", "u2", "u3"]);
  assert.equal(fromList.index, 1);
  assert.equal(fromList.context, null, "no radio after an upload");
  // A pick from search's uploads ("song") still keeps the other uploads after it.
  const fromSearch = upNext.startPlan([upload("u1"), upload("u2")], 0, "song");
  assert.deepEqual(fromSearch.tracks.map((track) => track.id), ["u1", "u2"]);
  assert.equal(fromSearch.context, null);
  // Mixed (Liked Music): an upload picked plays the uploads in order; a song keeps its radio.
  const mixed = [song("s1"), upload("u1"), song("s2"), upload("u2")];
  const pickedUpload = upNext.startPlan(mixed, 1, "list", "LM");
  assert.deepEqual(pickedUpload.tracks.map((track) => track.id), ["u1", "u2"]);
  assert.equal(pickedUpload.index, 0);
  const pickedSong = upNext.startPlan([song("s1")], 0, "song");
  assert.deepEqual(pickedSong.context, { playlistId: "RDAMVMs1", radio: false });
});

test("AI4: the player tells the backend a song is an upload, and an upload never takes the early relay", () => {
  assert.match(python, /call<\[videoId: string, upload: boolean\][^\n]*>\(\n\s*"youtube_music_prepare_stream",\n\s*videoId,\n\s*upload,/);
  assert.match(python, /\("youtube_music_prefetch_stream", videoId, upload\)/);
  const audio = read("localAudio.ts");
  assert.match(audio, /youtubeMusicPrepareStream\(String\(track\?\.videoId \?\? track\?\.id \?\? ""\), track\?\.isUpload === true\)/);
  assert.match(audio, /youtubeMusicPrefetchStream\(videoId, \(track as any\)\?\.isUpload === true\)/);
  assert.match(audio, /relayId && track\?\.isUpload !== true \?/);
  assert.match(ytm, /youtubeMusicPrepareStream\(videoId, selected\?\.isUpload === true\)/);
});

test("AI5: an upload's heart goes to Liked Uploads (the upload flag), everywhere the heart is", () => {
  const likes = read("likeState.ts");
  assert.match(likes, /if \(id && track\?\.isUpload === true\) uploads\.add\(id\);/);
  assert.match(likes, /python\.youtubeMusicGetLikeStatus\(videoId, uploads\.has\(videoId\)\)/);
  assert.match(likes, /python\.youtubeMusicRateSong\(videoId, next, uploads\.has\(videoId\)\)/);
  assert.match(python, /\("youtube_music_rate_song", videoId, liked, upload\)/);
  // Now Playing, the mini player and Quick Access all read the heart through likeVideoId(track).
  assert.match(read("index.tsx"), /useLike\(likeVideoId\(audio\.track\)/);
  assert.match(ytm, /useLike\(likeVideoId\(hasCurrent \? current : null\)/);
  // An upload's name is its file's title: never split as "Artist - Title".
  const model = load("qamModel.ts");
  assert.deepEqual(model.displayTrackNames({ name: "Intro - Live", artists: [{ name: "Me" }], sourceKey: "youtubeMusic", isUpload: true, album: { id: "", name: "" } }), { title: "Intro - Live", artist: "Me" });
});

test("AI6: search shows the account's uploads: songs as one list, albums and artists as cards", () => {
  const split = uploads.splitUploadResults([{ type: "album", id: "a" }, upload("u1"), { type: "artist", id: "r" }, upload("u2")]);
  assert.deepEqual(split.tracks.map((item) => item.id), ["u1", "u2"]);
  assert.deepEqual(split.others.map((item) => item.id), ["a", "r"]);
  assert.match(ytm, /onActivate=\{\(\) => void playItems\(uploads\.tracks, index, "song"\)\}/);
  assert.match(ytm, /\{renderUploadResults\(\)\}/);
  assert.match(ytm, /const hasSearchResults = \(results: any\) => SEARCH_GROUPS\.some\(\(key\) => results\?\.\[key\]\?\.items\?\.length\) \|\| Boolean\(results\?\.uploads\?\.items\?\.length\);/);
});

test("P1: a tile's pictures, then the show's page art, then the backend's copy, then the placeholder", () => {
  const base = { exhausted: false, hasMore: true, more: "idle", proxy: "idle", hasCandidates: true, proxied: false };
  assert.equal(chain.nextCoverStep(base), "show");
  assert.equal(chain.nextCoverStep({ ...base, exhausted: true }), "ask-more");
  assert.equal(chain.nextCoverStep({ ...base, exhausted: true, more: "pending" }), "wait", "the backend waits for the page art");
  assert.equal(chain.nextCoverStep({ ...base, exhausted: false, more: "done" }), "show", "page art arrived: try it");
  assert.equal(chain.nextCoverStep({ ...base, exhausted: true, more: "done" }), "ask-proxy");
  assert.equal(chain.nextCoverStep({ ...base, exhausted: true, more: "done", proxy: "pending" }), "wait");
  assert.equal(chain.nextCoverStep({ ...base, exhausted: true, more: "done", proxy: "done", proxied: true }), "show");
  assert.equal(chain.nextCoverStep({ ...base, exhausted: true, more: "done", proxy: "done" }), "placeholder");
  // A show with no pictures at all still asks for its page art (1.4.2 gave up at once).
  assert.equal(chain.nextCoverStep({ ...base, exhausted: true, hasCandidates: false }), "ask-more");
  assert.equal(chain.nextCoverStep({ ...base, exhausted: true, hasMore: false, hasCandidates: false }), "placeholder");
  const host = (url) => /googleusercontent\.com|ytimg\.com/.test(url);
  assert.deepEqual(chain.proxyCandidates(["https://a.googleusercontent.com/1", "https://evil.example/2", "https://i.ytimg.com/vi/x/3.jpg"], host), ["https://a.googleusercontent.com/1", "https://i.ytimg.com/vi/x/3.jpg"]);
  assert.equal(chain.proxyCandidates(Array.from({ length: 9 }, (_, n) => `https://i.ytimg.com/${n}`), host).length, chain.PROXY_ATTEMPTS);
});

test("P1: CoverImage keeps each answer unless the tile moved on (1.4.2 threw both answers away)", () => {
  const parts = read("coreParts.tsx");
  const cover = parts.slice(parts.indexOf("export function CoverImage("), parts.indexOf("function Art("));
  assert.doesNotMatch(cover, /let cancelled|cancelled = true/, "no effect cleanup that drops the answers");
  assert.match(cover, /const step = nextCoverStep\(/);
  assert.match(cover, /const current = \(\) => mountedRef\.current && signatureRef\.current === asked;/);
  assert.match(cover, /if \(!current\(\)\) return;\n[^\n]*const known = listRef\.current;/);
  assert.match(cover, /setMoreState\("done"\);/);
  assert.match(cover, /void firstProxied\(listRef\.current\)\.then\(\(data\) => \{\n\s*if \(!current\(\)\) return;\n\s*if \(data\) setProxied\(data\);/);
  assert.match(read("mediaRows.tsx"), /<CoverImage urls=\{imageCandidates\(item\)\} more=\{podcastArtLoader\(item\)\}/);
});
