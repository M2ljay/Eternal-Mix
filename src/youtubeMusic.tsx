import { DialogButton, Focusable, GamepadButton, TextField } from "@decky/ui";
import { toaster } from "@decky/api";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  FaArrowLeft,
  FaCog,
  FaMusic,
  FaPlay,
  FaRandom,
  FaSearch,
  FaSignOutAlt,
  FaSyncAlt,
  FaTimes,
  FaUser,
} from "react-icons/fa";
import { SiYoutubemusic } from "react-icons/si";
import { FiArrowLeft, FiChevronDown, FiClock, FiPlay, FiSearch, FiShuffle, FiTv, FiUser } from "react-icons/fi";
import { CORE } from "./corePalette";
import { CassetteIcon, CORE_PARTS_CSS, CoverImage, CoreRow, MiniPlayer, SignInNotice, TextTabs, u, uMin, type TextTab } from "./coreParts";
import { focusCssText } from "./coreFocus";
import { MIX_BOOST, shortFocusRules } from "./mixFocus";
import { takePageTabRequest } from "./pageRequest";
import { PLUGIN_DISPLAY_NAME } from "./version";
import { MixStars } from "./mixStars";
import { clearLibraryPeeks, displayTrackNames, firstListWindow, grownListWindow, needsSignIn, QAM_LIBRARY_STALE_MS, readLibraryPeek, recallLastPlayed, recallRecentSearches, recallRecentTracks, rememberSearch, resumeTiming, writeLibraryPeek, ytmVisibility } from "./qamModel";
import { announceSignedIn, refreshAuthState, startYouTubeMusicSignIn, useYtmAuthState } from "./ytmAuth";
import * as python from "./python";
import { ArtistBackgroundPicker } from "./artistBackground";
import { continueListeningEpisodes, localAudioPlayer, podcastProgress, podcastSpeed, speedBadge, useLocalAudioState, usePodcastProgressVersion } from "./localAudio";
import { getTranslations, localizeRuntimeMessage } from "./i18n";
import type { YouTubeMusicTranslation } from "./i18n";
import { formatTrackDuration, imageCandidates, itemArtLoader, MediaArtwork, MediaRow, MediaTvCard, MediaTvTrack, TRACK_ROW_CSS } from "./mediaRows";
import { getSavedSourceVolume, SOURCE_VOLUME_CHANGED_EVENT } from "./sourceVolume";
import { THEME_ACCENT, THEME_CARD_BG, THEME_CARD_BORDER, useCoreRoot, useQamThemeMatch } from "./themeMatch";
import { CORE_ROOT_CSS } from "./corePalette";
import { createUpNext, startPlan, type PickKind, type UpNextFetcher } from "./upNext";
import { likeVideoId, useLike } from "./likeState";
import { isUploadSection, splitUploadResults, uploadsPillTarget, uploadSwitchLabelKey, UPLOAD_SECTIONS, UPLOADS_PILL, withUploadsPill, type UploadSection } from "./uploadsModel";

// YouTube red outside the Core theme; Core's crimson inside it.
const YOUTUBE_RED = "var(--mix-accent, #ff0033)";
type BrowserTab = "home" | "library" | "podcasts" | "settings";
type LibrarySection = "tracks" | "albums" | "playlists" | "artists" | "podcasts" | "episodes" | UploadSection;
// The full-screen page's top tabs, in order (L1 / R1 cycle them; 1.4.0: search lives in Library).
const PAGE_TABS: BrowserTab[] = ["home", "library", "podcasts", "settings"];
const SEARCH_GROUPS = ["artists", "albums", "tracks", "playlists", "podcasts", "episodes"] as const;
// Sections whose rows are playable items (songs or podcast episodes) rather than containers.
const isTrackListSection = (section: string) => section === "tracks" || section === "episodes" || section === "uploaded_tracks";
const hasSearchResults = (results: any) => SEARCH_GROUPS.some((key) => results?.[key]?.items?.length) || Boolean(results?.uploads?.items?.length);
type DetailState = { kind: "album" | "playlist" | "artist"; id: string; title: string; data?: any } | null;

const fullButton: CSSProperties = {
  width: "100%",
  minWidth: "100%",
  maxWidth: "100%",
  height: "34px",
  minHeight: "34px",
  padding: 0,
  lineHeight: 1,
};
const settingsCard: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  borderRadius: "10px",
  border: "1px solid var(--mix-line, rgba(255,0,51,.28))",
  background: "var(--mix-surface, linear-gradient(145deg,rgba(255,0,51,.12),rgba(0,0,0,.22)))",
  padding: "12px",
};

function storage(): Storage | undefined {
  try { return window.localStorage; } catch { return undefined; }
}

function translations(): YouTubeMusicTranslation {
  return getTranslations("youtubeMusic");
}

function imageUrl(item: any): string {
  const images = Array.isArray(item?.images) && item.images.length
    ? item.images
    : Array.isArray(item?.album?.images) ? item.album.images : [];
  if (!images.length) return "";
  const sorted = [...images].filter((entry: any) => entry?.url).sort((left: any, right: any) => Number(right?.width || 0) * Number(right?.height || 0) - Number(left?.width || 0) * Number(left?.height || 0));
  return String(sorted[0]?.url ?? "");
}

function artistText(item: any): string {
  const artists = Array.isArray(item?.artists) ? item.artists : [];
  return artists.map((artist: any) => String(artist?.name ?? "")).filter(Boolean).join(", ") || String(item?.owner?.display_name ?? "");
}

function itemType(item: any): "track" | "album" | "artist" | "playlist" | "unknown" {
  const type = String(item?.type ?? "").toLowerCase();
  return type === "track" || type === "album" || type === "artist" || type === "playlist" ? type : "unknown";
}

function notifyError(error: unknown) {
  const t = translations();
  toaster.toast({ title: "YouTube Music", body: localizeRuntimeMessage(error, t.genericError), duration: 4500 });
}

function libraryItems(payload: any, section: LibrarySection): any[] {
  const value = section === "artists" ? payload?.artists?.items : payload?.items;
  return Array.isArray(value) ? value : [];
}

const youtubeMusicLibrarySessionCache = new Map<LibrarySection, any>();
// 1.6.0 (AN7): when each session list was stored, and every list stored also leaves its first rows as a peek on this PC.
const youtubeMusicLibraryStoredAt = new Map<LibrarySection, number>();
const PEEK_SECTIONS: LibrarySection[] = ["tracks", "albums", "playlists", "artists", "podcasts", "episodes", ...UPLOAD_SECTIONS];

function rememberYouTubeMusicLibrary(section: LibrarySection, value: any) {
  // 1.6.1 (Core AV3): an empty Episodes answer is shown but not kept, so the next visit asks YouTube Music again.
  if (section === "episodes" && !libraryItems(value, section).length) {
    youtubeMusicLibrarySessionCache.delete(section);
    youtubeMusicLibraryStoredAt.delete(section);
    return;
  }
  youtubeMusicLibrarySessionCache.set(section, value);
  youtubeMusicLibraryStoredAt.set(section, Date.now());
  writeLibraryPeek(storage(), section, value);
}
const youtubeMusicLibraryHydrations = new Map<LibrarySection, Promise<any | null>>();
let youtubeMusicLibraryCacheRevision = 0;

function youtubeMusicLibraryNeedsHydration(payload: any, section: LibrarySection): boolean {
  const container = section === "artists" ? payload?.artists : payload;
  const items = libraryItems(payload, section);
  const total = Math.max(0, Number(container?.total ?? items.length));
  return Boolean(container?.next) || total > items.length || items.length >= 120;
}

function hydrateYouTubeMusicLibrary(section: LibrarySection, onReady: (value: any) => void) {
  const revision = youtubeMusicLibraryCacheRevision;
  let request = youtubeMusicLibraryHydrations.get(section);
  if (!request) {
    request = python.youtubeMusicGetLibrary(section, 0)
      .then((result) => result?.ok ? (result.data ?? null) : null)
      .catch(() => null);
    youtubeMusicLibraryHydrations.set(section, request);
    void request.finally(() => {
      if (youtubeMusicLibraryHydrations.get(section) === request) youtubeMusicLibraryHydrations.delete(section);
    });
  }
  void request.then((value) => {
    if (!value || revision !== youtubeMusicLibraryCacheRevision) return;
    rememberYouTubeMusicLibrary(section, value);
    onReady(value);
  });
}

function clearYouTubeMusicLibrarySessionCache() {
  youtubeMusicLibraryCacheRevision += 1;
  youtubeMusicLibrarySessionCache.clear();
  youtubeMusicLibraryStoredAt.clear();
  clearLibraryPeeks(storage(), PEEK_SECTIONS);
  youtubeMusicLibraryHydrations.clear();
}

function shuffledCopy<T>(items: T[]): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}

let streamPrefetchTimer = 0;
const prefetchedStreams = new Set<string>();

function prefetchTrack(item: any) {
  if (itemType(item) !== "track") return;
  const videoId = String(item?.videoId ?? item?.id ?? "").trim();
  if (!videoId || prefetchedStreams.has(videoId) || typeof window === "undefined") return;
  if (streamPrefetchTimer) window.clearTimeout(streamPrefetchTimer);
  streamPrefetchTimer = window.setTimeout(() => {
    streamPrefetchTimer = 0;
    prefetchedStreams.add(videoId);
    while (prefetchedStreams.size > 80) {
      const oldest = prefetchedStreams.values().next().value;
      if (!oldest) break;
      prefetchedStreams.delete(oldest);
    }
    void python.youtubeMusicPrepareStream(videoId, item?.isUpload === true).then((result) => {
      if (!result?.ok) prefetchedStreams.delete(videoId);
    }).catch(() => prefetchedStreams.delete(videoId));
  }, 90);
}

const fetchUpNext: UpNextFetcher = async (request) => {
  const result = await python.youtubeMusicGetUpNext(request);
  return result?.ok ? (result.data ?? null) : null;
};

/**
 * Play a pick. "song": that song, then its radio, without end (YouTube Music's Up next).
 * "list": the list in its order from the pick, then the collection's radio (or the last
 * song's). Podcast episodes play as before, with nothing after them.
 */
async function playItems(items: any[], index = 0, pick: PickKind = "list", collectionPlaylistId = "") {
  const plan = startPlan(items, index, pick, collectionPlaylistId);
  if (!plan.tracks.length) return;
  const selected = plan.tracks[plan.index];
  const videoId = String(selected?.videoId ?? selected?.id ?? "").trim();
  try {
    // Resolve the new stream while the current source is still audible. Once the
    // URL is cached, the source switch and HTMLAudio handoff happen back-to-back
    // instead of leaving one or two seconds of silence after the title changes.
    if (videoId) {
      const prepared = await python.youtubeMusicPrepareStream(videoId, selected?.isUpload === true);
      if (!prepared?.ok || !prepared.data?.url) throw new Error(String(prepared?.error ?? "YouTube Music stream is unavailable"));
    }
    await python.pauseExternalPlayback().catch(() => false);
    await localAudioPlayer.playItems(plan.tracks, plan.index, plan.context ? createUpNext(plan.context, fetchUpNext) : null);
  } catch (error) {
    notifyError(error);
  }
}

/** Queue a whole album or playlist from its first track, in its own (release) order, then its radio. */
export async function playYouTubeMusicCollection(kind: "album" | "playlist", id: string): Promise<boolean> {
  try {
    const result = await python.youtubeMusicGetDetail(kind, id);
    if (!result?.ok) throw new Error(String(result?.error ?? "YouTube Music request failed"));
    const tracks = (Array.isArray(result.data?.tracks) ? result.data.tracks : [])
      .filter((item: any) => itemType(item) === "track" && String(item?.videoId ?? item?.id ?? "").trim());
    if (!tracks.length) return false;
    await playItems(tracks, 0, "list", collectionWatchId(kind, id, result.data));
    return true;
  } catch (error) {
    notifyError(error);
    return false;
  }
}

/** An album's or playlist's watch playlist id (its radio follows it); "" when unknown. */
function collectionWatchId(kind: string, id: string, data: any): string {
  if (kind === "album") return String(data?.item?.playlistId ?? "");
  if (kind === "playlist" && !data?.item?.isPodcast) return String(id ?? "");
  return "";
}

/** Play prepared tracks (a radio queue, a show's episodes) from one of them, then Up next. */
export async function playYouTubeMusicTracks(tracks: any[], index = 0, pick: PickKind = "list", playlistId = ""): Promise<boolean> {
  const playable = (Array.isArray(tracks) ? tracks : []).filter((item: any) => itemType(item) === "track" && String(item?.videoId ?? item?.id ?? "").trim());
  if (!playable.length) return false;
  await playItems(playable, Math.max(0, Math.min(index, playable.length - 1)), pick, playlistId);
  return true;
}

// "Played" or "12 min left" for podcast episodes, with the listened fraction.
function episodeStatus(t: any, track: any): { label: string; fraction: number } | null {
  const progress = podcastProgress(track);
  if (!progress) return null;
  if (progress.played) return { label: String(t.played ?? "Played"), fraction: 1 };
  const length = progress.lengthMs || Number(track?.duration_ms || 0);
  if (!length) return { label: String(t.inProgress ?? ""), fraction: 0 };
  const minutes = Math.max(1, Math.round((length - progress.positionMs) / 60000));
  return { label: String(t.minutesLeft ?? "{count} min left").replace("{count}", String(minutes)), fraction: Math.min(1, progress.positionMs / length) };
}

function unavailableNote(t: any, data: any) {
  const count = Math.max(0, Number(data?.unavailableCount) || 0);
  if (!count) return "";
  return count === 1 ? String(t.unavailableTrack ?? "") : String(t.unavailableTracks ?? "").replace("{count}", String(count));
}

