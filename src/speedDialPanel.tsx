// YouTube Music's "Speed dial" grid: an app-style 3 x 3 paged grid in Quick Access and in
// the full view. A press plays the tile (see playPlan in
// src/speedDial.ts); X, a long press or a right click opens "More". Hidden when empty.
import { Focusable, GamepadButton, Menu, MenuItem, showContextMenu } from "@decky/ui";
import { toaster } from "@decky/api";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { FaThumbtack } from "react-icons/fa";
import * as python from "./python";
import { CORE, CORE_RADII } from "./corePalette";
import { coreShoulderCss, u } from "./coreParts";
import { clampPage, dialPage, dialPageCount, focusSlotAfterPaging, pageLabel, stepPage } from "./qamModel";
import { noteSpeedDialAnswer, SIGNED_IN_EVENT } from "./ytmAuth";
import { getTranslations, localizeRuntimeMessage } from "./i18n";
import { localAudioPlayer, podcastProgress } from "./localAudio";
import { playYouTubeMusicCollection, playYouTubeMusicTracks } from "./youtubeMusic";
import {
  COMPACT_COLUMNS,
  COMPACT_ROWS,
  FULL_COLUMNS,
  FULL_ROWS,
  LISTEN_DEBOUNCE_MS,
  LISTEN_IDLE,
  LISTEN_MAX_AGE_S,
  MIN_ASK_GAP_MS,
  OPEN_MAX_AGE_S,
  isPinned,
  isStale,
  sanitizePins,
  stepListen,
  togglePin,
  SPEED_DIAL_EVENT,
  compactItems,
  fullItems,
  panelDiagnostic,
  pickEpisodeIndex,
  playPlan,
  itemKey,
  sanitizeResult,
  type SpeedDialItem,
  sourceHintKey,
  type SpeedDialResult,
  visibleTiles,
} from "./speedDial";

const HOLD_MS = 550;

// Last answer for this session: the grid shows at once when Quick Access reopens, and a
// fresher answer replaces it when it arrives (see refreshSpeedDialIfStale).
let current: SpeedDialResult | null = null;
let inflight: Promise<SpeedDialResult> | null = null;
let focusFullViewOnOpen = false;
// The user's pins (saved by the backend). Loaded once per session; a pin change is the
// user's own action, so it reaches the grid at once (PINS_EVENT), not after focus leaves.
let pins: SpeedDialItem[] = [];
let pinsRequest: Promise<void> | null = null;
const PINS_EVENT = "nowPlaying:speedDialPinsChanged";

function publishPins(next: SpeedDialItem[]) {
  pins = next;
  try { window.dispatchEvent(new Event(PINS_EVENT)); } catch { /* window gone */ }
}

function loadPins(): Promise<void> {
  if (!pinsRequest) {
    pinsRequest = python.youtubeMusicGetSpeedDialPins()
      .then((result) => { if (result?.ok) publishPins(sanitizePins(result.data)); else reportSpeedDialOnce("pins_failed", { error: errorText(result?.error ?? "no answer") }); })
      .catch((error) => { reportSpeedDialOnce("pins_failed", { error: errorText(error) }); });
  }
  return pinsRequest;
}

/** Pins or unpins a tile; the grid changes at once and goes back if saving fails. */
async function togglePinned(item: SpeedDialItem): Promise<void> {
  const before = pins;
  const wanted = togglePin(before, item);
  publishPins(wanted);
  try {
    const { track: _track, ...plain } = item as any;
    const result = await python.youtubeMusicSetSpeedDialPins(wanted.map((pin) => (itemKey(pin) === itemKey(item) ? { ...plain, pinned: true } : pin)));
    if (!result?.ok) throw new Error(String(result?.error ?? "save failed"));
    publishPins(sanitizePins(result.data));
  } catch (error) {
    publishPins(before);
    notify(localizeRuntimeMessage(error, getTranslations("youtubeMusic").genericError));
  }
}

function publish(next: SpeedDialResult) {
  // A failed refresh keeps the tiles already shown.
  if (next.reason === "error" && !next.items.length && current?.items.length) return;
  current = next;
  try { window.dispatchEvent(new Event(SPEED_DIAL_EVENT)); } catch { /* window gone */ }
}

