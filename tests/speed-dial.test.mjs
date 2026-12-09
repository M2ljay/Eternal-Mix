import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync as readFileSyncRaw } from "node:fs";
const readFileSync = (path, ...rest) => { const text = readFileSyncRaw(path, ...rest); return typeof text === "string" ? text.replace(/\r\n/g, "\n") : text; }; // sources are read line-ending agnostic (a CRLF checkout, core.autocrlf=true)
import ts from "typescript";

const source = readFileSync(new URL("../src/speedDial.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const mod = { exports: {} };
new Function("module", "exports", js)(mod, mod.exports);
const {
  SPEED_DIAL_EVENT, COMPACT_COLUMNS, COMPACT_ROWS, COMPACT_PAGES, FULL_COLUMNS, FULL_ROWS, FULL_PAGES, visibleTiles,
  sanitizeResult, compactItems, fullItems, playPlan, pickEpisodeIndex, sourceHintKey, panelDiagnostic,
  isStale, stepListen, mergePinned, togglePin, sanitizePins, isPinned, LISTEN_IDLE, LISTEN_AFTER_MS, OPEN_MAX_AGE_S, LISTEN_MAX_AGE_S,
} = mod.exports;

function tile(type, id, extra = {}) {
  return { type, id, title: `${type} ${id}`, subtitle: "", thumbnail: "", images: [], round: false, pinned: false,
    browseId: "", videoId: "", playlistId: "", params: "", ...extra };
}

test("the window event keeps the nowPlaying prefix", () => {
  assert.match(SPEED_DIAL_EVENT, /^nowPlaying:/);
});

test("grids: Speed dial stays secondary: 3 by 2 in Quick Access, 6 by 2 on the full-screen page, up to 3 pages", () => {
  assert.deepEqual([COMPACT_COLUMNS, COMPACT_ROWS, COMPACT_PAGES], [3, 2, 3]);
  assert.deepEqual([FULL_COLUMNS, FULL_ROWS, FULL_PAGES], [6, 2, 3]);
  const items = Array.from({ length: 40 }, (_, index) => tile("album", `MPRE${index}`));
  assert.equal(compactItems(items).length, 18);
  assert.equal(fullItems(items).length, 36);
  assert.equal(compactItems(items.slice(0, 3)).length, 3);
});

test("signed out: only the pins show, never a held or expired answer", () => {
  const pins = [tile("album", "MPREpin", { pinned: true })];
  const answer = sanitizeResult({ items: [tile("album", "MPRE1")], reason: "", source: "history" });
  assert.deepEqual(visibleTiles(pins, answer, false).map((item) => item.id), ["MPREpin", "MPRE1"]);
  assert.deepEqual(visibleTiles(pins, answer, true).map((item) => item.id), ["MPREpin"]);
  const expired = sanitizeResult({ items: [], reason: "signed_out", expired: true });
  assert.equal(expired.expired, true);
  assert.deepEqual(visibleTiles([], expired, false), []);
  assert.equal(panelDiagnostic(expired, 0).hiddenBecause, "YouTube Music sign-in expired");
});

test("play routing per tile type", () => {
  assert.deepEqual(playPlan(tile("album", "MPREb_1", { browseId: "MPREb_1" })), { kind: "collection", collection: "album", id: "MPREb_1" });
  assert.deepEqual(playPlan(tile("playlist", "PL1", { playlistId: "PL1" })), { kind: "collection", collection: "playlist", id: "PL1" });
  assert.deepEqual(playPlan(tile("podcast", "MPSPPL1", { browseId: "MPSPPL1" })), { kind: "podcast", id: "MPSPPL1" });
  for (const type of ["song", "mix", "artist"]) assert.deepEqual(playPlan(tile(type, "x1")), { kind: "queue" }, type);
  const track = { id: "ep1", videoId: "ep1", type: "track", isPodcast: true, sourceKey: "youtubeMusic" };
  assert.deepEqual(playPlan(tile("episode", "ep1", { videoId: "ep1", track })), { kind: "episode", track });
  // Without the backend's ready track, an episode is still a resumable podcast track.
  const built = playPlan(tile("episode", "ep2", { videoId: "ep2" }));
  assert.equal(built.kind, "episode");
  assert.deepEqual([built.track.videoId, built.track.isPodcast, built.track.sourceKey, built.track.type], ["ep2", true, "youtubeMusic", "track"]);
  assert.equal(playPlan(tile("video", "v1")), null);
  assert.equal(playPlan(null), null);
});

test("a podcast resumes the episode in progress, else plays the latest", () => {
  const episodes = [{ videoId: "new" }, { videoId: "mid" }, { videoId: "old" }];
  const progress = (map) => (episode) => map[episode.videoId] ?? null;
  assert.equal(pickEpisodeIndex(episodes, progress({})), 0);
  assert.equal(pickEpisodeIndex(episodes, progress({ mid: { played: false, positionMs: 600000, lengthMs: 3600000 } })), 1);
  assert.equal(pickEpisodeIndex(episodes, progress({ new: { played: true, positionMs: 0, lengthMs: 0 }, old: { played: false, positionMs: 20000, lengthMs: 1 } })), 2);
  assert.equal(pickEpisodeIndex([], progress({})), -1);
});

test("answers are checked: unknown types and empty tiles are dropped, reasons kept", () => {
  const result = sanitizeResult({ items: [tile("album", "MPRE1"), { type: "video", id: "v", title: "t" }, { type: "song", id: "", title: "x" },
    { type: "song", id: "s1", title: "  " }], reason: "", title: "Speed dial", fetchedAt: 5 });
  assert.deepEqual(result.items.map((item) => item.id), ["MPRE1"]);
  assert.equal(result.reason, "");
  assert.deepEqual(sanitizeResult({ items: [], reason: "signed_out" }).reason, "signed_out");
  assert.deepEqual(sanitizeResult({ items: [], reason: "missing" }).reason, "missing");
  assert.deepEqual(sanitizeResult(undefined), { items: [], reason: "error", title: "", source: "", fetchedAt: 0, expired: false });
  assert.equal(sanitizeResult({ items: [], reason: "bogus" }).reason, "error");
});

test("the grid shows only for YouTube Music, uses the Core palette and never gold", () => {
  const panel = readFileSync(new URL("../src/speedDialPanel.tsx", import.meta.url), "utf8");
  const index = readFileSync(new URL("../src/index.tsx", import.meta.url), "utf8");
  assert.match(index, /const ytmActive = activeServiceKey === "youtubeMusic";/);
  assert.match(index, /if \(sourceKey !== "youtubeMusic"\) return null;[\s\S]*?<SpeedDialGrid variant="qam" signedOut=\{signedOut\}/);
  assert.match(index, /speedDial=\{\(signedOut\) => <SpeedDialGrid variant="full" signedOut=\{signedOut\}/);
  // Tiles: square with 10 px corners, name over a dark gradient in two lines, focus a lift with a crimson bar, no ring.
  assert.match(panel, /aspect-ratio:1\/1;overflow:hidden;border-radius:\$\{CORE_RADII\.art\}px/);
  assert.match(panel, /-webkit-line-clamp:2/);
  assert.doesNotMatch(panel, /box-shadow:0 0 0 2px/);
  // 1.4.0: the full view pages with L1 / R1 too and shows the same bumper badges as Quick Access (no page dots).
  assert.match(panel, /<span className="npSpeedDialPadHint" onClick=\{\(\) => turn\(-1\)\}>L1<\/span>/);
  assert.doesNotMatch(panel, /if \(full\) return;\r?\n\s*const button/);
  assert.match(panel, /shortFocusRules\("\.npSpeedDialTile", \{ art: true \}\)/, "Core crimson: the tiles' focus line");
  assert.doesNotMatch(panel, /gold|#ffd700|#d4af37|#c9a227/i);
  assert.match(panel, /if \(!items\.length\) return null;/);
});

test("sources: kept when known, hinted only for fallbacks, never a generic shelf", () => {
  for (const source of ["speed_dial", "history", "cached"]) {
    assert.equal(sanitizeResult({ items: [tile("album", "MPRE1")], reason: "", source }).source, source);
  }
  // An answer from before the fallback chain had no source: it was Speed dial.
  assert.equal(sanitizeResult({ items: [tile("album", "MPRE1")], reason: "" }).source, "speed_dial");
  assert.equal(sanitizeResult({ items: [], reason: "missing", source: "bogus" }).source, "");
  // Sources older versions answered (generic shelves among them) are not known any more.
  for (const source of ["listen_again", "quick_picks", "library"]) {
    assert.equal(sanitizeResult({ items: [tile("album", "MPRE1")], reason: "", source }).source, "speed_dial");
  }
  assert.equal(sourceHintKey("speed_dial"), "");
  assert.equal(sourceHintKey(""), "");
  assert.equal(sourceHintKey("history"), "fromHistory");
  assert.equal(sourceHintKey("cached"), "fromCached");
  const locales = JSON.parse(readFileSync(new URL("../src/locales.json", import.meta.url), "utf8"));
  for (const [language, catalog] of Object.entries(locales)) {
    for (const key of ["fromHistory", "fromCached"]) assert.ok(catalog.speedDial[key], `${language} ${key}`);
    for (const key of ["fromListenAgain", "fromQuickPicks", "fromLibrary"]) assert.equal(catalog.speedDial[key], undefined, `${language} ${key}`);
  }
});

test("the panel diagnostic says why the grid is hidden and carries no titles or ids", () => {
  const shown = sanitizeResult({ items: [tile("album", "MPRE_secret_1", { title: "Secret Album" })], reason: "", source: "history" });
  const details = panelDiagnostic(shown, 1);
  assert.deepEqual(details, { rendered: true, items: 1, source: "history", reason: "ok" });
  assert.doesNotMatch(JSON.stringify(details), /Secret|MPRE_secret/);
  assert.equal(panelDiagnostic(sanitizeResult({ items: [], reason: "signed_out" }), 0).hiddenBecause, "not signed in to YouTube Music");
  assert.match(panelDiagnostic(sanitizeResult({ items: [], reason: "missing" }), 0).hiddenBecause, /no Speed dial shelf, no history items and no last good dial/);
  assert.equal(panelDiagnostic(sanitizeResult({ reason: "error" }), 0).hiddenBecause, "backend call failed");
  assert.equal(panelDiagnostic(null, 0).rendered, false);
});

test("the panel logs once through the diagnostic route, and Quick Access says when it does not mount the grid", () => {
  const panel = readFileSync(new URL("../src/speedDialPanel.tsx", import.meta.url), "utf8");
  const index = readFileSync(new URL("../src/index.tsx", import.meta.url), "utf8");
  assert.match(panel, /reportDiagnosticEvent\("speedDial", event, details\)/);
  assert.match(panel, /reportSpeedDialOnce\("call_failed"/);
  assert.match(panel, /reportSpeedDialOnce\(`panel_\$\{variant\}`, panelDiagnostic\(result, items\.length\)\)/);
  assert.match(index, /reportSpeedDialOnce\("panel_compact_not_mounted"/);
  // The label stays "Speed dial"; the source hint is in the full view only.
  assert.equal((panel.match(/sourceHintKey\(/g) ?? []).length, 1);
  assert.ok(panel.indexOf("sourceHintKey(") > panel.indexOf("if (full) {"));
  assert.match(panel, /onButtonDown=\{gridButtons\}/);
});

test("freshness: no answer or an old one is stale", () => {
  const now = 1_000_000_000_000;
  assert.equal(isStale(null, now, OPEN_MAX_AGE_S), true);
  assert.equal(isStale({ items: [], reason: "error", title: "", source: "", fetchedAt: 0 }, now, OPEN_MAX_AGE_S), true);
  const fresh = { items: [], reason: "", title: "", source: "speed_dial", fetchedAt: now / 1000 - 60 };
  assert.equal(isStale(fresh, now, OPEN_MAX_AGE_S), false);
  assert.equal(isStale({ ...fresh, fetchedAt: now / 1000 - 200 }, now, LISTEN_MAX_AGE_S), true);
});

test("listening: one trigger per track after it has played a while", () => {
  const song = { sourceKey: "youtubeMusic", videoId: "abc" };
  let state = LISTEN_IDLE, triggers = 0, t = 0;
  for (let i = 0; i < 30; i += 1) {
    const step = stepListen(state, song, true, t); state = step.state; triggers += step.trigger ? 1 : 0; t += 5000;
  }
  assert.equal(triggers, 1);
  assert.ok(state.playedMs >= LISTEN_AFTER_MS);
});

test("listening: a track that ends after 15 s triggers; pauses, sleep gaps and local files do not count", () => {
  const a = { sourceKey: "youtubeMusic", videoId: "a" }, b = { sourceKey: "youtubeMusic", videoId: "b" };
  let state = stepListen(LISTEN_IDLE, a, true, 0).state;
  for (let t = 5000; t <= 20000; t += 5000) state = stepListen(state, a, true, t).state;
  assert.equal(stepListen(state, b, true, 25000).trigger, true);
  // Paused: no time counts.
  let paused = stepListen(LISTEN_IDLE, a, true, 0).state;
  for (let t = 5000; t <= 120000; t += 5000) assert.equal(stepListen(paused, a, false, t).trigger, false), paused = stepListen(paused, a, false, t).state;
  assert.equal(paused.playedMs, 0);
  // One huge gap counts 10 s at most.
  const gap = stepListen(stepListen(LISTEN_IDLE, a, true, 1000).state, a, true, 3_600_000);
  assert.equal(gap.trigger, false);
  assert.equal(gap.state.playedMs, 10000);
  // Local files are not YouTube Music listening.
  let local = LISTEN_IDLE;
  for (let t = 0; t < 120000; t += 5000) { const step = stepListen(local, { sourceKey: "localMusic", id: "x" }, true, t); assert.equal(step.trigger, false); local = step.state; }
});

test("pins: first in pin order, never duplicated, kept whatever a refresh returns", () => {
  const a = tile("album", "A"), b = tile("song", "B"), c = tile("playlist", "C");
  let pins = togglePin([], c);
  pins = togglePin(pins, a);
  assert.deepEqual(pins.map((item) => item.id), ["C", "A"]);
  assert.ok(pins.every((item) => item.pinned));
  assert.deepEqual(mergePinned(pins, [a, b]).map((item) => item.id), ["C", "A", "B"]);
  assert.deepEqual(mergePinned(pins, []).map((item) => item.id), ["C", "A"]);
  assert.equal(isPinned(pins, a), true);
  pins = togglePin(pins, a);
  assert.deepEqual(pins.map((item) => item.id), ["C"]);
  assert.equal(isPinned(pins, a), false);
});

test("pins from the backend are checked", () => {
  const pins = sanitizePins([tile("album", "A"), tile("album", "A"), { type: "bogus", id: "x", title: "x" }, null]);
  assert.deepEqual(pins.map((item) => item.id), ["A"]);
  assert.equal(pins[0].pinned, true);
  assert.deepEqual(sanitizePins("nope"), []);
});