export function YouTubeMusicSettingsPanel({ selectedService = "youtubeMusic" }: { selectedService?: string }) {
  const t = useMemo(translations, []);
  const themed = useQamThemeMatch();
  const [settings, setSettings] = useState<python.YouTubeMusicSettings>({ authenticated: false, audioQuality: "high" });
  const [headers, setHeaders] = useState("");
  const [busy, setBusy] = useState(false);
  const [authRunning, setAuthRunning] = useState(false);
  const [authError, setAuthError] = useState("");
  const [showManualAuth, setShowManualAuth] = useState(false);
  const authState = useYtmAuthState();

  const reload = useCallback(() => { void python.getYouTubeMusicSettings().then(setSettings).catch(notifyError); }, []);
  useEffect(reload, [reload]);

  useEffect(() => {
    void python.getYouTubeMusicBrowserAuthStatus().then((result) => {
      if (!result.ok || !result.data) return;
      setAuthRunning(Boolean(result.data.running));
      if (result.data.running) setBusy(true);
      if (result.data.error) setAuthError(result.data.error);
      if (result.data.settings?.authenticated) setSettings(result.data.settings);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!authRunning) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const result = await python.getYouTubeMusicBrowserAuthStatus();
        if (cancelled || !result.ok || !result.data) return;
        const status = result.data;
        if (status.settings?.authenticated) setSettings(status.settings);
        if (!status.running) {
          setAuthRunning(false);
          setBusy(false);
          if (status.phase === "connected" && status.settings) {
            clearYouTubeMusicLibrarySessionCache();
            forgetYouTubeMusicHome();
            announceSignedIn();
            setSettings(status.settings);
            toaster.toast({ title: "YouTube Music", body: t.connected, duration: 2400 });
          } else if (status.error) {
            setAuthError(status.error);
          }
        }
      } catch {
        // A later poll can recover while the browser sign-in remains active.
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 750);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [authRunning, t.connected]);

  const startAutomaticAuth = async () => {
    if (busy) return;
    setBusy(true);
    setAuthError("");
    setShowManualAuth(false);
    try {
      const result = await python.startYouTubeMusicBrowserAuth();
      if (!result.ok || !result.data) throw new Error(result.error || t.requestFailed);
      setAuthRunning(Boolean(result.data.running));
      if (!result.data.running) setBusy(false);
    } catch (error) {
      setBusy(false);
      setAuthRunning(false);
      const message = localizeRuntimeMessage(error, t.genericError);
      setAuthError(message);
      notifyError(error);
    }
  };

  const run = async (operation: () => Promise<python.ApiResult<python.YouTubeMusicSettings>>, message?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await operation();
      if (!result.ok || !result.data) throw new Error(result.error || t.requestFailed);
      setSettings(result.data);
      if (message) toaster.toast({ title: "YouTube Music", body: message, duration: 2400 });
    } catch (error) {
      notifyError(error);
    } finally {
      setBusy(false);
    }
  };

  // Artist-background cache — independent YouTube Music store (red accent).
  const st = useMemo(() => getTranslations("youtubeMusic"), []);
  const [artistCacheBusy, setArtistCacheBusy] = useState(false);
  const [artistCacheProgress, setArtistCacheProgress] = useState<python.ArtistCacheProgress>({ active: false, phase: "idle", current: "", completed: 0, total: 0 });
  const [artistCacheStats, setArtistCacheStats] = useState<python.AssetCacheStats>({ bytes: 0, files: 0 });
  const artistCachePollRef = useRef<number>(0);

  const reloadArtistCacheStats = useCallback(async () => {
    try { setArtistCacheStats(await python.getYouTubeMusicArtistCacheStats()); } catch { /* keep last known */ }
  }, []);
  useEffect(() => {
    void reloadArtistCacheStats();
    return () => { if (artistCachePollRef.current) window.clearInterval(artistCachePollRef.current); };
  }, [reloadArtistCacheStats]);
  const refreshArtistCacheProgress = useCallback(async () => {
    try {
      const progress = await python.getYouTubeMusicArtistCacheProgress();
      setArtistCacheProgress(progress);
      setArtistCacheBusy(Boolean(progress.active));
      if (!progress.active && artistCachePollRef.current) {
        window.clearInterval(artistCachePollRef.current);
        artistCachePollRef.current = 0;
        void reloadArtistCacheStats();
      }
    } catch { /* a later poll can recover */ }
  }, [reloadArtistCacheStats]);
  const beginArtistCachePolling = () => {
    if (artistCachePollRef.current) window.clearInterval(artistCachePollRef.current);
    void refreshArtistCacheProgress();
    artistCachePollRef.current = window.setInterval(() => void refreshArtistCacheProgress(), 400);
  };
  const createArtistCache = async () => {
    if (artistCacheBusy || !settings.authenticated) return;
    setArtistCacheBusy(true);
    setArtistCacheProgress({ active: true, phase: "loading", current: "", completed: 0, total: 0 });
    beginArtistCachePolling();
    try {
      const result = await python.buildYouTubeMusicArtistCache();
      if (!result?.ok) throw new Error(result?.error || t.requestFailed);
      const artists = Number(result.data?.artists || 0);
      toaster.toast({ title: "YouTube Music", body: artists > 0 ? st.artistCacheCreated : st.artistCacheNoFavorites, duration: 3000 });
    } catch (error) { notifyError(error); } finally { void refreshArtistCacheProgress(); }
  };
  const clearArtistCache = async () => {
    if (artistCacheBusy) return;
    setArtistCacheBusy(true);
    setArtistCacheProgress({ active: true, phase: "clearing", current: "", completed: 0, total: 0 });
    beginArtistCachePolling();
    try {
      const result = await python.clearYouTubeMusicArtistCache();
      if (!result?.ok) throw new Error(result?.error || t.requestFailed);
      toaster.toast({ title: "YouTube Music", body: st.artistCacheCleared, duration: 2600 });
    } catch (error) { notifyError(error); } finally { void refreshArtistCacheProgress(); void reloadArtistCacheStats(); }
  };
  const clearManualBackgrounds = async () => {
    if (artistCacheBusy || Number(artistCacheStats.manualFiles || 0) <= 0) return;
    setArtistCacheBusy(true);
    setArtistCacheProgress({ active: true, phase: "clearing_manual", current: "", completed: 0, total: Number(artistCacheStats.manualFiles || 0) });
    beginArtistCachePolling();
    try {
      const result = await python.clearManualArtistBackgrounds("youtubeMusic");
      if (!result?.ok) throw new Error(result?.error || t.requestFailed);
      toaster.toast({ title: "YouTube Music", body: st.manualBackgroundsRemoved, duration: 2600 });
    } catch (error) { notifyError(error); } finally { void refreshArtistCacheProgress(); void reloadArtistCacheStats(); }
  };

  return (
    <>
    <div style={{ padding: "0 4px", margin: "14px 0 6px", fontSize: "0.74em", fontWeight: 800, letterSpacing: "0.035em", textTransform: "uppercase", opacity: 0.62 }}>YouTube Music</div>
    <div className="npYtmSettings" style={{ ...settingsCard, ...(themed ? { background: THEME_CARD_BG, border: THEME_CARD_BORDER } : {}), opacity: selectedService === "youtubeMusic" ? 1 : .86 }}>
      <style>{`.npYtmSettings button,.npYtmSettings button *{${themed ? "" : "color:#fff!important;"}text-align:left!important}.npYtmSettings button{font-size:.82em!important;transition:background 120ms ease,border-color 120ms ease,box-shadow 120ms ease!important}.npYtmSettings button span{font-size:1em!important}.npYtmSettings button>span{width:100%!important;box-sizing:border-box!important;display:flex!important;align-items:center!important;justify-content:flex-start!important;text-align:left!important;padding:0 10px!important;gap:7px!important;line-height:1.15!important}${themed ? "" : `.npYtmSettings button:hover,.npYtmSettings button:focus,.npYtmSettings button.gpfocus{color:#fff!important;background:var(--mix-focus-bg, rgba(255,255,255,.12))!important;border-color:var(--mix-line, rgba(255,255,255,.24))!important;box-shadow:var(--mix-focus, 0 0 0 1px rgba(255,0,51,.28),0 0 18px rgba(255,0,51,.15))!important}`}.npYtmSettings input{box-sizing:border-box!important}`}</style>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
        <SiYoutubemusic size={24} color="#fff" style={{ flexShrink: 0 }} />
        <span style={{ minWidth: 0 }}><strong style={{ display: "block", fontSize: "1em", lineHeight: 1.1, fontWeight: 620 }}>YouTube Music</strong><span style={{ display: "block", fontSize: "max(12px, .72em)", opacity: .62, marginTop: "2px" }}>{settings.authenticated ? String(settings.displayName || t.connected) : t.yourMusicInsideSteam}</span></span>
      </div>
      {!settings.authenticated ? <>
        <p style={{ fontSize: "max(12px, .72em)", lineHeight: 1.42, opacity: .72, margin: "10px 2px 7px" }}>{authRunning ? t.completeSignIn : t.automaticSignInDescription}</p>
        <DialogButton style={{ ...fullButton, marginTop: "7px" }} disabled={busy} onClick={() => void startAutomaticAuth()}><span style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center" }}>{authRunning ? t.loadingYouTubeMusic : t.connect}</span></DialogButton>
        {authError ? <>
          <div style={{ marginTop: "7px", fontSize: "max(12px, .7em)", lineHeight: 1.35, color: "var(--mix-error-text, #ff9aaa)", boxShadow: "var(--mix-error-bar, none)", paddingLeft: "var(--mix-error-pad, 0)" }}>{authError}</div>
          <DialogButton style={{ ...fullButton, marginTop: "7px" }} onClick={() => setShowManualAuth((value) => !value)}><span style={{ width: "100%", display: "flex", justifyContent: "center", textAlign: "center" }}>{showManualAuth ? t.hideDetails : t.showDetails}</span></DialogButton>
        </> : null}
        {showManualAuth ? <div style={{ marginTop: "9px" }}>
          <p style={{ fontSize: "max(12px, .72em)", lineHeight: 1.42, opacity: .72, margin: "0 0 7px" }}>{t.browserHeadersDescription}</p>
          <TextField value={headers} label={t.browserHeaders} onChange={(value: any) => setHeaders(typeof value === "string" ? value : String(value?.target?.value ?? ""))} />
          <DialogButton style={{ ...fullButton, marginTop: "7px" }} disabled={busy || !headers.trim()} onClick={() => void run(async () => { const result = await python.connectYouTubeMusic(headers); if (result.ok) clearYouTubeMusicLibrarySessionCache(); return result; }, t.connected)}><span style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center" }}>{t.connect}</span></DialogButton>
        </div> : null}
      </> : <>{authState === "expired" ? <>
        <div role="status" style={{ marginTop: "10px", fontSize: "max(12px, .74em)", lineHeight: 1.4, color: "var(--mix-error-text, #ff9aaa)", boxShadow: "var(--mix-error-bar, none)", paddingLeft: "var(--mix-error-pad, 0)" }}>{getTranslations("qam").signInExpired}</div>
        <p style={{ fontSize: "max(12px, .72em)", lineHeight: 1.42, opacity: .72, margin: "8px 2px 0" }}>{authRunning ? t.completeSignIn : t.automaticSignInDescription}</p>
        <DialogButton style={{ ...fullButton, marginTop: "7px" }} disabled={busy} onClick={() => void startAutomaticAuth()}><span style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center" }}>{authRunning ? t.loadingYouTubeMusic : getTranslations("qam").signIn}</span></DialogButton>
        {authError ? <div style={{ marginTop: "7px", fontSize: "max(12px, .7em)", lineHeight: 1.35, color: "var(--mix-error-text, #ff9aaa)" }}>{authError}</div> : null}
      </> : null}<DialogButton style={{ ...fullButton, marginTop: "7px" }} disabled={busy} onClick={() => void run(async () => { const result = await python.disconnectYouTubeMusic(); if (result.ok) { clearYouTubeMusicLibrarySessionCache(); forgetYouTubeMusicHome(); } return result; }, t.disconnected)}><span style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", textAlign: "center" }}><FaSignOutAlt />{t.disconnect}</span></DialogButton></>}
      <div style={{ marginTop: "12px", fontSize: "max(12px, .76em)", fontWeight: 700, opacity: .72 }}>{t.audioQuality}</div>
      {(["low", "medium", "high"] as const).map((quality) => <DialogButton key={quality} className={`amChoice${settings.audioQuality === quality ? " amSelected" : ""}`} style={{ ...fullButton, marginTop: "6px", border: settings.audioQuality === quality ? `1px solid ${themed ? THEME_ACCENT : YOUTUBE_RED}` : undefined }} disabled={busy} onClick={() => void run(() => python.setYouTubeMusicAudioQuality(quality))}><span style={{ width: "100%", padding: "0 10px", boxSizing: "border-box", display: "flex", justifyContent: "space-between" }}><span>{{ low: t.qualityLow, medium: t.qualityMedium, high: t.qualityHigh }[quality]}</span>{settings.audioQuality === quality ? <span style={{ color: themed ? THEME_ACCENT : YOUTUBE_RED }}>{"\u25cf"}</span> : null}</span></DialogButton>)}
      <DialogButton style={{ ...fullButton, marginTop: "10px" }} onClick={() => void python.refreshYouTubeMusicCache().then((result) => { if (!result.ok) throw new Error(result.error); clearYouTubeMusicLibrarySessionCache(); toaster.toast({ title: "YouTube Music", body: t.refreshed, duration: 2000 }); }).catch(notifyError)}><span style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "8px" }}><FaSyncAlt />{t.refresh}</span></DialogButton>
      <div style={{ marginTop: "12px", paddingTop: "10px", borderTop: "1px solid var(--mix-line, rgba(255,255,255,0.08))" }}>
        <div style={{ fontSize: "0.8em", fontWeight: 700, marginBottom: "5px" }}>{st.artistCacheTitle}</div>
        <p style={{ margin: "0 2px 9px", fontSize: "0.72em", lineHeight: 1.42, opacity: 0.56 }}>{t.artistCacheDescription}</p>
        <DialogButton style={{ ...fullButton, opacity: settings.authenticated ? 1 : .5 }} disabled={!settings.authenticated || artistCacheBusy} onClick={() => void createArtistCache()}><span style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "8px" }}><FaSyncAlt /> {artistCacheBusy && artistCacheProgress.phase !== "clearing" && artistCacheProgress.phase !== "clearing_manual" ? st.artistCacheBuilding : st.createArtistCache}</span></DialogButton>
        <DialogButton style={{ ...fullButton, marginTop: "6px", opacity: artistCacheStats.files > 0 ? 1 : .58 }} disabled={artistCacheBusy || artistCacheStats.files <= 0} onClick={() => void clearArtistCache()}><span style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "8px" }}><FaTimes /> {artistCacheProgress.phase === "clearing" ? st.artistCacheClearing : st.clearArtistCache}</span></DialogButton>
        <DialogButton style={{ ...fullButton, marginTop: "6px", opacity: Number(artistCacheStats.manualFiles || 0) > 0 ? 1 : .58 }} disabled={artistCacheBusy || Number(artistCacheStats.manualFiles || 0) <= 0} onClick={() => void clearManualBackgrounds()}><span style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "8px" }}><FaTimes /> {artistCacheProgress.phase === "clearing_manual" ? st.manualBackgroundsRemoving : st.removeManualBackgrounds}</span></DialogButton>
        <p style={{ margin: "7px 2px 0", fontSize: "0.66em", lineHeight: 1.4, opacity: 0.52 }}>{st.manualBackgroundsDescription}</p>
        {(artistCacheBusy && artistCacheProgress.total > 0) ? (
          <div style={{ marginTop: "9px" }}>
            <div style={{ fontSize: "0.66em", opacity: .7, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{artistCacheProgress.current || `${artistCacheProgress.completed}/${artistCacheProgress.total}`}</div>
            <div style={{ height: "4px", marginTop: "6px", borderRadius: 999, overflow: "hidden", background: "var(--mix-track, rgba(255,255,255,.1))" }}>
              <div style={{ width: `${Math.min(100, (artistCacheProgress.completed / Math.max(1, artistCacheProgress.total)) * 100)}%`, height: "100%", background: themed ? THEME_ACCENT : YOUTUBE_RED, transition: "width 180ms ease" }} />
            </div>
          </div>
        ) : null}
        <div style={{ marginTop: 7, padding: "7px 9px", borderRadius: 7, background: "var(--mix-surface, rgba(255,255,255,.035))", display: "grid", gap: 5, fontSize: "max(12px, .72em)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><span style={{ opacity: .58 }}>{st.cacheSize}</span><strong>{(Math.max(0, Number(artistCacheStats.bytes || 0)) / (1024 * 1024)).toFixed(2)} MB</strong></div>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><span style={{ opacity: .58 }}>{st.manualBackgrounds}</span><strong>{(Math.max(0, Number(artistCacheStats.manualBytes || 0)) / (1024 * 1024)).toFixed(2)} MB</strong></div>
        </div>
      </div>
    </div>
    </>
  );
}

// ---- Quick Access: the YouTube Music rows and the list each one opens ----

export type QamView = "home" | "continue" | "playlists" | "newReleases" | "newEpisodes" | "search" | "library" | "podcasts";

// Home (playlists, new releases, recommended shelves) and the followed podcasts' new
// episodes, shared by the rows (their counts) and the lists, kept for the session.
let homeCache: any = null;
let homeRequest: Promise<any> | null = null;
let newEpisodesCache: any[] | null = null;
let newEpisodesRequest: Promise<any[]> | null = null;
// 1.6.1 (Core AV3): when the new episodes were last read. An empty answer is not kept (the next open asks again), and a
// kept list is read again after NEW_EPISODES_STALE_MS (the backend keeps the feed half an hour too).
let newEpisodesAt = 0;
const NEW_EPISODES_STALE_MS = 30 * 60_000;
const HOME_EVENT = "nowPlaying:ytmHomeChanged";

function announceHome() {
  try { window.dispatchEvent(new Event(HOME_EVENT)); } catch { /* window gone */ }
}

function loadSharedHome(force = false): Promise<any> {
  if (homeCache && !force) return Promise.resolve(homeCache);
  if (!homeRequest) {
    homeRequest = python.youtubeMusicGetHome()
      .then((result) => { if (result?.ok) { homeCache = result.data ?? {}; announceHome(); } void refreshAuthState(); return homeCache; })
      .catch(() => homeCache)
      .finally(() => { homeRequest = null; });
  }
  return homeRequest;
}

function loadNewEpisodes(force = false): Promise<any[]> {
  if (newEpisodesCache?.length && !force && Date.now() - newEpisodesAt < NEW_EPISODES_STALE_MS) return Promise.resolve(newEpisodesCache);
  if (!newEpisodesRequest) {
    newEpisodesRequest = python.youtubeMusicGetLibrary("new_episodes", 60)
      .then((result) => {
        if (result?.ok) {
          const found = libraryItems(result.data, "episodes");
          // An empty answer replaces nothing that was found before, and is never kept as the answer.
          if (found.length || !newEpisodesCache?.length) newEpisodesCache = found;
          newEpisodesAt = found.length ? Date.now() : 0;
          announceHome();
        } else void refreshAuthState();
        return newEpisodesCache ?? [];
      })
      .catch(() => newEpisodesCache ?? [])
      .finally(() => { newEpisodesRequest = null; });
  }
  return newEpisodesRequest;
}

/** YouTube Music's "New Episodes" auto playlist (RDPN; VLRDPN in Your shows), or Mix's own tile for it. */
export function isNewEpisodesItem(item: any): boolean {
  const id = String(item?.id ?? item?.browseId ?? "").trim();
  return id === "RDPN" || id === "VLRDPN";
}

/** The shared YouTube Music home and new episodes; loads them once (only while signed in). */
export function useYouTubeMusicHome(signedIn: boolean): { home: any; newEpisodes: any[] | null } {
  const [, setVersion] = useState(0);
  useEffect(() => {
    const changed = () => setVersion((value) => value + 1);
    window.addEventListener(HOME_EVENT, changed);
    void loadSharedHome();
    if (signedIn) void loadNewEpisodes();
    return () => window.removeEventListener(HOME_EVENT, changed);
  }, [signedIn]);
  return { home: homeCache, newEpisodes: newEpisodesCache };
}

/** Forget the shared home after a sign-in change, so nothing from the old session shows. */
export function forgetYouTubeMusicHome() {
  homeCache = null;
  newEpisodesCache = null;
  newEpisodesAt = 0;
  announceHome();
}

type QamViewProps = { view: QamView; onBack: () => void; signedOut: boolean; onOpenBigPicture?: () => void; embedded?: boolean };

// 1.6.1 (Core AV3): what Podcasts shows when YouTube Music answers with no episodes: Mix's cassette, a plain sentence,
// what will appear there, and Refresh (never a bare "Nothing here yet" or a raw error).
export function EpisodesEmptyState({ title, hint, refreshLabel, onRefresh, compact = false }: { title: string; hint: string; refreshLabel: string; onRefresh: () => void; compact?: boolean }) {
  return (
    <Focusable className={`npEpisodesEmpty${compact ? " npEpisodesEmptyCompact" : ""}`} flow-children="vertical" style={{ display: "flex", flexDirection: "column", alignItems: compact ? "center" : "flex-start", textAlign: compact ? "center" : "left", gap: compact ? 8 : u(12), padding: compact ? "14px 8px" : `${u(18)} 0` }}>
      <CassetteIcon size={compact ? "22px" : u(24)} />
      <div style={{ color: CORE.steel, fontSize: compact ? uMin(16, 14) : u(24), fontWeight: 650 }}>{title}</div>
      <div style={{ color: CORE.hint, fontSize: compact ? uMin(14, 12) : u(18), maxWidth: compact ? "100%" : u(760), lineHeight: 1.35 }}>{hint}</div>
      <Focusable className="amFocus amPill" noFocusRing role="button" onActivate={onRefresh} onOKActionDescription={refreshLabel}><FaSyncAlt size="0.85em" />{refreshLabel}</Focusable>
    </Focusable>
  );
}

// 1.6.1 (Core AV5): Quick Access's lists (Library, Podcasts, an opened album or show, search, Home's rows). A window of
// rows (qamModel.ts: firstListWindow / grownListWindow) in a vertical Focusable list, as Up Next is, so the D-pad walks
// it and Steam scrolls it; each row is memoised on plain values (title, subtitle, progress) with a stable key, its
// picture lazy in a fixed 40 px box. Focus near the window's end adds the next rows; nothing changes state per scroll.
export const QAM_LIST_CSS = [
  `.npQamList{display:flex;flex-direction:column;width:100%}`,
  `.npQamListRow{gap:10px;min-height:56px;padding-top:6px;padding-bottom:6px;contain:layout style}`,
  `.npQamListArt{position:relative;flex:none;width:40px;height:40px;border-radius:6px;overflow:hidden;background:${CORE.gunmetalRaised};color:${CORE.hint};contain:strict}`,
  `.npQamListArtRound{border-radius:50%}`,
  `.npQamListText{display:flex;flex-direction:column;min-width:0;flex:1 1 auto}`,
  `.npQamListTitle{color:${CORE.steel};font-size:max(13px, 0.88em);line-height:1.2}`,
  `.npQamListSub{color:${CORE.hint};font-size:max(12px, 0.72em);line-height:1.25;margin-top:3px}`,
  `.npQamListProgress{position:absolute;left:16px;right:16px;bottom:3px;height:3px;border-radius:3px;background:rgba(214,220,228,.14);overflow:hidden}`,
  `.npQamListProgress>span{display:block;height:100%;width:100%;transform-origin:left center;background:${CORE.crimson}}`,
].join("\n");

type QamRowActivate = (items: any[], index: number, asQueue: boolean, pick: PickKind, playlistId: string) => void;

const QamListRow = memo(function QamListRow({ item, index, title, subtitle, progress, round, onActivateIndex, onFocusIndex }: {
  item: any;
  index: number;
  title: string;
  subtitle: string;
  progress: number;
  round: boolean;
  onActivateIndex: (index: number) => void;
  onFocusIndex: (index: number) => void;
}) {
  const listened = progress > 0 && progress < 1 ? progress : 0;
  return (
    <Focusable
      className="amFocus amRow npQamListRow npMediaResultButton"
      noFocusRing
      role="button"
      onActivate={() => onActivateIndex(index)}
      onFocus={(event: any) => {
        try { event?.currentTarget?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "smooth" }); } catch { /* best effort */ }
        onFocusIndex(index);
      }}
    >
      <span className={`npQamListArt${round ? " npQamListArtRound" : ""}`} aria-hidden="true">
        <CoverImage urls={imageCandidates(item)} more={itemArtLoader(item)} lazy glyph={<FaMusic size="40%" />} />
      </span>
      <span className="npQamListText">
        <span className="amOneLine npQamListTitle">{title}</span>
        {subtitle ? <span className="amOneLine npQamListSub">{subtitle}</span> : null}
      </span>
      {listened ? <span className="npQamListProgress" aria-hidden="true"><span style={{ transform: `scaleX(${listened})` }} /></span> : null}
    </Focusable>
  );
});

