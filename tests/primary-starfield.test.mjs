// Awesome Mix 1.3.4: two owner rules for Core's plugins.
// 1. Primary buttons (the play button, Add this folder) are gunmetal at rest, the same resting look as the plugin's
//    other buttons, with no crimson fill; focused, they turn crimson (#E0314A) and show the short white line (28 x 3 px,
//    centred, 4 px up from the bottom, inside the button). No gradient and no outer ring.
// 2. Every black background has Core's high-resolution starfield: Core's generator (a verbatim copy) on a canvas at
//    devicePixelRatio, never a tiled or upscaled image, and only where Core's starfield is not already behind the page.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync as readFileSyncRaw } from "node:fs";
const readFileSync = (path, ...rest) => { const text = readFileSyncRaw(path, ...rest); return typeof text === "string" ? text.replace(/\r\n/g, "\n") : text; }; // sources are read line-ending agnostic (a CRLF checkout, core.autocrlf=true)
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
const B = ":not(#am-core-boost-a):not(#am-core-boost-b)";
const esc = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test("the primary form: the button's plate at rest; crimson and a solid white short line on focus; no gradient, no ring", () => {
  assert.equal(mixFocus.MIX_PRIMARY.fill, "#E0314A");
  assert.equal(mixFocus.MIX_PRIMARY.line, "#FFFFFF");
  assert.deepEqual({ ...mixFocus.MIX_SHORT_LINE }, { widthPx: 28, heightPx: 3, bottomPx: 4 });
  const css = mixFocus.primaryFocusRules(".amPlay", { restFill: "#2A2F36", restText: "#D6DCE4" });
  assert.match(css, new RegExp(`^${esc(`.amPlay${B}`)}\\{background-color:#2A2F36!important;background-image:none!important;color:#D6DCE4!important;border:0!important;box-shadow:none!important;outline:none!important\\}\\r?\\n`));
  assert.match(css, new RegExp(`${esc(`.amPlay${B}::after`)}\\{content:""!important;position:absolute!important;left:50%!important;bottom:4px!important;width:28px!important;height:3px!important;margin-left:-14px!important`));
  assert.match(css, new RegExp(`${esc(`.amPlay${B}:is(:focus,.gpfocus)`)}\\{background-color:#E0314A!important;background-image:none!important;color:#FFFFFF!important;box-shadow:none!important;outline:none!important`));
  assert.match(css, new RegExp(`${esc(`.amPlay${B}:is(:focus,.gpfocus)::after`)}\\{background:#FFFFFF!important\\}`));
  assert.doesNotMatch(css, /gradient/, "no gradient");
  assert.doesNotMatch(css, /0 0 0 \dpx/, "no ring");
  // At rest nothing is crimson.
  const rest = css.split(/\r?\n/).filter((rule) => !rule.includes(":is(:focus,.gpfocus)"));
  for (const rule of rest) assert.doesNotMatch(rule, /#E0314A/i, rule);
});

test("the play button and Add this folder use the primary form; no crimson rest, no white ring", () => {
  const parts = read("coreParts.tsx");
  assert.match(parts, /primaryFocusRules\("\.amPlay", \{ restFill: CORE\.gunmetalRaised, restText: CORE\.steel \}\),\r?\n/);
  assert.match(parts, /`\.amPlay\{border-radius:\$\{R\.control\}px;background:\$\{CORE\.gunmetalRaised\};color:\$\{CORE\.steel\};/);
  assert.doesNotMatch(parts, /\.amPlay[^`]*background(-color)?:\$\{CORE\.crimson\}/);
  assert.doesNotMatch(parts, /shortFocusRules\("\.amPlay"/);
  const local = read("localMusic.tsx");
  assert.match(local, /const PICKER_CONFIRM_CSS = primaryFocusRules\("\.npLocalPicker button\.npLocalPickerConfirm", \{ restFill: CORE\.gunmetalRaised, restText: CORE\.steel \}\);\r?\n/);
  assert.match(local, /\$\{PICKER_CONFIRM_CSS\}\r?\n/);
  assert.doesNotMatch(local, /npLocalPickerConfirm\{[^}]*#E0314A/);
  assert.doesNotMatch(local, /0 0 0 2px #FFFFFF/);
});

test("the starfield: Core's generator verbatim, drawn at devicePixelRatio, no image", () => {
  const copy = read("coreStarfield.ts");
  assert.match(copy, /^\/\/ Copied verbatim from Core \(Eternal Core 3\.4\.15/);
  const body = (text) => { const t = text.replace(/\r\n/g, "\n"); return t.slice(t.indexOf("// Eternal Core: Core's one starfield")); };
  assert.ok(body(copy).length > 1000);
  const core = new URL("../../m4-identity/Source/GamingModeDeckyPlugin/src/coreStarfield.ts", import.meta.url);
  if (existsSync(core)) assert.equal(body(copy), body(readFileSync(core, "utf8")), "the copy equals Core's generator");
  const starfield = load("coreStarfield.ts");
  const stars = load("mixStars.tsx", { react: { useEffect() {}, useRef() { return { current: null }; } }, "react/jsx-runtime": { jsx() {}, jsxs() {}, Fragment: "f" }, "./coreStarfield": starfield });
  assert.deepEqual(stars.starCanvasSize(1920, 1080, 2), { width: 3840, height: 2160, scaleX: 2, scaleY: 2 });
  assert.deepEqual(stars.starCanvasSize(1280, 800, 1.5), { width: 1920, height: 1200, scaleX: 1.5, scaleY: 1.5 });
  assert.deepEqual(stars.starCanvasSize(800, 600, undefined), { width: 800, height: 600, scaleX: 1, scaleY: 1 });
  const source = read("mixStars.tsx");
  assert.match(source, /const size = starCanvasSize\(width, height, view\.devicePixelRatio\);\r?\n/);
  assert.match(source, /context\.setTransform\(size\.scaleX, 0, 0, size\.scaleY, 0, 0\);\r?\n\s*field\.draw\(context, width, height\);/);
  assert.match(source, /import \{ sharedStarfield, STARFIELD_FPS \} from "\.\/coreStarfield";/);
  assert.doesNotMatch(source, /url\(|background-image|repeat/, "no tiled or upscaled image");
  // Hidden where Core's own starfield is behind the page (a Core UI host).
  assert.equal(stars.MIX_STARS_CSS, '[data-core-ui-host="1"]>[data-mix-stars]{display:none!important}');
});

test("every full-screen black page has the starfield in the Core theme", () => {
  const index = read("index.tsx");
  // Now Playing: always in the Core theme, and in every theme when Core Starfield (the default effect) is chosen.
  assert.match(index, /\{coreClass \|\| fullscreenEffect === "starfield" \? <MixStars \/> : null\}\r?\n\s*<style>\{CORE_PARTS_CSS\}<\/style>\r?\n\s*<style>\{FULLSCREEN_CORE_CSS\}<\/style>/, "Now Playing");
  assert.match(index, /\{!inline && core \? <MixStars \/> : null\}\r?\n\s*<style>\{CORE_ROOT_CSS\}<\/style>/, "full-screen settings");
  assert.match(read("localMusic.tsx"), /className=\{`npLocalBig npFullscreenRoot\$\{coreClass\}`\}[^\n]*>\r?\n\s*\{coreClass \? <MixStars \/> : null\}/, "Your Music");
  assert.match(read("youtubeMusic.tsx"), /\{coreClass \? <MixStars \/> : null\}\r?\n\s*\{\/\* Core Starfield: Core lists \.awesome-mix-core-page as a host/, "YouTube Music");
});
