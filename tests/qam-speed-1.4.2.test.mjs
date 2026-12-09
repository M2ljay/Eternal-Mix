// Awesome Mix 1.4.2 (Vonn's TV review of Core 3.4.23): Quick Access tab switching without the stall, and a Now Playing
// button on the full-screen pages.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync as readFileSyncRaw } from "node:fs";
const readFileSync = (path, ...rest) => { const text = readFileSyncRaw(path, ...rest); return typeof text === "string" ? text.replace(/\r\n/g, "\n") : text; }; // sources are read line-ending agnostic (a CRLF checkout, core.autocrlf=true)

const read = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
const index = read("index.tsx");
const parts = read("coreParts.tsx");
const ytm = read("youtubeMusic.tsx");
const content = index.slice(index.indexOf("function Content()"), index.indexOf("function NowPlayingTitle()"));
const peerTabs = parts.slice(parts.indexOf("export function PeerTabs("), parts.indexOf("export type TextTab"));

test("a Quick Access tab opens once focus rests on it (140 ms), not on every tab the focus slides across", () => {
  assert.match(parts, /export const TAB_FOCUS_SETTLE_MS = 140;/);
  assert.match(peerTabs, /cancelSettle\(\);\n\s*if \(selectOnFocus && tab\.key !== current\) settle\.current = window\.setTimeout\(\(\) => \{ settle\.current = undefined; onSelect\(tab\.key\); \}, TAB_FOCUS_SETTLE_MS\);/);
  assert.doesNotMatch(peerTabs, /if \(selectOnFocus && tab\.key !== current\) onSelect\(tab\.key\);/, "no synchronous open on focus");
  assert.match(peerTabs, /onActivate=\{\(\) => \{ cancelSettle\(\); onSelect\(tab\.key\); \}\}/, "A opens at once");
  assert.match(peerTabs, /useEffect\(\(\) => cancelSettle, \[\]\);/, "no timer outlives the bar");
});

test("a tab opened once stays mounted and hidden, so coming back neither refetches nor re-decodes", () => {
  assert.match(content, /const keptTabs = tabs\.map\(\(entry\) => entry\.key as QamTab\)\.filter\(\(key\) => key === shownTab \|\| openedKeys\.includes\(key\)\);/);
  assert.match(content, /const openedKeys = openedTabs\.source === activeServiceKey \? openedTabs\.keys : \[\];/, "forgotten when the source changes");
  assert.match(content, /keptTabs\.map\(\(key\) => \(\n\s*<div key=\{`\$\{activeServiceKey\}:\$\{key\}`\} style=\{key === shownTab \? undefined : \{ display: "none" \}\}/);
  assert.match(content, /<QamTabBody\n\s*tab=\{key\}/);
  assert.match(index, /const QamTabBody = memo\(function QamTabBody\(/, "a hidden body does not redraw on player updates");
});

test("full-screen pages: Now Playing is a button on the top row, and X opens it anywhere (footer legend)", () => {
  const top = ytm.slice(ytm.indexOf('className="npYtmTop"'), ytm.indexOf('<main ref={scrollRef}'));
  assert.match(top, /<TextTabs tabs=\{pageTabs\}[\s\S]*className="amFocus amPill npYtmNowPlayingButton"[^>]*onActivate=\{onOpenVisualizer\}[^>]*><FiPlay \/>\{t\.nowPlaying\}<\/Focusable>/);
  assert.match(ytm, /onSecondaryButton=\{\(event: any\) => \{ event\?\.preventDefault\?\.\(\); onOpenVisualizer\(\); \}\} onSecondaryActionDescription=\{t\.nowPlaying\}/);
});