const QamList = memo(function QamList({ items, asQueue, pick, playlistId, progressVersion, onActivate }: {
  items: any[];
  asQueue: boolean;
  pick: PickKind;
  playlistId: string;
  /** The podcast-progress version: a new one re-reads the episodes' "12 min left" (rows whose text did not change stay). */
  progressVersion: number;
  onActivate: QamRowActivate;
}) {
  const t = useMemo(translations, []);
  const [shown, setShown] = useState(() => firstListWindow(items.length));
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const latest = useRef({ items, asQueue, pick, playlistId, onActivate });
  latest.current = { items, asQueue, pick, playlistId, onActivate };
  const onFocusIndex = useCallback((index: number) => {
    const current = latest.current.items;
    prefetchTrack(current[index]);
    const next = grownListWindow(shownRef.current, index, current.length);
    if (next !== shownRef.current) { shownRef.current = next; setShown(next); }
  }, []);
  const onActivateIndex = useCallback((index: number) => {
    const { items: current, asQueue: queue, pick: kind, playlistId: list, onActivate: activate } = latest.current;
    activate(current, index, queue, kind, list);
  }, []);
  void progressVersion;
  const count = grownListWindow(shown, -1, items.length);
  if (!items.length) return null;
  return (
    <Focusable className="npQamList amHairList" flow-children="vertical">
      {items.slice(0, count).map((item, index) => {
        const status = episodeStatus(t, item);
        const names = artistText(item);
        return (
          <QamListRow
            key={`${item?.type}-${item?.id ?? item?.videoId}-${index}`}
            item={item}
            index={index}
            title={String(item?.name ?? t.untitled)}
            subtitle={status ? (names ? `${status.label} · ${names}` : status.label) : names}
            progress={status?.fraction ?? 0}
            round={itemType(item) === "artist"}
            onActivateIndex={onActivateIndex}
            onFocusIndex={onFocusIndex}
          />
        );
      })}
    </Focusable>
  );
});

// Core 3.4.28 (BA1 / BC6, Vonn's video 9081): in Quick Access, D-pad Down from a sub-tab row (Podcasts' Your shows /
// Episodes, Library's sections, the Uploads switch) did not enter a list that sits right under the row (Podcasts, and
// Library's Albums / Playlists / Artists: only Tracks, with Play / Shuffle between, worked). The row now hands focus to
// what is drawn under it: the next row's open tab, else its first focusable item (Play, the first list row, Refresh).
// The press is kept only when that focus took, so Steam's own move still runs if it did not.
const QAM_BELOW_ITEM = ".amFocus, button";