// One line per event per session in NowPlaying.log (through report_diagnostic_event).
const reported = new Set<string>();

export function reportSpeedDialOnce(event: string, details: Record<string, string | number | boolean>) {
  if (reported.has(event)) return;
  reported.add(event);
  try {
    void python.reportDiagnosticEvent("speedDial", event, details).catch(() => { /* log only */ });
  } catch { /* log only */ }
}

function errorText(error: unknown): string {
  return String((error as any)?.message ?? error ?? "unknown").replace(/\s+/g, " ").slice(0, 120);
}

/** Asks the backend; `maxAge` (seconds) lets it fetch again when its cached answer is older. */
export function loadSpeedDial(maxAge = OPEN_MAX_AGE_S): Promise<SpeedDialResult> {
  if (inflight) return inflight;
  const request = python.youtubeMusicGetSpeedDial(false, maxAge)
    .then((result) => {
      if (!result?.ok) reportSpeedDialOnce("call_failed", { error: errorText(result?.error ?? "no answer") });
      return sanitizeResult(result?.ok ? result.data : { reason: "error" });
    })
    .catch((error) => {
      reportSpeedDialOnce("call_failed", { error: errorText(error) });
      return sanitizeResult({ reason: "error" });
    });
  inflight = request;
  void request.then((answer) => { publish(answer); noteSpeedDialAnswer(answer); }).finally(() => { if (inflight === request) inflight = null; });
  return request;
}

// When each reason last asked, so a failing or signed-out backend is not asked in a loop.
const lastAsked = new Map<string, number>();

/**
 * Refreshes in the background when the answer held is older than `maxAge` seconds. Never
 * awaited by the UI; the grid keeps showing what it has until the new answer arrives.
 */
export function refreshSpeedDialIfStale(reason: string, maxAge = OPEN_MAX_AGE_S): void {
  const now = Date.now();
  if (inflight || !isStale(current, now, maxAge)) return;
  if (now - (lastAsked.get(reason) ?? 0) < MIN_ASK_GAP_MS) return;
  lastAsked.set(reason, now);
  void loadSpeedDial(maxAge);
}

/**
 * Plugin-wide triggers, started once at load: Steam regaining focus or waking from sleep,
 * and listening (a YouTube Music track played for a while, or finished), debounced.
 */
export function startSpeedDialFreshness(): () => void {
  const stops: (() => void)[] = [];
  const onFocus = () => refreshSpeedDialIfStale("focus");
  const onVisible = () => { if (document.visibilityState === "visible") refreshSpeedDialIfStale("focus"); };
  try {
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    stops.push(() => { window.removeEventListener("focus", onFocus); document.removeEventListener("visibilitychange", onVisible); });
  } catch { /* no window */ }
  try {
    const system = (globalThis as any).SteamClient?.System;
    if (typeof system?.RegisterForOnResumeFromSuspend === "function") {
      const handle = system.RegisterForOnResumeFromSuspend(() => refreshSpeedDialIfStale("resume"));
      stops.push(() => { try { handle?.unregister?.(); } catch { /* gone */ } });
    }
  } catch { /* Steam API missing */ }
  let listen = LISTEN_IDLE;
  let debounce = 0;
  const poll = window.setInterval(() => {
    try {
      const state = localAudioPlayer.getSnapshot();
      const step = stepListen(listen, state.track, state.status === "Playing", Date.now());
      listen = step.state;
      if (!step.trigger) return;
      if (debounce) window.clearTimeout(debounce);
      debounce = window.setTimeout(() => { debounce = 0; refreshSpeedDialIfStale("listening", LISTEN_MAX_AGE_S); }, LISTEN_DEBOUNCE_MS);
    } catch { /* player gone */ }
  }, 5000);
  stops.push(() => { window.clearInterval(poll); if (debounce) window.clearTimeout(debounce); });
  return () => { for (const stop of stops.splice(0)) { try { stop(); } catch { /* best effort */ } } };
}

/**
 * The grid's data. Shows the held answer at once and asks for a fresher one if it is
 * stale. A new answer that arrives while focus is inside the grid waits until focus
 * leaves it (or the grid closes), so the tile under the cursor never moves or vanishes.
 */
