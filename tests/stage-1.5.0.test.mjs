// Awesome Mix 1.5.0 (Core 3.4.25, queue AJ): full-screen Now Playing, Centered Stage, 12 s idle, controller Up Next.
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
const index = read("index.tsx");
const parts = read("coreParts.tsx");
const route = index.slice(index.indexOf("function FullscreenRoute()"), index.indexOf("function LocalMusicBigPictureRoute()"));
const css = index.slice(index.indexOf("const FULLSCREEN_CORE_CSS = ["), index.indexOf("function queueImage("));

// A fake clock for the idle timer.
function fakeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map();
  return {
    scheduler: {
      set: (run, ms) => { const id = next++; timers.set(id, { at: now + ms, run }); return id; },
      clear: (id) => timers.delete(id),
    },
    advance(ms) {
      now += ms;
      for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.run(); }
    },
    pending: () => timers.size,
  };
}

function idleHarness() {
  const clock = fakeClock();
  const events = [];
  const idle = stage.createIdleTimer({ scheduler: clock.scheduler, onIdle: () => events.push("idle"), onWake: () => events.push("wake") });
  idle.start();
  return { clock, events, idle };
}

test("AJ1: the controls fade after 12 s without input (was 5 s)", () => {
  assert.equal(stage.IDLE_MS, 12000);
  const { clock, events, idle } = idleHarness();
  clock.advance(5000);
  assert.deepEqual(events, [], "not at 5 s any more");
  clock.advance(6999);
  assert.deepEqual(events, []);
  clock.advance(1);
  assert.deepEqual(events, ["idle"]);
  assert.equal(idle.isIdle(), true);
});

test("AJ1: any input restarts the countdown", () => {
  const { clock, events, idle } = idleHarness();
  clock.advance(11000);
  assert.equal(idle.activity(), false, "a press while the controls show is a normal press");
  clock.advance(11000);
  assert.deepEqual(events, []);
  clock.advance(1000);
  assert.deepEqual(events, ["idle"]);
});

test("AJ1: held while Up Next has focus, while seeking or changing the volume, and while paused", () => {
  for (const reason of ["drawer", "adjusting", "paused"]) {
    const { clock, events, idle } = idleHarness();
    idle.hold(reason, true);
    clock.advance(60000);
    assert.deepEqual(events, [], `${reason}: no countdown`);
    assert.equal(clock.pending(), 0);
    idle.hold(reason, false);
    clock.advance(11999);
    assert.deepEqual(events, [], `${reason}: a full 12 s again once released`);
    clock.advance(1);
    assert.deepEqual(events, ["idle"]);
  }
  // Two holds: released only when both are.
  const { clock, events, idle } = idleHarness();
  idle.hold("paused", true);
  idle.hold("drawer", true);
  idle.hold("paused", false);
  clock.advance(30000);
  assert.deepEqual(events, []);
  assert.deepEqual(idle.holds(), ["drawer"]);
});

test("AJ1: in Just Listening a press only wakes the controls, and the countdown starts again", () => {
  const { clock, events, idle } = idleHarness();
  clock.advance(12000);
  assert.equal(idle.activity(), true, "that press woke them: it does nothing else");
  assert.deepEqual(events, ["idle", "wake"]);
  assert.equal(idle.activity(), false, "the next press acts");
  clock.advance(12000);
  assert.deepEqual(events, ["idle", "wake", "idle"]);
});