/** Focus the first item drawn under `row` (among its next siblings); true when focus moved there. */
export function focusBelowRow(row: HTMLElement | null): boolean {
  let next = row?.nextElementSibling ?? null;
  while (next) {
    const element = next as HTMLElement;
    const target = (element.matches?.(QAM_BELOW_ITEM) ? element : element.querySelector?.(".amSubTab.amSelected") ?? element.querySelector?.(QAM_BELOW_ITEM)) as HTMLElement | null;
    if (target && typeof target.focus === "function") {
      try { target.focus(); } catch { return false; }
      const active = target.ownerDocument?.activeElement ?? null;
      return Boolean(active && (active === target || target.contains(active)));
    }
    next = next.nextElementSibling;
  }
  return false;
}

/** A sub-tab row's button handler: Down goes into what is under the row (see focusBelowRow). */
function downIntoBelow(row: { current: HTMLElement | null }) {
  return (event: any) => {
    if (event?.detail?.button !== GamepadButton.DIR_DOWN) return;
    if (!focusBelowRow(row.current)) return;
    event?.preventDefault?.();
    event?.stopPropagation?.();
  };
}

// Core 3.4.28 (BA1 follow-up): Quick Access mounts only the open tab, so a hidden Library or Podcasts list can never
// take Steam's focus. The lists come back at once from the session caches and peeks; the section each tab had open is
// remembered here (for this Steam session), so coming back shows the same section.
const qamOpenSections = new Map<QamView, LibrarySection>();

/** The section a Quick Access tab shows when it mounts: the one it had open, else its first. */
export function qamOpenSection(view: QamView): LibrarySection {
  const kept = qamOpenSections.get(view);
  const podcasts = view === "podcasts";
  if (kept && (kept === "podcasts" || kept === "episodes") === podcasts) return kept;
  return podcasts ? "podcasts" : "tracks";
}

/**
 * The list a row or a tab opens, inside Quick Access; B (or Back) returns to the rows. As a
 * peer tab (`embedded`: Search, Library, Podcasts) it has no Back row of its own: only an
 * opened album, playlist or artist does.
 */
function YouTubeMusicQamViewContent({ view, onBack, signedOut, onOpenBigPicture, embedded = false }: QamViewProps) {
  const t = useMemo(translations, []);
  const q = useMemo(() => getTranslations("qam"), []);
  const progressVersion = usePodcastProgressVersion();
  const { home, newEpisodes } = useYouTubeMusicHome(!signedOut);
  const [searchResults, setSearchResults] = useState<any>(null);
  const [query, setQuery] = useState("");
  const firstSection: LibrarySection = qamOpenSection(view);
  const [librarySection, setLibrarySection] = useState<LibrarySection>(firstSection);
  const librarySectionRef = useRef<LibrarySection>(firstSection);
  // 1.6.0 (AN7): the list shown is always the one for the shown section (this session's, else the peek kept on this PC),
  // read in render, so a tab switch never draws another section's rows or an empty "Nothing here yet" first.
  const [libraryState, setLibraryState] = useState<{ section: LibrarySection; value: any } | null>(null);
  const [detail, setDetail] = useState<DetailState>(null);
  const [loading, setLoading] = useState(false);
  const [uploadsSection, setUploadsSection] = useState<UploadSection>("uploaded_tracks");
  const requestSerial = useRef(0);
  // Core 3.4.28 (BA1): the sub-tab rows, for Down into the list under them.
  const sectionRowRef = useRef<HTMLElement | null>(null);
  const uploadsRowRef = useRef<HTMLElement | null>(null);
  const onSectionRowButton = useMemo(() => downIntoBelow(sectionRowRef), []);
  const onUploadsRowButton = useMemo(() => downIntoBelow(uploadsRowRef), []);
  // The view the section was last set for: until the view's effect runs, the view's first section is shown.
  const sectionViewRef = useRef<QamView>(view);
  const shownSection: LibrarySection = sectionViewRef.current === view ? librarySection : qamOpenSection(view);
  const library = youtubeMusicLibrarySessionCache.get(shownSection)
    ?? (libraryState?.section === shownSection ? libraryState.value : null)
    ?? readLibraryPeek(storage(), shownSection);

  const run = useCallback(async (operation: () => Promise<python.ApiResult>, apply: (value: any) => void) => {
    const serial = ++requestSerial.current;
    setLoading(true);
    try {
      const result = await operation();
      if (serial !== requestSerial.current) return;
      if (!result.ok) throw new Error(result.error || t.requestFailed);
      apply(result.data ?? {});
    } catch (error) {
      if (serial === requestSerial.current) notifyError(error);
    } finally {
      if (serial === requestSerial.current) setLoading(false);
    }
  }, [t.requestFailed]);

  const loadLibrary = useCallback((section: LibrarySection) => {
    librarySectionRef.current = section;
    qamOpenSections.set(sectionViewRef.current, section);
    setLibrarySection(section);
    if (isUploadSection(section)) setUploadsSection(section);
    const apply = (value: any) => {
      rememberYouTubeMusicLibrary(section, value);
      if (librarySectionRef.current === section) setLibraryState({ section, value });
      if (youtubeMusicLibraryNeedsHydration(value, section)) {
        hydrateYouTubeMusicLibrary(section, (complete) => { if (librarySectionRef.current === section) setLibraryState({ section, value: complete }); });
      }
    };
    const cached = youtubeMusicLibrarySessionCache.get(section);
    const fresh = cached && Date.now() - (youtubeMusicLibraryStoredAt.get(section) ?? 0) < QAM_LIBRARY_STALE_MS;
    if (cached) {
      setLibraryState({ section, value: cached });
      setLoading(false);
      if (youtubeMusicLibraryNeedsHydration(cached, section)) {
        hydrateYouTubeMusicLibrary(section, (complete) => { if (librarySectionRef.current === section) setLibraryState({ section, value: complete }); });
      }
      if (fresh) return;
    }
    if (cached || readLibraryPeek(storage(), section)) {
      // Stale-while-revalidate: the known list stays on screen; the refresh comes in behind it, silently.
      void python.youtubeMusicGetLibrary(section, 120).then((result) => { if (result?.ok) apply(result.data ?? {}); }).catch(() => undefined);
      return;
    }
    void run(() => python.youtubeMusicGetLibrary(section, 120), apply);
  }, [run]);

  useEffect(() => {
    setDetail(null);
    sectionViewRef.current = view;
    if ((view === "library" || view === "podcasts") && !signedOut) loadLibrary(qamOpenSection(view));
  }, [view]);
  const openDetail = (item: any) => {
    const kind = itemType(item);
    if (kind === "track") { void playItems([item], 0, "song"); return; }
    if (kind !== "album" && kind !== "playlist" && kind !== "artist") return;
    const next = { kind, id: String(item.id), title: String(item.name ?? t.untitled) };
    void run(() => python.youtubeMusicGetDetail(kind, next.id), (data) => setDetail({ ...next, data }));
  };

  // 1.6.1 (Core AV5): every list here is a QamList (a window of memoised rows, see qamModel.ts). The rows call one
  // stable function; it reads the current openDetail through a ref, so no row re-draws because the view did.
  const openDetailRef = useRef(openDetail);
  openDetailRef.current = openDetail;
  const activateRow = useCallback((items: any[], index: number, asQueue: boolean, pick: PickKind, playlistId: string) => {
    const item = items[index];
    if (asQueue && itemType(item) === "track") void playItems(items, index, pick, playlistId);
    else openDetailRef.current(item);
  }, []);
  const renderRows = (items: any[], tracksAsQueue = false, pick: PickKind = "list", playlistId = "", limit = Infinity, listKey = "") => <QamList key={listKey || undefined} items={limit === Infinity ? items : items.slice(0, limit)} asQueue={tracksAsQueue} pick={pick} playlistId={playlistId} progressVersion={progressVersion} onActivate={activateRow} />;
  const empty = () => (!loading ? <div style={{ padding: "12px 8px", textAlign: "center", color: CORE.hint, fontSize: uMin(15, 13) }}>{t.nothingHere}</div> : null);
  // 1.6.1 (Core AV3): the episode lists' own empty state (compact), with Refresh.
  // The shared list announces itself when read (useYouTubeMusicHome re-draws this view).
  const refreshNewEpisodes = () => { void loadNewEpisodes(true); };
  const newEpisodesEmpty = () => (!loading ? <EpisodesEmptyState compact title={t.newEpisodesEmpty} hint={t.newEpisodesEmptyHint} refreshLabel={t.refresh} onRefresh={refreshNewEpisodes} /> : null);
  const episodesEmpty = () => (!loading ? <EpisodesEmptyState compact title={t.episodesEmpty} hint={t.episodesEmptyHint} refreshLabel={t.refresh} onRefresh={() => { youtubeMusicLibrarySessionCache.delete("episodes"); loadLibrary("episodes"); }} /> : null);
  const label = (text: string) => <div className="amLabel" style={{ margin: `${u(18)} 0 ${u(8)}` }}>{text}</div>;

  const renderDetail = () => {
    if (!detail) return null;
    if (!detail.data) return <div style={{ padding: "20px", textAlign: "center", color: CORE.hint }}>{t.loadingYouTubeMusic}</div>;
    const item = detail.data.item;
    const tracks = Array.isArray(detail.data.tracks) ? detail.data.tracks : [];
    const albums = Array.isArray(detail.data.albums) ? detail.data.albums : [];
    const primaryArtist = Array.isArray(item?.artists) ? item.artists.find((a: any) => a?.id) : null;
    const watchId = collectionWatchId(detail.kind, detail.id, detail.data);
    return <>
      <div style={{ display: "flex", gap: u(16), padding: u(14), background: CORE.gunmetal, marginBottom: u(10) }}>
        <MediaArtwork url={imageUrl(item)} size={64} round={false} />
        <div style={{ minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "center" }}>
          <span className="amLabel">{String(item?.isPodcast ? t.podcast : (t as any)[detail.kind] ?? detail.kind)}</span>
          <strong className="amOneLine" style={{ marginTop: u(6), color: CORE.steel, fontSize: uMin(18, 15) }}>{String(item?.name ?? detail.title)}</strong>
          <span className="amOneLine" style={{ marginTop: u(4), fontSize: uMin(14, 13), color: CORE.hint }}>{detail.kind === "artist" ? t.artist : artistText(item)}</span>
        </div>
      </div>
      <Focusable flow-children="vertical" style={{ display: "flex", flexDirection: "column", gap: u(8) }}>
        {tracks.length ? <CoreRow icon={<FiPlay />} label={t.play} chevron={false} onActivate={() => void playItems(tracks, 0, "list", watchId)} /> : null}
        {detail.kind === "album" && primaryArtist ? <CoreRow icon={<FiUser />} label={t.artist} onActivate={() => openDetail({ id: primaryArtist.id, name: primaryArtist.name, type: "artist" })} /> : null}
      </Focusable>
      {tracks.length ? <>{label(detail.kind === "artist" ? t.popularTracks : item?.isPodcast ? t.episodes : t.tracks)}{renderRows(tracks, true, "list", watchId)}</> : null}
      {unavailableNote(t, detail.data) ? <div className="npYtmUnavailableNote" style={{ padding: "8px 8px 2px", textAlign: "center", color: CORE.hint, fontSize: uMin(13, 12) }}>{unavailableNote(t, detail.data)}</div> : null}
      {albums.length ? <>{label(t.albumsAndSingles)}{renderRows(albums)}</> : null}
      {!tracks.length && !albums.length ? (detail.id === "RDPN" ? newEpisodesEmpty() : empty()) : null}
    </>;
  };

  const [recentSearches, setRecentSearches] = useState<string[]>(() => recallRecentSearches(storage()));
  const searchFor = (text: string) => {
    const wanted = String(text ?? "").trim();
    if (wanted.length < 2) return;
    setQuery(wanted);
    setRecentSearches(rememberSearch(storage(), wanted));
    void run(() => python.youtubeMusicSearch(wanted), setSearchResults);
  };
  const searchNow = () => searchFor(query);
  // Before anything is typed: Recent music (the songs played here, newest first) and the
  // recent searches, so Search is useful the moment it opens.
  const recentTracks = view === "search" && !searchResults && !query.trim() ? recallRecentTracks(storage(), "youtubeMusic").map((record) => record.track) : [];
  // 1.4.1 (AC11): Quick Access's Library tab holds the search. The field sits at the top; a search's results replace the
  // library list under it, and B (or clearing the field) brings the list back.
  const clearQamSearch = () => { requestSerial.current += 1; setLoading(false); setSearchResults(null); setQuery(""); };
  const renderSearchField = () => (
    <Focusable flow-children="vertical" className="npQamSearchField" style={{ width: "100%", marginBottom: u(10) }}>
      <TextField value={query} label={t.searchYouTubeMusic} onChange={(value: any) => { const next = typeof value === "string" ? value : String(value?.target?.value ?? ""); setQuery(next); if (!next.trim() && searchResults) clearQamSearch(); }} onKeyDown={(event: any) => { if (event?.key === "Enter") searchNow(); }} />
      {query.trim().length >= 2 ? <div style={{ marginTop: u(6) }}><CoreRow icon={<FiSearch />} label={t.search} chevron={false} onActivate={searchNow} /></div> : null}
    </Focusable>
  );
  // 1.5.0 (AI6): the account's uploads found by the search; the songs play as one list, albums and artists open.
  const renderUploadResults = () => {
    const uploads = splitUploadResults(searchResults?.uploads?.items);
    return uploads.tracks.length || uploads.others.length ? <div key="uploads">{label(t.uploads)}{renderRows(uploads.tracks, true, "song")}{renderRows(uploads.others)}</div> : null;
  };
  const renderSearchResults = () => <>
    {SEARCH_GROUPS.map((key) => { const items = searchResults?.[key]?.items ?? []; return items.length ? <div key={key}>{label(String((t as any)[key]))}{renderRows(items, isTrackListSection(key), key === "tracks" ? "song" : "list")}</div> : null; })}
    {renderUploadResults()}
    {!hasSearchResults(searchResults) && !loading ? <div style={{ padding: "14px 8px", textAlign: "center", color: CORE.hint, fontSize: uMin(15, 13) }}>{t.noResults}</div> : null}
  </>;
  const renderSearch = () => <>
    <div style={{ width: "100%" }}>
      <TextField value={query} label={t.searchYouTubeMusic} onChange={(value: any) => setQuery(typeof value === "string" ? value : String(value?.target?.value ?? ""))} onKeyDown={(event: any) => { if (event?.key === "Enter") searchNow(); }} />
      <div style={{ height: u(8) }} />
      <CoreRow icon={<FiSearch />} label={t.search} chevron={false} onActivate={searchNow} />
    </div>
    {!searchResults && !query.trim() ? <div className="npYtmRecentMusic">
      {label(q.recentMusic)}
      {recentTracks.length ? renderRows(recentTracks, true, "song") : <div style={{ padding: `${u(6)} ${u(4)}`, color: CORE.hint, fontSize: uMin(14, 13) }}>{q.recentMusicEmpty}</div>}
      {recentSearches.length ? <>{label(t.recentSearches)}<Focusable flow-children="vertical" style={{ display: "flex", flexDirection: "column", gap: u(8) }}>{recentSearches.map((entry) => <CoreRow key={entry} icon={<FiClock />} label={entry} onActivate={() => searchFor(entry)} />)}</Focusable></> : null}
    </div> : null}
    {SEARCH_GROUPS.map((key) => { const items = searchResults?.[key]?.items ?? []; return items.length ? <div key={key}>{label(String((t as any)[key]))}{renderRows(items, isTrackListSection(key), key === "tracks" ? "song" : "list")}</div> : null; })}
    {renderUploadResults()}
    {searchResults && !hasSearchResults(searchResults) && !loading ? <div style={{ padding: "14px 8px", textAlign: "center", color: CORE.hint, fontSize: uMin(15, 13) }}>{t.noResults}</div> : null}
  </>;

  const renderLibrary = (sections: LibrarySection[]) => {
    const items = libraryItems(library, shownSection);
    // 1.4.0: the sections are filter pills in one row (Tracks / Albums / Playlists / Artists; Shows / Episodes under
    // Podcasts); the tab's own heading names the section, so there is no second heading here.
    // 1.5.0 (AI7): Library's row ends Artists, Uploads; Uploads opens the Songs | Albums | Artists switch under it.
    const pills = sections.includes("artists") ? withUploadsPill(sections) : sections;
    const uploadsOpen = isUploadSection(shownSection);
    return <>
      <Focusable className="amSubTabs" flow-children="horizontal" role="tablist" ref={(element: any) => { sectionRowRef.current = element as HTMLElement | null; }} onButtonDown={onSectionRowButton} style={{ gap: u(8), width: "100%", marginBottom: u(10) }}>
        {pills.map((section) => {
          const selected = section === UPLOADS_PILL ? uploadsOpen : shownSection === section;
          return (
            <Focusable key={section} className={`amFocus amPill amSubTab${selected ? " amSelected" : ""}`} noFocusRing role="tab" aria-selected={selected} onActivate={() => loadLibrary(section === UPLOADS_PILL ? uploadsPillTarget(shownSection, uploadsSection) : section)}>
              {String((t as any)[section])}
            </Focusable>
          );
        })}
      </Focusable>
      {uploadsOpen ? (
        <Focusable className="npUploadsSwitch amSubTabs" flow-children="horizontal" role="tablist" ref={(element: any) => { uploadsRowRef.current = element as HTMLElement | null; }} onButtonDown={onUploadsRowButton} style={{ display: "flex", gap: u(8), width: "100%", marginBottom: u(10) }}>
          {UPLOAD_SECTIONS.map((section) => (
            <Focusable key={section} className={`amFocus amPill amSubTab${shownSection === section ? " amSelected" : ""}`} noFocusRing role="tab" aria-selected={shownSection === section} onActivate={() => loadLibrary(section)}>
              {String((t as any)[uploadSwitchLabelKey(section)])}
            </Focusable>
          ))}
        </Focusable>
      ) : null}
      {isTrackListSection(shownSection) && items.length ? (
        <Focusable flow-children="horizontal" style={{ display: "flex", gap: u(8), marginBottom: u(8) }}>
          <div style={{ flex: 1 }}><CoreRow icon={<FiPlay />} label={t.play} chevron={false} onActivate={() => void playItems(items)} /></div>
          <div style={{ flex: 1 }}><CoreRow icon={<FiShuffle />} label={t.shuffle} chevron={false} onActivate={() => void playItems(shuffledCopy(items))} /></div>
        </Focusable>
      ) : null}
      {renderRows(items, isTrackListSection(shownSection), "list", "", Infinity, shownSection)}
      {!items.length ? (uploadsOpen ? (!loading ? <div className="npUploadsEmpty" style={{ padding: "12px 8px", textAlign: "center", color: CORE.hint, fontSize: uMin(15, 13) }}>{t.uploadsEmpty}</div> : null) : library ? (shownSection === "episodes" ? episodesEmpty() : empty()) : <div style={{ padding: "12px 8px", textAlign: "center", color: CORE.hint, fontSize: uMin(15, 13) }}>{t.loadingYouTubeMusic}</div>) : null}
    </>;
  };

  const homeSections: any[] = Array.isArray(home?.sections) ? home.sections : [];
  const continueItems = continueListeningEpisodes();
  const titleOf: Record<QamView, string> = {
    home: t.home, continue: t.continueListening, playlists: t.yourPlaylists, newReleases: t.newReleases,
    newEpisodes: t.newPodcastEpisodes, search: t.search, library: t.library, podcasts: t.podcasts,
  };
  const body = () => {
    if (detail) return renderDetail();
    switch (view) {
      case "home":
        return <>
          {homeSections.map((section, index) => section?.items?.length ? <div key={`${section.title}-${index}`}>{label(String(section.title || t.newForYou))}{renderRows(section.items.slice(0, 12))}</div> : null)}
          {!homeSections.length ? empty() : null}
          {onOpenBigPicture ? <div style={{ marginTop: u(14) }}><CoreRow icon={<FiTv />} label={t.bigPicture} right={q.fullView} onActivate={onOpenBigPicture} /></div> : null}
        </>;
      case "continue":
        return continueItems.length ? <>{renderRows(continueItems, true)}</> : empty();
      case "playlists": {
        const items = home?.playlists?.items ?? [];
        return items.length ? <>{renderRows(items)}</> : empty();
      }
      case "newReleases": {
        const items = home?.newReleases?.items ?? home?.newForYou?.items ?? [];
        return items.length ? <>{renderRows(items)}</> : empty();
      }
      case "newEpisodes":
        return newEpisodes?.length ? <>{renderRows(newEpisodes, true)}</> : newEpisodesEmpty();
      case "search":
        return renderSearch();
      case "library":
        return <>
          {renderSearchField()}
          {searchResults ? renderSearchResults() : renderLibrary(["tracks", "albums", "playlists", "artists"])}
        </>;
      case "podcasts":
        // Continue listening first (each episode with its crimson progress bar), then the shows and saved episodes.
        // Core 3.4.28 (BA1 / BC6): one vertical column, as Library's is: Continue listening, the Your shows / Episodes
        // row, then the list (the same window of rows); Down from the row enters the list and focus scrolls it.
        return (
          <Focusable className="npQamPodcasts" flow-children="vertical" style={{ display: "flex", flexDirection: "column", width: "100%" }}>
            {continueItems.length ? <>{label(t.continueListening)}{renderRows(continueItems, true)}<div style={{ height: u(8) }} /></> : null}
            {renderLibrary(["podcasts", "episodes"])}
          </Focusable>
        );
      default:
        return null;
    }
  };

  const back = () => { if (detail) { setDetail(null); return true; } if (view === "library" && searchResults) { clearQamSearch(); return true; } if (embedded) return false; onBack(); return true; };
  const showBack = Boolean(detail) || !embedded;
  return (
    <Focusable className="npYtmBrowser" flow-children="vertical" onCancel={back} onCancelButton={back} style={{ width: "100%", boxSizing: "border-box", display: "flex", flexDirection: "column" }}>
      <style>{`.npYtmBrowser .npMediaResultButton{scroll-margin-top:${u(60)}}`}</style>
      <style>{QAM_LIST_CSS}</style>
      {showBack ? <CoreRow className="amButton" icon={<FiArrowLeft />} label={<><span style={{ color: CORE.hint }}>{t.back} · </span>{detail ? String(detail.data?.item?.name ?? detail.title) : titleOf[view]}</>} chevron={false} onActivate={() => void back()} /> : null}
      {loading ? <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "7px", padding: "10px", fontSize: uMin(14, 13), color: CORE.hint }}><FaSyncAlt className="npYtmSpin" />{t.loadingYouTubeMusic}</div> : null}
      <div style={{ height: u(10) }} />
      {body()}
    </Focusable>
  );
}