function useSpeedDial(gridRef: { current: HTMLElement | null }): { value: SpeedDialResult | null; pinned: SpeedDialItem[]; answered: boolean } {
  const [value, setValue] = useState<SpeedDialResult | null>(current);
  const [pinned, setPinned] = useState<SpeedDialItem[]>(pins);
  const [answered, setAnswered] = useState(false);
  useEffect(() => {
    let alive = true;
    let waiting = false;
    const focusInside = () => {
      try { const grid = gridRef.current; return !!grid && !!document.activeElement && grid.contains(document.activeElement); } catch { return false; }
    };
    const apply = () => { if (alive) { waiting = false; setValue(current); } };
    const changed = () => { if (focusInside()) waiting = true; else apply(); };
    const focusMoved = () => { if (waiting) window.setTimeout(() => { if (waiting && !focusInside()) apply(); }, 0); };
    const pinsChanged = () => { if (alive) setPinned(pins); };
    const signedIn = () => { void loadSpeedDial(OPEN_MAX_AGE_S); };
    window.addEventListener(SIGNED_IN_EVENT, signedIn);
    window.addEventListener(SPEED_DIAL_EVENT, changed);
    window.addEventListener(PINS_EVENT, pinsChanged);
    document.addEventListener("focusout", focusMoved, true);
    void loadPins();
    if (current) {
      setAnswered(true);
      refreshSpeedDialIfStale("open");
    } else {
      void loadSpeedDial(OPEN_MAX_AGE_S).then(() => { if (alive) { changed(); setAnswered(true); } });
    }
    return () => {
      alive = false;
      window.removeEventListener(SPEED_DIAL_EVENT, changed);
      window.removeEventListener(SIGNED_IN_EVENT, signedIn);
      window.removeEventListener(PINS_EVENT, pinsChanged);
      document.removeEventListener("focusout", focusMoved, true);
    };
  }, []);
  return { value, pinned, answered };
}

function notify(body: string) {
  toaster.toast({ title: getTranslations("speedDial").title, body, duration: 3500 });
}

/** One press: play the tile through Awesome Mix's existing YouTube Music paths. */
export async function playSpeedDialItem(item: SpeedDialItem): Promise<boolean> {
  const t = getTranslations("speedDial");
  const plan = playPlan(item);
  if (!plan) return false;
  try {
    // playYouTubeMusicCollection reports its own failures.
    if (plan.kind === "collection") return await playYouTubeMusicCollection(plan.collection, plan.id);
    let played = false;
    if (plan.kind === "episode") {
      played = await playYouTubeMusicTracks([plan.track], 0);
    } else if (plan.kind === "podcast") {
      const result = await python.youtubeMusicGetDetail("playlist", plan.id);
      if (!result?.ok) throw new Error(String(result?.error ?? "YouTube Music request failed"));
      const episodes = Array.isArray(result.data?.tracks) ? result.data.tracks : [];
      const index = pickEpisodeIndex(episodes, podcastProgress);
      played = index >= 0 && await playYouTubeMusicTracks(episodes, index);
    } else {
      const result = await python.youtubeMusicGetSpeedDialQueue(item);
      if (!result?.ok) throw new Error(String(result?.error ?? "YouTube Music request failed"));
      played = await playYouTubeMusicTracks(result.data?.tracks ?? [], 0, "list", String(result.data?.playlistId ?? ""));
    }
    if (!played) notify(t.nothingToPlay);
    return played;
  } catch (error) {
    notify(localizeRuntimeMessage(error, getTranslations("youtubeMusic").genericError));
    return false;
  }
}

