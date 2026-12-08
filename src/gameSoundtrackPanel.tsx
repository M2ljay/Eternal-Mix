// The game soundtrack's launch notice (the Quick Access entry was removed at the
// user's request: the panel no longer shows a Game soundtrack entry).
// The running game comes from Steam (lifetime notifications, Router.MainRunningApp) and,
// for The Collector's ROM shortcuts, from its now-playing record (window first, its file
// through the backend second). Logic that needs no Steam lives in src/gameSoundtrack.ts.
import { Focusable, Router } from "@decky/ui";
import { toaster } from "@decky/api";
import { useEffect, useState } from "react";
import { FiDisc } from "react-icons/fi";
import * as python from "./python";
import type { SoundtrackCandidate } from "./python";
import { formatTranslation, getTranslations } from "./i18n";
import { playYouTubeMusicCollection } from "./youtubeMusic";
import {
  COLLECTOR_EVENT,
  COLLECTOR_WINDOW_KEY,
  collectorRecord,
  createRunningGameTracker,
  isMusicApp,
  offerEnabled,
  recallPick,
  rememberPick,
  resolveRunningGame,
  type RunningGame,
  type SoundtrackPick,
} from "./gameSoundtrack";

const RUNNING_GAME_EVENT = "nowPlaying:runningGameChanged";
// The Collector publishes its record right after the session starts; give it a moment.
const LAUNCH_SETTLE_MS = 1500;

let tracker: ReturnType<typeof createRunningGameTracker> | null = null;

function storage(): Storage | undefined {
  try { return window.localStorage; } catch { return undefined; }
}

function steamName(appId: number): string {
  try { return String((window as any).appStore?.GetAppOverviewByAppID?.(appId)?.display_name ?? ""); } catch { return ""; }
}

function mainRunningAppId(): number {
  try {
    const router = Router as any;
    const app = router?.MainRunningApp ?? (window as any).SteamUIStore?.MainRunningApp;
    return Number(app?.appid ?? app?.unAppID ?? 0) || 0;
  } catch { return 0; }
}

/** The running game, with The Collector's ROM title when it has one. Never throws. */
export async function currentRunningGame(): Promise<RunningGame | null> {
  const appId = tracker?.current() ?? 0;
  if (!appId) return null;
  let record = collectorRecord((window as any)[COLLECTOR_WINDOW_KEY], appId);
  if (!record && appId > 0x7fffffff) {
    // Non-Steam shortcut and no window record (e.g. Awesome Mix reloaded): try the file.
    try {
      const result = await python.getCollectorNowPlaying(appId);
      record = result?.ok && result.data?.name ? { name: String(result.data.name), platform: String(result.data.platform ?? "") } : null;
    } catch { record = null; }
  }
  return resolveRunningGame(appId, steamName(appId), record);
}

function candidateArtist(candidate: SoundtrackCandidate | SoundtrackPick): string {
  if ("artist" in candidate) return candidate.artist;
  const names = (candidate.artists ?? []).map((artist) => String(artist?.name ?? "")).filter(Boolean);
  return names.join(", ") || String(candidate.owner?.display_name ?? "");
}

function candidateImage(candidate: SoundtrackCandidate): string {
  const images = [...(candidate.images ?? [])].filter((image) => image?.url);
  images.sort((left, right) => Number(right.width || 0) * Number(right.height || 0) - Number(left.width || 0) * Number(left.height || 0));
  return String(images[0]?.url ?? "");
}

function asPick(candidate: SoundtrackCandidate): Omit<SoundtrackPick, "at"> {
  return { kind: candidate.type, id: candidate.id, name: candidate.name, artist: candidateArtist(candidate), image: candidateImage(candidate) };
}

async function playPick(game: RunningGame, pick: Omit<SoundtrackPick, "at">): Promise<boolean> {
  const played = await playYouTubeMusicCollection(pick.kind, pick.id);
  if (played) {
    const store = storage();
    if (store) rememberPick(store, game.key, pick);
  } else {
    const t = getTranslations("soundtrack");
    toaster.toast({ title: t.title, body: t.empty, duration: 3500 });
  }
  return played;
}

/** The notice's press without a remembered pick: search, and play the best match only when
 *  the search is confident (there is no panel left to choose in). */