export const YouTubeMusicQamView = memo(YouTubeMusicQamViewContent);

// The full view in Core's look (Core 3.4.15): cards sit on the starfield with no box; a focused card takes the grey
// plate with the short crimson line underneath, inside it (mixFocus.ts), and its art is never covered or ringed.
// Names wrap to two lines on cards wide enough to read them (Vonn's photos 14 and 16: "FRESH (Del...", "Crash
// Dummies P..."). Track rows 9 px corners.
const FULL_VIEW_CSS = [
  `.npYtmTvRoot .npMediaTvCard{background:transparent!important;border:0!important;border-radius:10px!important;padding:${u(10)} ${u(10)} ${u(18)}!important;box-shadow:none!important;overflow:visible!important}`,
  shortFocusRules(".npYtmTvRoot .npMediaTvCard"),
  `.npYtmTvRoot .npMediaTvArt{border-radius:10px!important;overflow:hidden!important;box-shadow:none!important;outline:none!important}`,
  `.npYtmTvRoot .npMediaTvCard strong{margin-top:${u(10)}!important;font-size:${uMin(18, 14)}!important;font-weight:500!important;line-height:1.25!important;color:${CORE.steel};white-space:normal!important;display:-webkit-box!important;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden!important;overflow-wrap:anywhere;min-height:2.5em}`,
  `.npYtmTvRoot .npMediaTvCard strong+span{font-size:${uMin(14, 12)}!important;color:${CORE.hint};opacity:1!important}`,
  `.npYtmTvRoot .npMediaTvCard:focus strong,.npYtmTvRoot .npMediaTvCard.gpfocus strong{color:${CORE.white}}`,
  `.npYtmTvRoot .npMediaTvTrack{border-radius:9px!important}`,
  // 1.4.0 (Option B): the page's top bar (the cassette and the four text tabs), the library's search field (Core's row
  // form when focused: the grey plate and the 3 px crimson bar at its left) and the Explore tiles.
  `.npYtmTop{position:absolute;top:0;left:0;right:0;height:${u(132)};z-index:200;display:flex;align-items:center;gap:${u(28)};padding:0 ${u(96)};box-sizing:border-box}`,
  // 1.4.1 (AC5): the brand is its own slot (never shrinks, a gap before the tabs), so "AWESOME MIX" never runs under HOME;
  // the cassette is clamped to 18-24 px (CassetteIcon).
  `.npYtmBrand{flex:none;display:flex;align-items:center;gap:${u(12)};margin-right:${u(24)};font-size:${uMin(17, 13)};font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:${CORE.steel};white-space:nowrap}`,
  `.npYtmTop .amTextTabs{flex:none}`,
  `.npYtmShelfTitle{margin:0 0 ${u(14)};font-size:${uMin(22, 16)};font-weight:600;color:${CORE.white}}`,
  `.npYtmSearchBox{flex:1 1 ${u(420)};min-width:${u(320)};max-width:${u(640)}}`,
  `.npYtmSearchBox input:not([type=range]){width:100%!important}`,
  `.npYtmTvRoot${MIX_BOOST}${MIX_BOOST} .npYtmSearchBox input:not([type=range]):focus{${focusCssText("row", { important: true })}}`,
  `.npYtmExplore{display:flex;align-items:flex-end;min-height:${u(120)};padding:${u(18)} ${u(22)} ${u(24)};border-radius:10px;font-size:${uMin(20, 15)};font-weight:650;color:${CORE.white};box-sizing:border-box}`,
  // No outline at rest (1.4.1: no rings); the focused tile takes the grey plate and the short line.
  `.npYtmExplore${MIX_BOOST}{background-color:transparent!important;background-image:none!important;box-shadow:none!important}`,
  shortFocusRules(".npYtmExplore"),
].join("\n");

type ShelfTarget = { title: string; items: any[]; round?: boolean };

/**
 * The full-screen page (1.4.0, Option B): four text tabs across the top (Home, Library, Podcasts, Settings; L1 / R1
 * still cycle them, with no glyphs on the tab row), the content full width on the starfield, and the persistent mini
 * player at the bottom (A on its cover: the album; Expand: the Now Playing page). Home: Speed Dial (L1 / R1 page it),
 * Keep listening, YouTube Music's own home shelves (Mixed for you and the rest), Explore, your playlists, new releases,
 * new episodes and recent music. Library: filters, sort and search in one row, the recent searches under an empty
 * field, Liked Music and New episodes pinned at the top of Playlists. Podcasts: Continue listening and your shows.
 */