// App-style tiles: square art (artists too), the name over a dark gradient at the
// bottom (up to two lines), focus lifts the tile with a crimson bar, no ring.
const TILE_CSS = [
  `.npSpeedDialTile{position:relative;outline:none;cursor:pointer;min-width:0;aspect-ratio:1/1;overflow:hidden;border-radius:${CORE_RADII.art}px;background:linear-gradient(135deg,#2E3A48 0%,#0E1216 100%);transition:transform 120ms ease,box-shadow 120ms ease,filter 120ms ease}`,
  ".npSpeedDialTile img{position:absolute;inset:0;width:100%;height:100%;display:block;object-fit:cover}",
  ".npSpeedDialShade{position:absolute;left:0;right:0;bottom:0;height:64%;background:linear-gradient(180deg,rgba(0,0,0,0) 0%,rgba(0,0,0,.82) 100%);pointer-events:none}",
  `.npSpeedDialName{position:absolute;left:${u(10)};right:${u(8)};bottom:${u(9)};font-size:${u(15)};line-height:1.25;font-weight:600;color:${CORE.steel};display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;text-shadow:0 1px 4px rgba(0,0,0,.6)}`,
  `.npSpeedDialBar{position:absolute;left:30%;right:30%;bottom:${u(5)};height:3px;border-radius:2px;background:transparent}`,
  ".npSpeedDialTile:focus,.npSpeedDialTile.gpfocus{transform:translateY(-6%);box-shadow:0 10px 22px rgba(0,0,0,.6);filter:brightness(1.15);z-index:2}",
  `.npSpeedDialTile:focus .npSpeedDialName,.npSpeedDialTile.gpfocus .npSpeedDialName{color:${CORE.white};font-weight:700;bottom:${u(12)}}`,
  `.npSpeedDialTile:focus .npSpeedDialBar,.npSpeedDialTile.gpfocus .npSpeedDialBar{background:${CORE.crimson}}`,
  ".npSpeedDialBusy{opacity:.5}",
  // The full-screen page's roomy cards: larger names.
  `.npSpeedDialFull .npSpeedDialName{font-size:${u(18)};left:${u(14)};right:${u(12)};bottom:${u(14)}}`,
  `.npSpeedDialFull .npSpeedDialTile:focus .npSpeedDialName,.npSpeedDialFull .npSpeedDialTile.gpfocus .npSpeedDialName{bottom:${u(17)}}`,
  // The Quick Access grid is secondary to the player: smaller names.
  `.npSpeedDialCompact .npSpeedDialName{font-size:${u(13)};left:${u(8)};right:${u(6)};bottom:${u(8)}}`,
].join("\n");

function SpeedDialTile({ item, busy, onPlay, onMore, onFocused, tileRef, onButtonDown }: {
  item: SpeedDialItem;
  busy: boolean;
  onPlay: () => void;
  onMore?: (anchor?: EventTarget) => void;
  onFocused: () => void;
  tileRef: (element: HTMLElement | null) => void;
  onButtonDown?: (event: any) => void;
}) {
  const t = getTranslations("speedDial");
  const holdTimer = useRef(0);
  const held = useRef(false);
  const cancelHold = () => {
    if (holdTimer.current) window.clearTimeout(holdTimer.current);
    holdTimer.current = 0;
  };
  useEffect(() => cancelHold, []);
  const startHold = (event: any) => {
    held.current = false;
    if (!onMore) return;
    cancelHold();
    const anchor = event?.currentTarget ?? undefined;
    holdTimer.current = window.setTimeout(() => { holdTimer.current = 0; held.current = true; onMore?.(anchor); }, HOLD_MS);
  };
  return (
    <Focusable
      ref={tileRef as any}
      className={`npSpeedDialTile${busy ? " npSpeedDialBusy" : ""}`}
      noFocusRing
      role="button"
      aria-label={item.title}
      onActivate={() => {
        // The click that ends a long press is not a press.
        if (held.current) { held.current = false; return; }
        onPlay();
      }}
      onOKActionDescription={t.play}
      onSecondaryButton={onMore ? (event: any) => onMore(event?.currentTarget ?? event?.target ?? undefined) : undefined}
      onSecondaryActionDescription={onMore ? t.more : undefined}
      onButtonDown={onButtonDown}
      onFocus={(event: any) => { onFocused(); event?.currentTarget?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "smooth" }); }}
      onPointerDown={startHold}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      onContextMenu={(event: any) => { event?.preventDefault?.(); cancelHold(); onMore?.(event?.currentTarget ?? undefined); }}
    >
      {item.thumbnail ? <img src={item.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" draggable={false} /> : null}
      <div className="npSpeedDialShade" />
      {item.pinned ? (
        <span aria-label={t.pinned} style={{ position: "absolute", top: u(6), right: u(6), display: "flex", padding: u(4), borderRadius: "6px", background: CORE.gunmetal, color: CORE.steel }}>
          <FaThumbtack size="1em" style={{ fontSize: u(11) }} />
        </span>
      ) : null}
      <div className="npSpeedDialName">{item.title}</div>
      <span className="npSpeedDialBar" />
    </Focusable>
  );
}