test("AJ1: the page wires the timer: every button, the pointer, the holds, and presses that only wake", () => {
  assert.match(route, /ms: IDLE_MS,/);
  assert.doesNotMatch(route, /5000\)/, "no 5 s timer left");
  assert.match(route, /useEffect\(\(\) => \{ idleRef\.current!\.hold\("paused", !isPlaying\); \}, \[isPlaying\]\);/);
  assert.match(route, /useEffect\(\(\) => \{ idleRef\.current!\.hold\("drawer", drawerOpen\); \}, \[drawerOpen\]\);/);
  assert.match(route, /className="npFullscreenSeek" onFocus=\{adjusting\(true\)\} onBlur=\{adjusting\(false\)\}/);
  assert.match(route, /<div className="npFullscreenVolume" onFocus=\{adjusting\(true\)\} onBlur=\{adjusting\(false\)\}>/);
  assert.match(route, /onPointerDown=\{pointerActivity\}\n\s*onPointerMove=\{pointerActivity\}/);
  const handler = route.slice(route.indexOf("onButtonDown={(event: any) => {"), route.indexOf("style={{"));
  assert.match(handler, /if \(wakeOnInput\(\)\) \{\n\s*event\?\.preventDefault\?\.\(\);\n\s*event\?\.stopPropagation\?\.\(\);\n\s*return;\n\s*\}/);
  // B wakes too, and in Up Next it closes the drawer instead of leaving the page.
  assert.match(route, /const leaveFullscreen = \(\) => \{\n\s*if \(wakeOnInput\(\)\) return;\n\s*if \(drawerOpenRef\.current\) \{ closeDrawer\(\); return; \}\n\s*navigateBackFromFullscreen\(\);/);
  assert.match(route, /onCancel=\{leaveFullscreen\}\n\s*onCancelButton=\{leaveFullscreen\}/);
  // The transport, seek and heart are guarded, so an A that woke the controls does not also play or pause.
  for (const action of ['onPlayPause={guarded(() => run("play_pause"))}', 'onNext={guarded(() => run("next"))}', "onToggle: guarded(like.toggle)"]) {
    assert.ok(route.includes(action), action);
  }
  assert.match(route, /onActivate=\{guarded\(\(\) => localAudioPlayer\.seekBy\(/);
});

test("AJ1: Just Listening fades the top bar, controls and hints; the words stay; a crimson hairline runs at the bottom", () => {
  assert.match(css, /"\.npFsListening \.npFullscreenStatus\{opacity:0\}"/);
  assert.match(css, /"\.npFsListening \.npFsHairline\{opacity:1\}"/);
  assert.match(css, /"\.npFsHairline\{position:absolute;left:0;right:0;bottom:0;height:3px;/);
  assert.match(route, /<div className="npFsHairline" aria-hidden="true">\n\s*\{Number\(current\?\.length \|\| 0\) > 0 \? <SmoothProgressFill [^\n]*background: CORE\.crimson/);
  // The faded elements: brand and links (npFullscreenControlsFade), the controls, chip and footer.
  assert.match(route, /<div className="npFullscreenControls npFullscreenControlsFade">/);
  // 1.6.1 (AV4): the L1 / R1 effect chip is gone (L1 / R1 change the volume).
  assert.doesNotMatch(route, /<div className="npFullscreenChip/);
  assert.match(route, /<div className="npFullscreenFooter npFullscreenControlsFade">/);
  assert.match(route, /<div className="npFsWords npFullscreenMeta">/);
  assert.doesNotMatch(route.slice(route.indexOf('<div className="npFsWords'), route.indexOf('<div className="npFsStage">')), /ControlsFade/, "the words stay");
  // The cover grows ~11 % in Just Listening, by transform.
  assert.ok(stage.STAGE.listeningScale >= 1.1 && stage.STAGE.listeningScale <= 1.12);
  assert.match(css, /`\.npFsListening \.npFullscreenCover\{transform:translate3d\(0,\$\{u\(Math\.round\(listeningDrop\(\)\)\)\},0\) scale\(\$\{STAGE\.listeningScale\}\)\}`/);
});

test("AJ2: Centered Stage: the cover centred at 41 % (48 % in Just Listening), the halo wraps it there", () => {
  assert.deepEqual(stage.stageCenter({ drawerOpen: false, listening: false }), { x: 0.5, y: 0.41 });
  assert.deepEqual(stage.stageCenter({ drawerOpen: false, listening: true }), { x: 0.5, y: 0.48 });
  assert.deepEqual(stage.stageCenter({ drawerOpen: true, listening: false }), { x: 0.39, y: 0.41 });
  const rects = stage.stageRects({ drawerOpen: false, listening: false });
  assert.equal(rects.cover.left + rects.cover.width / 2, 960, "centred horizontally");
  assert.ok(Math.abs(rects.cover.top + rects.cover.height / 2 - 442.8) < 0.01);
  assert.ok(rects.controls.top > rects.cover.top + rects.cover.height, "controls under the cover");
  // The visualizer's halo follows the stage's centre (numbers only in its frame loop).
  assert.match(route, /stageCenterRef\.current = stageCenter\(\{ drawerOpen, listening: justListening \}\);/);
  assert.match(route, /center=\{stageCenterRef\}/);
  const layer = index.slice(index.indexOf("function ParticleVisualizerLayer("), index.indexOf("class EffectLayerBoundary"));
  const frame = layer.slice(layer.indexOf("const render = (now: number) => {"), layer.indexOf("resize();\n    window.addEventListener"));
  assert.match(frame, /const centerX = width \* centerFractionX;/);
  assert.match(frame, /const centerY = height \* centerFractionY;/);
  assert.doesNotMatch(frame, /getBoundingClientRect|offsetWidth|offsetHeight|clientWidth|clientHeight|getComputedStyle/, "no layout reads in the frame loop");
});

test("AJ2: Play/Pause stays Core's primary button; secondary buttons the plate and short line; no blue", () => {
  assert.match(parts, /primaryFocusRules\("\.amPlay", \{ restFill: CORE\.gunmetalRaised, restText: CORE\.steel \}\)/);
  assert.ok(parts.includes('shortFocusRules(".amIcon")'));
  assert.match(route, /<Focusable flow-children="horizontal" className="npFullscreenSeek"/);
  for (const blue of ["25,119,202", "65,159,244", "#1a9fff", "#1A9FFF"]) assert.ok(!index.includes(blue), blue);
});

test("AJ3: the album words at the top left, at most ~28 % wide, never over the cover or the drawer", () => {
  assert.ok(stage.STAGE.wordsMaxWidth / stage.STAGE.boardWidth <= 0.28);
  assert.match(css, /`\.npFsWords\{position:absolute;left:\$\{u\(STAGE\.wordsLeft\)\};top:\$\{u\(STAGE\.wordsTop\)\};width:\$\{u\(STAGE\.wordsMaxWidth\)\};max-width:28%;max-height:\$\{u\(STAGE\.wordsHeight\)\};overflow:hidden;/);
  assert.match(route, /<h1 className="npFullscreenTitle amTwoLines">\{title\}<\/h1>/);
  assert.match(route, /<p className="npFullscreenText amOneLine">\{artist\}<\/p>/);
  for (const drawerOpen of [false, true]) {
    for (const listening of [false, true]) {
      if (drawerOpen && listening) continue; // the drawer holds the countdown
      const rects = stage.stageRects({ drawerOpen, listening });
      assert.equal(stage.overlaps(rects.words, rects.cover), false, `words vs cover (${drawerOpen}, ${listening})`);
      assert.equal(stage.overlaps(rects.cover, rects.drawer), false, `cover vs drawer (${drawerOpen}, ${listening})`);
      assert.equal(stage.overlaps(rects.controls, rects.drawer), false, `controls vs drawer (${drawerOpen}, ${listening})`);
      assert.equal(stage.overlaps(rects.words, rects.drawer), false);
    }
  }
});

test("AJ4: X or D-pad Right from the rightmost transport opens Up Next; Left, B or X closes it", () => {
  const closed = { open: false, atRightmostTransport: false, hasRows: true };
  assert.equal(stage.drawerAction("secondary", closed), "open");
  assert.equal(stage.drawerAction("right", closed), "none", "Right elsewhere moves focus as usual");
  assert.equal(stage.drawerAction("right", { ...closed, atRightmostTransport: true }), "open");
  assert.equal(stage.drawerAction("secondary", { ...closed, hasRows: false }), "none", "nothing to show");
  const open = { open: true, atRightmostTransport: false, hasRows: true };
  for (const button of ["secondary", "left", "cancel"]) assert.equal(stage.drawerAction(button, open), "close", button);
  assert.equal(stage.drawerAction("right", open), "none");
});

test("AJ4: focus lands on the next track (the playing one when nothing follows) and returns to Play/Pause", () => {
  const queue = ["a", "b", "c", "d"].map((id) => ({ id }));
  const rows = stage.drawerRows(queue, 1, 30);
  assert.deepEqual(rows.map((row) => [row.track.id, row.queueIndex, row.playing]), [["b", 1, true], ["c", 2, false], ["d", 3, false]]);
  assert.equal(stage.drawerFocusRow(rows), 1, "the next track");
  assert.equal(stage.drawerFocusRow(stage.drawerRows(queue, 3, 30)), 0, "the playing one at the end of the queue");
  assert.equal(stage.drawerFocusRow([]), -1);

  // The hand-off in the page: X / Right open, focus goes into the list; Left / B / X close, focus goes to Play/Pause.
  assert.match(route, /const openDrawer = \(\) => \{\n\s*if \(!queueRows\.length\) return;\n\s*drawerFocusTarget\.current = drawerFocusRow\(queueRows\);\n[^}]*setDrawerOpen\(true\);/);
  assert.match(route, /const element = drawerRowRefs\.current\[drawerFocusTarget\.current\] \?\? null;/);
  assert.match(route, /const closeDrawer = \(\) => \{\n\s*setDrawerOpen\(false\);\n[\s\S]{0,260}?focusPlayPauseSoon\(\);\n\s*\};/);
  assert.match(route, /const element = playPauseRef\.current as HTMLElement \| null;/);
  assert.match(route, /onRightEdge=\{queueRows\.length \? openDrawerFromEdge : undefined\}/);
  assert.match(route, /drawerAction\("secondary", \{ open: drawerOpenRef\.current/);
  assert.match(route, /drawerAction\(event\?\.detail\?\.button === GamepadButton\.DIR_LEFT \? "left" : "right"/);
  assert.match(route, /onCancelButton=\{\(event: any\) => \{ event\?\.stopPropagation\?\.\(\); if \(drawerAction\("cancel"/);
  assert.match(route, /ref=\{\(element: any\) => \{ drawerRowRefs\.current\[index\] = element as HTMLElement \| null; \}\}/);
  assert.match(route, /onActivate=\{\(\) => void localAudioPlayer\.playIndex\(row\.queueIndex\)/, "A plays that track");
  // Focusable rows exist only while the drawer is open, so focus cannot wander into a closed drawer (1.6.0: while it
  // slides out the same rows stay drawn, not focusable).
  assert.match(route, /\{drawerOpen \|\| drawerLeaving \? <>/);
  assert.match(route, /\{drawerOpen \? \(\n\s*<Focusable className="amHairList npFsDrawerList"/);
  // ControlRow: Right on Repeat (the rightmost button) calls onRightEdge instead of leaving the row.
  const row = parts.slice(parts.indexOf("export function ControlRow("), parts.indexOf("export function SlimVolume("));
  assert.match(row, /const rightmostKey = props\.lyrics \? "lyrics" : "repeat";/);
  assert.match(row, /event\?\.detail\?\.button === GamepadButton\.DIR_RIGHT && focusedKey\.current === rightmostKey/);
  assert.match(row, /onBlur=\{blurOff\(key\)\}/, "a key that lost focus no longer counts");
  // The footer names X (1.6.1, AV4: fullscreenLegend in stageModel.ts).
  assert.match(route, /fullscreenLegend\(\{ upNext: localMusicFullscreen, lyrics: localMusicFullscreen, labels: \{ volume: t\.volume, previous: qT\.previous, next: qT\.next, upNext: qT\.upNext, lyrics: qT\.lyrics, effect: qT\.effect, back: qT\.back \} \}\)/); // 1.6.2 (BA2): Select Effect
});

test("AJ4: the drawer: translucent black over the stars, row form, hairlines; the stage slides to 39 %", () => {
  assert.match(css, /`\.npFsDrawer\{[^`]*background:rgba\(0,0,0,\.62\);transform:translate3d\(100%,0,0\);/);
  assert.match(css, /"\.npFsDrawer \.amHairList>\*\{box-shadow:inset 0 -1px 0 rgba\(255,255,255,\.06\)\}"/);
  assert.match(route, /className=\{`amFocus amRow npFsQueueRow/);
  assert.match(css, /`\.npFsDrawerOpen \.npFsStage\{transform:translate3d\(\$\{u\(Math\.round\(drawerShift\(\) \* 10\) \/ 10\)\},0,0\)\}`/);
  assert.ok(Math.abs(stage.drawerShift() - -211.2) < 0.01);
});

test("motion: the stage animates transform and opacity only, nothing on page load, no :has()", () => {
  const ours = css.split("\n").filter((line) => /npFs|npFullscreenCover|npFullscreenControls\{/.test(line));
  assert.ok(ours.length > 8);
  for (const line of ours) {
    for (const match of line.matchAll(/transition:([^;}"`]+)/g)) {
      for (const part of match[1].replace(/\([^)]*\)/g, "()").split(",")) {
        assert.match(part.trim(), /^(transform|opacity)\b/, `${part.trim()} in ${line.slice(0, 80)}`);
      }
    }
  }
  // The resting state has no transform change: the open / listening transforms sit behind their own classes.
  assert.match(css, /`\.npFsStage\{[^`]*transform:translate3d\(0,0,0\)/);
  assert.match(route, /useState<boolean>\(false\);\n\s*const justListeningRef/);
  for (const name of readdirSync(new URL("../src/", import.meta.url)).filter((file) => /\.tsx?$/.test(file))) assert.ok(!read(name).includes(":has("), name);
});