export function YouTubeMusicBigPicture({ onExit, onOpenVisualizer, onOpenSettings, speedDial, renderSettings }: { onExit: () => void; onOpenVisualizer: () => void; onOpenSettings?: () => void; speedDial?: (signedOut: boolean) => ReactNode; renderSettings?: () => ReactNode }) {
  const authState = useYtmAuthState();
  const signedOut = needsSignIn(authState);
  const visible = ytmVisibility(authState);
  const q = useMemo(() => getTranslations("qam"), []);
  const [signingIn, setSigningIn] = useState(false);
  const { newEpisodes } = useYouTubeMusicHome(!signedOut);
  const { coreVars, coreClass } = useCoreRoot();
  const t = useMemo(translations, []);
  usePodcastProgressVersion();
  const coreT = useMemo(() => getTranslations("core"), []);
  const audio = useLocalAudioState();
  // The Now Playing page's ghost links (Search, Library) open this page on a tab (pageRequest.ts).
  const [entry] = useState(() => takePageTabRequest());
  const [tab, setTab] = useState<BrowserTab>(() => (entry && (PAGE_TABS as string[]).includes(entry.tab) ? entry.tab as BrowserTab : "home"));
  const [home, setHome] = useState<any>(null);
  const [searchResults, setSearchResults] = useState<any>(null);
  const [query, setQuery] = useState("");
  const [recentSearches, setRecentSearches] = useState<string[]>(() => recallRecentSearches(storage()));
  const firstSection: LibrarySection = tab === "podcasts" ? "podcasts" : "playlists";
  const [librarySection, setLibrarySection] = useState<LibrarySection>(firstSection);
  const librarySectionRef = useRef<LibrarySection>(firstSection);
  const [sortMode, setSortMode] = useState<"recent" | "az">("recent");
  const [library, setLibrary] = useState<any>(null);
  const [detail, setDetail] = useState<DetailState>(null);
  const [uploadsSection, setUploadsSection] = useState<UploadSection>("uploaded_tracks");
  const [artistHero, setArtistHero] = useState("");
  const [backgroundSettingsOpen, setBackgroundSettingsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [libraryTrackVisibleCount, setLibraryTrackVisibleCount] = useState(120);
  const [detailTrackVisibleCount, setDetailTrackVisibleCount] = useState(120);
  const requestSerial = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Partial<Record<BrowserTab, HTMLElement | null>>>({});

  useEffect(() => {
    setLibraryTrackVisibleCount(120);
  }, [librarySection, library]);

  const run = useCallback(async (operation: () => Promise<python.ApiResult>, apply: (value: any) => void) => {
    const serial = ++requestSerial.current;
    setLoading(true);
    try {
      const result = await operation();
      if (serial !== requestSerial.current) return;
      if (!result.ok) throw new Error(result.error || t.requestFailed);
      apply(result.data ?? {});
    } catch (error) {
      if (serial === requestSerial.current) notifyError(error);
    } finally {
      if (serial === requestSerial.current) setLoading(false);
    }
  }, [t.requestFailed]);

  const loadHome = useCallback(() => { void run(python.youtubeMusicGetHome, setHome); }, [run]);
  useEffect(() => { if (!home) loadHome(); }, [home, loadHome]);

  const loadLibrary = useCallback((section: LibrarySection) => {
    librarySectionRef.current = section;
    setLibrarySection(section);
    if (isUploadSection(section)) setUploadsSection(section);
    setLibraryTrackVisibleCount(120);
    const cached = youtubeMusicLibrarySessionCache.get(section);
    if (cached) {
      setLibrary(cached);
      setLoading(false);
      if (youtubeMusicLibraryNeedsHydration(cached, section)) {
        hydrateYouTubeMusicLibrary(section, (complete) => {
          if (librarySectionRef.current === section) setLibrary(complete);
        });
      }
      return;
    }
    void run(() => python.youtubeMusicGetLibrary(section, 120), (value) => {
      rememberYouTubeMusicLibrary(section, value);
      setLibrary(value);
      if (youtubeMusicLibraryNeedsHydration(value, section)) {
        hydrateYouTubeMusicLibrary(section, (complete) => {
          if (librarySectionRef.current === section) setLibrary(complete);
        });
      }
    });
  }, [run]);
  // A page opened on Library or Podcasts loads that tab's list.
  useEffect(() => { if (tab === "library" || tab === "podcasts") loadLibrary(librarySectionRef.current); }, []);

  // Focus the open tab on entry (the search field when the Search link opened the page) so the user never lands on
  // elements hidden behind the Big Picture overlay.
  useEffect(() => {
    let tries = 0;
    const focusEntry = () => {
      const field = entry?.search ? (searchBoxRef.current?.querySelector("input") as HTMLElement | null) : null;
      const element = field ?? tabRefs.current[tab] ?? null;
      if (element && typeof element.focus === "function") { try { element.focus(); return; } catch { /* retry */ } }
      if (tries++ < 20) window.requestAnimationFrame(focusEntry);
    };
    focusEntry();
  }, []);
  // Artist hero background with the same cached scraping used by local music.
  useEffect(() => {
    if (detail?.kind !== "artist") { setArtistHero(""); return; }
    const name = String(detail?.data?.item?.name ?? detail?.title ?? "").trim();
    if (!name) { setArtistHero(""); return; }
    let cancelled = false;
    setArtistHero("");
    void python.getYouTubeMusicArtistBackground(name).then((url) => { if (!cancelled) setArtistHero(String(url || "")); }).catch(() => {});
    return () => { cancelled = true; };
  }, [detail?.kind, detail?.id, detail?.data?.item?.name]);

  // The page has no volume slider (Quick Access and the Now Playing page do), but it keeps the player at the saved
  // YouTube Music volume and follows changes made there.
  useEffect(() => {
    const saved = getSavedSourceVolume("youtubeMusic", audio.volume);
    void localAudioPlayer.initialize().then(() => localAudioPlayer.setVolume(saved));
    const sync = (event: Event) => {
      const value = event instanceof CustomEvent ? event.detail : null;
      if (value?.source !== "youtubeMusic") return;
      localAudioPlayer.setVolume(Math.max(0, Math.min(100, Number(value.volume ?? saved))));
    };
    window.addEventListener(SOURCE_VOLUME_CHANGED_EVENT, sync);
    return () => window.removeEventListener(SOURCE_VOLUME_CHANGED_EVENT, sync);
  }, []);

  const switchTab = (next: BrowserTab) => {
    if (next === "settings" && !renderSettings) { onOpenSettings?.(); return; }
    requestSerial.current += 1;
    setLoading(false);
    setDetail(null);
    setBackgroundSettingsOpen(false);
    setTab(next);
    scrollRef.current?.scrollTo?.({ top: 0 });
    if (next === "home" && !home) loadHome();
    if (next === "library" && (!library || librarySection === "podcasts" || librarySection === "episodes")) loadLibrary("playlists");
    if (next === "podcasts" && librarySection !== "podcasts" && librarySection !== "episodes") loadLibrary("podcasts");
    else if (next === "podcasts" && !library) loadLibrary(librarySection);
  };

  const openDetail = (item: any) => {
    // 1.6.1 (Core AV3): YouTube Music's own "New Episodes" auto playlist opens Mix's new-episodes list (the playlist
    // page cannot load an episodes list).
    if (isNewEpisodesItem(item)) { openNewEpisodes(); return; }
    const kind = itemType(item);
    if (kind === "track") { void playItems([item], 0, "song"); return; }
    if (kind !== "album" && kind !== "playlist" && kind !== "artist") return;
    const next = { kind, id: String(item.id), title: String(item.name ?? t.untitled) };
    void run(() => python.youtubeMusicGetDetail(kind, next.id), (data) => {
      setDetail({ ...next, data });
      window.requestAnimationFrame(() => scrollRef.current?.scrollTo?.({ top: 0 }));
    });
  };
  // New episodes (the followed shows' latest, YouTube Music's RDPN list) opened as a playlist of their own.
  const episodesTile = (episodes: any[] | null) => ({ type: "playlist", id: "RDPN", name: t.newEpisodes, isPodcast: true, images: episodes?.[0]?.images ?? episodes?.[0]?.album?.images ?? [], artists: [] });
  const newEpisodesItem = newEpisodes?.length ? episodesTile(newEpisodes) : null;
  // 1.6.1 (Core AV3): it always opens: at once with the list known this session, else with a loading line, and the
  // list is read (again, when it was empty or stale) behind it; nothing found shows EpisodesEmptyState.
  function openNewEpisodes(force = false) {
    const known = newEpisodes?.length ? newEpisodes : null;
    setDetail({ kind: "playlist", id: "RDPN", title: t.newEpisodes, data: known && !force ? { item: episodesTile(known), tracks: known } : undefined });
    window.requestAnimationFrame(() => scrollRef.current?.scrollTo?.({ top: 0 }));
    const serial = ++requestSerial.current;
    setLoading(true);
    void loadNewEpisodes(force || !known).then((episodes) => {
      if (serial !== requestSerial.current) return;
      setDetail((current) => (current?.id === "RDPN" ? { ...current, data: { item: episodesTile(episodes), tracks: episodes } } : current));
    }).finally(() => { if (serial === requestSerial.current) setLoading(false); });
  }

  const shelfId = (title: string) => `npYtmShelf-${title.replace(/[^A-Za-z0-9]+/g, "-")}`;
  const cardRow = (title: string, items: any[], round = false, progressOf?: (item: any) => { subtitle?: string; progress?: number; badge?: string }, onPlay?: (index: number) => void, wide = false) => items.length ? <section className="npYtmTvShelf" id={shelfId(title)} style={{ marginTop: u(30) }}><h2 className="npYtmShelfTitle">{title}</h2><Focusable className="npYtmTvRow" flow-children="horizontal" style={{ display: "grid", gridAutoFlow: "column", gridAutoColumns: wide ? u(360) : u(216), gap: u(20), overflowX: "auto", overflowY: "visible", width: "100%", padding: `${u(8)} 0 ${u(16)}`, scrollPaddingInline: 0 }}>{items.slice(0, 60).map((item, index) => <MediaTvCard key={`${item?.type}-${item?.id}-${index}`} item={item} round={round} wide={wide} {...(progressOf ? progressOf(item) : {})} onActivate={() => onPlay ? onPlay(index) : openDetail(item)} />)}</Focusable></section> : null;

  const current = audio.track;
  const hasCurrent = Boolean(current?.name);
  const currentCover = imageUrl(current);
  const currentAlbum = current?.album;

  // The mini player: the current song, or the last one (Resume) when nothing plays.
  const lastPlayed = hasCurrent ? null : recallLastPlayed(storage(), "youtubeMusic");
  const shownCurrent = displayTrackNames(current);
  const playerTitle = hasCurrent ? shownCurrent.title : (lastPlayed?.name || t.noPlayback);
  const playerSub = hasCurrent ? [shownCurrent.artist, currentAlbum?.name].filter(Boolean).join(" · ") : [lastPlayed?.artist, lastPlayed?.album].filter(Boolean).join(" · ");
  // Resume: the last song's length, and its saved position when one is known (episodes).
  const resumeTimes = resumeTiming(lastPlayed, lastPlayed?.isPodcast ? podcastProgress(lastPlayed.track) : null);
  const resume = () => { if (lastPlayed) void playYouTubeMusicTracks([lastPlayed.track], 0, "song"); };
  const playPause = () => { if (hasCurrent) void localAudioPlayer.command("play_pause"); else resume(); };
  const openAlbum = hasCurrent && currentAlbum?.id ? () => openDetail({ ...currentAlbum, type: "album" }) : undefined;
  const trackLength = hasCurrent ? Number(audio.length || current?.duration_ms || 0) : resumeTimes.length;
  const like = useLike(likeVideoId(hasCurrent ? current : null), !signedOut);
  const miniPlayer = () => (
    <MiniPlayer
      like={like.show ? { liked: like.liked, onToggle: like.toggle, label: q.like, labelLiked: q.unlike } : undefined}
      cover={hasCurrent ? currentCover : (lastPlayed?.image || "")}
      title={playerTitle}
      subtitle={playerSub}
      playing={hasCurrent && audio.status === "Playing"}
      position={hasCurrent ? audio.position : resumeTimes.position}
      length={trackLength}
      sampledAt={Date.now()}
      rate={audio.playbackRate}
      canPrevious={hasCurrent && audio.canPrevious}
      canNext={hasCurrent && audio.canNext}
      canPlay={hasCurrent || Boolean(lastPlayed)}
      onPrevious={() => void localAudioPlayer.command("previous")}
      onPlayPause={playPause}
      onNext={() => void localAudioPlayer.command("next")}
      onExpand={onOpenVisualizer}
      onCover={openAlbum}
      labels={{ previous: q.previous, playPause: hasCurrent ? q.playPause : q.resume, next: q.next, expand: q.expand, cover: q.openAlbum }}
    />
  );

  const statusProps = (track: any) => { const status = episodeStatus(t, track); return status ? { status: status.label, progress: status.fraction } : {}; };
  const continueItems = continueListeningEpisodes();
  const speed = speedBadge(podcastSpeed());
  const startSignIn = async () => { setSigningIn(await startYouTubeMusicSignIn()); onOpenSettings?.(); };
  const homeSections: any[] = Array.isArray(home?.sections) ? home.sections : [];
  const newReleases: any[] = home?.newReleases?.items ?? home?.newForYou?.items ?? [];
  const recentTracks = tab === "home" ? recallRecentTracks(storage(), "youtubeMusic").map((record) => record.track) : [];
  const focusShelf = (title: string) => {
    const shelf = document.getElementById(shelfId(title));
    const first = shelf?.querySelector(".npMediaTvCard") as HTMLElement | null;
    shelf?.scrollIntoView?.({ block: "start", behavior: "smooth" });
    try { first?.focus?.(); } catch { /* keep focus */ }
  };
  // Explore: only what this page can open (YouTube Music's charts and moods are not available to the plugin).
  const explore: ShelfTarget[] = [];
  if (newReleases.length) explore.push({ title: t.newReleases, items: newReleases });
  const renderHome = () => <>
    {signedOut ? <div style={{ marginBottom: u(24), maxWidth: u(760) }}><SignInNotice state={authState} expiredText={q.signInExpired} signedOutText={q.signedOut} buttonText={q.signIn} busy={signingIn} busyText={q.signingIn} onSignIn={() => void startSignIn()} /></div> : null}
    {speedDial ? speedDial(signedOut) : null}
    {visible.continueListening ? cardRow(t.keepListening, continueItems, false, (item) => { const status = episodeStatus(t, item); return { subtitle: status?.label, progress: status?.fraction, badge: Number(item?.duration_ms) > 0 ? formatTrackDuration(item.duration_ms) : undefined }; }, (index) => void playItems(continueItems, index), true) : null}
    {homeSections.map((section, index) => section?.items?.length ? <div key={`${section.title}-${index}`}>{cardRow(String(section.title || t.newForYou), section.items.slice(0, 30))}</div> : null)}
    {explore.length || visible.podcasts ? <section style={{ marginTop: u(30) }}>
      <h2 className="npYtmShelfTitle">{t.explore}</h2>
      <Focusable flow-children="horizontal" style={{ display: "grid", gridTemplateColumns: "repeat(4,minmax(0,1fr))", gap: u(20) }}>
        {explore.map((target) => <Focusable key={target.title} className="amFocus npYtmExplore" noFocusRing role="button" onActivate={() => focusShelf(target.title)} onOKActionDescription={target.title}>{target.title}</Focusable>)}
        {visible.podcasts ? <Focusable className="amFocus npYtmExplore" noFocusRing role="button" onActivate={() => { switchTab("podcasts"); window.setTimeout(() => { try { tabRefs.current.podcasts?.focus?.(); } catch { /* keep focus */ } }, 0); }} onOKActionDescription={t.podcasts}>{t.podcasts}</Focusable> : null}
      </Focusable>
    </section> : null}
    {visible.playlists ? cardRow(t.yourPlaylists, home?.playlists?.items ?? []) : null}
    {cardRow(t.newReleases, newReleases)}
    {visible.newEpisodes ? cardRow(t.newPodcastEpisodes, newEpisodes ?? [], false, undefined, (index) => void playItems(newEpisodes ?? [], index)) : null}
    <section style={{ marginTop: u(30), maxWidth: u(1100) }}>
      <h2 className="npYtmShelfTitle">{q.recentMusic}</h2>
      {recentTracks.length ? <Focusable flow-children="vertical">{recentTracks.map((track: any, index: number) => <MediaTvTrack key={`${track?.id}-${index}`} track={track} index={index} onFocus={() => prefetchTrack(track)} onActivate={() => void playItems(recentTracks, index, "song")} />)}</Focusable> : <div style={{ fontSize: u(16), color: CORE.hint }}>{q.recentMusicEmpty}</div>}
    </section>
  </>;

  // Search: in the Library tab's top row. Recent searches (kept on this PC, newest first) sit under the empty field.
  const searchFor = (text: string) => {
    const wanted = String(text ?? "").trim();
    if (wanted.length < 2) return;
    setQuery(wanted);
    setRecentSearches(rememberSearch(storage(), wanted));
    void run(() => python.youtubeMusicSearch(wanted), setSearchResults);
  };
  const clearSearch = () => { requestSerial.current += 1; setLoading(false); setSearchResults(null); setQuery(""); };
  // 1.5.0 (AI6): the account's uploads found by the search: their songs (one list, in order), albums and artists.
  const renderUploadResults = () => {
    const uploads = splitUploadResults(searchResults?.uploads?.items);
    const albums = uploads.others.filter((item: any) => itemType(item) === "album");
    const artists = uploads.others.filter((item: any) => itemType(item) === "artist");
    return <>
      {uploads.tracks.length ? <section className="npYtmUploadResults" style={{ marginTop: u(30) }}><h2 className="npYtmShelfTitle">{t.uploads}</h2><Focusable className="amHairList" flow-children="vertical">{uploads.tracks.map((track: any, index: number) => <MediaTvTrack key={`${track?.id}-${index}`} track={track} index={index} onFocus={() => prefetchTrack(track)} onActivate={() => void playItems(uploads.tracks, index, "song")} />)}</Focusable></section> : null}
      {cardRow(`${t.uploads} · ${t.albums}`, albums)}
      {cardRow(`${t.uploads} · ${t.artists}`, artists, true)}
    </>;
  };
  const renderSearchResults = () => { const tracks = searchResults?.tracks?.items ?? []; const albums = searchResults?.albums?.items ?? []; const artists = searchResults?.artists?.items ?? []; const playlists = searchResults?.playlists?.items ?? []; const podcasts = searchResults?.podcasts?.items ?? []; const episodes = searchResults?.episodes?.items ?? []; return <>{cardRow(t.artists, artists, true)}{cardRow(t.albums, albums)}{tracks.length ? <section style={{ marginTop: u(30) }}><h2 className="npYtmShelfTitle">{t.songs}</h2><Focusable flow-children="vertical">{tracks.map((track: any, index: number) => <MediaTvTrack key={`${track?.id}-${index}`} track={track} index={index} onFocus={() => prefetchTrack(track)} onActivate={() => void playItems(tracks, index, "song")} />)}</Focusable></section> : null}{cardRow(t.playlists, playlists)}{cardRow(t.podcasts, podcasts)}{renderUploadResults()}{episodes.length ? <section style={{ marginTop: u(30) }}><h2 className="npYtmShelfTitle">{t.episodes}</h2><Focusable flow-children="vertical">{episodes.map((episode: any, index: number) => <MediaTvTrack key={`${episode?.id}-${index}`} track={episode} index={index} {...statusProps(episode)} onFocus={() => prefetchTrack(episode)} onActivate={() => void playItems(episodes, index)} />)}</Focusable></section> : null}{!hasSearchResults(searchResults) && !loading ? <div style={{ marginTop: u(38), fontSize: u(19), color: CORE.hint }}>{t.noResults}</div> : null}</>; };

  const sorted = (items: any[]) => sortMode === "az" ? [...items].sort((left, right) => String(left?.name ?? "").localeCompare(String(right?.name ?? ""), undefined, { sensitivity: "base" })) : items;
  const isLiked = (item: any) => /^(VL)?LM$/.test(String(item?.id ?? item?.playlistId ?? ""));
  const filterLabel = (section: LibrarySection | typeof UPLOADS_PILL) => section === "tracks" ? t.songs : section === "podcasts" && tab === "podcasts" ? t.yourShows : String((t as any)[section]);
  const renderItems = (section: LibrarySection, items: any[]) => {
    const visibleItems = isTrackListSection(section) ? items.slice(0, libraryTrackVisibleCount) : items;
    if (isTrackListSection(section)) return <>
      {items.length ? <Focusable flow-children="horizontal" style={{ display: "flex", gap: u(12), marginBottom: u(16) }}>
        <Focusable className="amFocus amPill" noFocusRing role="button" onActivate={() => void playItems(items)}><FaPlay size="0.8em" />{t.play}</Focusable>
        <Focusable className="amFocus amPill" noFocusRing role="button" onActivate={() => void playItems(shuffledCopy(items))}><FaRandom size="0.8em" />{t.shuffle}</Focusable>
      </Focusable> : null}
      <Focusable flow-children="vertical">
        {visibleItems.map((track, index) => (
          <MediaTvTrack
            key={`${track?.id}-${index}`}
            track={track}
            index={index}
            {...statusProps(track)}
            onFocus={() => {
              prefetchTrack(track);
              if (index >= visibleItems.length - 18 && visibleItems.length < items.length) {
                setLibraryTrackVisibleCount((count) => Math.min(items.length, count + 120));
              }
            }}
            onActivate={() => void playItems(items, index)}
          />
        ))}
      </Focusable>
    </>;
    // Artists: rows (a round picture, the name); albums, playlists and shows: a six-column grid of art (1.4.1, AC5: four
    // columns made every tile about 400 px wide on the TV).
    if (section === "artists" || section === "uploaded_artists") return <Focusable className="amHairList" flow-children="vertical" style={{ maxWidth: u(1100) }}>{items.map((item, index) => <MediaRow key={`${item?.id}-${index}`} item={item} roundImage subtitle={t.artist} onActivate={() => openDetail(item)} />)}</Focusable>;
    return <Focusable flow-children="grid" style={{ display: "grid", gridTemplateColumns: "repeat(6,minmax(0,1fr))", gap: u(18), alignItems: "start" }}>
      {visibleItems.map((item, index) => <MediaTvCard key={`${item?.id}-${index}`} item={item} onActivate={() => openDetail(item)} />)}
    </Focusable>;
  };
  const sortPill = () => <Focusable className="amFocus amPill" noFocusRing role="button" aria-label={sortMode === "recent" ? t.sortRecent : t.sortAZ} onActivate={() => setSortMode((mode) => mode === "recent" ? "az" : "recent")}>{sortMode === "recent" ? t.sortRecent : t.sortAZ}<FiChevronDown size="1em" /></Focusable>;
  const renderLibrary = () => {
    // 1.5.0 (AI7): Uploads right after Artists; it opens the Songs | Albums | Artists switch under the row.
    const sections = withUploadsPill<LibrarySection>(["playlists", "tracks", "albums", "artists", "podcasts"]);
    const uploadsOpen = isUploadSection(librarySection) && !searchResults;
    let items = sorted(libraryItems(library, librarySection));
    // Pinned at the top of Playlists: Liked Music (when the library lists it) and New episodes.
    if (librarySection === "playlists") {
      // 1.6.1 (Core AV3): one New episodes tile (Mix's, with the latest episode's art), not YouTube Music's beside it.
      const pinned = newEpisodesItem && visible.newEpisodes ? [newEpisodesItem] : [];
      const rest = pinned.length ? items.filter((item) => !isNewEpisodesItem(item)) : items;
      const liked = rest.filter(isLiked);
      items = [...pinned, ...liked, ...rest.filter((item) => !isLiked(item))];
    }
    return <>
      <Focusable className="npYtmLibBar" flow-children="horizontal" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: u(10) }}>
        <Focusable className="amSubTabs" flow-children="horizontal" role="tablist">{sections.map((section) => {
          const selected = section === UPLOADS_PILL ? uploadsOpen : librarySection === section && !searchResults;
          return <Focusable key={section} className={`amFocus amPill amSubTab${selected ? " amSelected" : ""}`} noFocusRing role="tab" aria-selected={selected} onActivate={() => { clearSearch(); loadLibrary(section === UPLOADS_PILL ? uploadsPillTarget(librarySection, uploadsSection) : section); }}>{filterLabel(section)}</Focusable>;
        })}</Focusable>
        {sortPill()}
        <div ref={searchBoxRef} className="npYtmSearchBox"><TextField value={query} {...({ placeholder: t.searchYouTubeMusic, "aria-label": t.searchYouTubeMusic } as any)} style={{ width: "100%", minWidth: "100%" } as any} onChange={(value: any) => setQuery(typeof value === "string" ? value : String(value?.target?.value ?? ""))} onKeyDown={(event: any) => { if (event?.key === "Enter") searchFor(query); }} /></div>
        <Focusable className="amFocus amPill" noFocusRing role="button" aria-label={t.search} onActivate={() => searchFor(query)}><FaSearch size="0.9em" />{t.search}</Focusable>
      </Focusable>
      {!searchResults && !query.trim() && recentSearches.length ? <div style={{ marginTop: u(16) }}>
        <div className="amLabel" style={{ margin: `0 0 ${u(10)}` }}>{t.recentSearches}</div>
        <Focusable flow-children="horizontal" style={{ display: "flex", flexWrap: "wrap", gap: u(10) }}>{recentSearches.map((entry) => <Focusable key={entry} className="amFocus amPill" noFocusRing role="button" onActivate={() => searchFor(entry)}><FiClock size="0.9em" />{entry}</Focusable>)}</Focusable>
      </div> : null}
      {uploadsOpen ? <Focusable className="npUploadsSwitch" flow-children="horizontal" style={{ display: "flex", gap: u(10), marginTop: u(16) }}>
        <Focusable className="amSubTabs" flow-children="horizontal" role="tablist">{UPLOAD_SECTIONS.map((section) => <Focusable key={section} className={`amFocus amPill amSubTab${librarySection === section ? " amSelected" : ""}`} noFocusRing role="tab" aria-selected={librarySection === section} onActivate={() => loadLibrary(section)}>{String((t as any)[uploadSwitchLabelKey(section)])}</Focusable>)}</Focusable>
      </Focusable> : null}
      <div style={{ height: u(22) }} />
      {searchResults ? renderSearchResults() : <>{renderItems(librarySection, items)}{!items.length && !loading ? <div className={uploadsOpen ? "npUploadsEmpty" : undefined} style={{ fontSize: u(19), color: CORE.hint }}>{uploadsOpen ? t.uploadsEmpty : t.nothingHere}</div> : null}</>}
    </>;
  };

  // Podcasts: Continue listening (episode art, the time left, the playback speed, the crimson progress bar) and Your
  // shows (a four-column grid); saved episodes stay one pill away.
  const renderPodcasts = () => {
    const items = libraryItems(library, librarySection);
    return <>
      {continueItems.length ? <section style={{ marginBottom: u(30), maxWidth: u(1300) }}>
        <h2 className="npYtmShelfTitle">{t.continueListening}</h2>
        <Focusable className="amHairList" flow-children="vertical">{continueItems.map((episode: any, index: number) => <MediaTvTrack key={`${episode?.id}-${index}`} track={episode} index={index} badge={speed || undefined} {...statusProps(episode)} onActivate={() => void playItems(continueItems, index)} />)}</Focusable>
      </section> : null}
      <Focusable flow-children="horizontal" style={{ display: "flex", gap: u(10), marginBottom: u(18) }}>
        <Focusable className="amSubTabs" flow-children="horizontal" role="tablist">{(["podcasts", "episodes"] as LibrarySection[]).map((section) => <Focusable key={section} className={`amFocus amPill amSubTab${librarySection === section ? " amSelected" : ""}`} noFocusRing role="tab" aria-selected={librarySection === section} onActivate={() => loadLibrary(section)}>{filterLabel(section)}</Focusable>)}</Focusable>
      </Focusable>
      {renderItems(librarySection, items)}
      {!items.length && !loading ? (librarySection === "episodes"
        ? <EpisodesEmptyState title={t.episodesEmpty} hint={t.episodesEmptyHint} refreshLabel={t.refresh} onRefresh={() => { youtubeMusicLibrarySessionCache.delete("episodes"); loadLibrary("episodes"); }} />
        : <div style={{ fontSize: u(19), color: CORE.hint }}>{t.nothingHere}</div>) : null}
    </>;
  };

  const backButton = (overlay = false) => (
    <DialogButton
      className="npYtmBackButton npYtmMinimalButton amCompact"
      onClick={() => setDetail(null)}
      style={{ position: overlay ? "absolute" : "relative", top: overlay ? "20px" : undefined, left: overlay ? "28px" : undefined, zIndex: 5, width: "108px", minWidth: "108px", height: "34px", minHeight: "34px", padding: 0 }}
    >
      <span style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "6px", fontSize: "0.72em", fontWeight: 430, color: "#fff" }}><FaArrowLeft size={11} /> {t.back}</span>
    </DialogButton>
  );

  const renderDetail = () => {
    if (!detail) return null;
    if (!detail.data) return null;
    const item = detail.data.item;
    const tracks = Array.isArray(detail.data.tracks) ? detail.data.tracks : [];
    const albums = Array.isArray(detail.data.albums) ? detail.data.albums : [];
    const isArtist = detail.kind === "artist";
    const primaryArtist = Array.isArray(item?.artists) ? item.artists.find((a: any) => a?.id) : null;
    const watchId = collectionWatchId(detail.kind, detail.id, detail.data);
    if (backgroundSettingsOpen && isArtist) {
      return <ArtistBackgroundPicker
        provider="youtubeMusic"
        artistId={String(item?.id ?? detail?.id ?? "")}
        artistName={String(item?.name ?? detail?.title ?? "")}
        onBack={() => setBackgroundSettingsOpen(false)}
        onApplied={(url) => setArtistHero(url)}
      />;
    }
    return <>
      {isArtist ? <section style={{ position: "relative", width: "100%", height: u(520), overflow: "hidden", borderRadius: "10px", background: "var(--mix-bg, #090909)" }}>{(artistHero || imageUrl(item)) ? <img src={artistHero || imageUrl(item)} style={{ position: "absolute", inset: "-8%", width: "116%", height: "116%", objectFit: "cover", filter: artistHero ? "saturate(1.1) brightness(.82)" : "blur(24px) saturate(1.25) brightness(.68)", transform: "scale(1.05)" }} /> : null}<div style={{ position: "absolute", inset: 0, background: "linear-gradient(90deg,rgba(0,0,0,.66),rgba(0,0,0,.04) 62%),linear-gradient(180deg,transparent,rgba(0,0,0,.72) 80%,#000)" }} />{backButton(true)}<div style={{ position: "absolute", left: "46px", right: "46px", bottom: "46px", zIndex: 2 }}><h1 style={{ margin: 0, fontSize: "clamp(58px,7vw,102px)", lineHeight: 1, letterSpacing: "-.052em", fontWeight: 610 }}>{String(item?.name ?? detail.title)}</h1>{tracks.length ? <DialogButton className="amCompact" style={{ width: "156px", minWidth: "156px", height: "48px", marginTop: "22px" }} onClick={() => void playItems(tracks, 0, "list", watchId)}><span style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "8px" }}><FaPlay />{t.play}</span></DialogButton> : null}</div></section> : <>{backButton()}<div style={{ display: "grid", gridTemplateColumns: "250px minmax(0,1fr)", alignItems: "end", gap: "32px", marginTop: "20px", minHeight: "250px" }}><div style={{ position: "relative", width: "250px", height: "250px", borderRadius: "10px", overflow: "hidden", background: "var(--mix-surface, rgba(255,255,255,.08))" }}><CoverImage urls={imageCandidates(item)} glyph={<FaMusic size={68} />} /></div><div style={{ minWidth: 0, paddingBottom: "8px" }}><div style={{ textTransform: "uppercase", letterSpacing: ".13em", fontSize: "12px", fontWeight: 650, color: CORE.hint }}>{String(item?.isPodcast ? t.podcast : (t as any)[detail.kind])}</div><h1 style={{ margin: "10px 0 0", fontSize: "56px", lineHeight: 1.02, letterSpacing: "-.052em", fontWeight: 610 }}>{String(item?.name ?? detail.title)}</h1><div style={{ marginTop: "15px", fontSize: "17px", color: CORE.hint }}>{artistText(item)}</div><Focusable flow-children="horizontal" style={{ display: "flex", alignItems: "center", gap: "10px", marginTop: "22px" }}>{tracks.length ? <DialogButton className="amCompact" style={{ width: "156px", minWidth: "156px", height: "48px" }} onClick={() => void playItems(tracks, 0, "list", watchId)}><span style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", fontWeight: 560 }}><FaPlay /> {t.play}</span></DialogButton> : null}{detail.kind === "album" && primaryArtist ? <DialogButton className="amCompact" style={{ width: "156px", minWidth: "156px", height: "48px" }} onClick={() => openDetail({ id: primaryArtist.id, name: primaryArtist.name, type: "artist" })}><span style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", fontWeight: 520 }}><FaUser /> {t.artist}</span></DialogButton> : null}</Focusable></div></div></>}
      <section style={{ marginTop: "30px" }}><h2 className="npYtmShelfTitle">{isArtist ? t.popularTracks : item?.isPodcast ? t.episodes : t.tracks}</h2><Focusable flow-children="vertical">{tracks.slice(0, detailTrackVisibleCount).map((track: any, index: number) => <MediaTvTrack key={`${track?.id}-${index}`} track={track} index={index} showArtwork={detail.kind !== "album"} {...statusProps(track)} onFocus={() => { prefetchTrack(track); const shown = Math.min(tracks.length, detailTrackVisibleCount); if (index >= shown - 18 && shown < tracks.length) setDetailTrackVisibleCount((count) => Math.min(tracks.length, count + 120)); }} onActivate={() => void playItems(tracks, index, "list", watchId)} />)}</Focusable>{!tracks.length && !loading ? (detail.id === "RDPN" ? <EpisodesEmptyState title={t.newEpisodesEmpty} hint={t.newEpisodesEmptyHint} refreshLabel={t.refresh} onRefresh={() => openNewEpisodes(true)} /> : <div style={{ fontSize: "19px", color: CORE.hint }}>{t.noTracks}</div>) : null}{unavailableNote(t, detail.data) ? <div className="npYtmUnavailableNote" style={{ marginTop: "14px", fontSize: "16px", color: CORE.hint }}>{unavailableNote(t, detail.data)}</div> : null}</section>
      {cardRow(t.albumsAndSingles, albums)}
      {isArtist ? <DialogButton className="npYtmMinimalButton amCompact" style={{ width: 250, minWidth: 250, height: 48, marginTop: 26 }} onClick={() => setBackgroundSettingsOpen(true)}><span style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, fontSize: ".82em", fontWeight: 430 }}><FaCog /> {coreT.artistBackgroundSettings}</span></DialogButton> : null}
    </>;
  };

  const handleRootButtonDown = useCallback((event: any) => {
    const button = event?.detail?.button;
    if (button !== GamepadButton.BUMPER_LEFT && button !== GamepadButton.BUMPER_RIGHT) return;
    const tabs = PAGE_TABS;
    const currentIndex = backgroundSettingsOpen ? -1 : Math.max(0, tabs.indexOf(tab));
    const delta = button === GamepadButton.BUMPER_RIGHT ? 1 : -1;
    const next = tabs[(currentIndex + delta + tabs.length) % tabs.length];
    event?.preventDefault?.();
    event?.stopPropagation?.();
    setBackgroundSettingsOpen(false);
    switchTab(next);
    window.setTimeout(() => { try { tabRefs.current[next]?.focus?.(); } catch { /* keep focus */ } }, 0);
  }, [tab, backgroundSettingsOpen, onOpenSettings, renderSettings, home, library, librarySection]);
  const handleRootCancel = () => {
    if (backgroundSettingsOpen) { setBackgroundSettingsOpen(false); return true; }
    if (detail) { setDetail(null); return true; }
    if (tab === "library" && searchResults) { clearSearch(); return true; }
    onExit();
    return true;
  };
  const backgroundImage = detail?.kind === "artist" ? (artistHero || imageUrl(detail?.data?.item)) : (imageUrl(detail?.data?.item) || currentCover);
  const pageTabs: TextTab[] = [
    { key: "home", label: t.home },
    { key: "library", label: t.library },
    { key: "podcasts", label: t.podcasts },
    { key: "settings", label: t.settings },
  ];
  return <Focusable className={`npYtmTvRoot npFullscreenRoot awesome-mix-core-page${detail ? "" : " npYtmTvHome"}${coreClass}`} flow-children="vertical" onButtonDown={handleRootButtonDown} onCancel={handleRootCancel} onCancelButton={handleRootCancel} onCancelActionDescription={q.back} onOptionsButton={(event: any) => { event?.preventDefault?.(); playPause(); }} onOptionsActionDescription={q.playPause} onSecondaryButton={(event: any) => { event?.preventDefault?.(); onOpenVisualizer(); }} onSecondaryActionDescription={t.nowPlaying} style={{ position: "fixed", inset: 0, width: "100vw", height: "100vh", zIndex: 10, background: "var(--mix-bg, #070707)", color: "#fff", overflow: "hidden", outline: "none", ...coreVars, ["--amu" as any]: "calc(100vw / 1920)" }}>
    <style>{CORE_ROOT_CSS}</style>
    <style>{CORE_PARTS_CSS}</style>
    <style>{FULL_VIEW_CSS}</style>
    <style>{TRACK_ROW_CSS}</style>
    {/* Core's starfield at devicePixelRatio when Core's own is not behind the page (mixStars.tsx hides it on a host). */}
    {coreClass ? <MixStars /> : null}
    {/* Core Starfield: Core lists .awesome-mix-core-page as a host and marks it data-core-ui-host="1"; its canvas sits behind the content, so the page goes clear. */}
    <style>{`.awesome-mix-core-page[data-core-ui-host="1"]{background:transparent!important}`}</style>
    <style>{`.npYtmTvRoot,.npYtmTvRoot *{box-sizing:border-box}.npYtmTvRoot button:focus,.npYtmTvRoot button.gpfocus{transform:none!important;z-index:12}.npYtmTvScroll{z-index:10!important;position:absolute!important;overflow-y:auto!important;overflow-x:hidden!important;overscroll-behavior:contain}.npYtmTvScroll::-webkit-scrollbar{width:7px}.npYtmTvScroll::-webkit-scrollbar-thumb{background:var(--mix-line, rgba(255,255,255,.16));border-radius:999px}.npYtmTvRow::-webkit-scrollbar{display:none}.npYtmTvRoot .npMediaTvCard:focus,.npYtmTvRoot .npMediaTvCard.gpfocus,.npYtmTvRoot .npMediaTvTrack:focus,.npYtmTvRoot .npMediaTvTrack.gpfocus{transform:none!important}.npYtmMinimalButton,.npYtmMinimalButton *{color:#fff!important}.npYtmSpin{animation:npYtmSpin 1s linear infinite}@keyframes npYtmSpin{to{transform:rotate(360deg)}}`}</style>
    {/* Outside the Core theme only (npCoreNoGlow: Core has no glow backgrounds): the blurred cover behind the page. */}
    {backgroundImage ? <div className="npCoreNoGlow npYtmBackdrop" aria-hidden="true" style={{ position: "absolute", inset: "-34% -22% -30% -10%", background: `url(${backgroundImage}) center/cover no-repeat`, filter: "blur(138px) saturate(1.58)", opacity: .52, transform: "scale(1.34)", pointerEvents: "none", zIndex: 0 }} /> : null}<div className="npCoreNoGlow npYtmBackdrop" aria-hidden="true" style={{ position: "absolute", inset: 0, zIndex: 0, background: detail?.kind === "artist" ? "#000" : "linear-gradient(90deg,rgba(7,7,7,.66),rgba(7,7,7,.26) 46%,rgba(7,7,7,.2)),linear-gradient(180deg,rgba(7,7,7,.03),rgba(7,7,7,.5) 76%,#070707)", pointerEvents: "none" }} />
    <Focusable className="npYtmPage" flow-children="vertical" style={{ position: "absolute", inset: 0, zIndex: 10 }}>
      {!detail ? <Focusable className="npYtmTop" flow-children="horizontal" onButtonDown={(event: any) => { if (event?.detail?.button === GamepadButton.DIR_UP) { event?.preventDefault?.(); event?.stopPropagation?.(); } }}>
        <div className="npYtmBrand"><CassetteIcon size={u(22)} /><span>{PLUGIN_DISPLAY_NAME}</span></div>
        <TextTabs tabs={pageTabs} current={tab} onSelect={(key) => switchTab(key as BrowserTab)} tabRef={(key, element) => { tabRefs.current[key as BrowserTab] = element; }} noFocusSelect={renderSettings ? [] : ["settings"]} />
        {loading ? <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: u(8), fontSize: uMin(15, 13), color: CORE.hint }}><FaSyncAlt className="npYtmSpin" />{t.loadingYouTubeMusic}</span> : null}
        {/* Core 3.4.24 (Vonn's TV review): Now Playing one press away, not only from the mini player at the bottom of a long page; X opens it anywhere (footer legend). */}
        <Focusable className="amFocus amPill npYtmNowPlayingButton" noFocusRing role="button" onActivate={onOpenVisualizer} onOKActionDescription={t.nowPlaying} style={{ marginLeft: loading ? u(18) : "auto" }}><FiPlay />{t.nowPlaying}</Focusable>
      </Focusable> : null}
      <main ref={scrollRef} className="npYtmTvScroll" style={{ left: 0, right: 0, top: 0, bottom: u(108), padding: detail ? `${u(56)} ${u(96)} ${u(80)}` : `${u(150)} ${u(96)} ${u(80)}`, scrollPaddingTop: detail ? u(40) : u(150), scrollPaddingBottom: u(60) }}>
        <div style={{ position: "relative", zIndex: 1, width: "100%" }}>{detail ? renderDetail() : tab === "home" ? renderHome() : tab === "library" ? renderLibrary() : tab === "podcasts" ? renderPodcasts() : (renderSettings ? renderSettings() : null)}</div>
      </main>
      {miniPlayer()}
    </Focusable>
  </Focusable>;
}