async function playFound(game: RunningGame): Promise<void> {
  const t = getTranslations("soundtrack");
  let result: python.SoundtrackSearch | undefined;
  try {
    const answer = await python.youtubeMusicFindSoundtrack(game.title, game.platform);
    result = answer?.ok ? answer.data : undefined;
  } catch { result = undefined; }
  const best = result?.candidates?.[0];
  if (best && result?.confident) { await playPick(game, asPick(best)); return; }
  toaster.toast({ title: t.title, body: formatTranslation(t.noneFound, { game: game.title }), duration: 3500 });
}

async function offerOnLaunch(_appName: string) {
  await new Promise((resolve) => window.setTimeout(resolve, LAUNCH_SETTLE_MS));
  const game = await currentRunningGame();
  if (!game) return;
  const t = getTranslations("soundtrack");
  const store = storage();
  const pick = store ? recallPick(store, game.key) : null;
  toaster.toast({
    title: game.title,
    body: pick ? formatTranslation(t.offerToastPlay, { album: pick.name }) : t.play,
    duration: 6000,
    // Only on the user's press: the notice itself never plays anything. Without a
    // remembered pick, the press plays the soundtrack only when the search is confident.
    onClick: () => { if (pick) void playPick(game, pick); else void playFound(game); },
  });
}

/** The running game while one runs (null otherwise), kept current by the tracker's announcements. */
export function useRunningGame(): RunningGame | null {
  const [game, setGame] = useState<RunningGame | null>(null);
  useEffect(() => {
    let live = true;
    const update = () => { void currentRunningGame().then((value) => { if (live) setGame(value); }).catch(() => { if (live) setGame(null); }); };
    update();
    window.addEventListener(RUNNING_GAME_EVENT, update);
    return () => { live = false; window.removeEventListener(RUNNING_GAME_EVENT, update); };
  }, []);
  return game;
}

/**
 * 1.4.0 (Option B): the Game Soundtrack Match tag beside the full-screen Speed Dial heading, while a game runs. A plays
 * the soundtrack remembered for the game, else the best match when the search is confident (like the launch notice).
 */
export function SoundtrackTag() {
  const game = useRunningGame();
  if (!game) return null;
  const t = getTranslations("soundtrack");
  const store = storage();
  const pick = store ? recallPick(store, game.key) : null;
  const label = pick ? formatTranslation(t.playPick, { album: pick.name }) : t.play;
  return (
    <Focusable className="amFocus amPill npSoundtrackTag" noFocusRing role="button" aria-label={label} onActivate={() => { if (pick) void playPick(game, pick); else void playFound(game); }} onOKActionDescription={label} style={{ marginLeft: 12, minHeight: 30, fontSize: 13 }}>
      <FiDisc size="1em" /><span>{t.title} · {game.title}</span>
    </Focusable>
  );
}

/**
 * Follow the running game for the panel and, when the setting is on and YouTube Music is
 * the active source, offer the soundtrack with a small notice on launch. Returns the stop.
 */
export function startGameSoundtrack(options: { appName: string; available: () => boolean }): () => void {
  const client = (window as any).SteamClient;
  if (typeof client?.GameSessions?.RegisterForAppLifetimeNotifications !== "function") return () => {};
  const announce = () => { try { window.dispatchEvent(new Event(RUNNING_GAME_EVENT)); } catch { /* window gone */ } };
  tracker = createRunningGameTracker({
    subscribe: (callback) => {
      const handle = client.GameSessions.RegisterForAppLifetimeNotifications((n: any) => callback(Number(n?.unAppID) || 0, Boolean(n?.bRunning)));
      return () => { try { handle?.unregister?.(); } catch { /* already gone */ } };
    },
    initial: mainRunningAppId,
    ignore: (appId) => isMusicApp(steamName(appId)),
  });
  const unlisten = tracker.listen((appId, started) => {
    announce();
    if (started && appId && offerEnabled(storage()) && options.available()) void offerOnLaunch(options.appName).catch(() => undefined);
  });
  window.addEventListener(COLLECTOR_EVENT, announce);
  return () => {
    window.removeEventListener(COLLECTOR_EVENT, announce);
    unlisten();
    tracker?.stop();
    tracker = null;
  };
}
