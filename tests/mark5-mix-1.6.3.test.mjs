// Awesome Mix 1.6.3 (Core Mark V plugin items): the Quick Access title on the design brief (Core's kit) and release
// days (Core's Canon Events: a followed artist's new release Out now first in the speed dial, a toast once).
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
const kitModule = load("eternalKit.ts");
const dial = load("speedDial.ts");
const index = read("index.tsx");
const panel = read("speedDialPanel.tsx");
const catalog = JSON.parse(read("locales.json"));

function tile(type, id, extra = {}) {
  return { type, id, title: `${type} ${id}`, subtitle: "", thumbnail: "", images: [], round: false, pinned: false,
    browseId: "", videoId: "", playlistId: "", params: "", ...extra };
}
const release = (id, extra = {}) => tile("album", id, { outNow: true, releaseKey: `album:${id}`, ...extra });

// ---- Core's kit ----

test("kit: only version 1 with has() is used; anything else is no kit", () => {
  const kit = { version: 1, has: () => true, focusCss: () => "background:#4B545D", toast: () => true };
  assert.equal(kitModule.eternalKit({ __eternalKit: kit }), kit);
  assert.equal(kitModule.eternalKit({ __eternalKit: { ...kit, version: 2 } }), null);
  assert.equal(kitModule.eternalKit({}), null);
  assert.equal(kitModule.eternalKit(undefined), null);
  const hostile = { get __eternalKit() { throw new Error("no"); } };
  assert.equal(kitModule.eternalKit(hostile), null);
});

test("kit: focus rule from focusCss under gpfocus and focus-visible; empty or unsafe answers fall back", () => {
  const kit = { version: 1, has: () => true, focusCss: (kind) => (kind === "under" ? "background:#4B545D!important" : "") };
  assert.equal(kitModule.kitFocusRule([".a"], "under", kit), ".a:is(.gpfocus,:focus-visible){background:#4B545D!important}");
  assert.equal(kitModule.kitFocusRule([".a"], "row", kit), "");
  assert.equal(kitModule.kitFocusRule([".a"], "under", { ...kit, focusCss: () => "x}body{color:red" }), "");
  assert.equal(kitModule.kitFocusRule([".a"], "under", { ...kit, focusCss: () => { throw new Error("no"); } }), "");
  assert.equal(kitModule.kitFocusRule([".a"], "under", null), "");
  assert.doesNotMatch(kitModule.kitFocusRule([".a"], "under", kit), /:has\(|\[class\*=/);
});

test("kit: toasts go through Core's toaster as Awesome Mix, and answer false without the kit or on a throw", () => {
  const calls = [];
  const kit = { version: 1, has: (f) => f === "toast", toast: (options, sender) => { calls.push([options, sender]); return true; } };
  assert.equal(kitModule.kitToast("LP", "Out now", kit), true);
  assert.deepEqual(calls, [[{ title: "Out now", body: "LP", kind: "core" }, "Awesome Mix"]]);
  assert.equal(kitModule.kitToast("LP", "t", null), false);
  assert.equal(kitModule.kitToast("LP", "t", { ...kit, toast: () => { throw new Error("no"); } }), false);
  assert.equal(kitModule.kitToast("LP", "t", { ...kit, has: () => false }), false);
});

// ---- Quick Access title ----

test("Quick Access title: Core's title class, the Expand button clear at rest, Core's kit focus with Mix's own as the fallback", () => {
  const title = index.slice(index.indexOf("function NowPlayingTitle()"), index.indexOf("function duckForGamesEnabled()"));
  assert.match(title, /className="core-qam-title"/);
  const css = index.slice(index.indexOf("function qamExpandCss()"), index.indexOf("function openFullScreenFor("));
  assert.match(css, /background-color:transparent!important/);
  assert.doesNotMatch(css, /gunmetalRaised/);
  assert.match(css, /kitFocusRule\(\[`\.npQamExpand\$\{MIX_BOOST\}`\], "under"\)/);
  assert.match(css, /kitFocus \|\| shortFocusRules\("\.npQamExpand"\)/);
  assert.match(index, /<style>\{qamExpandCss\(\)\}<\/style>/);
});

// ---- Release days ----

test("releases: a backend answer is checked; fresh names only Out now tiles", () => {
  const answer = dial.sanitizeReleases({
    items: [release("MPREb_1", { massive: true }), tile("album", "MPREb_2"), release("MPREb_3", { releaseKey: "../x" }), { type: "song", id: "v", title: "s", outNow: true, releaseKey: "album:v" }],
    fresh: ["album:MPREb_1", "album:MPREb_2", 7],
  });
  assert.deepEqual(answer.items.map((item) => item.id), ["MPREb_1"]);
  assert.equal(answer.items[0].massive, true);
  assert.deepEqual(answer.fresh, ["album:MPREb_1"]);
  assert.deepEqual(dial.sanitizeReleases(null), { items: [], fresh: [] });
});

test("releases: Out now tiles come first, once; a pinned release stays in its pin place", () => {
  const pins = [tile("playlist", "PL1"), tile("album", "MPREb_2")];
  const fetched = [tile("album", "MPREb_1"), tile("song", "v1")];
  const result = { items: fetched, reason: "", title: "", source: "speed_dial", fetchedAt: 1, expired: false };
  const shown = dial.visibleTiles(pins, result, false, [release("MPREb_1"), release("MPREb_2")]);
  assert.deepEqual(shown.map((item) => item.id), ["MPREb_1", "PL1", "MPREb_2", "v1"]);
  assert.equal(shown[0].outNow, true);
  assert.equal(shown[2].pinned, true);
  // Signed out (or an expired sign-in): pins only, as before.
  assert.deepEqual(dial.visibleTiles(pins, result, true, [release("MPREb_1")]).map((item) => item.id), ["PL1", "MPREb_2"]);
  // Without releases the dial is unchanged.
  assert.deepEqual(dial.visibleTiles(pins, result, false).map((item) => item.id), ["PL1", "MPREb_2", "MPREb_1", "v1"]);
});

test("releases: a toast once per release", () => {
  assert.deepEqual(dial.untoasted(["album:a", "album:b"], ["album:a"]), ["album:b"]);
  assert.match(dial.RELEASE_TOASTS_KEY, /^nowPlaying:/);
});

test("releases: the panel asks at most hourly, toasts through the kit first, offers Remove from Out now, and tags tiles", () => {
  assert.match(panel, /RELEASES_ASK_GAP_MS = 60 \* 60 \* 1000/);
  assert.match(panel, /if \(!kitToast\(item\.title, title\)\) toaster\.toast\(/);
  assert.match(panel, /item\.outNow \? <MenuItem onSelected=\{\(\) => void dismissRelease\(item\)\}>\{t\.removeOutNow\}<\/MenuItem>/);
  assert.match(panel, /item\.outNow && !item\.pinned \? <span className="npSpeedDialOutNow">\{t\.outNow\}<\/span>/);
  assert.match(panel, /visibleTiles\(pinned, result, signedOut, outNow\)/);
});

test("releases: every language has the three new words, with the {artist} placeholder", () => {
  for (const [locale, sections] of Object.entries(catalog)) {
    const t = sections.speedDial;
    assert.ok(t.outNow && t.removeOutNow, locale);
    assert.match(t.outNowToast, /\{artist\}/, locale);
  }
});