/**
 * The Speed dial: an app-style grid of square tiles (10 px corners) in a gunmetal card, paged
 * (3 x 2 in Quick Access, 5 x 2 on the full-screen page).
 * `qam` pages with L1 / R1 and shows "L1 1 / 3 R1"; `full` (the full view, where L1 / R1
 * switch tabs) pages when right is pressed on the right-hand column (left on the left-hand
 * column goes back) and shows page dots. Tiles are keyed by their slot, so the focused tile
 * stays focused across a page change. While signed out only the pins show. Renders nothing
 * while there are no tiles.
 */
export function SpeedDialGrid({ variant, onOpenFull, signedOut = false, style }: { variant: "qam" | "full"; onOpenFull?: () => void; signedOut?: boolean; style?: CSSProperties }) {
  const t = getTranslations("speedDial");
  const gridRef = useRef<HTMLDivElement>(null);
  const { value: result, pinned, answered } = useSpeedDial(gridRef);
  const [busyKey, setBusyKey] = useState("");
  const [page, setPage] = useState(0);
  const tileRefs = useRef<(HTMLElement | null)[]>([]);
  const focusedSlot = useRef(-1);
  const full = variant === "full";
  const merged = visibleTiles(pinned, result, signedOut);
  const items = full ? fullItems(merged) : compactItems(merged);
  const columns = full ? FULL_COLUMNS : COMPACT_COLUMNS;
  const pageSize = columns * (full ? FULL_ROWS : COMPACT_ROWS);
  const pages = dialPageCount(items.length, pageSize);
  const current = clampPage(page, pages);
  const shown = dialPage(items, current, pageSize);

  // Once per session and view, after the backend's first answer: shown or why hidden.
  useEffect(() => {
    if (answered) reportSpeedDialOnce(`panel_${variant}`, panelDiagnostic(result, items.length));
  }, [answered]);

  // "Open in full view" lands on the grid instead of the Home tab.
  useEffect(() => {
    if (!full || !items.length || !focusFullViewOnOpen) return;
    focusFullViewOnOpen = false;
    const timer = window.setTimeout(() => {
      try { (gridRef.current?.querySelector(".npSpeedDialTile") as HTMLElement | null)?.focus?.(); } catch { /* keep Steam's focus */ }
    }, 160);
    return () => window.clearTimeout(timer);
  }, [full, items.length]);

  if (!items.length) return null;

  const turn = (delta: number) => {
    if (pages <= 1) return false;
    const next = stepPage(current, delta, pages);
    setPage(next);
    const slot = focusSlotAfterPaging(focusedSlot.current, dialPage(items, next, pageSize).length);
    if (focusedSlot.current >= 0 && slot >= 0) {
      window.setTimeout(() => { try { tileRefs.current[slot]?.focus?.(); } catch { /* keep focus */ } }, 0);
    }
    return true;
  };

  const play = async (item: SpeedDialItem) => {
    const key = `${item.type}:${item.id}`;
    if (busyKey) return;
    setBusyKey(key);
    try { await playSpeedDialItem(item); } finally { setBusyKey(""); }
  };

  // "More": pin or unpin, and (Quick Access) open the full view. The grid refreshes itself.
  const more = (item: SpeedDialItem, anchor?: EventTarget) => {
    const openFull = () => {
      focusFullViewOnOpen = true;
      onOpenFull?.();
    };
    const pin = () => void togglePinned(item);
    try {
      showContextMenu(
        <Menu label={item.title}>
          <MenuItem onSelected={pin}>{isPinned(pinned, item) ? t.unpin : t.pin}</MenuItem>
          {!full && onOpenFull ? <MenuItem onSelected={openFull}>{t.openFull}</MenuItem> : null}
        </Menu>,
        anchor,
      );
    } catch {
      pin();
    }
  };

  const gridButtons = (event: any) => {
    if (full) return;
    const button = event?.detail?.button;
    if (button !== GamepadButton.BUMPER_LEFT && button !== GamepadButton.BUMPER_RIGHT) return;
    if (turn(button === GamepadButton.BUMPER_RIGHT ? 1 : -1)) {
      event?.preventDefault?.();
      event?.stopPropagation?.();
    }
  };
  // Full view: right on the right-hand column turns to the next page, left on the
  // left-hand column back to the previous one (never past the first page, so left still
  // reaches the player beside the grid).
  const edgeButtons = (slot: number) => (event: any) => {
    if (!full || pages <= 1) return;
    const button = event?.detail?.button;
    const column = slot % columns;
    const forward = button === GamepadButton.DIR_RIGHT && (column === columns - 1 || slot === shown.length - 1) && current < pages - 1;
    const back = button === GamepadButton.DIR_LEFT && column === 0 && current > 0;
    if (!forward && !back) return;
    event?.preventDefault?.();
    event?.stopPropagation?.();
    turn(forward ? 1 : -1);
  };

  const label = pageLabel(current, pages);
  // The full view keeps its quiet note when the tiles come from a fallback source.
  let hint = "";
  if (full) {
    const hintKey = result ? sourceHintKey(result.source) : "";
    hint = hintKey && !signedOut ? t[hintKey] : "";
  }
  const header = (
    <div style={{ display: "flex", alignItems: "center", gap: u(8), height: u(34) }}>
      <span style={{ fontSize: u(13), fontWeight: 600, letterSpacing: ".14em", textTransform: "uppercase", color: CORE.hint, whiteSpace: "nowrap" }}>{t.title}</span>
      {hint ? <span className="npSpeedDialHint" style={{ fontSize: u(12), color: CORE.hint, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>{hint}</span> : null}
      {pages > 1 ? (full ? (
        <span style={{ marginLeft: "auto", display: "flex", gap: u(6), alignItems: "center" }} aria-label={label}>
          {Array.from({ length: pages }, (_, index) => <span key={index} onClick={() => setPage(index)} style={{ width: index === current ? u(18) : u(6), height: u(6), borderRadius: "999px", background: index === current ? CORE.crimson : CORE.gunmetalRaised, cursor: "pointer" }} />)}
        </span>
      ) : (
        <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: u(8), fontSize: u(13), color: CORE.hint }}>
          <span className="npSpeedDialPadHint" onClick={() => turn(-1)}>L1</span>
          <span style={{ color: CORE.steel, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{label}</span>
          <span className="npSpeedDialPadHint" onClick={() => turn(1)}>R1</span>
        </span>
      )) : null}
    </div>
  );

  return (
    <div
      className={`npSpeedDial ${full ? "npSpeedDialFull" : "npSpeedDialCompact"}`}
      style={{ width: "100%", boxSizing: "border-box", borderRadius: `${CORE_RADII.card}px`, background: CORE.gunmetal, padding: full ? `${u(14)} ${u(20)} ${u(20)}` : `${u(8)} ${u(14)} ${u(14)}`, display: "flex", flexDirection: "column", gap: u(8), ...style }}
    >
      <style>{TILE_CSS}</style>
      <style>{coreShoulderCss(".npSpeedDialPadHint")}</style>
      {header}
      <Focusable
        ref={gridRef}
        flow-children="grid"
        onButtonDown={gridButtons}
        style={{ display: "grid", gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: full ? u(18) : u(10), width: "100%" }}
      >
        {shown.map((item, slot) => (
          <SpeedDialTile
            key={`slot-${slot}`}
            item={item}
            busy={busyKey === `${item.type}:${item.id}`}
            tileRef={(element) => { tileRefs.current[slot] = element; }}
            onFocused={() => { focusedSlot.current = slot; }}
            onButtonDown={edgeButtons(slot)}
            onPlay={() => void play(item)}
            onMore={(anchor) => more(item, anchor)}
          />
        ))}
      </Focusable>
    </div>
  );
}
