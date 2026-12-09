// Awesome Mix 1.6.2 (Core 3.4.28: BA1, BA2, BC6): Quick Access's Podcasts list takes the D-pad (Down from the sub-tab row
// enters the list under it); on full-screen Now Playing, Select steps through the visual effects Settings offers.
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
const stage = load("stageModel.ts");
const index = read("index.tsx");
const ytm = read("youtubeMusic.tsx");
const catalog = JSON.parse(read("locales.json"));
const route = index.slice(index.indexOf("function FullscreenRoute()"), index.indexOf("function LocalMusicBigPictureRoute()"));

// ---- BA1 / BC6: Podcasts in Quick Access ----

// focusBelowRow, cut out of youtubeMusic.tsx and run against a tiny element model.
function loadFocusBelow() {
  const start = ytm.indexOf("const QAM_BELOW_ITEM");
  const end = ytm.indexOf("/** A sub-tab row's button handler");
  const js = ts.transpileModule(ytm.slice(start, end).replace("export function", "function") + "\nmodule.exports = focusBelowRow;", { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", js)(mod, mod.exports);
  return mod.exports;
}
function fakeDom() {
  const doc = { activeElement: null };
  const make = (classes, children = []) => {
    const element = {
      classes: new Set(classes), children, nextElementSibling: null, ownerDocument: doc, focused: 0,
      matches(selector) { return selector.split(",").map((part) => part.trim()).some((part) => part === "button" ? element.classes.has("button") : part.split(".").filter(Boolean).every((name) => element.classes.has(name))); },
      querySelector(selector) { for (const child of element.children) { if (child.matches(selector)) return child; const inner = child.querySelector(selector); if (inner) return inner; } return null; },
      contains(other) { return other === element || element.children.some((child) => child.contains(other)); },
      focus() { element.focused += 1; doc.activeElement = element; },
    };
    return element;
  };
  const siblings = (...list) => { list.forEach((element, at) => { element.nextElementSibling = list[at + 1] ?? null; }); return list; };
  return { doc, make, siblings };
}

test("BA1: Down from a sub-tab row focuses the first row of the list right under it (Podcasts: no Play row between)", () => {
  const focusBelowRow = loadFocusBelow();
  const { make, siblings } = fakeDom();
  const first = make(["amFocus", "npQamListRow"]);
  const list = make(["npQamList"], [first, make(["amFocus", "npQamListRow"])]);
  const pills = make(["amSubTabs"], [make(["amFocus", "amSubTab", "amSelected"]), make(["amFocus", "amSubTab"])]);
  siblings(pills, make(["spacer"]), list);
  assert.equal(focusBelowRow(pills), true);
  assert.equal(first.focused, 1);
});

test("BA1: the open tab of a row under it wins (Uploads switch), then Play; nothing below leaves Steam's move alone", () => {
  const focusBelowRow = loadFocusBelow();
  const { make, siblings, doc } = fakeDom();
  const chosen = make(["amFocus", "amSubTab", "amSelected"]);
  const uploads = make(["amSubTabs"], [make(["amFocus", "amSubTab"]), chosen]);
  const pills = make(["amSubTabs"], [make(["amFocus", "amSubTab"])]);
  siblings(pills, uploads, make(["npQamList"], [make(["amFocus", "npQamListRow"])]));
  assert.equal(focusBelowRow(pills), true);
  assert.equal(doc.activeElement, chosen);
  const play = make(["amFocus", "amRow"]);
  const lone = make(["amSubTabs"], []);
  siblings(lone, make(["row"], [make(["cell"], [play])]));
  assert.equal(focusBelowRow(lone), true);
  assert.equal(doc.activeElement, play);
  const last = make(["amSubTabs"], []);
  siblings(last, make(["loading"]));
  assert.equal(focusBelowRow(last), false);
  assert.equal(focusBelowRow(null), false);
});

test("BA1: a focus that did not take never swallows the press", () => {
  const focusBelowRow = loadFocusBelow();
  const { make, siblings } = fakeDom();
  const stubborn = make(["amFocus", "npQamListRow"]);
  stubborn.focus = () => {};
  const pills = make(["amSubTabs"], []);
  siblings(pills, make(["npQamList"], [stubborn]));
  assert.equal(focusBelowRow(pills), false);
  const handler = ytm.slice(ytm.indexOf("function downIntoBelow("), ytm.indexOf("/**\n * The list a row or a tab opens, inside Quick Access"));
  assert.match(handler, /if \(event\?\.detail\?\.button !== GamepadButton\.DIR_DOWN\) return;\n\s*if \(!focusBelowRow\(row\.current\)\) return;\n\s*event\?\.preventDefault\?\.\(\);/);
});

test("BA1: both sub-tab rows hand Down on; Podcasts is one vertical column with the same windowed list", () => {
  assert.match(ytm, /<Focusable className="amSubTabs" flow-children="horizontal" role="tablist" ref=\{\(element: any\) => \{ sectionRowRef\.current = element as HTMLElement \| null; \}\} onButtonDown=\{onSectionRowButton\}/);
  assert.match(ytm, /<Focusable className="npUploadsSwitch amSubTabs" flow-children="horizontal" role="tablist" ref=\{\(element: any\) => \{ uploadsRowRef\.current = element as HTMLElement \| null; \}\} onButtonDown=\{onUploadsRowButton\}/);
  const podcasts = ytm.slice(ytm.indexOf('      case "podcasts":'), ytm.indexOf("      default:\n        return null;"));
  assert.match(podcasts, /<Focusable className="npQamPodcasts" flow-children="vertical"/);
  assert.match(podcasts, /\{renderLibrary\(\["podcasts", "episodes"\]\)\}/);
  // The list itself is Library's: the QamList window keyed by section, rows that scroll into view on focus.
  assert.match(ytm, /\{renderRows\(items, isTrackListSection\(shownSection\), "list", "", Infinity, shownSection\)\}/);
  assert.match(ytm, /event\?\.currentTarget\?\.scrollIntoView\?\.\(\{ block: "nearest", inline: "nearest", behavior: "smooth" \}\)/);
});

// ---- BA2 / BC6: Select steps through the visual effects ----

test("BA2: steppedEffect walks Settings' list and wraps", () => {
  const keys = ["starfield", "particleField", "glow"];
  assert.equal(stage.steppedEffect(keys, "starfield"), "particleField");
  assert.equal(stage.steppedEffect(keys, "glow"), "starfield");
  assert.equal(stage.steppedEffect(keys, "starfield", -1), "glow");
  assert.equal(stage.steppedEffect(keys, "unknown"), "starfield");
  assert.equal(stage.steppedEffect([], "starfield"), "starfield");
});

test("BA2: Select on the page steps the effect, saves it as Settings does and names it in the volume's readout", () => {
  const handler = route.slice(route.indexOf("onButtonDown={(event: any) => {"), route.indexOf("style={{"));
  assert.match(handler, /else if \(button === GamepadButton\.SELECT\) \{\n(?:\s*\/\/.*\n)*\s*event\?\.preventDefault\?\.\(\);\n\s*event\?\.stopPropagation\?\.\(\);\n\s*nextVisualEffect\(\);/);
  // An idle page only wakes (AJ1), as for every other button.
  assert.ok(handler.indexOf("if (wakeOnInput()) {") < handler.indexOf("GamepadButton.SELECT"));
  assert.match(route, /const \[fullscreenEffect, setFullscreenEffect\] = useState<FullscreenEffectKey>\(loadFullscreenEffect\);/);
  assert.match(route, /const next = steppedEffect\(fullscreenEffects\.map\(\(option\) => option\.key\), fullscreenEffect, 1\);\n\s*setFullscreenEffect\(next\);\n\s*saveFullscreenEffect\(next\);\n\s*showReadout\(formatEffectLabel\(t, next\)\);/);
  // The list is the one Settings offers (no new effects); the saved key is Settings' key.
  assert.match(index, /options=\{fullscreenEffects\.map\(\(effect\) => \(\{ key: effect\.key, label: formatEffectLabel\(t, effect\.key\) \}\)\)\}/);
  assert.match(index, /window\.localStorage\.setItem\(FULLSCREEN_EFFECT_SETTINGS_KEY, effect\);/);
  // The page draws whatever the state holds (the layer re-mounts per effect).
  assert.match(route, /<EffectLayerBoundary key=\{fullscreenEffect\}>/);
});

test("BA2: the legend reads ... Y Lyrics, Select Effect, B Back; Settings' controls list shows Select too", () => {
  const labels = { volume: "Volume", previous: "Previous", next: "Next", upNext: "Up next", lyrics: "Lyrics", effect: "Effect", back: "Back" };
  assert.deepEqual(stage.fullscreenLegend({ upNext: true, labels }), [[["L1", "R1"], "Volume"], [["L2"], "Previous"], [["R2"], "Next"], [["X"], "Up next"], [["Y"], "Lyrics"], [["Select"], "Effect"], [["B"], "Back"]]);
  assert.deepEqual(stage.fullscreenLegend({ upNext: false, labels }).map(([pads]) => pads.join("")), ["L1R1", "L2", "R2", "Select", "B"]);
  assert.match(route, /lyrics: qT\.lyrics, effect: qT\.effect, back: qT\.back \}/);
  assert.match(route, /className=\{pad === SELECT_PAD \? "npFullscreenPadRound npFullscreenPadWide" : "npFullscreenPadRound"\}/);
  assert.match(index, /`\.npFullscreenPadWide\{width:auto;min-width:\$\{u\(30\)\};padding:0 \$\{u\(10\)\};border-radius:\$\{u\(15\)\}\}`/);
  const legend = index.slice(index.indexOf("function FullscreenControlsLegend()"), index.indexOf("// An on/off setting's state"));
  assert.ok(legend.indexOf("[[SELECT_PAD], t.fsLegendEffect]") > legend.indexOf('[["Y"], t.fsLegendLyrics]'));
  assert.ok(legend.indexOf("[[SELECT_PAD], t.fsLegendEffect]") < legend.indexOf('[["B"], t.back]'));
  for (const locale of Object.keys(catalog)) {
    assert.ok(catalog[locale].qam.effect, `${locale}.qam.effect`);
    assert.ok(catalog[locale].core.fsLegendEffect, `${locale}.core.fsLegendEffect`);
  }
  assert.equal(catalog.en.qam.effect, "Effect");
});

// ---- BA1 follow-up: no hidden tab in Steam's focus graph ----

test("BA1: Quick Access mounts only the open tab (no hidden Library / Podcasts / Up next / Speed Dial to land in)", () => {
  const content = index.slice(index.indexOf("function Content()"), index.indexOf("function NowPlayingTitle()"));
  const tabBody = content.slice(content.indexOf("const tabBody = () => {"), content.indexOf("  return (\n    <PanelSection>"));
  assert.match(tabBody, /<div key=\{`\$\{activeServiceKey\}:\$\{shownTab\}`\}>\n\s*<QamTabBody\n\s*tab=\{shownTab\}/);
  assert.equal((tabBody.match(/<QamTabBody/g) || []).length, 1, "one body, the open tab's");
  assert.doesNotMatch(tabBody, /\.map\(\(key\)|display: "none"|opacity|visibility|aria-hidden/);
  assert.doesNotMatch(content, /keptTabs|openedTabs/);
});

test("BA1: switching back stays instant: lists from the session caches and peeks, the tab's open section remembered", () => {
  const start = ytm.indexOf("const qamOpenSections = new Map");
  const js = ts.transpileModule(ytm.slice(start, ytm.indexOf("/**\n * The list a row or a tab opens")).replace("export function", "function") + "\nmodule.exports = { qamOpenSections, qamOpenSection };", { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", js)(mod, mod.exports);
  const { qamOpenSections, qamOpenSection } = mod.exports;
  assert.equal(qamOpenSection("podcasts"), "podcasts");
  assert.equal(qamOpenSection("library"), "tracks");
  qamOpenSections.set("podcasts", "episodes");
  qamOpenSections.set("library", "albums");
  assert.equal(qamOpenSection("podcasts"), "episodes");
  assert.equal(qamOpenSection("library"), "albums");
  qamOpenSections.set("library", "episodes");
  assert.equal(qamOpenSection("library"), "tracks", "a Podcasts section never opens Library");
  // The view mounts on that section, and loading a section records it.
  assert.match(ytm, /const firstSection: LibrarySection = qamOpenSection\(view\);/);
  assert.match(ytm, /loadLibrary\(qamOpenSection\(view\)\);/);
  assert.match(ytm, /librarySectionRef\.current = section;\n\s*qamOpenSections\.set\(sectionViewRef\.current, section\);/);
  // The 1.6.1 caches the list reads on mount (no request while fresh).
  assert.match(ytm, /const library = youtubeMusicLibrarySessionCache\.get\(shownSection\)\n\s*\?\? \(libraryState\?\.section === shownSection \? libraryState\.value : null\)\n\s*\?\? readLibraryPeek\(storage\(\), shownSection\);/);
  assert.match(ytm, /const fresh = cached && Date\.now\(\) - \(youtubeMusicLibraryStoredAt\.get\(section\) \?\? 0\) < QAM_LIBRARY_STALE_MS;/);
});
