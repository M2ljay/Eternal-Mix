import { definePlugin, routerHook, toaster } from "@decky/api";
import { kitFocusRule } from "./eternalKit";
import { DUCK_STORAGE_KEY, installGameDucking, type Volumes } from "./gameDucking";
import { DialogButton, Focusable, GamepadButton, Navigation, PanelSection, PanelSectionRow, Router } from "@decky/ui";
import { Component, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { IconType } from "react-icons";
import { FaArrowLeft, FaCheck, FaFileAlt, FaMusic, FaSyncAlt } from "react-icons/fa";
import { FiBookOpen, FiGrid, FiList, FiRadio, FiRotateCcw, FiRotateCw, FiSearch, FiSettings } from "react-icons/fi";
import { SiApplemusic, SiYoutubemusic } from "react-icons/si";
import * as python from "./python";
import type { PlayerSnapshot, Snapshot, SourceBehaviorSettings } from "./python";
import { FanartSettingsPanel, LocalMusicBigPicture, LocalMusicBrowser, LocalMusicSettingsPanel } from "./localMusic";
import { UpdateSettingsPanel } from "./updatePanel";
import { InstallCheckGate } from "./installCheck";
import { SurroundUpmixControls } from "./surroundControls";
import { isPodcastEpisode, localAudioPlayer, podcastProgress, useLocalAudioState } from "./localAudio";
import { playYouTubeMusicTracks, YouTubeMusicBigPicture, YouTubeMusicQamView, YouTubeMusicSettingsPanel, type QamView } from "./youtubeMusic";
import { likeVideoId, useLike } from "./likeState";
import { SoundtrackTag, startGameSoundtrack } from "./gameSoundtrackPanel";
import { SpeedDialGrid, reportSpeedDialOnce, startSpeedDialFreshness } from "./speedDialPanel";
import { offerEnabled as soundtrackOfferEnabled, setOfferEnabled as setSoundtrackOfferEnabled } from "./gameSoundtrack";
import { formatTranslation, getTranslations, localizeRuntimeMessage } from "./i18n";
import type { CoreTranslation } from "./i18n";
import { getSavedSourceVolume, saveSourceVolume, SOURCE_VOLUME_CHANGED_EVENT } from "./sourceVolume";
import { ReactiveParticlesLayer, PARTICLE_RESOLUTION_KEY, PARTICLE_RESOLUTION_EVENT, particlePixelRatio } from "./reactiveParticles";
import { readVisualizerLevels } from "./visualizerAudio";
import { retainVisualizerControl } from "./visualizerControl";
import { createIdleTimer, DRAWER_EASE, DRAWER_MOTION_MS, drawerAction, drawerBottomPadding, drawerFocusRow, drawerRows, drawerShift, fullscreenLegend, IDLE_MS, listeningDrop, SELECT_PAD, STAGE, stageCenter, steppedEffect, VOLUME_READOUT_MS, type IdleTimer } from "./stageModel";
import { LYRICS_CSS, LyricsPanel, lyricsVideoId } from "./lyricsPanel";
import { SmoothProgressFill } from "./smoothProgress";
import { getMixTheme, setMixTheme, THEME_ACCENT, useCoreRoot, useMixTheme, useQamThemeMatch, type MixTheme } from "./themeMatch";
import { MixStars } from "./mixStars";
import { MIX_BOOST, shortFocusRules } from "./mixFocus";
import { CORE, CORE_ROOT_CSS, CORE_SERVICE_ACCENT } from "./corePalette";
import { CassetteIcon, ControlRow, CORE_PARTS_CSS, CoreLabel, CoreRow, ExpandGlyph, NowPlayingHero, PeerSectionTitle, PeerTabs, SignInNotice, SlimVolume, ThinProgress, u, useBoardUnit, type PeerTab } from "./coreParts";
import { requestPageTab } from "./pageRequest";
import { displayTrackNames, formatClock, needsSignIn, QAM_EXPAND_STYLE, QAM_HEADER_STYLE, QAM_TITLE_ICON_STYLE, QAM_TITLE_NAME_STYLE, QAM_TITLE_SOURCE_STYLE, QAM_TITLE_STYLE, qamTitleParts, recallLastPlayed, rememberLastPlayed, rememberRecentTrack, resumeTiming, upNext, ytmVisibility } from "./qamModel";
import { startYouTubeMusicSignIn, useYtmAuthState } from "./ytmAuth";
import { PLUGIN_CREDITS, PLUGIN_DISPLAY_NAME, PLUGIN_VOLUME } from "./version";
import { steppedVolume } from "./volumeStep";
import { scopedSelectorList, steamClassSelectors } from "./steamClasses";


const emptySnapshot: Snapshot = {
  selectedPlayer: "",
  currentPlayer: "",
  selected: null,
  players: [],
};

function playerSnapshotNeedsRender(
  previous: PlayerSnapshot | null,
  next: PlayerSnapshot | null,
  previousSampleAt: number,
  nextSampleAt: number,
) {
  if (!previous || !next) return previous !== next;
  const stableFields: (keyof PlayerSnapshot)[] = [
    "id", "name", "title", "artist", "album", "status", "length",
    "canNext", "canPrevious", "canPlay", "canPause", "canTogglePlayPause",
    "canShuffle", "canRepeat", "shuffleActive", "repeatMode", "artworkUrl",
  ];
  if (stableFields.some((key) => previous[key] !== next[key])) return true;

  const elapsed = previous.status === "Playing" ? Math.max(0, nextSampleAt - previousSampleAt) : 0;
  const projected = Math.min(Number(previous.length || Number.MAX_SAFE_INTEGER), Number(previous.position || 0) + elapsed);
  const tolerance = previous.status === "Playing" ? 1600 : 300;
  return Math.abs(Number(next.position || 0) - projected) > tolerance;
}

function snapshotNeedsRender(previous: Snapshot, next: Snapshot, previousSampleAt: number, nextSampleAt: number) {
  if (previous.selectedPlayer !== next.selectedPlayer || previous.currentPlayer !== next.currentPlayer) return true;
  const previousPlayer = previous.selected ?? previous.players?.[0] ?? null;
  const nextPlayer = next.selected ?? next.players?.[0] ?? null;
  return playerSnapshotNeedsRender(previousPlayer, nextPlayer, previousSampleAt, nextSampleAt);
}

const BUTTON_HEIGHT = 28;
const APP_SETTINGS_KEY = "nowPlaying.enabledApps";
const APP_SETTINGS_CHANGED_EVENT = "nowPlaying:source-changed";
const FULLSCREEN_EFFECT_SETTINGS_KEY = "nowPlaying.fullscreenEffect";
const FULLSCREEN_ROUTE = "/awesome-mix/fullscreen";
const LOCAL_MUSIC_BIG_PICTURE_ROUTE = "/awesome-mix/local-music-big-picture";
const YOUTUBE_MUSIC_BIG_PICTURE_ROUTE = "/awesome-mix/youtube-music-big-picture";
const FULLSCREEN_SETTINGS_ROUTE = "/awesome-mix/settings-fullscreen";
const FULLSCREEN_CHROME_STYLE_ID = "np-fullscreen-chrome-style";
const PLAYBACK_ACTIVITY_EVENT = "playhub:now-playing-activity";
const PLAYBACK_ACTIVITY_GLOBAL = "__playhubNowPlayingActivity";
let playbackActivitySequence = 0;

function publishPlaybackActivity(
  active: boolean,
  status: string,
  source: string,
  player: string,
  trackId: string,
) {
  const detail = {
    active: active && status.toLowerCase() === "playing",
    status,
    source,
    player,
    trackId,
    updatedAt: Date.now(),
    sequence: ++playbackActivitySequence,
  };
  (window as any)[PLAYBACK_ACTIVITY_GLOBAL] = detail;
  window.dispatchEvent(new CustomEvent(PLAYBACK_ACTIVITY_EVENT, { detail }));
}

const centeredColumnStyle: CSSProperties = {
  width: "100%",
  minWidth: "100%",
  maxWidth: "100%",
  display: "flex",
  flexDirection: "column",
  alignItems: "stretch",
  overflow: "visible",
};



const wideButtonStyle: CSSProperties = {
  width: "100%",
  minWidth: "100%",
  maxWidth: "100%",
  height: `${BUTTON_HEIGHT}px`,
  minHeight: `${BUTTON_HEIGHT}px`,
  padding: 0,
  lineHeight: 1,
};


const buttonContentStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "8px",
  fontSize: "0.86em",
  lineHeight: 1,
};

const settingsButtonContentStyle: CSSProperties = {
  ...buttonContentStyle,
  width: "100%",
  justifyContent: "flex-start",
  padding: "0 10px",
  boxSizing: "border-box",
};

const settingsCheckStyle: CSSProperties = {
  marginLeft: "auto",
  width: "16px",
  display: "inline-flex",
  justifyContent: "center",
};

const settingsGroupLabelStyle: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "0 4px",
  fontSize: "0.72em",
  fontWeight: 700,
  lineHeight: 1.2,
  opacity: 0.64,
};

const legendChipStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minWidth: "20px",
  padding: "1px 6px",
  borderRadius: "5px",
  background: "var(--mix-surface-2, rgba(255,255,255,0.12))",
  border: "1px solid var(--mix-line, rgba(255,255,255,0.18))",
  fontFamily: "monospace",
  fontSize: "0.9em",
  fontWeight: 700,
};







function resolveTranslations(): CoreTranslation {
  return getTranslations("core");
}

function useTranslations(): CoreTranslation {
  return useMemo(resolveTranslations, []);
}

function formatOpenAppLabel(template: string, app: string) {
  return formatTranslation(template, { app });
}

function appDisplayLabel(app: MusicAppButton, t: CoreTranslation) {
  if (app.key === "localMusic") return t.localMusicLabel;
  return app.label;
}

function appProgramLabel(app: MusicAppButton) {
  return app.label;
}

function sourceVolumeStorageKey(key: MusicAppKey | string) {
  return String(key || "");
}

function formatEffectLabel(t: CoreTranslation, effect: FullscreenEffectKey) {
  switch (effect) {
    case "starfield":
      return t.effectStarfield;
    case "glow":
      return t.effectGlow;
    case "ocean":
      return t.effectOcean;
    case "energySaver":
      return t.effectEnergySaver;
    case "coverBlur":
      return t.effectCoverBlur;
    case "flower":
      return t.effectFlower;
    case "circle":
      return t.effectCircle;
    case "particleField":
      return t.effectParticleField;
    case "particleTunnel":
      return t.effectParticleTunnel;
    case "particleSphere":
      return t.effectParticleSphere;
    case "particleWave":
      return t.effectParticleWave;
    case "particleRing":
      return t.effectParticleRing;
    case "particleKnot":
      return t.effectParticleKnot;
    case "particleCone":
      return t.effectParticleCone;
  }
}

type MusicAppButton = {
  key: MusicAppKey;
  label: string;
  Icon: IconType;
  open: () => Promise<string>;
};

type MusicAppKey =
  | "youtubeMusic"
  | "appleMusic"
  | "localMusic";

const musicApps: MusicAppButton[] = [
  { key: "localMusic", label: "Your Music", Icon: FaMusic, open: python.openLocalMusic },
  { key: "youtubeMusic", label: "YouTube Music", Icon: SiYoutubemusic, open: python.openYouTubeMusic },
  { key: "appleMusic", label: "Apple Music", Icon: SiApplemusic, open: python.openAppleMusic },
];

const SERVICE_ACCENTS: Record<string, string> = {
  youtubeMusic: "#FF0033",
  appleMusic: "#FA243C",
  // Your Music has no brand colour: it takes Core's accent.
  localMusic: CORE_SERVICE_ACCENT,
};
function accentForKey(key?: string): string {
  if (getMixTheme() === "core") return CORE_SERVICE_ACCENT;
  return (key && SERVICE_ACCENTS[key]) || CORE_SERVICE_ACCENT;
}
const defaultEnabledAppKeys: MusicAppKey[] = ["localMusic"];
const defaultSourceBehaviorSettings: SourceBehaviorSettings = { autoLaunch: true, closeOnSwitch: true };
type CoverSource = python.CoverSource;

type FullscreenEffectKey =
  | "starfield"
  | "glow"
  | "ocean"
  | "energySaver"
  | "coverBlur"
  | "flower"
  | "circle"
  | "particleField"
  | "particleTunnel"
  | "particleSphere"
  | "particleWave"
  | "particleRing"
  | "particleKnot"
  | "particleCone";

const fullscreenEffects: { key: FullscreenEffectKey }[] = [
  { key: "starfield" },
  { key: "particleField" },
  { key: "particleTunnel" },
  { key: "particleSphere" },
  { key: "particleWave" },
  { key: "particleRing" },
  { key: "particleKnot" },
  { key: "particleCone" },
  { key: "flower" },
  { key: "circle" },
  { key: "coverBlur" },
  { key: "glow" },
  { key: "ocean" },
  { key: "energySaver" },
];

// Option B: Core's starfield is the default backdrop (no ambient glow wash); Glow, Particles and the others stay
// as choices in Settings. A saved choice is kept. (Core 3.4.27 AV4: L1 / R1 change the volume now, not the effect.)
const defaultFullscreenEffect: FullscreenEffectKey = "starfield";

// Core 3.4.27 (AV4, supersedes AT2): the Layout button and Y's layout cycle are gone; the page keeps its standard layout
// and Y shows or hides the lyrics. Lyrics are hidden until the user shows them; the choice is kept on this PC (the
// upstream `nowPlaying` storage prefix, like the page's other preferences).
const FS_LYRICS_SHOWN_KEY = "nowPlaying.fsLyricsShown";

function loadLyricsShown(): boolean {
  try { return window.localStorage.getItem(FS_LYRICS_SHOWN_KEY) === "1"; } catch { return false; }
}

function saveLyricsShown(shown: boolean) {
  try { window.localStorage.setItem(FS_LYRICS_SHOWN_KEY, shown ? "1" : "0"); } catch { /* storage unavailable */ }
}

function normalizeEnabledAppKeys(keys: unknown): MusicAppKey[] {
  const knownKeys = new Set(musicApps.map((app) => app.key));
  const arr = (Array.isArray(keys) ? keys : [keys]) as unknown[];
  const found = arr.find((key): key is MusicAppKey => typeof key === "string" && knownKeys.has(key as MusicAppKey));
  return [found ?? defaultEnabledAppKeys[0]];
}

function loadEnabledAppKeys(): MusicAppKey[] {
  if (typeof window === "undefined") return defaultEnabledAppKeys;

  try {
    const stored = window.localStorage.getItem(APP_SETTINGS_KEY);
    if (!stored) return defaultEnabledAppKeys;
    return normalizeEnabledAppKeys(JSON.parse(stored));
  } catch {
    return defaultEnabledAppKeys;
  }
}

function saveEnabledAppKeys(keys: MusicAppKey[]) {
  if (typeof window === "undefined") return;

  const normalized = normalizeEnabledAppKeys(keys);
  try {
    window.localStorage.setItem(APP_SETTINGS_KEY, JSON.stringify(normalized));
  } catch {
    // Local storage can be unavailable in some embedded contexts; the session state still works.
  }

  window.dispatchEvent(new CustomEvent(APP_SETTINGS_CHANGED_EVENT, { detail: normalized }));
}

function normalizeFullscreenEffect(effect: unknown): FullscreenEffectKey {
  return fullscreenEffects.some((option) => option.key === effect)
    ? (effect as FullscreenEffectKey)
    : defaultFullscreenEffect;
}

function loadFullscreenEffect(): FullscreenEffectKey {
  if (typeof window === "undefined") return defaultFullscreenEffect;

  try {
    return normalizeFullscreenEffect(window.localStorage.getItem(FULLSCREEN_EFFECT_SETTINGS_KEY));
  } catch {
    return defaultFullscreenEffect;
  }
}

function saveFullscreenEffect(effect: FullscreenEffectKey) {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(FULLSCREEN_EFFECT_SETTINGS_KEY, effect);
  } catch {
    // Local storage can be unavailable in some embedded contexts; the session state still works.
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function QamGlowLayer(props: { artUrl?: string; playing?: boolean; bottomFadeTop: number }) {
  const { artUrl, playing, bottomFadeTop } = props;
  if (!artUrl || !artUrl.trim()) return null;

  return (
    <div className="npQamGlowLayer" aria-hidden="true">
      <div className="npQamGlowAnchor">
        <div className="npQamCoverHalo" style={{ opacity: playing ? 0.5 : 0 }}>
          <img src={artUrl} alt="" />
        </div>
      </div>
      <div className="npQamGlowVeil npQamGlowVeilTop" />
      <div
        className="npQamGlowVeil npQamGlowVeilBottom"
        style={{ top: `${Math.max(0, bottomFadeTop)}px` }}
      />
    </div>
  );
}

// The in-plugin player (Your Music, YouTube Music) can seek; other sources keep
// the read-only bar. Falls back to it when the local player has no track.
let fullscreenChromeObservers: MutationObserver[] = [];
let fullscreenChromeFrame = 0;
let fullscreenSuppressionLeaseCount = 0;
let fullscreenSuppressionReleaseTimer = 0;
const fullscreenChromeRefreshTimers = new Set<number>();
const fullscreenTransitionLeaseTimers = new Set<number>();
const fullscreenBackRestoreTimers = new Set<number>();
const fullscreenTouchedDocuments = new Set<Document>();
const fullscreenSavedStyles = new Map<HTMLElement, { values: [string, string, string][]; marker: string | null }>();
let fullscreenUiDisposed = false;

// Steam chrome hidden while a fullscreen view is open, by class-map key.
const STEAM_CHROME_CLASS_NAMES = [
  "BasicFooter", "FooterLegend", "QuickAccessFooter", "GamepadFooter",
  "GamepadHeader", "HeaderStatus", "StatusIcons", "TopBar",
] as const;
const STEAM_KEYBOARD_CLASS_NAMES = ["VirtualKeyboard", "VirtualKeyboardContainer", "StandaloneKeyboard"] as const;

// Core 3.4.25 (Core rule from AD1: no has-selector in any injected stylesheet): the plugin's own html.npFullscreenActive marker
// (activateFullscreenChromeSuppression sets it while a full-screen view is open) scopes the hidden chrome.
function fullscreenChromeCssSelectors(): string {
  return scopedSelectorList(["html.npFullscreenActive"], steamClassSelectors(STEAM_CHROME_CLASS_NAMES));
}

// Verified against the supplied Steam UI chunk (18 September 2026). Native
// CSS-module builds do not contain the readable BasicFooter/Keyboard names.
// The hashes are Decky 3.3.1's Steam; class maps cover Decky 4.0's renamed classes.
let steamKeyboardSelectorCache = "";
function steamKeyboardSelector(): string {
  if (!steamKeyboardSelectorCache) steamKeyboardSelectorCache = [
    "._33MO29eFMotoHmrmT1-6sw", ".Oel3OSshpNqQ5hIOrC1Z5",
    "._45rH7-kY4P2uVEb3TxZhm", "._19zHK8nTq8UXEJGUbHczuE",
    "._1fMXTJK26Av1xwzGL5RI86",
    ...steamClassSelectors(STEAM_KEYBOARD_CLASS_NAMES),
    '[class*="virtualkeyboard"]',
  ].join(",");
  return steamKeyboardSelectorCache;
}

function steamWindowStore(): any {
  try { return (Router as any)?.WindowStore; } catch { return undefined; }
}

function steamWindows(store = steamWindowStore()): any[] {
  try {
    const windows = store?.SteamUIWindows;
    if (Array.isArray(windows)) return windows;
    if (typeof windows?.values === "function") return Array.from(windows.values());
  } catch { /* Steam may be recreating its windows. */ }
  return [];
}

function steamNavigationWindow(): any {
  const store = steamWindowStore();
  try {
    if (store?.GamepadUIMainWindowInstance) return store.GamepadUIMainWindowInstance;
  } catch { /* A disposed Steam window must not block the public fallback. */ }
  return steamWindows(store).find((candidate) => {
    try { return candidate?.IsMainGamepadUIWindow?.() || candidate?.IsGamepadUIOverlayWindow?.(); }
    catch { return false; }
  });
}

function performSteamNavigation(route?: string): boolean {
  const method = route === undefined ? "NavigateBack" : "Navigate";
  const args = route === undefined ? [] : [route];
  const mainWindow = steamNavigationWindow();
  try {
    if (typeof mainWindow?.[method] === "function") {
      mainWindow[method](...args);
      return true;
    }
  } catch (error) { console.warn("[Now Playing] Steam window navigation unavailable", error); }
  try {
    const navigation = Navigation as any;
    if (typeof navigation?.[method] === "function") {
      navigation[method](...args);
      return true;
    }
  } catch (error) { console.warn("[Now Playing] Steam navigation fallback unavailable", error); }
  forceRestoreFullscreenChrome();
  return false;
}

let fullscreenChromeSelectorsCache: string[] = [];
function fullscreenChromeSelectors(): string[] {
  if (!fullscreenChromeSelectorsCache.length) fullscreenChromeSelectorsCache = [
    "#header",
    "._1E_SL1bTibeQ3PQRBZoS_-", // Steam header
    "._3T1iFy2maYycwqgFuzERyf", // BasicFooter
    "._2JJDHoMl4ArT89aNzlYM3N", // FooterLegend
    ".VdbQ_picJ9tv7JtnXP8eZ",   // QuickAccessFooter
    ...steamClassSelectors(STEAM_CHROME_CLASS_NAMES),
    '[data-np-fullscreen-chrome="true"]',
  ];
  return fullscreenChromeSelectorsCache;
}

function fullscreenSuppressionDocuments(): Document[] {
  if (typeof document === "undefined") return [];

  const docs: Document[] = [];
  const addDocument = (candidate: unknown) => {
    try {
      const next = candidate as Document | null | undefined;
      if (next?.documentElement && !docs.includes(next)) docs.push(next);
    } catch {
      // Ignore inaccessible Steam windows.
    }
  };
  const addWindowDocument = (candidate: any) => {
    if (!candidate) return;
    try { addDocument(candidate.document); } catch {}
    try { addDocument(candidate.window?.document); } catch {}
    try { addDocument(candidate.m_Window?.document); } catch {}
    try { addDocument(candidate.m_popup?.document); } catch {}
    try { addDocument(candidate.BrowserWindow?.document); } catch {}
    try { addDocument(candidate.GetWindow?.()?.document); } catch {}
  };

  addDocument(document);
  try { addDocument(window.top?.document); } catch {}
  try { addDocument(window.parent?.document); } catch {}
  try { addDocument(window.opener?.document); } catch {}

  const store = steamWindowStore();
  try { addWindowDocument(store?.GamepadUIMainWindowInstance); } catch {}
  steamWindows(store).forEach(addWindowDocument);

  return docs;
}

function ensureFullscreenChromeStyle(targetDocument: Document = document) {
  if (!targetDocument.head) return;
  let style = targetDocument.getElementById(FULLSCREEN_CHROME_STYLE_ID) as HTMLStyleElement | null;
  // Only nodes positively identified as Steam chrome are hidden. Matching every
  // wide element at the top/bottom also hid keyboards and third-party overlays.
  const css = `html.npFullscreenActive [data-np-fullscreen-chrome="true"],
body.npFullscreenActive [data-np-fullscreen-chrome="true"] {
  display: none !important; opacity: 0 !important; visibility: hidden !important;
  pointer-events: none !important; transition: none !important; animation: none !important;
}`;
  if (!style) {
    style = targetDocument.createElement("style");
    style.id = FULLSCREEN_CHROME_STYLE_ID;
    targetDocument.head.appendChild(style);
  }
  if (style.textContent !== css) style.textContent = css;
}

function isSteamVirtualKeyboardElement(element: HTMLElement | null): boolean {
  if (element?.closest(steamKeyboardSelector()) || element?.querySelector(steamKeyboardSelector())) return true;
  let current = element;
  for (let depth = 0; current && depth < 10; depth += 1, current = current.parentElement) {
    const className = typeof current.className === "string" ? current.className : "";
    const identity = `${current.id || ""} ${className} ${current.getAttribute("data-featuretarget") || ""} ${current.getAttribute("aria-label") || ""}`.toLowerCase();
    if (
      identity.includes("virtualkeyboard")
      || identity.includes("virtual-keyboard")
      || identity.includes("onscreenkeyboard")
      || identity.includes("on-screen keyboard")
      || identity.includes("keyboardmodal")
      || identity.includes("keyboard_modal")
    ) return true;
  }
  return false;
}

function restoreFullscreenElement(element: HTMLElement) {
  const saved = fullscreenSavedStyles.get(element);
  if (saved) {
    saved.values.forEach(([property, value, priority]) => {
      if (value) element.style.setProperty(property, value, priority);
      else element.style.removeProperty(property);
    });
    if (saved.marker === null) element.removeAttribute("data-np-fullscreen-chrome");
    else element.setAttribute("data-np-fullscreen-chrome", saved.marker);
    fullscreenSavedStyles.delete(element);
  }
}

function hideElementImmediately(element: HTMLElement) {
  if (!fullscreenSavedStyles.has(element)) {
    const properties = ["display", "opacity", "visibility", "pointer-events", "transition", "animation"];
    fullscreenSavedStyles.set(element, {
      values: properties.map((property) => [property, element.style.getPropertyValue(property), element.style.getPropertyPriority(property)]),
      marker: element.getAttribute("data-np-fullscreen-chrome"),
    });
  }
  element.dataset.npFullscreenChrome = "true";
  element.style.setProperty("display", "none", "important");
  element.style.setProperty("opacity", "0", "important");
  element.style.setProperty("visibility", "hidden", "important");
  element.style.setProperty("pointer-events", "none", "important");
  element.style.setProperty("transition", "none", "important");
  element.style.setProperty("animation", "none", "important");
}

function markFullscreenChrome(targetDocument: Document = document) {
  if (!targetDocument.documentElement.classList.contains("npFullscreenActive")) return;
  targetDocument.querySelectorAll<HTMLElement>(fullscreenChromeSelectors().join(",")).forEach((element) => {
    if (element.closest(".npFullscreenRoot") || isSteamVirtualKeyboardElement(element)) {
      restoreFullscreenElement(element);
    } else {
      hideElementImmediately(element);
    }
  });
}

function markAllFullscreenChrome() {
  if (fullscreenUiDisposed || fullscreenSuppressionLeaseCount <= 0) return;
  fullscreenSuppressionDocuments().forEach((targetDocument) => {
    fullscreenTouchedDocuments.add(targetDocument);
    ensureFullscreenChromeStyle(targetDocument);
    targetDocument.documentElement.classList.add("npFullscreenActive");
    targetDocument.body?.classList.add("npFullscreenActive");
    markFullscreenChrome(targetDocument);
  });
}

function scheduleFullscreenChromeMark() {
  if (fullscreenUiDisposed || fullscreenSuppressionLeaseCount <= 0) return;
  if (fullscreenChromeFrame) window.cancelAnimationFrame(fullscreenChromeFrame);
  fullscreenChromeFrame = window.requestAnimationFrame(() => {
    fullscreenChromeFrame = 0;
    markAllFullscreenChrome();
  });
}

function scheduleFullscreenChromeBurst() {
  fullscreenChromeRefreshTimers.forEach((timer) => window.clearTimeout(timer));
  fullscreenChromeRefreshTimers.clear();
  [50, 140, 320, 650, 1100].forEach((delay) => {
    const timer = window.setTimeout(() => {
      fullscreenChromeRefreshTimers.delete(timer);
      markAllFullscreenChrome();
    }, delay);
    fullscreenChromeRefreshTimers.add(timer);
  });
}

function activateFullscreenChromeSuppression() {
  if (typeof document === "undefined") return;
  markAllFullscreenChrome();

  fullscreenChromeObservers.forEach((observer) => observer.disconnect());
  fullscreenChromeObservers = [];
  fullscreenSuppressionDocuments().forEach((targetDocument) => {
    if (!targetDocument.body) return;
    const observer = new MutationObserver(scheduleFullscreenChromeMark);
    observer.observe(targetDocument.body, { childList: true, subtree: true });
    fullscreenChromeObservers.push(observer);
  });
  scheduleFullscreenChromeBurst();
}

function deactivateFullscreenChromeSuppression() {
  if (typeof document === "undefined") return;
  fullscreenChromeRefreshTimers.forEach((timer) => window.clearTimeout(timer));
  fullscreenChromeRefreshTimers.clear();
  fullscreenChromeObservers.forEach((observer) => observer.disconnect());
  fullscreenChromeObservers = [];
  if (fullscreenChromeFrame) window.cancelAnimationFrame(fullscreenChromeFrame);
  fullscreenChromeFrame = 0;

  const documents = new Set([...fullscreenTouchedDocuments, ...fullscreenSuppressionDocuments()]);
  fullscreenSavedStyles.forEach((_saved, element) => restoreFullscreenElement(element));
  documents.forEach((targetDocument) => {
    targetDocument.documentElement.classList.remove("npFullscreenActive");
    targetDocument.body?.classList.remove("npFullscreenActive");
    targetDocument.getElementById(FULLSCREEN_CHROME_STYLE_ID)?.remove();
  });
  fullscreenTouchedDocuments.clear();
}

function retainFullscreenChromeSuppression() {
  if (fullscreenUiDisposed) return;
  fullscreenBackRestoreTimers.forEach((timer) => window.clearTimeout(timer));
  fullscreenBackRestoreTimers.clear();
  fullscreenSuppressionLeaseCount += 1;
  if (fullscreenSuppressionReleaseTimer) {
    window.clearTimeout(fullscreenSuppressionReleaseTimer);
    fullscreenSuppressionReleaseTimer = 0;
  }
  activateFullscreenChromeSuppression();
}

function releaseFullscreenChromeSuppression() {
  fullscreenSuppressionLeaseCount = Math.max(0, fullscreenSuppressionLeaseCount - 1);
  if (fullscreenSuppressionLeaseCount > 0) return;
  if (fullscreenSuppressionReleaseTimer) window.clearTimeout(fullscreenSuppressionReleaseTimer);
  fullscreenSuppressionReleaseTimer = window.setTimeout(() => {
    fullscreenSuppressionReleaseTimer = 0;
    if (fullscreenSuppressionLeaseCount > 0) return;
    const stillMounted = fullscreenSuppressionDocuments().some((targetDocument) =>
      Boolean(targetDocument.querySelector(".npFullscreenRoot"))
    );
    if (!stillMounted) deactivateFullscreenChromeSuppression();
  }, 700);
}

function holdFullscreenChromeSuppressionForTransition(duration = 1800) {
  retainFullscreenChromeSuppression();
  const timer = window.setTimeout(() => {
    fullscreenTransitionLeaseTimers.delete(timer);
    releaseFullscreenChromeSuppression();
  }, duration);
  fullscreenTransitionLeaseTimers.add(timer);
}

function forceRestoreFullscreenChrome() {
  fullscreenBackRestoreTimers.forEach((timer) => window.clearTimeout(timer));
  fullscreenBackRestoreTimers.clear();
  fullscreenTransitionLeaseTimers.forEach((timer) => window.clearTimeout(timer));
  fullscreenTransitionLeaseTimers.clear();
  if (fullscreenSuppressionReleaseTimer) window.clearTimeout(fullscreenSuppressionReleaseTimer);
  fullscreenSuppressionReleaseTimer = 0;
  fullscreenSuppressionLeaseCount = 0;
  deactivateFullscreenChromeSuppression();
}

function scheduleChromeRestoration(delays: number[]) {
  delays.forEach((delay) => {
    const timer = window.setTimeout(() => {
      fullscreenBackRestoreTimers.delete(timer);
      if (!fullscreenUiDisposed && fullscreenSuppressionLeaseCount <= 0) deactivateFullscreenChromeSuppression();
    }, delay);
    fullscreenBackRestoreTimers.add(timer);
  });
}

function navigateBackFromBigPicture() {

  performSteamNavigation();
  forceRestoreFullscreenChrome();

  // Big Picture is the outermost plugin route. Restore Steam chrome immediately,
  // then repeat while Steam rebuilds its header/footer during the route transition.
  scheduleChromeRestoration([0, 60, 180, 420, 900]);
}

function navigateBackToQamFromSettings() {
  const back = () => {
    if (!fullscreenUiDisposed) performSteamNavigation();
  };
  back();
  const backTimer = window.setTimeout(() => {
    fullscreenBackRestoreTimers.delete(backTimer);
    back();
  }, 120);
  forceRestoreFullscreenChrome();
  fullscreenBackRestoreTimers.add(backTimer);
  scheduleChromeRestoration([0, 80, 220, 520, 1000]);
}

// Where the Now Playing page was opened from: a full-screen page (its Expand button or cover) or Quick Access. Its ghost
// links go back to that page instead of stacking a second copy of it.
let fullscreenOpenedFromPage = false;

function navigateToFullscreenFromPage() {
  navigateToFullscreen();
  fullscreenOpenedFromPage = true;
}

function navigateToFullscreen() {
  fullscreenOpenedFromPage = false;
  // Keep suppression leased across the whole Steam route transition.
  holdFullscreenChromeSuppressionForTransition();
  markAllFullscreenChrome();

  try {
    Navigation.CloseSideMenus();
  } catch {
    // Older Decky/Steam builds can throw here; navigation below still works in most cases.
  }


  if (!performSteamNavigation(FULLSCREEN_ROUTE)) return;

  // Steam can rebuild the top/footer in the same task as navigation; suppress again immediately.
  markAllFullscreenChrome();
  queueMicrotask(markAllFullscreenChrome);
  window.requestAnimationFrame(markAllFullscreenChrome);
}

function navigateToLocalMusicBigPicture() {
  holdFullscreenChromeSuppressionForTransition();
  markAllFullscreenChrome();
  try { Navigation.CloseSideMenus(); } catch {}
  if (!performSteamNavigation(LOCAL_MUSIC_BIG_PICTURE_ROUTE)) return;
  markAllFullscreenChrome();
  queueMicrotask(markAllFullscreenChrome);
  window.requestAnimationFrame(markAllFullscreenChrome);
}

function navigateToYouTubeMusicBigPicture() {
  holdFullscreenChromeSuppressionForTransition();
  markAllFullscreenChrome();
  try { Navigation.CloseSideMenus(); } catch {}
  if (!performSteamNavigation(YOUTUBE_MUSIC_BIG_PICTURE_ROUTE)) return;
  markAllFullscreenChrome();
  queueMicrotask(markAllFullscreenChrome);
  window.requestAnimationFrame(markAllFullscreenChrome);
}

function navigateToFullscreenSettings() {
  holdFullscreenChromeSuppressionForTransition();
  markAllFullscreenChrome();
  try { Navigation.CloseSideMenus(); } catch {}
  if (!performSteamNavigation(FULLSCREEN_SETTINGS_ROUTE)) return;
  markAllFullscreenChrome();
  queueMicrotask(markAllFullscreenChrome);
  window.requestAnimationFrame(markAllFullscreenChrome);
}

function navigateBackFromFullscreen() {
  holdFullscreenChromeSuppressionForTransition();
  markAllFullscreenChrome();

  performSteamNavigation();
}

function OceanLayer() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const canvasElement = canvasRef.current;
    const canvasContext = canvasElement?.getContext("2d");
    if (!canvasElement || !canvasContext) return;

    const canvas = canvasElement;
    const context = canvasContext;

    let animationFrame = 0;
    let lastTime = 0;
    let elapsed = 0;
    let wave = 0;
    let width = 420;
    let height = 420;
    const lineCount = 40;
    const offset = Math.PI * 3.5;

    function resizeCanvas() {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.imageSmoothingEnabled = false;
    }

    function drawLine(position: number) {
      const halfWidth = width / 2;
      const halfHeight = height / 2;
      const minWidth = halfWidth * 0.25;
      const lineWidth = minWidth + halfWidth * 0.75 * position;
      const lineHeight = Math.cos(wave + position * offset) * 4;
      const range = halfHeight * 0.9;
      const x = (width - minWidth) * (1 - position);
      const y =
        Math.sin(wave + position * offset) *
          (range / 2 + (range / 2) * position) +
        halfHeight;

      context.globalAlpha = 0.3 + 0.65 * (1 - position);
      context.fillRect(x, y, lineWidth, lineHeight);
    }

    function render(time: number) {
      if (!lastTime) lastTime = time;
      const delta = Math.min(48, time - lastTime) / 1000;
      lastTime = time;
      elapsed += delta;
      wave += delta * 1.02;

      const hue = (11 + elapsed * 5) % 360;
      const color = `hsl(${hue}, 100%, 63%)`;

      context.globalAlpha = 1;
      context.globalCompositeOperation = "source-over";
      context.clearRect(0, 0, width, height);
      context.save();
      context.shadowBlur = 10;
      context.shadowColor = color;
      context.fillStyle = color;

      for (let index = 0; index < lineCount; index += 1) {
        drawLine(index / lineCount);
      }

      context.restore();
      animationFrame = window.requestAnimationFrame(render);
    }

    resizeCanvas();
    animationFrame = window.requestAnimationFrame(render);
    window.addEventListener("resize", resizeCanvas);

    return () => {
      window.cancelAnimationFrame(animationFrame);
      window.removeEventListener("resize", resizeCanvas);
    };
  }, []);

  return (
    <div className="npFullscreenEffectLayer npOceanLayer" aria-hidden="true">
      <canvas ref={canvasRef} className="npOceanCanvas" />
    </div>
  );
}

type CoverPaletteColor = { red: number; green: number; blue: number };

function coverPaletteCss(color: CoverPaletteColor, alpha = 1) {
  return `rgba(${color.red},${color.green},${color.blue},${alpha})`;
}

function fallbackCoverPalette(accent: string): CoverPaletteColor[] {
  const value = accent.replace("#", "");
  const parsed = value.length === 6 ? Number.parseInt(value, 16) : 0x66c0f4;
  const base = { red: (parsed >> 16) & 255, green: (parsed >> 8) & 255, blue: parsed & 255 };
  const lift = (channel: number, amount: number) => Math.round(channel + (255 - channel) * amount);
  return [
    base,
    { red: lift(base.red, .34), green: lift(base.green, .34), blue: lift(base.blue, .34) },
    { red: lift(base.red, .62), green: lift(base.green, .62), blue: lift(base.blue, .62) },
  ];
}

function extractCoverPalette(url: string, fallback: CoverPaletteColor[]): Promise<CoverPaletteColor[]> {
  if (!url.trim()) return Promise.resolve(fallback);
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      try {
        const sample = document.createElement("canvas");
        sample.width = 40;
        sample.height = 40;
        const context = sample.getContext("2d", { willReadFrequently: true });
        if (!context) return resolve(fallback);
        context.drawImage(image, 0, 0, sample.width, sample.height);
        const pixels = context.getImageData(0, 0, sample.width, sample.height).data;
        const candidates: { color: CoverPaletteColor; score: number }[] = [];
        for (let index = 0; index < pixels.length; index += 16) {
          if (pixels[index + 3] < 180) continue;
          const red = pixels[index];
          const green = pixels[index + 1];
          const blue = pixels[index + 2];
          const maximum = Math.max(red, green, blue);
          const minimum = Math.min(red, green, blue);
          const chroma = maximum - minimum;
          const luminance = (red * .2126 + green * .7152 + blue * .0722) / 255;
          if (maximum < 34 || minimum > 238 || chroma < 24) continue;
          candidates.push({ color: { red, green, blue }, score: chroma * (1 - Math.abs(luminance - .58) * .72) });
        }
        candidates.sort((left, right) => right.score - left.score);
        const palette: CoverPaletteColor[] = [];
        for (const candidate of candidates) {
          const distinct = palette.every((color) => Math.hypot(
            color.red - candidate.color.red,
            color.green - candidate.color.green,
            color.blue - candidate.color.blue,
          ) > 76);
          if (distinct) palette.push(candidate.color);
          if (palette.length === 3) break;
        }
        resolve(palette.length >= 2 ? palette : fallback);
      } catch {
        resolve(fallback);
      }
    };
    image.onerror = () => resolve(fallback);
    image.src = url;
  });
}

type StageCenterRef = { current: { x: number; y: number } };

function ParticleVisualizerLayer(props: {
  mode: "flower" | "circle";
  coverUrl?: string;
  isPlaying: boolean;
  useLocalAudio: boolean;
  /** Core 3.4.25 (AJ2): the stage's centre (screen fractions); the halo wraps the cover there. */
  center?: StageCenterRef;
}) {
  const { mode, coverUrl, isPlaying, useLocalAudio } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const centerHolder = useRef(props.center);
  centerHolder.current = props.center;
  const paletteRef = useRef<CoverPaletteColor[]>(fallbackCoverPalette(accentForKey(loadEnabledAppKeys()[0])));
  const playingRef = useRef(isPlaying);
  const localAudioRef = useRef(useLocalAudio);
  playingRef.current = isPlaying;
  localAudioRef.current = useLocalAudio;


  useEffect(() => {
    let cancelled = false;
    const fallback = fallbackCoverPalette(accentForKey(loadEnabledAppKeys()[0]));
    void extractCoverPalette(String(coverUrl || ""), fallback).then((palette) => {
      if (!cancelled) paletteRef.current = palette;
    });
    return () => { cancelled = true; };
  }, [coverUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) return;
    let width = 1;
    let height = 1;
    let frame = 0;
    let start = performance.now();
    const count = 560;
    let smoothedEnergy = 0;
    let smoothedBass = 0;
    let smoothedMid = 0;
    let smoothedTreble = 0;
    // The halo's centre eases toward the stage's (the drawer and Just Listening move it); it starts where the stage is,
    // so nothing moves on page load. Numbers only: nothing is measured in the frame loop.
    let centerFractionX = centerHolder.current?.current.x ?? .5;
    let centerFractionY = centerHolder.current?.current.y ?? .5;

    const resize = () => {
      const ratio = Math.min(1.35, window.devicePixelRatio || 1);
      const host = canvas.parentElement;
      const fullscreenRoot = canvas.closest<HTMLElement>(".npFullscreenRoot");
      const hostRect = host?.getBoundingClientRect();
      const rootRect = fullscreenRoot?.getBoundingClientRect();
      width = Math.max(1, Math.round(Math.max(
        Number(hostRect?.width || 0),
        Number(rootRect?.width || 0),
        Number(document.documentElement.clientWidth || 0),
        Number(window.innerWidth || 0),
      ) || 1920));
      height = Math.max(1, Math.round(Math.max(
        Number(hostRect?.height || 0),
        Number(rootRect?.height || 0),
        Number(document.documentElement.clientHeight || 0),
        Number(window.innerHeight || 0),
      ) || 1080));
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    };

    const render = (now: number) => {
      const time = Math.max(0, (now - start) / 1000);
      context.fillStyle = "#000";
      context.fillRect(0, 0, width, height);
      const scale = Math.min(width, height) / 116;
      const stage = centerHolder.current?.current;
      if (stage) {
        centerFractionX += (stage.x - centerFractionX) * .08;
        centerFractionY += (stage.y - centerFractionY) * .08;
      }
      const centerX = width * centerFractionX;
      const centerY = height * centerFractionY;
      const measured = readVisualizerLevels(localAudioRef.current, playingRef.current, time);
      const targetEnergy = clamp(measured.energy, 0, 1);
      const response = targetEnergy > smoothedEnergy ? .28 : .075;
      smoothedEnergy += (targetEnergy - smoothedEnergy) * response;
      smoothedBass += (clamp(measured.bass, 0, 1) - smoothedBass) * response;
      smoothedMid += (clamp(measured.mid, 0, 1) - smoothedMid) * response;
      smoothedTreble += (clamp(measured.treble, 0, 1) - smoothedTreble) * response;
      const palette = paletteRef.current;
      const background = context.createRadialGradient(centerX, centerY, 0, centerX, centerY, Math.max(width, height) * .62);
      background.addColorStop(0, coverPaletteCss(palette[0], .1 + smoothedEnergy * .14));
      background.addColorStop(.5, coverPaletteCss(palette[1] || palette[0], .035 + smoothedEnergy * .06));
      background.addColorStop(1, "rgba(0,0,0,0)");
      context.fillStyle = background;
      context.fillRect(0, 0, width, height);
      context.globalCompositeOperation = "lighter";

      for (let index = 1; index <= count; index += 1) {
        const phase = index / count;
        let x = 0;
        let y = 0;
        if (mode === "flower") {
          const step = .0286 + Math.sin(time * .16) * .0016;
          const angle = step * index;
          const centerRadius = 23 + smoothedBass * 10;
          const petalRadius = 14 + smoothedMid * 14;
          x = centerRadius * Math.cos(angle) + Math.sin(index / step) * petalRadius;
          y = centerRadius * Math.sin(angle) + Math.cos(index / step) * petalRadius;
        } else {
          const angle = index * .115 + time * (.12 + smoothedTreble * .18);
          const radius = 39 + smoothedBass * 12 + Math.sin(index * .13 + time * 1.35) * (6 + smoothedMid * 13);
          x = Math.sin(angle) * radius;
          y = Math.cos(angle) * radius;
        }

        const rotation = time * (.045 + smoothedTreble * .08);
        const rotatedX = x * Math.cos(rotation) - y * Math.sin(rotation);
        const rotatedY = x * Math.sin(rotation) + y * Math.cos(rotation);
        const depth = Math.sin(index * .19 + time * (1.7 + smoothedTreble * 2.2));
        const pointSize = Math.max(.55, .9 + depth * .38 + phase * .32 + smoothedEnergy * 1.35);
        context.globalAlpha = Math.max(.12, .3 + depth * .18 + smoothedEnergy * .34);
        context.fillStyle = coverPaletteCss(palette[index % palette.length]);
        context.beginPath();
        context.arc(centerX + rotatedX * scale, centerY + rotatedY * scale, pointSize, 0, Math.PI * 2);
        context.fill();
      }
      context.globalAlpha = 1;
      context.globalCompositeOperation = "source-over";
      frame = window.requestAnimationFrame(render);
    };

    resize();
    window.addEventListener("resize", resize);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    if (observer && canvas.parentElement) observer.observe(canvas.parentElement);
    frame = window.requestAnimationFrame(render);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      observer?.disconnect();
      start = 0;
    };
  }, [mode]);

  return <div className="npFullscreenEffectLayer npParticleLayer" aria-hidden="true"><canvas ref={canvasRef} className="npParticleCanvas" /></div>;
}

class EffectLayerBoundary extends Component<{ children?: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.warn("Now Playing fullscreen effect failed to render", error);
  }

  render() {
    // A failed effect renders as a plain black background instead of taking
    // down the whole fullscreen route with the Decky error screen.
    return this.state.failed ? null : this.props.children;
  }
}

function FullscreenEffectLayer(props: { effect: FullscreenEffectKey; coverUrl?: string; isPlaying: boolean; useLocalAudio: boolean; center?: StageCenterRef }) {
  // Core Starfield draws nothing here: the page's starfield (MixStars, or Core's own behind a host) is the backdrop.
  if (props.effect === "energySaver" || props.effect === "starfield") return null;

  if (props.effect === "ocean") {
    return <OceanLayer />;
  }

  if (props.effect === "flower" || props.effect === "circle") {
    return <ParticleVisualizerLayer mode={props.effect} coverUrl={props.coverUrl} isPlaying={props.isPlaying} useLocalAudio={props.useLocalAudio} center={props.center} />;
  }

  if (
    props.effect === "particleField" || props.effect === "particleTunnel" || props.effect === "particleSphere"
    || props.effect === "particleWave" || props.effect === "particleRing" || props.effect === "particleKnot" || props.effect === "particleCone"
  ) {
    const particleMode = props.effect === "particleTunnel" ? "tunnel"
      : props.effect === "particleSphere" ? "sphere"
      : props.effect === "particleWave" ? "wave"
      : props.effect === "particleRing" ? "ring"
      : props.effect === "particleKnot" ? "knot"
      : props.effect === "particleCone" ? "cone"
      : "field";
    return <ReactiveParticlesLayer mode={particleMode} coverUrl={props.coverUrl} accent={accentForKey(loadEnabledAppKeys()[0])} isPlaying={props.isPlaying} useLocalAudio={props.useLocalAudio} />;
  }

  if (props.effect === "coverBlur") {
    return (
      <div className="npFullscreenEffectLayer npCoverBlurLayer" aria-hidden="true">
        {props.coverUrl && props.coverUrl.trim() ? (
          <img src={props.coverUrl} className="npCoverBlurImage" />
        ) : null}
      </div>
    );
  }

  return (
    <div className="npFullscreenEffectLayer npGlowLayer" aria-hidden="true">
      <span className="npFullscreenGlow" />
      <span className="npFullscreenGlow" />
    </div>
  );
}

// The now-playing page in Core's look (the approved board): the cover on the left,
// big title, artist and album beside it, a thin seek bar with the seek buttons under it,
// one control row, a slim volume, "Up next" from the player's queue on the right, the
// clock and weather top right, the effect chip and the button hints. Sizes in board units
// (1920 wide). Every button shortcut and view / cover mode is unchanged.
const FULLSCREEN_CORE_CSS = [
  // Option B top bar: the cassette and "AWESOME MIX · SOURCE" at the left; the ghost links (Search, Library) beside the
  // weather and the clock at the right.
  `.npFsTop{position:absolute;left:${u(64)};right:${u(64)};top:${u(26)};z-index:5;display:flex;align-items:center;gap:${u(16)}}`,
  `.npFsBrand{flex:none;display:flex;align-items:center;gap:${u(12)};font-size:${u(17)};font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:${CORE.steel};white-space:nowrap}`,
  `.npFsBrand b{color:${CORE.hint};font-weight:600}`,
  `.npFsLinks{margin-left:auto;display:flex;align-items:center;gap:${u(6)}}`,
  `.npFullscreenStatus{margin-left:${u(12)};font-size:${u(20)};font-weight:600;color:${CORE.white};white-space:nowrap;transition:opacity .55s ease;text-shadow:0 2px 12px rgba(0,0,0,.5)}`,
  ".npFullscreenStatusWeather{font-weight:400}",
  ".npFullscreenBackdrop{position:absolute;inset:0;z-index:0;overflow:hidden;pointer-events:none}",
  ".npFullscreenBackdrop img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;filter:brightness(.6) saturate(.9)}",
  ".npFullscreenBackdrop::after{content:\"\";position:absolute;inset:0;background:linear-gradient(90deg,rgba(0,0,0,.55) 0%,rgba(0,0,0,.72) 60%,rgba(0,0,0,.9) 100%)}",
  // Core 3.4.25 (AJ2, Centered Stage): the cover centred in the visualizer's halo (41 % from the top), the controls stacked
  // under it; the whole stage slides to 39 % when Up Next opens and the cover drops to 48 % and grows 11 % in Just
  // Listening. Transform and opacity only; the resting state has no transform change, so nothing moves on page load.
  // 3.4.26 (AN4): the stage moves with the drawer, on the drawer's own time and ease-out.
  `.npFsStage{position:absolute;inset:0;z-index:3;pointer-events:none;transform:translate3d(0,0,0);transition:transform ${DRAWER_MOTION_MS}ms ${DRAWER_EASE}}`,
  `.npFsDrawerOpen .npFsStage{transform:translate3d(${u(Math.round(drawerShift() * 10) / 10)},0,0)}`,
  `.npFullscreenCover{position:absolute;left:calc(50% - ${u(STAGE.cover / 2)});top:${u(Math.round(STAGE.coverCenterY * STAGE.boardHeight - STAGE.cover / 2))};width:${u(STAGE.cover)};height:${u(STAGE.cover)};overflow:hidden;background:${CORE.gunmetal};box-shadow:0 30px 70px rgba(0,0,0,.6);transform:translate3d(0,0,0) scale(1);transition:transform .6s cubic-bezier(.2,.7,.2,1),opacity .5s ease}`,
  `.npFsListening .npFullscreenCover{transform:translate3d(0,${u(Math.round(listeningDrop()))},0) scale(${STAGE.listeningScale})}`,
  `.npFullscreenControls{position:absolute;left:calc(50% - ${u(STAGE.controlsWidth / 2)});top:${u(Math.round(STAGE.coverCenterY * STAGE.boardHeight + STAGE.cover / 2 + STAGE.controlsGap))};width:${u(STAGE.controlsWidth)};pointer-events:auto;transition:opacity .55s ease}`,
  // AJ3: NOW PLAYING, the title, artist and album at the top left under the header, never wider than ~28 % of the
  // screen (truncated), so they never reach the cover or the halo.
  `.npFsWords{position:absolute;left:${u(STAGE.wordsLeft)};top:${u(STAGE.wordsTop)};width:${u(STAGE.wordsMaxWidth)};max-width:28%;max-height:${u(STAGE.wordsHeight)};overflow:hidden;z-index:3}`,
  `.npFsWords .npFullscreenTitle{font-size:${u(44)};margin-top:${u(10)}}`,
  `.npFsWords .npFullscreenText{font-size:${u(26)};margin-top:${u(10)}}`,
  `.npFsWords .npFullscreenAlbum{font-size:${u(20)};margin-top:${u(4)}}`,
  ".npFullscreenMeta{transition:opacity .55s ease}",
  // AJ1: Just Listening fades the top bar (with the clock), the controls and the button hints; a crimson hairline runs
  // along the bottom edge with the song's progress.
  ".npFsListening .npFullscreenStatus{opacity:0}",
  ".npFsHairline{position:absolute;left:0;right:0;bottom:0;height:3px;z-index:6;opacity:0;pointer-events:none;transition:opacity .55s ease}",
  ".npFsListening .npFsHairline{opacity:1}",
  // AJ4: Up Next, a translucent black drawer at the right (the stars show through), rows with 1 px hairlines; a focused
  // row takes Core's row form (the grey plate, the 3 px crimson bar in its gutter).
  // 3.4.26 (AN4, video 9036: it appeared and left without a slide): the drawer slides in and out with one transform
  // (DRAWER_MOTION_MS, ease-out), no fade; its rows stay drawn until it is out of sight; its list ends above the hints.
  `.npFsDrawer{position:absolute;top:0;right:0;bottom:0;width:${u(STAGE.drawerWidth)};z-index:7;box-sizing:border-box;display:flex;flex-direction:column;padding:${u(96)} 0 ${u(drawerBottomPadding())};background:rgba(0,0,0,.62);transform:translate3d(100%,0,0);pointer-events:none;will-change:transform;transition:transform ${DRAWER_MOTION_MS}ms ${DRAWER_EASE}}`,
  ".npFsDrawerOpen .npFsDrawer{transform:translate3d(0,0,0);pointer-events:auto}",
  `.npFsDrawerList{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-width:none}`,
  ".npFsDrawerList::-webkit-scrollbar{display:none}",
  ".npFsDrawer .amHairList>*{box-shadow:inset 0 -1px 0 rgba(255,255,255,.06)}",
  ".npFsDrawer .amHairList>*:last-child{box-shadow:none}",
  `.npFullscreenLabel{font-size:${u(14)};font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:${CORE.crimsonText}}`,
  `.npFullscreenTitle{margin:${u(12)} 0 0;font-size:${u(60)};line-height:1.08;font-weight:700;color:${CORE.white};text-shadow:0 2px 18px rgba(0,0,0,.5)}`,
  `.npFullscreenText{margin:${u(14)} 0 0;font-size:${u(28)};line-height:1.2;color:${CORE.steel};text-shadow:0 2px 16px rgba(0,0,0,.5)}`,
  `.npFullscreenAlbum{margin-top:${u(6)};font-size:${u(20)};color:${CORE.hint}}`,
  ".npFullscreenControlChain{display:flex;flex-direction:column;align-items:stretch}",
  `.npFullscreenSeek{display:flex;justify-content:center;gap:${u(12)};margin-top:${u(-24)};margin-bottom:${u(4)};align-items:center}`,
  // 3.4.26 (AN4, Vonn's photo: the focus line cut through "10 s"): the pills keep room under the label for the short line
  // (28 x 3 px, 4 px up): their bottom padding is at least 13 px, so the line sits inside the pill, clear of the text.
  `.npFullscreenSeek .amIcon{font-size:${u(14)};color:${CORE.hint};padding:max(6px,${u(6)}) max(12px,${u(14)}) max(13px,${u(16)});font-variant-numeric:tabular-nums;line-height:1}`,
  `.npFullscreenControlChain>.npFullscreenSeek+div,.npFullscreenControlChain>div:last-child{margin-top:${u(14)}}`,
  `.npFullscreenVolume{margin:${u(22)} auto 0;width:${u(520)};max-width:100%}`,
  // 3.4.26 (AN4: the controls were not centred under the cover): the speaker takes the same width as the "20%" at the
  // right, so the volume track is centred under the cover like the progress bar and the play button.
  `.npFullscreenVolume .amVolume>svg:first-child{width:max(38px,${u(40)})!important}`,
  `.npFsQueueRow{display:flex;align-items:center;gap:${u(14)};min-height:${u(76)};padding:0 ${u(16)} 0 ${u(22)}}`,
  `.npFullscreenChip{position:absolute;left:${u(120)};top:${u(930)};display:flex;align-items:center;gap:${u(12)};height:${u(46)};padding:0 ${u(16)};font-size:${u(16)};color:${CORE.steel};z-index:3}`,
  `.npFullscreenPad{height:${u(24)};min-width:${u(32)};padding:0 ${u(6)};box-sizing:border-box;border:1.5px solid ${CORE.hint};border-radius:${u(6)};display:inline-flex;align-items:center;justify-content:center;font-size:${u(12)};font-weight:700;color:${CORE.hint}}`,
  `.npFullscreenFooter{position:absolute;right:${u(64)};bottom:${u(30)};display:flex;gap:${u(28)};font-size:${u(16)};color:${CORE.steel};z-index:8}`,
  `.npFullscreenPadRound{width:${u(30)};height:${u(30)};border-radius:50%;border:1.5px solid ${CORE.steel};display:inline-flex;align-items:center;justify-content:center;font-size:${u(11)};font-weight:700}`,
  // Core 3.4.28 (BA2): Select's chip is the round one stretched to fit the word.
  `.npFullscreenPadWide{width:auto;min-width:${u(30)};padding:0 ${u(10)};border-radius:${u(15)}}`,
  ".npFullscreenControlsFade{transition:opacity .55s ease}",
  ".npFullscreenControlsHidden .npFullscreenControlsFade{opacity:0!important;pointer-events:none}",
  ".npFullscreenView-clockOnly .npFsStage,.npFullscreenView-effectOnly .npFsStage{opacity:0!important}",
  ".npFullscreenView-clockOnly .npFullscreenControls,.npFullscreenView-effectOnly .npFullscreenControls{pointer-events:none}",
].join("\n");

function queueImage(track: any): string {
  const images = Array.isArray(track?.images) && track.images.length ? track.images : track?.album?.images;
  if (!Array.isArray(images) || !images.length) return "";
  const small = images.find((entry: any) => Number(entry?.width || 0) >= 60) ?? images[0];
  return String(small?.url ?? "");
}

/** One Up Next row's picture, title, artist and time (3.4.26: shared by the live rows and the rows sliding out). */
function drawerRowContent(row: { track: any; playing: boolean }) {
  const names = displayTrackNames(row.track);
  const qT = getTranslations("qam");
  return <>
    <div style={{ width: u(56), height: u(56), flex: "none", overflow: "hidden", background: CORE.gunmetalRaised }}>
      {queueImage(row.track) ? <img src={queueImage(row.track)} alt="" referrerPolicy="no-referrer" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} /> : null}
    </div>
    <div style={{ minWidth: 0, flex: 1 }}>
      <div className="amOneLine" style={{ fontSize: u(17), color: row.playing ? CORE.white : CORE.steel }}>{names.title}</div>
      <div className="amOneLine" style={{ marginTop: u(3), fontSize: u(14), color: CORE.hint }}>{names.artist}</div>
    </div>
    <span style={{ fontSize: u(14), color: row.playing ? CORE.crimsonText : CORE.hint, fontVariantNumeric: "tabular-nums" }}>{row.playing ? qT.nowPlaying : Number(row.track?.duration_ms) > 0 ? formatClock(Number(row.track.duration_ms)) : ""}</span>
  </>;
}

function FullscreenRoute() {
  const t = useTranslations();
  const { coreVars, coreClass } = useCoreRoot();
  const [snapshot, setSnapshot] = useState<Snapshot>(emptySnapshot);
  // Core 3.4.28 (BA2 / BC6): Select steps through the effects (the Layout button went in 1.6.1, which left the page on one).
  const [fullscreenEffect, setFullscreenEffect] = useState<FullscreenEffectKey>(loadFullscreenEffect);
  const [effectToastLabel, setEffectToastLabel] = useState<string>("");
  const [effectToastVisible, setEffectToastVisible] = useState<boolean>(false);
  const effectToastTimerRef = useRef<number>(0);
  // Core 3.4.27 (AV4): Y shows or hides the lyrics (hidden by default, the choice kept); the toggle sits at the far right
  // of the controls row, opposite the heart.
  const [lyricsShown, setLyricsShown] = useState<boolean>(loadLyricsShown);
  // Core 3.4.25 (AJ1): "Just Listening" after 12 s without input (stageModel.ts holds the rules).
  const [justListening, setJustListening] = useState<boolean>(false);
  const justListeningRef = useRef(false);
  justListeningRef.current = justListening;
  const idleRef = useRef<IdleTimer | null>(null);
  if (!idleRef.current) {
    idleRef.current = createIdleTimer({
      ms: IDLE_MS,
      scheduler: { set: (run, ms) => window.setTimeout(run, ms), clear: (handle) => window.clearTimeout(handle as number) },
      onIdle: () => setJustListening(true),
      onWake: () => setJustListening(false),
    });
  }
  // A press that woke the controls does nothing else, whichever of its events comes first.
  const swallowUntilRef = useRef(0);
  // Core 3.4.25 (AJ4): the Up Next drawer.
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const drawerOpenRef = useRef(false);
  drawerOpenRef.current = drawerOpen;
  const drawerRowRefs = useRef<Array<HTMLElement | null>>([]);
  const drawerFocusTarget = useRef(-1);
  // 3.4.26 (AN4): the rows stay drawn (not focusable) while the drawer slides out, so it leaves with its content.
  const [drawerLeaving, setDrawerLeaving] = useState<boolean>(false);
  const drawerLeaveTimer = useRef<number>(0);
  useEffect(() => () => window.clearTimeout(drawerLeaveTimer.current), []);
  // 3.4.26 (AN4): lyrics; D-pad Left from the heart reaches "Read all".
  const lyricsReadAllRef = useRef<HTMLElement | null>(null);
  const stageCenterRef = useRef(stageCenter({ drawerOpen: false, listening: false }));
  const playPauseRef = useRef<any>(null);
  const [coverUrl, setCoverUrl] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);
  const [fullscreenNow, setFullscreenNow] = useState<Date>(() => new Date());
  const [fullscreenWeather, setFullscreenWeather] = useState<string>("");
  const refreshingRef = useRef<boolean>(false);
  const fullscreenService = loadEnabledAppKeys()[0];
  const localMusicFullscreen = fullscreenService === "localMusic" || fullscreenService === "youtubeMusic";

  const current: PlayerSnapshot | null = useMemo(
    () => snapshot.selected ?? snapshot.players?.[0] ?? null,
    [snapshot]
  );

  const title = current?.title?.trim() ? current.title : t.notPlaying;
  const artist = current?.artist?.trim() ? current.artist : " ";
  const album = current?.album?.trim() ? current.album : " ";
  const isPlaying = current?.status === "Playing";
  const canUsePrevious = !busy && !!current?.canPrevious;
  const canUsePlayPause = !busy && !!current;
  const canUseNext = !busy && !!current?.canNext;
  const fullscreenTime = fullscreenNow.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const qT = useMemo(() => getTranslations("qam"), []);
  const ytT = useMemo(() => getTranslations("youtubeMusic"), []);
  const audio = useLocalAudioState();
  // Like (Core 3.4.23 review): the playing YouTube Music song's heart, at the left of the transport.
  const fullscreenAuth = useYtmAuthState(fullscreenService === "youtubeMusic");
  const like = useLike(likeVideoId(audio.track), fullscreenService === "youtubeMusic" && !needsSignIn(fullscreenAuth));
  const queueRows = localMusicFullscreen ? drawerRows(audio.queue, audio.index, 30) : [];
  const queueAlbum = localMusicFullscreen ? String(audio.track?.album?.name ?? "") : "";
  const [externalVolume, setExternalVolume] = useState<number>(() => getSavedSourceVolume(sourceVolumeStorageKey(fullscreenService), 100));
  const shownVolume = localMusicFullscreen ? audio.volume : externalVolume;
  const [artistBackdrop, setArtistBackdrop] = useState<string>("");
  const shuffleOn = current?.shuffleActive === true;
  const repeatMode = current?.repeatMode || "Off";
  // The volume is a real slider here too (Option B): left / right step it, synced with Quick Access through the saved
  // source volume.
  const volumeTimerRef = useRef<number>(0);
  const volumeValueRef = useRef<number>(shownVolume);
  volumeValueRef.current = shownVolume;
  const changeVolume = (next: number) => {
    const value = clamp(Math.round(next), 0, 100);
    volumeValueRef.current = value;
    saveSourceVolume(sourceVolumeStorageKey(fullscreenService), value);
    if (localMusicFullscreen) { localAudioPlayer.setVolume(value); return; }
    setExternalVolume(value);
    if (volumeTimerRef.current) window.clearTimeout(volumeTimerRef.current);
    volumeTimerRef.current = window.setTimeout(() => {
      volumeTimerRef.current = 0;
      void python.setAppVolume(volumeValueRef.current, fullscreenService).catch(() => undefined);
    }, 40);
  };
  useEffect(() => () => { if (volumeTimerRef.current) window.clearTimeout(volumeTimerRef.current); }, []);
  const sourceApp = musicApps.find((app) => app.key === fullscreenService);
  const sourceLabel = sourceApp ? appDisplayLabel(sourceApp, t) : "";
  // The ghost links: the source's full-screen page on its Library tab (Search: its search field focused). Apple Music
  // has no library here, so its link opens Settings (Quick Access has no Settings tab any more).
  const openPage = (search: boolean) => {
    requestPageTab("library", search);
    if (fullscreenOpenedFromPage) { navigateBackFromFullscreen(); return; }
    if (fullscreenService === "youtubeMusic") navigateToYouTubeMusicBigPicture();
    else navigateToLocalMusicBigPicture();
  };
  const run = (command: "previous" | "play_pause" | "next" | "shuffle" | "repeat") => void runAction(() => {
    if (localMusicFullscreen) return localAudioPlayer.command(command);
    if (command === "previous") return python.previousTrack();
    if (command === "next") return python.nextTrack();
    if (command === "shuffle") return python.shuffle();
    if (command === "repeat") return python.repeat();
    return python.playPause();
  });

  useEffect(() => {
    const sync = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : null;
      if (detail && String(detail.source || "") === sourceVolumeStorageKey(fullscreenService)) setExternalVolume(clamp(Number(detail.volume), 0, 100));
    };
    window.addEventListener(SOURCE_VOLUME_CHANGED_EVENT, sync);
    return () => window.removeEventListener(SOURCE_VOLUME_CHANGED_EVENT, sync);
  }, [fullscreenService]);

  // Energy Saver draws no effect: the page shows the artist's picture, dimmed, instead
  // (the cover when there is none). Every other effect, Glow by default, is unchanged.
  const firstArtist = String(current?.artist ?? "").split(",")[0].trim();
  useEffect(() => {
    if (fullscreenEffect !== "energySaver" || !firstArtist) { setArtistBackdrop(""); return; }
    let cancelled = false;
    const lookup = fullscreenService === "youtubeMusic" ? python.getYouTubeMusicArtistBackground(firstArtist) : python.getArtistBackground(firstArtist);
    void lookup.then((url) => { if (!cancelled) setArtistBackdrop(String(url || "")); }).catch(() => { if (!cancelled) setArtistBackdrop(""); });
    return () => { cancelled = true; };
  }, [fullscreenEffect, firstArtist, fullscreenService]);

  async function refresh(_force = false) {
    if (refreshingRef.current) return;

    refreshingRef.current = true;
    try {
      if (localMusicFullscreen) {
        const local = localAudioPlayer.getSnapshot();
        const track = local.track;
        const shown = displayTrackNames(track);
        const artist = shown.artist;
        const player: PlayerSnapshot | null = track ? {
          id: fullscreenService, name: fullscreenService === "youtubeMusic" ? "YouTube Music" : t.localMusicLabel, title: shown.title, artist, album: String(track?.album?.name ?? ""),
          status: local.status, length: Number(local.length || track?.duration_ms || 0), position: Number(local.position || 0), canNext: local.canNext, canPrevious: local.canPrevious,
          canPlay: true, canPause: true, canTogglePlayPause: true, isSelected: true, isCurrent: true, canShuffle: true, canRepeat: true, shuffleActive: local.shuffleActive, repeatMode: local.repeatMode === "All" ? "List" : local.repeatMode === "One" ? "Track" : "Off",
        } : null;
        setSnapshot({ selectedPlayer: player?.id ?? "", currentPlayer: player?.id ?? "", selected: player, players: player ? [player] : [] });
      } else {
        setSnapshot(await python.getSnapshot());
      }
    } catch (error) {
      console.warn(t.refreshFailed, error);
    } finally {
      refreshingRef.current = false;
    }
  }

  // The small readout over the stage: the volume (L1 / R1) and, since Core 3.4.28 (BA2), the effect Select moved to.
  const showReadout = (label: string) => {
    setEffectToastLabel(label);
    setEffectToastVisible(true);
    if (effectToastTimerRef.current) window.clearTimeout(effectToastTimerRef.current);
    effectToastTimerRef.current = window.setTimeout(() => {
      effectToastTimerRef.current = 0;
      setEffectToastVisible(false);
    }, VOLUME_READOUT_MS);
  };
  // Core 3.4.27 (AV4): L1 / R1 step the volume down / up, with the readout (the slider under the controls moves too).
  const bumpVolume = (direction: number) => {
    const next = steppedVolume(volumeValueRef.current, direction);
    changeVolume(next);
    showReadout(`${qT.musicVolume} ${clamp(Math.round(next), 0, 100)}%`);
  };
  // Core 3.4.28 (BA2 / BC6): Select (View) moves to the next visual effect in Settings' list, saves it as Settings does
  // and names it in the readout the volume uses.
  const nextVisualEffect = () => {
    const next = steppedEffect(fullscreenEffects.map((option) => option.key), fullscreenEffect, 1);
    setFullscreenEffect(next);
    saveFullscreenEffect(next);
    showReadout(formatEffectLabel(t, next));
  };
  const toggleLyrics = () => {
    setLyricsShown((shown) => {
      saveLyricsShown(!shown);
      return !shown;
    });
  };
  // Hiding the lyrics never strands focus on "Read all" or leaves the full view's hold on the idle countdown.
  useEffect(() => {
    if (lyricsShown) return;
    idleRef.current!.hold("lyrics", false);
    const active = typeof document !== "undefined" ? document.activeElement : null;
    if (!active || active === document.body || !active.isConnected) focusPlayPauseSoon();
  }, [lyricsShown]);

  useEffect(() => () => {
    if (effectToastTimerRef.current) window.clearTimeout(effectToastTimerRef.current);
  }, []);

  // Core 3.4.25 (AJ1): the controls fade after 12 s without input. Any controller input or pointer movement restarts the
  // countdown; it is held (no countdown) while focus is in Up Next, while seeking or changing the volume, and while
  // playback is paused. In Just Listening any button wakes the controls at once, and that press only wakes them.
  useEffect(() => {
    const idle = idleRef.current!;
    idle.start();
    return () => idle.dispose();
  }, []);
  useEffect(() => { idleRef.current!.hold("paused", !isPlaying); }, [isPlaying]);
  useEffect(() => { idleRef.current!.hold("drawer", drawerOpen); }, [drawerOpen]);
  /** Input: restarts the countdown; true when it woke the controls (the press then does nothing else). */
  const wakeOnInput = useCallback((): boolean => {
    if (idleRef.current!.activity()) {
      swallowUntilRef.current = Date.now() + 350;
      return true;
    }
    return Date.now() < swallowUntilRef.current;
  }, []);
  /** An action from a press: skipped (the press only wakes the controls) while Just Listening shows. */
  function guarded<A extends unknown[]>(action: (...args: A) => unknown) {
    return (...args: A) => {
      if (justListeningRef.current || Date.now() < swallowUntilRef.current) { wakeOnInput(); return; }
      idleRef.current!.activity();
      action(...args);
    };
  }
  const adjusting = (on: boolean) => () => idleRef.current!.hold("adjusting", on);
  const pointerActivity = () => { idleRef.current!.activity(); };

  // Core 3.4.25 (AJ4): X, or D-pad Right from the rightmost transport button, opens Up Next with focus on the next track
  // (the playing one when nothing follows); A plays a row; Left, B or X closes it and focus goes back to Play/Pause.
  const openDrawer = () => {
    if (!queueRows.length) return;
    drawerFocusTarget.current = drawerFocusRow(queueRows);
    window.clearTimeout(drawerLeaveTimer.current);
    setDrawerLeaving(false);
    setDrawerOpen(true);
  };
  const focusPlayPauseSoon = () => {
    let tries = 0;
    const focus = () => {
      const element = playPauseRef.current as HTMLElement | null;
      if (element && typeof element.focus === "function") { try { element.focus(); return; } catch { /* retry below */ } }
      if (tries++ < 20) window.requestAnimationFrame(focus);
    };
    focus();
  };
  const closeDrawer = () => {
    setDrawerOpen(false);
    setDrawerLeaving(true);
    window.clearTimeout(drawerLeaveTimer.current);
    drawerLeaveTimer.current = window.setTimeout(() => setDrawerLeaving(false), DRAWER_MOTION_MS + 60);
    focusPlayPauseSoon();
  };
  useEffect(() => {
    if (!drawerOpen) return;
    let tries = 0;
    let frame = 0;
    const focus = () => {
      const element = drawerRowRefs.current[drawerFocusTarget.current] ?? null;
      if (element && typeof element.focus === "function") { try { element.focus(); return; } catch { /* retry below */ } }
      if (tries++ < 20) frame = window.requestAnimationFrame(focus);
    };
    focus();
    return () => window.cancelAnimationFrame(frame);
  }, [drawerOpen]);
  const openDrawerFromEdge = () => {
    if (wakeOnInput()) return;
    if (drawerAction("right", { open: drawerOpenRef.current, atRightmostTransport: true, hasRows: queueRows.length > 0 }) === "open") openDrawer();
  };
  const leaveFullscreen = () => {
    if (wakeOnInput()) return;
    if (drawerOpenRef.current) { closeDrawer(); return; }
    navigateBackFromFullscreen();
  };
  stageCenterRef.current = stageCenter({ drawerOpen, listening: justListening });

  // Start with the play/pause button focused so the user never lands on the
  // search bar or other elements hidden behind the fullscreen overlay.
  useEffect(() => {
    let tries = 0;
    const focusPlayPause = () => {
      const element = playPauseRef.current as HTMLElement | null;
      if (element && typeof element.focus === "function") {
        try { element.focus(); return; } catch { /* retry below */ }
      }
      if (tries++ < 20) window.requestAnimationFrame(focusPlayPause);
    };
    focusPlayPause();
  }, []);

  // The controls are hidden in Just Listening (Core 3.4.27: the clock-only and effect-only layouts went with the Layout button).
  const controlsFadedOut = justListening;

  // The right stick lets the user freely spin the current fullscreen effect.
  useEffect(() => retainVisualizerControl(), []);

  async function runAction(action: () => Promise<unknown>) {
    try {
      setBusy(true);
      await action();
    } finally {
      window.setTimeout(() => setBusy(false), 180);
    }

    void refresh(true);
    window.setTimeout(() => void refresh(true), 80);
    window.setTimeout(() => void refresh(true), 220);
  }

  useEffect(() => {
    void refresh(true);
    const timer = window.setInterval(() => void refresh(false), 600);
    return () => window.clearInterval(timer);
  }, []);

  useLayoutEffect(() => {
    retainFullscreenChromeSuppression();
    return () => releaseFullscreenChromeSuppression();
  }, []);

  useEffect(() => {
    const readWeather = () => {
      const state = (window as any).__deckyWeatherTopbarState;
      const stateLabel = typeof state?.label === "string" ? state.label.trim() : "";
      if (stateLabel) return stateLabel;

      const badge = document.getElementById("decky-weather-topbar-badge");
      const badgeLabel = badge?.textContent?.replace(/\s+/g, " ").trim() ?? "";
      return badgeLabel;
    };

    const update = () => {
      setFullscreenNow(new Date());
      setFullscreenWeather(readWeather());
    };

    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const trackTitle = current?.title?.trim() ?? "";
    const trackArtist = current?.artist?.trim() ?? "";
    const trackAlbum = current?.album?.trim() ?? "";

    if (!trackTitle) {
      setCoverUrl("");
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        const localTrack = localMusicFullscreen ? localAudioPlayer.getSnapshot().track : null;
        const localImages = Array.isArray(localTrack?.images) && localTrack.images.length ? localTrack.images : localTrack?.album?.images;
        const directImage = Array.isArray(localImages) ? String(localImages[localImages.length - 1]?.url ?? "") : "";
        const url = directImage || (localTrack?.coverId
          ? await python.getLocalMusicCover(String(localTrack.coverId))
          : await python.getCover(trackTitle, trackArtist, trackAlbum));
        if (!cancelled) setCoverUrl(url || "");
      } catch (error) {
        if (!cancelled) console.warn(t.coverFailed, error);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [current?.title, current?.artist, current?.album, localMusicFullscreen, t.coverFailed]);

  return (
    <Focusable
      className={`npFullscreenRoot${coreClass}`}
      onCancel={leaveFullscreen}
      onCancelButton={leaveFullscreen}
      onButtonDown={(event: any) => {
        const button = event?.detail?.button;
        // AJ1: every button restarts the countdown; in Just Listening the press only wakes the controls.
        if (wakeOnInput()) {
          event?.preventDefault?.();
          event?.stopPropagation?.();
          return;
        }
        if (button === GamepadButton.BUMPER_LEFT || button === GamepadButton.BUMPER_RIGHT) {
          event?.preventDefault?.();
          bumpVolume(button === GamepadButton.BUMPER_RIGHT ? 1 : -1);
        }
        else if (button === GamepadButton.SECONDARY) {
          // AJ4: X opens Up Next, and closes it again.
          const action = drawerAction("secondary", { open: drawerOpenRef.current, atRightmostTransport: false, hasRows: queueRows.length > 0 });
          if (action !== "none") event?.preventDefault?.();
          if (action === "open") openDrawer();
          else if (action === "close") closeDrawer();
        }
        else if (button === GamepadButton.OPTIONS) {
          event?.preventDefault?.();
          toggleLyrics();
        }
        else if (button === GamepadButton.SELECT) {
          // Core 3.4.28 (BA2 / BC6): the page keeps the press (nothing above it acts on Select here).
          event?.preventDefault?.();
          event?.stopPropagation?.();
          nextVisualEffect();
        }
        else if (button === GamepadButton.TRIGGER_LEFT) {
          if (canUsePrevious) void runAction(() => localMusicFullscreen ? localAudioPlayer.command("previous") : python.previousTrack());
        }
        else if (button === GamepadButton.TRIGGER_RIGHT) {
          if (canUseNext) void runAction(() => localMusicFullscreen ? localAudioPlayer.command("next") : python.nextTrack());
        }
        else if (button === GamepadButton.RSTICK_CLICK) {
          if (canUsePlayPause) void runAction(() => localMusicFullscreen ? localAudioPlayer.command("play_pause") : python.playPause());
        }
        // Option B: every control is reachable with the D-pad while the controls show (the right stick spins the 3D
        // effect).
      }}
      style={{
        position: "fixed",
        inset: 0,
        width: "100vw",
        height: "100vh",
        zIndex: 2147483647,
        background: "#000",
        color: "#fff",
        overflow: "hidden",
        outline: "none",
        ...coreVars,
      }}
    >
      <style>{CORE_ROOT_CSS}</style>
      <style>{`
        .npFullscreenRoot,
        .npFullscreenRoot * {
          box-sizing: border-box;
        }

        .npFullscreenRoot {
          position: fixed;
          inset: 0;
          width: 100vw;
          height: 100vh;
          z-index: 2147483647;
          background: #000;
          overflow: hidden;
          font-family: inherit;
        }

        ${fullscreenChromeCssSelectors()} {
          opacity: 0 !important;
          pointer-events: none !important;
          visibility: hidden !important;
          transition: none !important;
        }

        .npFullscreenEffectLayer {
          position: absolute;
          inset: 0;
          pointer-events: none;
          overflow: hidden;
          z-index: 0;
        }

        .npFullscreenGlow {
          position: absolute;
          width: 58.8vw;
          height: 58.8vw;
          min-width: 588px;
          min-height: 588px;
          border-radius: 999px;
          background: radial-gradient(circle, color-mix(in srgb, var(--mix-glow-warm, #E0314A) 36%, transparent) 0%, color-mix(in srgb, var(--mix-glow-warm, #E0314A) 16%, transparent) 28%, transparent 67%);
          filter: blur(40px);
          opacity: 0.94;
          animation:
            npFullscreenGlowDrift 18.5s ease-in-out infinite alternate,
            npFullscreenGlowHueWarm 58s linear infinite alternate;
          will-change: transform, filter;
        }

        .npFullscreenGlow:nth-child(1) {
          left: 7vw;
          top: -4vh;
        }

        .npFullscreenGlow:nth-child(2) {
          right: 3vw;
          top: 13vh;
          width: 49vw;
          height: 49vw;
          background: radial-gradient(circle, color-mix(in srgb, var(--mix-glow-cool, #D6DCE4) 36%, transparent) 0%, color-mix(in srgb, var(--mix-glow-cool, #D6DCE4) 16%, transparent) 28%, transparent 67%);
          animation:
            npFullscreenGlowDrift 23.8s ease-in-out infinite alternate-reverse,
            npFullscreenGlowHueCool 64s linear infinite alternate;
          opacity: 0.74;
        }

        .npOceanLayer {
          background: #000;
        }

        .npOceanCanvas {
          position: absolute;
          left: 50%;
          top: 50%;
          width: min(42.5vw, 476px);
          height: min(42.5vw, 476px);
          transform: translate3d(10%, -50%, 0);
        }

        .npParticleLayer {
          background: #000;
        }

        .npParticleCanvas {
          position: absolute;
          inset: 0;
          display: block;
          width: 100%;
          height: 100%;
        }

        .npReactiveParticlesLayer {
          background: #000;
        }

        .npReactiveParticlesCanvas {
          position: absolute;
          inset: 0;
          display: block;
          width: 100%;
          height: 100%;
        }

        .npFullscreenNoise {
          position: absolute;
          inset: 0;
          pointer-events: none;
          z-index: 1;
          opacity: 0.24;
          mix-blend-mode: screen;
          background-image:
            radial-gradient(circle, rgba(255,255,255,0.2) 0, rgba(255,255,255,0.2) 0.11px, transparent 0.23px),
            radial-gradient(circle, rgba(214,220,228,0.12) 0, rgba(214,220,228,0.12) 0.1px, transparent 0.22px),
            radial-gradient(circle, rgba(214,220,228,0.1) 0, rgba(214,220,228,0.1) 0.1px, transparent 0.22px);
          background-position: 0 0, 0.45px 0.65px, 0.9px 0.25px;
          background-size: 1px 1px, 1.25px 1.25px, 1.55px 1.55px;
        }

        .npCoverBlurLayer {
          background: #000;
        }

        .npCoverBlurImage {
          position: absolute;
          left: 50%;
          top: 50%;
          width: 126vmax;
          height: 126vmax;
          max-width: none;
          object-fit: cover;
          border-radius: 999px;
          opacity: 0.78;
          filter: blur(70px) saturate(1.68) brightness(0.72);
          transform: translate3d(-50%, -50%, 0) rotate(0deg) scale(1.13);
          animation: npCoverBlurSpin 118s linear infinite;
          will-change: transform;
          backface-visibility: hidden;
          transform-origin: 50% 50%;
          -webkit-transform-style: preserve-3d;
          -webkit-mask-image: radial-gradient(circle, black 0%, black 48%, rgba(0,0,0,0.74) 62%, transparent 78%);
          mask-image: radial-gradient(circle, black 0%, black 48%, rgba(0,0,0,0.74) 62%, transparent 78%);
        }




        .npFullscreenControlsHidden .npFullscreenControls {
          opacity: 0 !important;
          pointer-events: none;
        }

        .npFullscreenView-effectOnly .npFsBrand,
        .npFullscreenView-clockOnly .npFsBrand,
        .npFullscreenView-noClock .npFullscreenStatus,
        .npFullscreenView-clockOnly .npFullscreenCover,
        .npFullscreenView-clockOnly .npFullscreenMeta,
        .npFullscreenView-effectOnly .npFullscreenStatus,
        .npFullscreenView-effectOnly .npFullscreenCover,
        .npFullscreenView-effectOnly .npFullscreenMeta {
          opacity: 0 !important;
          pointer-events: none;
        }

        .npFullscreenEffectToast {
          position: absolute;
          right: clamp(64px, 5vw, 108px);
          top: calc(100vw / 1920 * 104);
          z-index: 8;
          max-width: 42vw;
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
          text-align: right;
          font-size: clamp(22px, 1.75vw, 34px);
          line-height: 1.1;
          font-weight: 700;
          color: rgba(255,255,255,.94);
          text-shadow: 0 2px 18px rgba(0,0,0,0.58);
          opacity: 0;
          transition: opacity .45s ease;
          pointer-events: none;
        }

        .npFullscreenEffectToastVisible {
          opacity: 1;
          transition: opacity .1s ease;
        }














        @keyframes npFullscreenGlowDrift {
          from { transform: translate3d(-6vw, -3vh, 0) rotate(0deg) scale(0.92); }
          to { transform: translate3d(7vw, 5vh, 0) rotate(22deg) scale(1.08); }
        }

        @keyframes npFullscreenGlowHueWarm {
          from { filter: blur(40px) hue-rotate(0deg) saturate(1); }
          50% { filter: blur(40px) hue-rotate(34deg) saturate(1.12); }
          to { filter: blur(40px) hue-rotate(-18deg) saturate(1.08); }
        }

        @keyframes npFullscreenGlowHueCool {
          from { filter: blur(40px) hue-rotate(0deg) saturate(1); }
          50% { filter: blur(40px) hue-rotate(-58deg) saturate(1.18); }
          to { filter: blur(40px) hue-rotate(38deg) saturate(1.1); }
        }

        @keyframes npCoverBlurSpin {
          from { transform: translate3d(-50%, -50%, 0) rotate(0deg) scale(1.13); }
          to { transform: translate3d(-50%, -50%, 0) rotate(360deg) scale(1.13); }
        }

        @media (max-width: 980px), (max-height: 720px) {
          .npFullscreenGlow {
            min-width: 448px;
            min-height: 448px;
          }
        }
      `}</style>

      <div
        className={`npFullscreenRoot npFullscreenView-standard${lyricsShown ? " npFsLyricsShown" : ""}${controlsFadedOut ? " npFullscreenControlsHidden" : ""}${justListening ? " npFsListening" : ""}${drawerOpen ? " npFsDrawerOpen" : ""}`}
        style={{ ["--amu" as any]: "calc(100vw / 1920)" } as CSSProperties}
        onPointerDown={pointerActivity}
        onPointerMove={pointerActivity}
        {...({ "data-np-idle-ms": IDLE_MS } as any)}
      >
        {coreClass || fullscreenEffect === "starfield" ? <MixStars /> : null}
        <style>{CORE_PARTS_CSS}</style>
        <style>{FULLSCREEN_CORE_CSS}</style>
        <style>{LYRICS_CSS}</style>
        <EffectLayerBoundary key={fullscreenEffect}>
          <FullscreenEffectLayer
            effect={fullscreenEffect}
            coverUrl={coverUrl}
            isPlaying={isPlaying}
            useLocalAudio={localMusicFullscreen}
            center={stageCenterRef}
          />
        </EffectLayerBoundary>
        {fullscreenEffect === "energySaver" && (artistBackdrop || coverUrl) ? (
          <div className="npFullscreenBackdrop" aria-hidden="true">
            <img src={artistBackdrop || coverUrl} alt="" referrerPolicy="no-referrer" style={artistBackdrop ? undefined : { filter: "blur(40px) saturate(1.2)", transform: "scale(1.15)" }} />
          </div>
        ) : null}
        {fullscreenEffect === "glow" || fullscreenEffect === "coverBlur" ? (
          <div className="npFullscreenNoise" aria-hidden="true" />
        ) : null}

        <Focusable className="npFsTop" flow-children="horizontal">
          <div className="npFsBrand npFullscreenControlsFade">
            <CassetteIcon size={u(22)} />
            <span>{PLUGIN_DISPLAY_NAME}{sourceLabel ? <b>{` · ${sourceLabel}`}</b> : null}</span>
          </div>
          <Focusable className="npFsLinks npFullscreenControlsFade" flow-children="horizontal">
            {fullscreenService === "appleMusic" ? (
              <Focusable className="amFocus amGhost" noFocusRing role="button" onActivate={guarded(navigateToFullscreenSettings)} onOKActionDescription={ytT.settings}><FiSettings size="1em" />{ytT.settings}</Focusable>
            ) : <>
              <Focusable className="amFocus amGhost" noFocusRing role="button" onActivate={guarded(() => openPage(true))} onOKActionDescription={ytT.search}><FiSearch size="1em" />{ytT.search}</Focusable>
              <Focusable className="amFocus amGhost" noFocusRing role="button" onActivate={guarded(() => openPage(false))} onOKActionDescription={ytT.library}><FiGrid size="1em" />{ytT.library}</Focusable>
            </>}
          </Focusable>
          <div className="npFullscreenStatus">
            {fullscreenWeather ? <span className="npFullscreenStatusWeather">{fullscreenWeather} · </span> : null}
            <span>{fullscreenTime}</span>
          </div>
        </Focusable>

        <div className={`npFullscreenEffectToast${effectToastVisible ? " npFullscreenEffectToastVisible" : ""}`} aria-hidden="true">
          {effectToastLabel}
        </div>

        {/* AJ3: the album words at the top left, under the AWESOME MIX header. */}
        <div className="npFsWords npFullscreenMeta">
          <div className="npFullscreenLabel">{current ? qT.nowPlaying : " "}</div>
          <h1 className="npFullscreenTitle amTwoLines">{title}</h1>
          <p className="npFullscreenText amOneLine">{artist}</p>
          <p className="npFullscreenText npFullscreenAlbum amOneLine">{album}</p>
        </div>

        {/* 3.4.26 (AN4): lyrics at the left under the album words (YouTube Music songs). Core 3.4.27 (AV4): only while shown (Y). */}
        {localMusicFullscreen && lyricsShown ? (
          <LyricsPanel
            track={audio.track}
            position={Number(audio.position || 0)}
            playing={isPlaying}
            rate={Number(audio.playbackRate || 1)}
            labels={{ lyrics: qT.lyrics, readAll: qT.lyricsReadAll, none: qT.lyricsNone, loading: qT.lyricsLoading, close: qT.lyricsClose }}
            readAllRef={lyricsReadAllRef}
            onRightEdge={focusPlayPauseSoon}
            onOpenChange={(open) => idleRef.current!.hold("lyrics", open)}
          />
        ) : null}

        {/* AJ2: the Centered Stage, the cover in the halo and the controls stacked under it. */}
        <div className="npFsStage">
          <div className="npFullscreenCover">
            {coverUrl && coverUrl.trim() ? (
              <img src={coverUrl} alt="" style={{ width: "100%", height: "100%", display: "block", objectFit: "cover" }} />
            ) : (
              <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: CORE.gunmetalRaised, color: "rgba(214,220,228,.35)" }}>
                <FaMusic size="1em" style={{ fontSize: u(80) }} />
              </div>
            )}
          </div>

          <div className="npFullscreenControls npFullscreenControlsFade">
            <ThinProgress position={Number(current?.position || 0)} length={Number(current?.length || 0)} playing={isPlaying} sampledAt={Date.now()} rate={localMusicFullscreen ? audio.playbackRate : 1} />
            <Focusable className="npFullscreenControlChain" flow-children="vertical">
              {localMusicFullscreen && audio.track ? (
                <Focusable flow-children="horizontal" className="npFullscreenSeek" onFocus={adjusting(true)} onBlur={adjusting(false)}>
                  <Focusable className="amFocus amIcon" noFocusRing role="button" aria-label={formatTranslation(t.seekBackLabel, { seconds: isPodcastEpisode(audio.track) ? 15 : 10 })} onActivate={guarded(() => localAudioPlayer.seekBy(-(isPodcastEpisode(audio.track) ? 15 : 10) * 1000))}>
                    <FiRotateCcw size="1em" />&nbsp;{isPodcastEpisode(audio.track) ? 15 : 10} s
                  </Focusable>
                  {isPodcastEpisode(audio.track) ? (
                    <Focusable className="amFocus amIcon" noFocusRing role="button" aria-label={t.playbackSpeedLabel} onActivate={guarded(() => localAudioPlayer.cyclePodcastSpeed())}>
                      {`${Number(Number(audio.playbackRate || 1).toFixed(2))}×`}
                    </Focusable>
                  ) : null}
                  <Focusable className="amFocus amIcon" noFocusRing role="button" aria-label={formatTranslation(t.seekForwardLabel, { seconds: isPodcastEpisode(audio.track) ? 30 : 10 })} onActivate={guarded(() => localAudioPlayer.seekBy((isPodcastEpisode(audio.track) ? 30 : 10) * 1000))}>
                    {isPodcastEpisode(audio.track) ? 30 : 10} s&nbsp;<FiRotateCw size="1em" />
                  </Focusable>
                </Focusable>
              ) : null}
              <ControlRow
                playRef={playPauseRef}
                playing={isPlaying}
                shuffleActive={shuffleOn}
                repeatMode={repeatMode}
                canPrevious={canUsePrevious}
                canNext={canUseNext}
                canPlay={canUsePlayPause}
                canShuffle={!busy && Boolean(current?.canShuffle)}
                canRepeat={!busy && Boolean(current?.canRepeat)}
                onShuffle={guarded(() => run("shuffle"))}
                onPrevious={guarded(() => run("previous"))}
                onPlayPause={guarded(() => run("play_pause"))}
                onNext={guarded(() => run("next"))}
                onRepeat={guarded(() => run("repeat"))}
                playSize={88}
                iconSize={30}
                padding={0}
                centered
                gap={34}
                labels={{ shuffle: ytT.shuffle, previous: qT.previous, playPause: qT.playPause, next: qT.next, repeat: ytT.repeat }}
                like={like.show ? { liked: like.liked, onToggle: guarded(like.toggle), label: qT.like, labelLiked: qT.unlike } : undefined}
                onRightEdge={queueRows.length ? openDrawerFromEdge : undefined}
                onLeftEdge={() => { if (wakeOnInput()) return; if (!lyricsShown) return; try { lyricsReadAllRef.current?.focus?.(); } catch { /* keep focus */ } }}
                lyrics={localMusicFullscreen && lyricsVideoId(audio.track) ? { shown: lyricsShown, onToggle: guarded(toggleLyrics), label: qT.lyricsShow, labelShown: qT.lyricsHide } : undefined}
              />
            </Focusable>
            <div className="npFullscreenVolume" onFocus={adjusting(true)} onBlur={adjusting(false)}>
              <SlimVolume value={shownVolume} label={qT.musicVolume} enabled={Boolean(current)} onStep={(direction) => changeVolume(steppedVolume(volumeValueRef.current, direction))} onSet={changeVolume} />
            </div>
          </div>
        </div>

        {/* AJ4: Up Next, a drawer at the right; its rows exist only while it is open, so focus cannot wander into it. */}
        <Focusable
          className="npFsDrawer"
          flow-children="vertical"
          aria-hidden={!drawerOpen}
          onButtonDown={(event: any) => {
            if (drawerAction(event?.detail?.button === GamepadButton.DIR_LEFT ? "left" : "right", { open: drawerOpenRef.current, atRightmostTransport: false, hasRows: true }) === "close") {
              event?.preventDefault?.();
              event?.stopPropagation?.();
              closeDrawer();
            }
          }}
          onCancelButton={(event: any) => { event?.stopPropagation?.(); if (drawerAction("cancel", { open: drawerOpenRef.current, atRightmostTransport: false, hasRows: true }) === "close") closeDrawer(); }}
        >
          {drawerOpen || drawerLeaving ? <>
            <div style={{ display: "flex", alignItems: "baseline", padding: `0 ${u(24)} ${u(10)} ${u(28)}` }}>
              <span className="amLabel">{qT.upNext}</span>
              {queueAlbum ? <span className="amOneLine" style={{ marginLeft: "auto", fontSize: u(14), color: CORE.hint, maxWidth: "60%" }}>{formatTranslation(qT.fromAlbum, { album: queueAlbum })}</span> : null}
            </div>
            {drawerOpen ? (
              <Focusable className="amHairList npFsDrawerList" flow-children="vertical">
                {queueRows.map((row, index) => (
                  <Focusable
                    key={`${row.track?.id}-${row.queueIndex}`}
                    ref={(element: any) => { drawerRowRefs.current[index] = element as HTMLElement | null; }}
                    className={`amFocus amRow npFsQueueRow${row.playing ? " npFsQueuePlaying" : ""}`}
                    noFocusRing
                    role="button"
                    aria-label={displayTrackNames(row.track).title}
                    aria-current={row.playing ? "true" : undefined}
                    onActivate={() => void localAudioPlayer.playIndex(row.queueIndex).catch(() => undefined)}
                    onOKActionDescription={ytT.play}
                  >
                    {drawerRowContent(row)}
                  </Focusable>
                ))}
              </Focusable>
            ) : (
              // Sliding out: the same rows, drawn only (focus is back on Play/Pause).
              <div className="amHairList npFsDrawerList" aria-hidden="true">
                {queueRows.map((row) => <div key={`${row.track?.id}-${row.queueIndex}`} className={`amRow npFsQueueRow${row.playing ? " npFsQueuePlaying" : ""}`}>{drawerRowContent(row)}</div>)}
              </div>
            )}
          </> : null}
        </Focusable>

        {/* Core 3.4.27 (AV4): L1 / R1 volume, X Up Next, Y Lyrics (the Layout button and the effect chip are gone);
            Core 3.4.28 (BA2): Select Effect before B. */}
        <div className="npFullscreenFooter npFullscreenControlsFade">
          {fullscreenLegend({ upNext: localMusicFullscreen, lyrics: localMusicFullscreen, labels: { volume: t.volume, previous: qT.previous, next: qT.next, upNext: qT.upNext, lyrics: qT.lyrics, effect: qT.effect, back: qT.back } }).map(([pads, label]) => (
            <span key={pads.join("")} style={{ display: "inline-flex", alignItems: "center", gap: u(10) }}>{pads.map((pad) => <span key={pad} className={pad === SELECT_PAD ? "npFullscreenPadRound npFullscreenPadWide" : "npFullscreenPadRound"}>{pad}</span>)}{label}</span>
          ))}
        </div>

        {/* AJ1: Just Listening's crimson progress hairline along the bottom edge. */}
        <div className="npFsHairline" aria-hidden="true">
          {Number(current?.length || 0) > 0 ? <SmoothProgressFill position={Number(current?.position || 0)} duration={Number(current?.length || 0)} playing={isPlaying} sampledAt={Date.now()} rate={localMusicFullscreen ? audio.playbackRate : 1} style={{ height: "100%", background: CORE.crimson }} /> : null}
        </div>
      </div>
    </Focusable>
  );
}

function LocalMusicBigPictureRoute() {
  useLayoutEffect(() => {
    retainFullscreenChromeSuppression();
    return () => releaseFullscreenChromeSuppression();
  }, []);
  return <LocalMusicBigPicture onExit={navigateBackFromBigPicture} onOpenVisualizer={navigateToFullscreenFromPage} onOpenSettings={navigateToFullscreenSettings} renderSettings={() => <FullscreenSettingsBody inline onSourceChanged={navigateBackToQamFromSettings} />} />;
}

function YouTubeMusicBigPictureRoute() {
  useLayoutEffect(() => {
    retainFullscreenChromeSuppression();
    return () => releaseFullscreenChromeSuppression();
  }, []);
  return <YouTubeMusicBigPicture onExit={navigateBackFromBigPicture} onOpenVisualizer={navigateToFullscreenFromPage} onOpenSettings={navigateToFullscreenSettings} speedDial={(signedOut) => <SpeedDialGrid variant="full" signedOut={signedOut} headerExtra={<SoundtrackTag />} />} renderSettings={() => <FullscreenSettingsBody inline onSourceChanged={navigateBackToQamFromSettings} />} />;
}

// Plain stacked option buttons (one under another) with a check on the active
// one. We deliberately avoid a Steam modal/dropdown: in the QAM it could pop the
// route back to the plugin start and in Big Picture the reopened modal was
// invisible. A simple focusable list is reliable everywhere and gamepad-friendly.
function SettingsChoiceButton(props: {
  options: { key: string; label: string }[];
  current: string;
  onSelect: (key: string) => void;
}) {
  const core = Boolean(useCoreRoot().coreClass);
  return (
    <Focusable style={{ ...centeredColumnStyle, gap: "6px" }} flow-children="vertical">
      {props.options.map((option) => (
        <DialogButton
          key={option.key}
          className={`amChoice${props.current === option.key ? " amSelected" : ""}`}
          style={{ ...wideButtonStyle, opacity: props.current === option.key ? 1 : 0.58 }}
          onClick={() => props.onSelect(option.key)}
        >
          <span style={settingsButtonContentStyle}>
            <span>{option.label}</span>
            <span style={settingsCheckStyle}>{props.current === option.key && !core ? <FaCheck /> : null}</span>
          </span>
        </DialogButton>
      ))}
    </Focusable>
  );
}

function ParticleResolutionSelector() {
  const t = useTranslations();
  const options = [
    { data: "1", label: "1×" },
    { data: "1.5", label: "1.5×" },
    { data: "2", label: "2×" },
    { data: "3", label: "3×" },
  ];
  const [current, setCurrent] = useState<string>(() => {
    try { return window.localStorage.getItem(PARTICLE_RESOLUTION_KEY) || "2"; } catch { return "2"; }
  });
  const choose = (value: string) => {
    setCurrent(value);
    try { window.localStorage.setItem(PARTICLE_RESOLUTION_KEY, value); } catch { /* storage unavailable */ }
    if (typeof window !== "undefined") window.dispatchEvent(new Event(PARTICLE_RESOLUTION_EVENT));
    void particlePixelRatio();
  };
  return (
    <>
      <div style={{ height: "12px" }} />
      <div style={{ ...settingsGroupLabelStyle, marginBottom: "6px" }}>{t.settingsParticleResolution}</div>
      <SettingsChoiceButton options={options.map((option) => ({ key: option.data, label: option.label }))} current={current} onSelect={choose} />
    </>
  );
}

// Fullscreen-effect chooser shared by the QAM and fullscreen settings menus.
// A Steam modal is used instead of a context menu: context-menu teardown can
// pop the QAM route or strand focus in Big Picture after closing the selector.
function FullscreenEffectDropdown(props: { value: FullscreenEffectKey; onChange: (key: FullscreenEffectKey) => void }) {
  const t = useTranslations();
  return (
    <SettingsChoiceButton
      options={fullscreenEffects.map((effect) => ({ key: effect.key, label: formatEffectLabel(t, effect.key) }))}
      current={props.value}
      onSelect={(key) => props.onChange(key as FullscreenEffectKey)}
    />
  );
}

// The fullscreen controller-command legend, shared by the QAM and fullscreen
// settings menus so both list the same mappings.
function FullscreenControlsLegend() {
  const t = useTranslations();
  return (
    <div style={{ width: "100%", padding: "10px 12px", boxSizing: "border-box", borderRadius: "8px", background: "var(--mix-surface, rgba(255,255,255,0.045))", border: "1px solid var(--mix-line, rgba(255,255,255,0.08))", fontSize: "0.78em", lineHeight: 1.5 }}>
      {([
        [["L1", "R1"], t.fsLegendVolume],
        [["L2"], t.fsLegendPrev],
        [["R2"], t.fsLegendNext],
        [["R3"], t.fsLegendPlayPause],
        [["X"], t.fsLegendUpNext],
        [["Y"], t.fsLegendLyrics],
        [[SELECT_PAD], t.fsLegendEffect],
        [["B"], t.back],
      ] as [string[], string][]).map(([buttons, label], index) => (
        <div key={index} style={{ display: "flex", alignItems: "center", gap: "8px", padding: "4px 0", borderTop: index === 0 ? undefined : "1px solid var(--mix-line, rgba(255,255,255,0.06))" }}>
          <span style={{ display: "flex", gap: "4px", flexWrap: "wrap", minWidth: "92px" }}>
            {buttons.map((b) => <span key={b} style={legendChipStyle}>{b}</span>)}
          </span>
          <span style={{ flex: 1, opacity: 0.86 }}>{label}</span>
        </div>
      ))}
    </div>
  );
}

// An on/off setting's state: Core's crimson pill toggle, in every theme (Core 3.4.8: no
// homemade check marks for on/off settings).
function SettingMark({ on }: { on: boolean; core?: boolean }) {
  return <span className={`amToggleRail${on ? " amToggleOn" : ""}`} aria-hidden="true"><span /></span>;
}

function FullscreenSettingsRoute() {
  return <FullscreenSettingsBody />;
}

/**
 * Awesome Mix's settings on a full screen. As its own page (the Settings route) it has a Back
 * button and B leaves; `inline` draws only the cards, as the Settings peer tab of the
 * full-screen page (Core 3.4.8), and a source change hands back to Quick Access.
 */
function FullscreenSettingsBody({ inline = false, onSourceChanged }: { inline?: boolean; onSourceChanged?: () => void }) {
  const t = useTranslations();
  // Option B: Quick Access has no Settings tab any more, so every setting (Appearance included) lives here.
  const theme = useMixTheme();
  const { coreVars, coreClass } = useCoreRoot();
  const core = Boolean(coreClass);
  const [enabledAppKeys, setEnabledAppKeys] = useState<MusicAppKey[]>(loadEnabledAppKeys);
  const [coverSource, setCoverSourceState] = useState<CoverSource>("online");
  const [fullscreenEffect, setFullscreenEffectState] = useState<FullscreenEffectKey>(loadFullscreenEffect);
  const [topbar, setTopbar] = useState(false);
  const [topbarLeft, setTopbarLeft] = useState(false);
  const [duckGames, setDuckGames] = useState<boolean>(duckForGamesEnabled);
  const [offerSoundtrack, setOfferSoundtrack] = useState<boolean>(() => soundtrackOfferEnabled(soundtrackStorage()));
  const soundtrackText = getTranslations("soundtrack");
  const [restartingServices, setRestartingServices] = useState(false);
  const [exportingDiagnostics, setExportingDiagnostics] = useState(false);
  const [sourceBehavior, setSourceBehavior] = useState<SourceBehaviorSettings>(defaultSourceBehaviorSettings);
  const initialServiceRef = useRef<MusicAppKey>(loadEnabledAppKeys()[0]);
  const sourceChangedRef = useRef(false);
  const backLabel = t.back;
  const settingsLabel = t.settingsLabel;
  const topbarTrackLabel = t.topbarTrack;
  const topbarLeftLabel = t.topbarLeft;
  const leaveSettings = useCallback(() => {
    if (sourceChangedRef.current) navigateBackToQamFromSettings();
    else navigateBackFromFullscreen();
  }, []);

  useLayoutEffect(() => {
    if (inline) return;
    retainFullscreenChromeSuppression();
    return () => releaseFullscreenChromeSuppression();
  }, [inline]);

  useEffect(() => {
    void python.getCoverSource().then((source) => setCoverSourceState(source === "windows" ? "windows" : "online")).catch(() => {});
    void python.getTopbarEnabled().then((value) => setTopbar(Boolean(value))).catch(() => {});
    void python.getTopbarLeft().then((value) => setTopbarLeft(Boolean(value))).catch(() => {});
    void python.getSourceBehaviorSettings().then(setSourceBehavior).catch(() => {});
  }, []);

  useEffect(() => {
    if (inline) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      leaveSettings();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [leaveSettings, inline]);

  const toggleApp = (key: MusicAppKey) => {
    if (key === "localMusic" || key === "youtubeMusic") {
      const playingSource = String(localAudioPlayer.getSnapshot().track?.sourceKey ?? "localMusic");
      if (playingSource !== key) localAudioPlayer.stop();
      void python.pauseExternalPlayback().catch(() => false);
    } else localAudioPlayer.stop();
    const next: MusicAppKey[] = [key];
    sourceChangedRef.current = key !== initialServiceRef.current;
    setEnabledAppKeys(next);
    saveEnabledAppKeys(next);
    void python.reportDiagnosticEvent("settings", "source_selected", { source: key, surface: "big-picture-settings" }).catch(() => {});
    void python.setActiveService(key).catch((error) => {
      void python.reportDiagnosticEvent("settings", "source_select_failed", { source: key, error: String(error?.message ?? error) }).catch(() => {});
    });
    if (inline && sourceChangedRef.current) onSourceChanged?.();
  };
  const selectCover = (source: CoverSource) => {
    setCoverSourceState(source);
    void python.setCoverSource(source).catch(() => {});
  };
  const selectEffect = (effect: FullscreenEffectKey) => {
    setFullscreenEffectState(effect);
    saveFullscreenEffect(effect);
  };
  const restartServices = async () => {
    if (restartingServices) return;
    setRestartingServices(true);
    try {
      const result = await python.restartPluginServices();
      toaster.toast({
        title: PLUGIN_DISPLAY_NAME,
        body: result?.ok
          ? t.restartServicesSuccess
          : `${t.restartServicesFailed}${result?.message ? `: ${localizeRuntimeMessage(result.message)}` : ""}`,
        duration: 3400,
      });
    } catch (error: any) {
      toaster.toast({
        title: PLUGIN_DISPLAY_NAME,
        body: `${t.restartServicesFailed}: ${localizeRuntimeMessage(error?.message ?? String(error))}`,
        duration: 3600,
      });
    } finally {
      setRestartingServices(false);
    }
  };

  const exportDiagnostics = async () => {
    if (exportingDiagnostics) return;
    setExportingDiagnostics(true);
    try {
      const result = await python.exportDiagnosticLog();
      toaster.toast({
        title: PLUGIN_DISPLAY_NAME,
        body: result?.ok
          ? formatTranslation(t.diagnosticLogExported, { path: result.path || "Downloads" })
          : `${t.diagnosticLogExportFailed}${result?.error ? `: ${result.error}` : ""}`,
        duration: result?.ok ? 5200 : 3800,
      });
    } catch (error: any) {
      toaster.toast({ title: PLUGIN_DISPLAY_NAME, body: `${t.diagnosticLogExportFailed}: ${error?.message ?? String(error)}`, duration: 3800 });
    } finally {
      setExportingDiagnostics(false);
    }
  };

  const updateSourceBehavior = async (next: python.SourceBehaviorSettings) => {
    setSourceBehavior(next);
    try {
      setSourceBehavior(await python.setSourceBehaviorSettings(next.autoLaunch, next.closeOnSwitch));
    } catch {
      void python.getSourceBehaviorSettings().then(setSourceBehavior).catch(() => {});
    }
  };

  const card: CSSProperties = {
    width: "100%",
    minWidth: 0,
    boxSizing: "border-box",
    borderRadius: "10px",
    border: "1px solid var(--mix-line, rgba(255,255,255,.10))",
    background: "var(--mix-surface, linear-gradient(145deg,rgba(255,255,255,.085),rgba(255,255,255,.035)))",
    backdropFilter: "var(--mix-backdrop, blur(24px))",
    padding: "20px",
    boxShadow: "var(--mix-shadow, 0 22px 70px rgba(0,0,0,.28))",
    overflow: "hidden",
  };
  const heading: CSSProperties = { margin: "0 0 14px", fontSize: "20px", fontWeight: 650 };
  const optionButton: CSSProperties = { width: "100%", minWidth: "100%", height: "46px", minHeight: "46px", marginBottom: "8px", padding: 0 };
  const optionContent: CSSProperties = { width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "0 12px", boxSizing: "border-box", textAlign: "left" };

  return (
    <Focusable
      className={`${inline ? "" : "npFullscreenRoot "}npFullscreenSettings${inline ? " npFullscreenSettingsInline" : ""}${coreClass}`}
      flow-children="vertical"
      onCancel={inline ? undefined : leaveSettings}
      onCancelButton={inline ? undefined : leaveSettings}
      style={inline
        ? { width: "100%", color: "#fff", ...coreVars }
        : { position: "fixed", inset: 0, width: "100vw", height: "100vh", zIndex: 2147483647, overflowY: "auto", overflowX: "hidden", background: "var(--mix-bg, radial-gradient(circle at 10% 0%, rgba(224,49,74,.16), transparent 34%), #090909)", color: "#fff", padding: "28px 48px 120px", scrollPaddingBottom: 100, ...coreVars }}
    >
      {!inline && core ? <MixStars /> : null}
      <style>{CORE_ROOT_CSS}</style>
      <style>{`
        .npFullscreenSettings,.npFullscreenSettings *{box-sizing:border-box}
        .npFullscreenSettings button{transition:background 120ms ease,border-color 120ms ease,box-shadow 120ms ease!important}
        .npFullscreenSettings button:focus,.npFullscreenSettings button.gpfocus{transform:none!important;background:var(--mix-focus-bg, rgba(255,255,255,.13))!important;border-color:var(--mix-line, rgba(255,255,255,.26))!important;box-shadow:var(--mix-focus, 0 0 0 2px rgba(255,255,255,.72),0 0 22px rgba(255,255,255,.12))!important}
        .npFullscreenSettings .npSettingsShell{width:min(1680px,100%);margin:0 auto}
        .npFullscreenSettings .npSettingsGrid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:24px;align-items:start;width:100%}
        .npFullscreenSettings .npSettingsColumn{display:flex;flex-direction:column;gap:18px;min-width:0;width:100%}
        .npFullscreenSettings .npSettingsCard button,.npFullscreenSettings .npSettingsCard button *{color:#fff!important;text-align:left!important}
        .npFullscreenSettings .npSettingsCard button{font-size:16px!important}
        .npFullscreenSettings .npSettingsCard button>span{width:100%!important;box-sizing:border-box!important;justify-content:flex-start!important;text-align:left!important;font-size:1em!important;padding-left:12px!important;padding-right:12px!important}
        .npFullscreenSettings button.npLocalRemoveFolderButton>span{justify-content:center!important;padding:0!important}
        @media(max-width:1180px){.npFullscreenSettings .npSettingsGrid{grid-template-columns:1fr}}
      `}</style>
      <div className="npSettingsShell">
        {inline ? null : <DialogButton className="npLocalMinimalButton" style={{ width: "112px", minWidth: "112px", height: "38px", marginBottom: "18px" }} onClick={leaveSettings}>
          <span style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "7px" }}><FaArrowLeft size={12} /> {backLabel}</span>
        </DialogButton>}
        <div style={{ marginBottom: inline ? "18px" : "26px" }}>
          {inline ? null : <h1 style={{ margin: 0, fontSize: "42px", letterSpacing: "-.035em" }}>{settingsLabel}</h1>}
          <div style={core ? { marginTop: 4, color: CORE.hint } : { marginTop: 4, opacity: .52 }}>{PLUGIN_DISPLAY_NAME} · {PLUGIN_VOLUME}</div>
          <div style={core ? { marginTop: 2, color: CORE.hint, fontSize: "14px" } : { marginTop: 2, opacity: .42, fontSize: "14px" }}>{PLUGIN_CREDITS}</div>
        </div>

        <Focusable className="npSettingsGrid" flow-children="grid">
          <Focusable className="npSettingsColumn" flow-children="vertical">
            <section className="npSettingsCard" style={card}>
              <h2 style={heading}>{t.settingsApps}</h2>
              {musicApps.map((app) => {
                const Icon = app.Icon;
                const active = enabledAppKeys[0] === app.key;
                return <DialogButton key={app.key} className={`amChoice${active ? " amSelected" : ""}`} style={{ ...optionButton, opacity: active ? 1 : .58 }} onClick={() => toggleApp(app.key)}><span style={optionContent}><Icon /><span>{appDisplayLabel(app, t)}</span><span style={{ marginLeft: "auto" }}>{active && !core ? <FaCheck /> : null}</span></span></DialogButton>;
              })}
              <div style={{ marginTop: "14px" }}><SurroundUpmixControls /></div>
              <div style={{ margin: "14px 2px 7px", opacity: .62, lineHeight: 1.4 }}>{t.autoLaunchSourcesDescription}</div>
              <DialogButton className="amToggle" style={optionButton} onClick={() => void updateSourceBehavior({ ...sourceBehavior, autoLaunch: !sourceBehavior.autoLaunch })}><span style={optionContent}><span>{t.autoLaunchSources}</span><span style={{ marginLeft: "auto" }}><SettingMark on={sourceBehavior.autoLaunch} core={core} /></span></span></DialogButton>
              <div style={{ margin: "8px 2px 7px", opacity: .62, lineHeight: 1.4 }}>{t.closeSourcesOnSwitchDescription}</div>
              <DialogButton className="amToggle" style={optionButton} onClick={() => void updateSourceBehavior({ ...sourceBehavior, closeOnSwitch: !sourceBehavior.closeOnSwitch })}><span style={optionContent}><span>{t.closeSourcesOnSwitch}</span><span style={{ marginLeft: "auto" }}><SettingMark on={sourceBehavior.closeOnSwitch} core={core} /></span></span></DialogButton>
            </section>

            <section className="npSettingsCard" style={card}>
              <h2 style={heading}>{t.settingsCoverSource}</h2>
              {(["online", "windows"] as CoverSource[]).map((source) => {
                const active = coverSource === source;
                const label = source === "online" ? (t.coverSourceOnline) : (t.coverSourceWindows);
                return <DialogButton key={source} className={`amChoice${active ? " amSelected" : ""}`} style={{ ...optionButton, opacity: active ? 1 : .58 }} onClick={() => selectCover(source)}><span style={optionContent}><span>{label}</span><span style={{ marginLeft: "auto" }}>{active && !core ? <FaCheck /> : null}</span></span></DialogButton>;
              })}
            </section>

            <section className="npSettingsCard" style={card}>
              <h2 style={heading}>{t.settingsFullscreenEffect}</h2>
              <FullscreenEffectDropdown value={fullscreenEffect} onChange={selectEffect} />
              <ParticleResolutionSelector />
            </section>

            <section className="npSettingsCard" style={card}>
              <h2 style={heading}>{t.settingsFullscreenControls}</h2>
              <FullscreenControlsLegend />
            </section>

            <section className="npSettingsCard" style={card}>
              <h2 style={heading}>{t.appearanceSection}</h2>
              <SettingsChoiceButton
                options={[
                  { key: "core", label: t.themeCore },
                  { key: "steam", label: t.matchSteamTheme },
                  { key: "service", label: t.themeServiceColours },
                ]}
                current={theme}
                onSelect={(key) => setMixTheme(key as MixTheme)}
              />
            </section>

            <section className="npSettingsCard" style={card}>
              <h2 style={heading}>{t.gamesSection}</h2>
              <DialogButton className="amToggle" style={optionButton} onClick={() => { const next = !duckGames; setDuckGames(next); setDuckForGames(next); }}><span style={optionContent}><span>{t.duckForGames}</span><span style={{ marginLeft: "auto" }}><SettingMark on={duckGames} core={core} /></span></span></DialogButton>
              <DialogButton className="amToggle" style={optionButton} onClick={() => { const next = !offerSoundtrack; setOfferSoundtrack(next); setSoundtrackOfferEnabled(soundtrackStorage(), next); }}><span style={optionContent}><span>{soundtrackText.offerSetting}</span><span style={{ marginLeft: "auto" }}><SettingMark on={offerSoundtrack} core={core} /></span></span></DialogButton>
              <div style={{ margin: "4px 0 8px", opacity: .58, lineHeight: 1.4 }}>{soundtrackText.offerSettingDescription}</div>
            </section>

            <section className="npSettingsCard" style={card}>
              <h2 style={heading}>{t.topbarSection}</h2>
              <DialogButton className="amToggle" style={optionButton} onClick={() => { const next = !topbar; setTopbar(next); void python.setTopbarEnabled(next); }}><span style={optionContent}><span>{topbarTrackLabel}</span><span style={{ marginLeft: "auto" }}><SettingMark on={topbar} core={core} /></span></span></DialogButton>
              <DialogButton className="amToggle" style={{ ...optionButton, opacity: topbar ? 1 : .58 }} disabled={!topbar} onClick={() => { const next = !topbarLeft; setTopbarLeft(next); void python.setTopbarLeft(next); }}><span style={optionContent}><span>{topbarLeftLabel}</span><span style={{ marginLeft: "auto" }}><SettingMark on={topbar && topbarLeft} core={core} /></span></span></DialogButton>
              <div style={{ margin: "12px 0 8px", opacity: .58, lineHeight: 1.4 }}>{t.restartServicesDescription}</div>
              <DialogButton style={optionButton} disabled={restartingServices} onClick={() => void restartServices()}><span style={optionContent}><FaSyncAlt className={restartingServices ? "npRestartSpin" : undefined} /> {t.restartServices}</span></DialogButton>
              <div style={{ margin: "14px 0 8px", opacity: .58, lineHeight: 1.4 }}>{t.diagnosticLogDescription}</div>
              <DialogButton style={optionButton} disabled={exportingDiagnostics} onClick={() => void exportDiagnostics()}><span style={optionContent}><FaFileAlt /> {t.exportDiagnosticLog}</span></DialogButton>
            </section>

            <section className="npSettingsCard" style={card}>
              <UpdateSettingsPanel titleStyle={heading} buttonStyle={optionButton} contentStyle={optionContent} />
            </section>
          </Focusable>

          <Focusable className="npSettingsColumn" flow-children="vertical">
            <section className="npSettingsCard" style={card}><LocalMusicSettingsPanel selectedService={enabledAppKeys[0] ?? "localMusic"} /></section>
            <section className="npSettingsCard" style={card}><YouTubeMusicSettingsPanel selectedService={enabledAppKeys[0] ?? "localMusic"} /></section>
            <section className="npSettingsCard" style={card}><FanartSettingsPanel /></section>
          </Focusable>
        </Focusable>
      </div>
    </Focusable>
  );
}

// Option B: Up next first (and open by default), then Speed Dial, Library and Podcasts. No Settings tab: Settings is a
// tab of the full-screen pages (and Apple Music's Now Playing page links to it). AC11: Search is part of the
// Library tab (its search field sits at the top), so there are four tabs.
type QamTab = "upNext" | "speedDial" | "library" | "podcasts" | "app";

/** A queued track's small cover for an Up next row. */
function QueueThumb({ track }: { track: any }) {
  return (
    <span className="amArt" style={{ position: "relative", display: "block", width: u(64), height: u(64), minWidth: 36, minHeight: 36, flex: "none", background: CORE.gunmetalRaised }}>
      {queueImage(track) ? <img src={queueImage(track)} alt="" referrerPolicy="no-referrer" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", display: "block" }} /> : null}
    </span>
  );
}

/**
 * Quick Access's Up next: the player's queue after the current track (Your Music and YouTube Music share the in-app
 * player), rows straight on the starfield with hairlines between them; A plays that track.
 */
// AC11 (Quick Access lag): the queue, its index and the track only. The player's state changes on every
// `timeupdate` (about four times a second), and Up next re-drew all of its rows each time.
type QueueSlice = { queue: any[]; index: number; track: any };
let queueSliceCache: QueueSlice | null = null;
function readQueueSlice(): QueueSlice {
  const state = localAudioPlayer.getSnapshot();
  const previous = queueSliceCache;
  if (previous && previous.queue === state.queue && previous.index === state.index && previous.track === state.track) return previous;
  queueSliceCache = { queue: state.queue, index: state.index, track: state.track };
  return queueSliceCache;
}

const QamUpNext = memo(function QamUpNext({ sourceKey }: { sourceKey: string }) {
  const audio = useSyncExternalStore(localAudioPlayer.subscribe, readQueueSlice, readQueueSlice);
  const ytT = useMemo(() => getTranslations("youtubeMusic"), []);
  const own = Boolean(audio.track) && String(audio.track?.sourceKey ?? "localMusic") === sourceKey;
  const items = own ? upNext(audio.queue, audio.index, 30) : [];
  if (!items.length) return <div style={{ padding: `${u(14)} ${u(16)}`, color: CORE.hint, fontSize: "max(13px, 0.8em)" }}>{ytT.queueEmpty}</div>;
  return (
    <Focusable className="npQamUpNext amHairList" flow-children="vertical" style={{ display: "flex", flexDirection: "column", width: "100%" }}>
      {items.map((track: any, index: number) => {
        const names = displayTrackNames(track);
        return (
          <CoreRow
            key={`${track?.id ?? track?.videoId ?? index}-${index}`}
            icon={<QueueThumb track={track} />}
            label={<>{names.title}{names.artist ? <span style={{ color: CORE.hint }}>{` · ${names.artist}`}</span> : null}</>}
            right={Number(track?.duration_ms) > 0 ? formatClock(Number(track.duration_ms)) : undefined}
            chevron={false}
            onActivate={() => void localAudioPlayer.playIndex(audio.index + 1 + index).catch(() => undefined)}
          />
        );
      })}
    </Focusable>
  );
});

async function qamSignIn() {
  await startYouTubeMusicSignIn();
  navigateToFullscreenSettings();
}

/**
 * The open Quick Access tab's content (AC11): only the open tab is mounted, and it is memoized on plain props,
 * so the panel's 900 ms player poll and the Now Playing card's updates never re-draw the list under them.
 */
const QamTabBody = memo(function QamTabBody({ tab, sourceKey, authState, signedOut, libraryVisible, podcastsVisible, localAlbumRequest, onSelectTab }: {
  tab: QamTab;
  sourceKey: string;
  authState: ReturnType<typeof useYtmAuthState>;
  signedOut: boolean;
  libraryVisible: boolean;
  podcastsVisible: boolean;
  localAlbumRequest: { id: string; title: string; nonce: number } | null;
  onSelectTab: (key: QamTab) => void;
}) {
  const qT = useMemo(() => getTranslations("qam"), []);
  const backToSpeedDial = useCallback(() => onSelectTab("speedDial"), [onSelectTab]);
  if (tab === "upNext") return <QamUpNext sourceKey={sourceKey} />;
  if (sourceKey === "localMusic") return <LocalMusicBrowser openAlbumRequest={localAlbumRequest} onOpenBigPicture={navigateToLocalMusicBigPicture} />;
  if (sourceKey !== "youtubeMusic") return null;
  const notice = signedOut ? (
    <div style={{ marginBottom: u(12) }}>
      <SignInNotice state={authState} expiredText={qT.signInExpired} signedOutText={qT.signedOut} buttonText={qT.signIn} onSignIn={() => void qamSignIn()} />
    </div>
  ) : null;
  if (tab === "speedDial") {
    // Speed Dial alone (AC11): the Home / Your playlists / New albums rows under it are gone (the full-screen
    // page's Home has them).
    return (
      <Focusable className="npQamYtm" flow-children="vertical" style={{ display: "flex", flexDirection: "column", width: "100%" }}>
        {notice}
        <SpeedDialGrid variant="qam" signedOut={signedOut} onOpenFull={navigateToYouTubeMusicBigPicture} />
      </Focusable>
    );
  }
  const view = tab as QamView;
  const needsAccount = view === "library" ? !libraryVisible : view === "podcasts" ? !podcastsVisible : false;
  return (
    <Focusable className="npQamYtm" flow-children="vertical" style={{ display: "flex", flexDirection: "column", width: "100%" }}>
      {notice}
      {needsAccount ? null : <YouTubeMusicQamView key={view} view={view} embedded onBack={backToSpeedDial} signedOut={signedOut} />}
    </Focusable>
  );
});

function Content() {
  const t = useTranslations();
  const [tab, setTab] = useState<QamTab>("upNext");
  const [localAlbumRequest, setLocalAlbumRequest] = useState<{ id: string; title: string; nonce: number } | null>(null);
  const [enabledAppKeys, setEnabledAppKeys] = useState<MusicAppKey[]>(loadEnabledAppKeys);
  const [activeServiceReady, setActiveServiceReady] = useState(false);
  const [coverSource, setCoverSource] = useState<CoverSource>("online");
  const [snapshot, setSnapshot] = useState<Snapshot>(emptySnapshot);
  const [snapshotAt, setSnapshotAt] = useState<number>(Date.now());
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [coverUrl, setCoverUrl] = useState<string>("");
  const [coverResolving, setCoverResolving] = useState<boolean>(false);
  const [appVolume, setAppVolume] = useState<number>(100);
  const [volumeReady, setVolumeReady] = useState<boolean>(false);
  const [activeAppRunning, setActiveAppRunning] = useState<boolean>(false);
  const [mediaVisible, setMediaVisible] = useState<boolean>(true);
  const [bottomGlowFadeTop, setBottomGlowFadeTop] = useState<number>(520);
  const qamRootRef = useRef<HTMLDivElement>(null);
  const ytT = useMemo(() => getTranslations("youtubeMusic"), []);
  const qT = useMemo(() => getTranslations("qam"), []);
  const speedDialTitle = useMemo(() => getTranslations("speedDial").title, []);
  useBoardUnit(qamRootRef, 520);
  const qamThemed = useQamThemeMatch();
  const { coreVars, coreClass } = useCoreRoot();
  const volumeWrapperRef = useRef<HTMLDivElement>(null);
  const refreshingRef = useRef<boolean>(false);
  const mediaKeyRef = useRef<string>("");
  const volumeCommitTimerRef = useRef<number>(0);
  const volumeValueRef = useRef<number>(100);
  const volumeInteractionAtRef = useRef<number>(0);
  const volumeCommitInFlightRef = useRef<boolean>(false);
  const volumeCommitQueuedRef = useRef<boolean>(false);
  const volumeCommitRetryRef = useRef<number>(0);
  const coverRequestRef = useRef<number>(0);
  const coverClearTimerRef = useRef<number>(0);
  const coverCacheRef = useRef<Map<string, string>>(new Map());
  const coverUrlRef = useRef<string>("");
  const coverIdentityRef = useRef<string>("");
  const volumeObservedRef = useRef<{ value: number; count: number }>({ value: -1, count: 0 });
  const sourceRefreshTimersRef = useRef<number[]>([]);
  const volumeApplyTimersRef = useRef<number[]>([]);
  const volumeAppliedRef = useRef(false);
  const stableCurrentRef = useRef<{ service: string; at: number; player: PlayerSnapshot } | null>(null);
  const sourceInteractionAtRef = useRef(0);
  const snapshotRef = useRef<Snapshot>(emptySnapshot);
  const snapshotAtRef = useRef<number>(Date.now());

  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  useEffect(() => {
    const syncSource = (event?: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : undefined;
      const next = detail ? normalizeEnabledAppKeys(detail) : loadEnabledAppKeys();
      setEnabledAppKeys((previous) => previous[0] === next[0] ? previous : next);
    };
    window.addEventListener(APP_SETTINGS_CHANGED_EVENT, syncSource);
    window.addEventListener("focus", syncSource);
    return () => {
      window.removeEventListener(APP_SETTINGS_CHANGED_EVENT, syncSource);
      window.removeEventListener("focus", syncSource);
    };
  }, []);

  const activeServiceKey = enabledAppKeys[0] ?? "localMusic";
  const authState = useYtmAuthState(activeServiceKey === "youtubeMusic");

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    const syncBackendSource = async () => {
      try {
        const service = await python.getActiveService();
        if (cancelled || !musicApps.some((app) => app.key === service)) return;
        if (Date.now() - sourceInteractionAtRef.current < 3000) return;
        const next = service as MusicAppKey;
        setEnabledAppKeys((previous) => {
          if (previous[0] === next) return previous;
          saveEnabledAppKeys([next]);
          return [next];
        });
      } catch {
        // The saved frontend choice remains usable if the backend is reloading.
      } finally {
        if (!cancelled) {
          setActiveServiceReady(true);
          timer = window.setTimeout(() => void syncBackendSource(), 1800);
        }
      }
    };
    void syncBackendSource();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (activeServiceKey === "localMusic" || activeServiceKey === "youtubeMusic") {
      setActiveAppRunning(false);
      return;
    }
    let cancelled = false;
    const update = async () => {
      try {
        const running = await python.isMusicAppRunning(activeServiceKey);
        if (!cancelled) setActiveAppRunning(Boolean(running));
      } catch {
        if (!cancelled) setActiveAppRunning(false);
      }
    };
    void update();
    const timer = window.setInterval(() => void update(), 1600);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeServiceKey]);

  const rawCurrent: PlayerSnapshot | null = useMemo(
    () => snapshot.selected ?? snapshot.players?.[0] ?? null,
    [snapshot]
  );
  const current: PlayerSnapshot | null = useMemo(() => {
    const now = Date.now();
    const previous = stableCurrentRef.current;
    const hasIdentity = Boolean(rawCurrent?.title?.trim());
    if (rawCurrent && hasIdentity) {
      const sameTrack = previous?.service === activeServiceKey
        && previous.player.id === rawCurrent.id
        && previous.player.title === rawCurrent.title
        && previous.player.artist === rawCurrent.artist;
      const player = sameTrack
        ? {
            ...previous.player,
            ...rawCurrent,
            artworkUrl: rawCurrent.artworkUrl || previous.player.artworkUrl,
            album: rawCurrent.album || previous.player.album,
          }
        : rawCurrent;
      stableCurrentRef.current = { service: activeServiceKey, at: now, player };
      return player;
    }
    if (previous?.service === activeServiceKey && now - previous.at < 4200) {
      return rawCurrent
        ? {
            ...previous.player,
            ...rawCurrent,
            title: previous.player.title,
            artist: previous.player.artist,
            album: previous.player.album,
            artworkUrl: previous.player.artworkUrl,
          }
        : previous.player;
    }
    return rawCurrent;
  }, [rawCurrent, activeServiceKey]);

  useEffect(() => {
    const publish = () => {
      const status = String(current?.status || "Stopped");
      publishPlaybackActivity(
        status.toLowerCase() === "playing",
        status,
        activeServiceKey,
        String(current?.name || current?.id || ""),
        String(current?.id || current?.title || ""),
      );
    };
    publish();
    const heartbeat = window.setInterval(publish, 2000);
    return () => window.clearInterval(heartbeat);
  }, [activeServiceKey, current?.status, current?.name, current?.id, current?.title]);

  // Windows media sessions (Apple Music): the Resume row names the last song seen playing
  // and its button resumes the app's own session.
  useEffect(() => {
    if (activeServiceKey === "localMusic" || activeServiceKey === "youtubeMusic") return;
    if (current?.status !== "Playing" || !current?.title?.trim()) return;
    rememberLastPlayed(safeStorage(), {
      id: `${current.title}|${current.artist ?? ""}`,
      name: current.title,
      artists: current.artist ? [{ name: current.artist }] : [],
      album: current.album ? { name: current.album, images: [] } : undefined,
      images: current.artworkUrl ? [{ url: current.artworkUrl }] : [],
      duration_ms: Number(current.length || 0),
      sourceKey: activeServiceKey,
    });
  }, [activeServiceKey, current?.status, current?.title, current?.artist, (current?.length ?? 0) > 0]);

  const enabledApps = useMemo(
    () => musicApps.filter((app) => app.key === activeServiceKey),
    [activeServiceKey]
  );

  useEffect(() => {
    if (!activeServiceReady) return;
    let cancelled = false;
    sourceRefreshTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    sourceRefreshTimersRef.current = [];
    const activeService = activeServiceKey;
    volumeAppliedRef.current = false;
    volumeApplyTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    volumeApplyTimersRef.current = [];
    coverRequestRef.current += 1;
    stableCurrentRef.current = null;
    mediaKeyRef.current = "";
    setSnapshot(emptySnapshot);
    setCoverResolving(false);
    setMediaVisible(false);
    setLoading(true);

    // Enforce one playback source even when the setting changed from the
    // fullscreen route or while QAM was unmounted. The backend serializes app
    // lifecycle changes; the frontend only restores the local player snapshot.
    if (activeService === "localMusic" || activeService === "youtubeMusic") {
      const playingSource = String(localAudioPlayer.getSnapshot().track?.sourceKey ?? "localMusic");
      if (playingSource !== activeService) localAudioPlayer.stop();
      const saved = getSavedSourceVolume(sourceVolumeStorageKey(activeService), localAudioPlayer.getSnapshot().volume);
      volumeValueRef.current = saved;
      setAppVolume(saved);
      setVolumeReady(true);
      void localAudioPlayer.initialize().then(() => localAudioPlayer.setVolume(saved));
    }
    else localAudioPlayer.stop();

    void python.setActiveService(activeService).then(() => {
      if (cancelled) return;
      setMediaVisible(true);
      sourceRefreshTimersRef.current = [0, 220, 650, 1400, 2800].map((delay) =>
        window.setTimeout(() => {
          if (!cancelled) void refresh();
        }, delay),
      );
    }).catch(() => {
      if (!cancelled) {
        setMediaVisible(true);
        setLoading(false);
        void refresh();
      }
    });

    return () => {
      cancelled = true;
      sourceRefreshTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      sourceRefreshTimersRef.current = [];
    };
  }, [activeServiceKey, activeServiceReady]);

  // Speed dial's one-time note when Quick Access does not mount the grid at all (the
  // grid reports itself once mounted).
  useEffect(() => {
    if (!activeServiceReady || activeServiceKey === "youtubeMusic") return;
    reportSpeedDialOnce("panel_compact_not_mounted", {
      rendered: false,
      activeService: activeServiceKey,
      hiddenBecause: "Quick Access shows Speed dial only while YouTube Music is the selected source",
    });
  }, [activeServiceKey, activeServiceReady]);

  const mediaKey = `${current?.id ?? ""}|${current?.title ?? ""}|${current?.artist ?? ""}|${current?.album ?? ""}`;
  const stableMediaKey = mediaKey;

  async function refresh() {
    if (refreshingRef.current) return;

    refreshingRef.current = true;
    try {
      if (activeServiceKey === "localMusic" || activeServiceKey === "youtubeMusic") {
        const local = localAudioPlayer.getSnapshot();
        // Local music and YouTube Music share the same in-browser player, so the
        // held track can belong to the other source. Ignore it unless its
        // sourceKey matches the active service, otherwise returning to Your Music
        // shows the last YouTube Music song (and vice-versa).
        const rawTrack = local.track;
        const track = rawTrack && String(rawTrack.sourceKey ?? "localMusic") === activeServiceKey ? rawTrack : null;
        const shown = displayTrackNames(track);
        const artist = shown.artist;
        const images = Array.isArray(track?.images) && track.images.length ? track.images : track?.album?.images;
        const artworkUrl = Array.isArray(images) ? String(images[images.length - 1]?.url ?? "") : "";
        const player: PlayerSnapshot | null = track ? {
          id: activeServiceKey,
          name: activeServiceKey === "youtubeMusic" ? "YouTube Music" : t.localMusicLabel,
          title: shown.title,
          artist,
          album: String(track?.album?.name ?? ""),
          status: local.status,
          length: Number(local.length || track?.duration_ms || 0),
          position: Number(local.position || 0),
          canNext: local.canNext,
          canPrevious: local.canPrevious,
          canPlay: true,
          canPause: true,
          canTogglePlayPause: true,
          isSelected: true,
          isCurrent: true,
          canShuffle: true,
          canRepeat: true,
          shuffleActive: local.shuffleActive,
          repeatMode: local.repeatMode === "All" ? "List" : local.repeatMode === "One" ? "Track" : "Off",
          artworkUrl,
        } : null;
        const nextSnapshot: Snapshot = { selectedPlayer: player?.id ?? "", currentPlayer: player?.id ?? "", selected: player, players: player ? [player] : [] };
        const sampledAt = Date.now();
        if (snapshotNeedsRender(snapshotRef.current, nextSnapshot, snapshotAtRef.current, sampledAt)) {
          snapshotRef.current = nextSnapshot;
          snapshotAtRef.current = sampledAt;
          setSnapshot(nextSnapshot);
          setSnapshotAt(sampledAt);
        }
      } else {
        const nextSnapshot = await python.getSnapshot();
        const sampledAt = Date.now();
        if (snapshotNeedsRender(snapshotRef.current, nextSnapshot, snapshotAtRef.current, sampledAt)) {
          snapshotRef.current = nextSnapshot;
          snapshotAtRef.current = sampledAt;
          setSnapshot(nextSnapshot);
          setSnapshotAt(sampledAt);
        }
      }
    } catch (error) {
      console.warn(t.refreshFailed, error);
    } finally {
      setLoading(false);
      refreshingRef.current = false;
    }
  }
  function patchCurrentPlayer(update: (player: PlayerSnapshot) => PlayerSnapshot) {
    setSnapshot((previous) => {
      const targetId = previous.selected?.id ?? previous.players?.[0]?.id ?? "";
      if (!targetId) return previous;
      const players = previous.players.map((player) => player.id === targetId ? update(player) : player);
      const selected = previous.selected?.id === targetId
        ? update(previous.selected)
        : (players.find((player) => player.id === targetId) ?? previous.selected);
      return { ...previous, selected, players };
    });
    setSnapshotAt(Date.now());
  }

  const isLocalMusicActive = enabledAppKeys[0] === "localMusic" || enabledAppKeys[0] === "youtubeMusic";

  function previousAction(): Promise<unknown> {
    return isLocalMusicActive ? localAudioPlayer.command("previous") : python.previousTrack();
  }
  function playPauseAction(): Promise<unknown> {
    return isLocalMusicActive ? localAudioPlayer.command("play_pause") : python.playPause();
  }
  function nextAction(): Promise<unknown> {
    return isLocalMusicActive ? localAudioPlayer.command("next") : python.nextTrack();
  }
  function shuffleAction(): Promise<unknown> {
    return isLocalMusicActive ? localAudioPlayer.command("shuffle") : python.shuffle();
  }
  function repeatAction(): Promise<unknown> {
    return isLocalMusicActive ? localAudioPlayer.command("repeat") : python.repeat();
  }

  async function runAction(
    action: () => Promise<unknown>,
    optimistic?: () => void,
  ) {
    setBusy(true);
    optimistic?.();

    const pending = action();
    const delays = isLocalMusicActive ? [30] : [45, 130, 320, 720, 1450];
    delays.forEach((delay) => {
      window.setTimeout(() => void refresh(), delay);
    });

    try {
      await pending;
    } finally {
      window.setTimeout(() => setBusy(false), 120);
    }
  }

  async function openMusicApp(app: MusicAppButton) {
    await runAction(app.open);
    [200, 700, 1500].forEach((delay) => window.setTimeout(() => {
      void python.isMusicAppRunning(app.key).then((running) => setActiveAppRunning(Boolean(running))).catch(() => {});
    }, delay));
  }

  async function closeMusicApp(app: MusicAppButton) {
    setBusy(true);
    try {
      await python.closeMusicApp(app.key);
      setActiveAppRunning(false);
      window.setTimeout(() => void refresh(), 180);
    } finally {
      window.setTimeout(() => setBusy(false), 120);
    }
  }

  async function openCurrentLocalAlbum() {
    if (enabledAppKeys[0] !== "localMusic") return;
    try {
      const track = localAudioPlayer.getSnapshot().track;
      const albumItem = track?.album;
      const albumId = String(albumItem?.id ?? "");
      if (!albumId) throw new Error(getTranslations("runtime").currentLocalAlbumUnavailable);
      setLocalAlbumRequest({
        id: albumId,
        title: String(albumItem?.name ?? current?.album ?? t.unknownAlbum),
        nonce: Date.now(),
      });
    } catch (error: any) {
      toaster.toast({
        title: t.localMusicLabel,
        body: localizeRuntimeMessage(error?.message ?? String(error)),
        duration: 3000,
      });
    }
  }

  useEffect(() => {
    let cancelled = false;
    volumeApplyTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    volumeApplyTimersRef.current = [];
    volumeAppliedRef.current = false;

    const fallback = isLocalMusicActive ? localAudioPlayer.getSnapshot().volume : 100;
    const saved = getSavedSourceVolume(sourceVolumeStorageKey(activeServiceKey), fallback);
    volumeValueRef.current = saved;
    setAppVolume(saved);
    setVolumeReady(isLocalMusicActive);

    const initializeVolume = async () => {
      if (cancelled) return;
      try {
        if (isLocalMusicActive) {
          await localAudioPlayer.initialize();
          if (cancelled) return;
          localAudioPlayer.setVolume(volumeValueRef.current);
          volumeAppliedRef.current = true;
          setVolumeReady(true);
          return;
        }
        const startedAt = Date.now();
        const result = await python.getAppVolume(activeServiceKey);
        if (cancelled || volumeInteractionAtRef.current > startedAt) return;
        if (result?.ok) {
          const actual = clamp(result.volume, 0, 100);
          volumeValueRef.current = actual;
          setAppVolume(actual);
          saveSourceVolume(sourceVolumeStorageKey(activeServiceKey), actual, "observed");
          volumeAppliedRef.current = true;
          setVolumeReady(true);
          return;
        }
      } catch {
        // The player may still be creating its Windows audio session.
      }

      if (cancelled) return;
      try {
        const applied = await python.setAppVolume(volumeValueRef.current, activeServiceKey);
        if (!cancelled && applied?.ok && !applied.stale) {
          volumeAppliedRef.current = true;
          setVolumeReady(true);
        }
      } catch {
        if (!cancelled) setVolumeReady(false);
      }
    };

    const delays = isLocalMusicActive
      ? [0]
      : [0, 1400, 4200];
    volumeApplyTimersRef.current = delays.map((delay) => window.setTimeout(() => void initializeVolume(), delay));

    return () => {
      cancelled = true;
      volumeApplyTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      volumeApplyTimersRef.current = [];
    };
  }, [activeServiceKey, isLocalMusicActive]);

  useEffect(() => {
    if (!isLocalMusicActive) return;
    return localAudioPlayer.subscribe(() => {
      void refresh();
    });
  }, [activeServiceKey, isLocalMusicActive]);

  useEffect(() => {
    const syncVolume = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : null;
      if (!detail || String(detail.source || "") !== sourceVolumeStorageKey(activeServiceKey)) return;
      const next = clamp(Number(detail.volume), 0, 100);
      if (detail.origin !== "observed") volumeInteractionAtRef.current = Date.now();
      volumeValueRef.current = next;
      setAppVolume(next);
      setVolumeReady(true);
    };
    window.addEventListener(SOURCE_VOLUME_CHANGED_EVENT, syncVolume);
    return () => window.removeEventListener(SOURCE_VOLUME_CHANGED_EVENT, syncVolume);
  }, [activeServiceKey]);

  useEffect(() => {
    let cancelled = false;
    python.getCoverSource()
      .then((source) => {
        if (!cancelled) setCoverSource(source === "windows" ? "windows" : "online");
      })
      .catch(() => {
        if (!cancelled) setCoverSource("online");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    void refresh();

    const timer = window.setInterval(() => {
      void refresh();
    }, 900);

    return () => window.clearInterval(timer);
  }, [activeServiceKey]);

  useEffect(() => {
    let cancelled = false;
    const refreshVolume = async () => {
      if (!volumeAppliedRef.current) return;
      if (volumeCommitTimerRef.current || volumeCommitInFlightRef.current) return;
      if (Date.now() - volumeInteractionAtRef.current < 800) return;
      const startedAt = Date.now();
      try {
        const result = isLocalMusicActive
          ? { ok: true, volume: localAudioPlayer.getSnapshot().volume }
          : await python.getAppVolume(activeServiceKey);
        const userChangedVolumeWhileReading = volumeInteractionAtRef.current > startedAt;
        if (!cancelled && result?.ok && !userChangedVolumeWhileReading) {
          const next = clamp(result.volume, 0, 100);
          const displayed = volumeValueRef.current;
          const differs = Math.abs(next - displayed) > 2;
          if (differs && Date.now() - volumeInteractionAtRef.current < 15000) {
            if (!volumeCommitInFlightRef.current && !volumeCommitTimerRef.current) {
              volumeCommitRetryRef.current = 0;
              volumeCommitTimerRef.current = window.setTimeout(() => {
                volumeCommitTimerRef.current = 0;
                flushAppVolumeCommit();
              }, 80);
            }
            return;
          }
          if (differs) {
            const observed = volumeObservedRef.current;
            volumeObservedRef.current = observed.value === next
              ? { value: next, count: observed.count + 1 }
              : { value: next, count: 1 };
            // A newly-created Windows/Connect session can briefly report 100.
            // Accept an external change only after two matching observations;
            // plugin-originated changes arrive immediately through the shared event.
            if (volumeObservedRef.current.count < 2) return;
          } else {
            volumeObservedRef.current = { value: next, count: 0 };
          }
          volumeValueRef.current = next;
          setAppVolume(next);
          setVolumeReady(true);
          saveSourceVolume(sourceVolumeStorageKey(activeServiceKey), next, "observed");
        }
      } catch {
        if (!cancelled && volumeInteractionAtRef.current <= startedAt) setVolumeReady(false);
      }
    };

    const initialTimer = window.setTimeout(() => void refreshVolume(), 5200);
    const timer = window.setInterval(() => void refreshVolume(), 5000);
    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(timer);
    };
  }, [activeServiceKey, isLocalMusicActive]);

  function flushAppVolumeCommit() {
    if (volumeCommitInFlightRef.current) {
      volumeCommitQueuedRef.current = true;
      return;
    }

    const requested = volumeValueRef.current;
    volumeCommitQueuedRef.current = false;
    volumeCommitInFlightRef.current = true;

    const pendingVolume = isLocalMusicActive
      ? Promise.resolve({ ok: true, volume: localAudioPlayer.setVolume(requested).volume })
      : python.setAppVolume(requested, activeServiceKey);

    void pendingVolume
      .then((result) => {
        if (!result?.ok) {
          setVolumeReady(false);
          return;
        }
        if ("stale" in result && result.stale) return;

        volumeAppliedRef.current = true;
        setVolumeReady(true);
        // Do not snap the thumb backwards if a newer key/gamepad repeat arrived
        // while the previous source-volume request was still being applied.
        if (volumeValueRef.current === requested) {
          const confirmed = clamp(result.volume, 0, 100);
          // Some Windows audio sessions briefly report their creation default
          // (100) while the requested value is already being applied. Never
          // feed that transient value back into the renderer or the UI.
          if (Math.abs(confirmed - requested) <= 2) {
            volumeCommitRetryRef.current = 0;
            volumeValueRef.current = confirmed;
            setAppVolume(confirmed);
          } else if (volumeCommitRetryRef.current < 3) {
            volumeCommitRetryRef.current += 1;
            volumeCommitQueuedRef.current = true;
          }
        }
      })
      .catch(() => setVolumeReady(false))
      .finally(() => {
        volumeCommitInFlightRef.current = false;
        if (volumeCommitQueuedRef.current || volumeValueRef.current !== requested) {
          volumeCommitQueuedRef.current = false;
          volumeCommitTimerRef.current = window.setTimeout(() => {
            volumeCommitTimerRef.current = 0;
            flushAppVolumeCommit();
          }, 80);
        }
      });
  }

  function changeAppVolume(nextVolume: number) {
    const next = clamp(Math.round(nextVolume), 0, 100);
    volumeValueRef.current = next;
    volumeInteractionAtRef.current = Date.now();
    volumeObservedRef.current = { value: next, count: 0 };
    volumeCommitRetryRef.current = 0;
    setAppVolume(next);
    setVolumeReady(true);
    saveSourceVolume(sourceVolumeStorageKey(activeServiceKey), next);

    if (volumeCommitInFlightRef.current) {
      volumeCommitQueuedRef.current = true;
      return;
    }

    if (volumeCommitTimerRef.current) window.clearTimeout(volumeCommitTimerRef.current);
    volumeCommitTimerRef.current = window.setTimeout(() => {
      volumeCommitTimerRef.current = 0;
      flushAppVolumeCommit();
    }, 35);
  }

  function nudgeAppVolume(delta: number) {
    changeAppVolume(steppedVolume(volumeValueRef.current, delta));
  }





  useEffect(() => {
    return () => {
      if (volumeCommitTimerRef.current) window.clearTimeout(volumeCommitTimerRef.current);
    };
  }, []);

  useEffect(() => {
    // Keep the current media fully visible while the next artwork is preloaded.
    // Toggling opacity here caused repeated flashes as metadata and cover
    // responses completed at slightly different times.
    if (!mediaKeyRef.current) {
      mediaKeyRef.current = stableMediaKey;
      setMediaVisible(true);
      return;
    }

    if (mediaKeyRef.current === stableMediaKey) return;

    mediaKeyRef.current = stableMediaKey;
    setMediaVisible(true);
  }, [stableMediaKey]);

  useEffect(() => {
    const title = current?.title?.trim() ?? "";
    const artist = current?.artist?.trim() ?? "";
    const album = current?.album?.trim() ?? "";
    const activeService = activeServiceKey;
    const key = `${activeService}|${title.toLocaleLowerCase()}|${artist.toLocaleLowerCase()}`;

    if (!title) {
      coverRequestRef.current += 1;
      setCoverResolving(false);
      if (!coverClearTimerRef.current) {
        coverClearTimerRef.current = window.setTimeout(() => {
          coverClearTimerRef.current = 0;
          coverUrlRef.current = "";
          coverIdentityRef.current = "";
          setCoverUrl("");
        }, 1800);
      }
      return;
    }
    if (coverClearTimerRef.current) {
      window.clearTimeout(coverClearTimerRef.current);
      coverClearTimerRef.current = 0;
    }

    // Playback status, progress, shuffle, repeat, volume and late album metadata
    // must never reload the artwork for the same visible track.
    if (coverIdentityRef.current === key && coverUrlRef.current) {
      setCoverResolving(false);
      return;
    }

    const requestId = coverRequestRef.current + 1;
    coverRequestRef.current = requestId;
    let cancelled = false;

    const commitPreloadedCover = (url: string) => {
      if (!url || (coverIdentityRef.current === key && url === coverUrlRef.current)) {
        setCoverResolving(false);
        return;
      }
      setCoverResolving(true);
      const image = new Image();
      image.onload = () => {
        if (cancelled || requestId !== coverRequestRef.current) return;
        if (coverCacheRef.current.has(key)) coverCacheRef.current.delete(key);
        coverCacheRef.current.set(key, url);
        while (coverCacheRef.current.size > 160) {
          const oldest = coverCacheRef.current.keys().next().value;
          if (oldest === undefined) break;
          coverCacheRef.current.delete(oldest);
        }
        coverUrlRef.current = url;
        coverIdentityRef.current = key;
        setCoverUrl(url);
        setCoverResolving(false);
      };
      image.onerror = () => {
        if (!cancelled && requestId === coverRequestRef.current) setCoverResolving(false);
      };
      image.src = url;
    };

    const cached = coverCacheRef.current.get(key);
    if (cached) {
      setCoverResolving(false);
      coverUrlRef.current = cached;
      coverIdentityRef.current = key;
      setCoverUrl(cached);
      return;
    }

    setCoverResolving(true);

    (async () => {
      try {
        const localTrack = isLocalMusicActive ? localAudioPlayer.getSnapshot().track : null;
        const images = Array.isArray(localTrack?.images) && localTrack.images.length ? localTrack.images : localTrack?.album?.images;
        const directImage = Array.isArray(images) ? String(images[images.length - 1]?.url ?? "") : "";
        const url = directImage || (localTrack?.coverId
          ? await python.getLocalMusicCover(String(localTrack.coverId))
          : await python.getCoverForService(activeService, title, artist, album));
        if (cancelled || requestId !== coverRequestRef.current) return;
        if (!url) {
          setCoverResolving(false);
          return;
        }
        commitPreloadedCover(url);
      } catch (error) {
        if (!cancelled) {
          setCoverResolving(false);
          console.warn(t.coverFailed, error);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [current?.title, current?.artist, current?.album, current?.artworkUrl, coverSource, activeServiceKey, isLocalMusicActive, t.coverFailed]);

  useEffect(() => () => {
    if (coverClearTimerRef.current) window.clearTimeout(coverClearTimerRef.current);
  }, []);

  useLayoutEffect(() => {
    const root = qamRootRef.current;
    const volume = volumeWrapperRef.current;
    if (!root || !volume) return;

    let frame = 0;
    const update = () => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const rootRect = root.getBoundingClientRect();
        const volumeRect = volume.getBoundingClientRect();
        setBottomGlowFadeTop(Math.max(0, Math.round(volumeRect.top - rootRect.top - 4)));
      });
    };

    update();
    window.addEventListener("resize", update);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    observer?.observe(root);
    observer?.observe(volume);

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
      observer?.disconnect();
    };
  }, [coverUrl, current?.title, snapshot.players.length, enabledApps.length]);

  const isPlaying = current?.status === "Playing";
  const isShuffleActive = current?.shuffleActive === true;
  const repeatMode = current?.repeatMode || "None";
  const controlsDisabled = loading;
  const hasTrack = Boolean(current?.title?.trim());
  const ytmActive = activeServiceKey === "youtubeMusic";
  const signedOut = ytmActive && needsSignIn(authState);
  const visible = ytmVisibility(ytmActive ? authState : "signed_in");
  // Read once per source and track change, not on every poll (AC11).
  const lastPlayed = useMemo(() => (hasTrack ? null : recallLastPlayed(safeStorage(), activeServiceKey)), [hasTrack, activeServiceKey]);
  const resumeTimes = resumeTiming(lastPlayed, lastPlayed?.isPodcast ? podcastProgress(lastPlayed.track) : null);
  // Like (Core 3.4.23 review): the playing YouTube Music song's heart, filled crimson when liked.
  const playingTrack = hasTrack && ytmActive ? localAudioPlayer.getSnapshot().track : null;
  const like = useLike(likeVideoId(playingTrack), ytmActive && !signedOut);
  const mediaTransitionStyle: CSSProperties = {
    opacity: mediaVisible ? 1 : 0.28,
    transition: "opacity 160ms ease",
  };

  const resumeLast = () => {
    if (!lastPlayed) return;
    if (activeServiceKey === "youtubeMusic") void playYouTubeMusicTracks([lastPlayed.track], 0, "song");
    else if (activeServiceKey === "localMusic") void localAudioPlayer.playItems([lastPlayed.track], 0).catch(() => undefined);
    else void runAction(() => playPauseAction());
  };
  const externalApps = enabledApps.filter((app) => app.key !== "localMusic" && app.key !== "youtubeMusic");
  // The peer tab bar (Option B): four icon-only tabs for YouTube Music (AC11: Search lives in Library), Up next first
  // and open by default; Your Music has Up next and its library; Apple Music its app. No Settings tab (it is a tab of
  // the full-screen pages).
  const tabs: PeerTab[] = ytmActive ? [
    { key: "upNext", icon: <FiList />, label: qT.upNext },
    { key: "speedDial", icon: <FiGrid />, label: speedDialTitle },
    { key: "library", icon: <FiBookOpen />, label: ytT.library },
    { key: "podcasts", icon: <FiRadio />, label: ytT.podcasts },
  ] : activeServiceKey === "localMusic" ? [
    { key: "upNext", icon: <FiList />, label: qT.upNext },
    { key: "library", icon: <FiBookOpen />, label: ytT.library },
  ] : [
    ...externalApps.map((app) => { const Icon = app.Icon; return { key: "app", icon: <Icon />, label: appProgramLabel(app) }; }),
  ];
  const shownTab: QamTab = tabs.some((entry) => entry.key === tab) ? tab : (tabs[0]?.key as QamTab) ?? "app";
  const selectTab = useCallback((key: string) => setTab(key as QamTab), []);

  // The cover: YouTube Music opens the full-screen page; Your Music its album (Y: the
  // full-screen page); with nothing playing it resumes the last song.
  const coverAction = ytmActive
    ? { onCover: navigateToYouTubeMusicBigPicture, label: qT.fullScreen }
    : activeServiceKey === "localMusic"
      ? hasTrack
        ? { onCover: () => void openCurrentLocalAlbum(), label: qT.openAlbum, onSecondary: navigateToLocalMusicBigPicture, secondaryLabel: qT.fullScreen }
        : { onCover: lastPlayed ? resumeLast : navigateToLocalMusicBigPicture, label: lastPlayed ? qT.resume : qT.fullScreen, onSecondary: navigateToLocalMusicBigPicture, secondaryLabel: qT.fullScreen }
      : lastPlayed && !hasTrack ? { onCover: resumeLast, label: qT.resume } : null;
  const canSeek = hasTrack && isLocalMusicActive;
  const trackLength = hasTrack ? Number(current?.length || 0) : resumeTimes.length;

  const tabBody = () => {
    if (shownTab === "app") {
      return (
        <Focusable flow-children="vertical" style={{ display: "flex", flexDirection: "column", gap: u(8) }}>
          {externalApps.map((app) => {
            const Icon = app.Icon;
            return (
              <CoreRow
                key={app.key}
                icon={<Icon />}
                chevron={false}
                label={formatOpenAppLabel(activeAppRunning ? t.closeApp : t.openApp, appProgramLabel(app))}
                onActivate={() => { if (!busy) void (activeAppRunning ? closeMusicApp(app) : openMusicApp(app)); }}
              />
            );
          })}
        </Focusable>
      );
    }
    // Core 3.4.28 (BA1 follow-up, supersedes 3.4.24's kept tabs): only the open tab is mounted. A hidden tab kept in the
    // page (display:none) stayed in Steam's focus graph, where a D-pad move could land in a list nobody sees. Coming back
    // stays instant: the lists come from the session caches and peeks (no refetch while fresh), and each tab reopens on
    // the section it had open (youtubeMusic.tsx: qamOpenSection). The body is memoized, so player updates do not redraw it.
    return (
      <div key={`${activeServiceKey}:${shownTab}`}>
        <QamTabBody
          tab={shownTab}
          sourceKey={activeServiceKey}
          authState={authState}
          signedOut={signedOut}
          libraryVisible={visible.library}
          podcastsVisible={visible.podcasts}
          localAlbumRequest={localAlbumRequest}
          onSelectTab={selectTab}
        />
      </div>
    );
  };

  return (
    <PanelSection>
      <style>{CORE_PARTS_CSS}</style>
      <style>{`
        @keyframes npQamHaloSpin {
          from { transform: translate3d(-50%, -50%, 0) rotate(0deg); }
          to { transform: translate3d(-50%, -50%, 0) rotate(360deg); }
        }
        .npQamGlowLayer { position: absolute; inset: 0; z-index: 0; overflow: visible; pointer-events: none; }
        .npQamGlowAnchor { position: absolute; left: 50%; top: 6px; width: 80%; aspect-ratio: 1 / 1; transform: translateX(-50%); overflow: visible; }
        .npQamCoverHalo { position: absolute; left: 50%; top: 50%; width: 439%; height: 439%; border-radius: 999px; overflow: hidden; transform: translate3d(-50%, -50%, 0); transition: opacity 520ms ease; animation: npQamHaloSpin 32s linear infinite; -webkit-mask-image: radial-gradient(circle, #000 0%, #000 31%, rgba(0,0,0,0.84) 47%, rgba(0,0,0,0.38) 61%, transparent 76%, transparent 100%); mask-image: radial-gradient(circle, #000 0%, #000 31%, rgba(0,0,0,0.84) 47%, rgba(0,0,0,0.38) 61%, transparent 76%, transparent 100%); }
        .npQamCoverHalo img { width: 100%; height: 100%; display: block; object-fit: cover; border-radius: inherit; filter: blur(58px) saturate(1.68); transform: scale(1.06); }
        .npQamGlowVeil { pointer-events: none; z-index: 1; }
        .npQamGlowVeilTop { position: fixed; left: 0; right: 0; top: 0; height: 220px; background: linear-gradient(180deg, rgba(0,0,0,0.94) 0%, rgba(0,0,0,0.88) 42%, rgba(0,0,0,0.48) 68%, rgba(0,0,0,0) 100%); }
        .npQamGlowVeilBottom { position: absolute; left: -32px; right: -32px; bottom: -220px; min-height: 420px; background: linear-gradient(180deg, rgba(0,0,0,0) 0px, rgba(0,0,0,0.48) 62px, rgba(0,0,0,0.9) 132px, #000 210px, #000 100%); }
        .npQamRoot { --amu: 0.62px; }
      `}</style>
      <PanelSectionRow>
        <div
          ref={qamRootRef}
          className={`npQamRoot${coreClass}`}
          style={{ position: "relative", width: "100%", boxSizing: "border-box", ...coreVars, ["--np-accent" as any]: qamThemed ? THEME_ACCENT : accentForKey(enabledAppKeys[0]) }}
        >
          <style>{CORE_ROOT_CSS}</style>
          {/* Core has no glow backgrounds: the cover halo is left out. */}
          {coreClass ? null : <QamGlowLayer artUrl={coverUrl || coverUrlRef.current} playing={isPlaying} bottomFadeTop={bottomGlowFadeTop} />}
          <Focusable flow-children="vertical" style={{ position: "relative", zIndex: 3, display: "flex", flexDirection: "column", width: "100%" }}>
            {/* Now Playing is the hero and stays at the top in every state. It is as tall as what it
                holds: the scrubber follows the track's text directly (a 55vh minimum used to leave about
                85 px of empty card between them). Nothing playing: the last song (Resume) with its length, the saved position
                when one is known, and a play button that resumes it; with no last song, a quiet
                title and no actions. The Music volume slider sits right under the controls. */}
            <div style={mediaTransitionStyle}>
              <NowPlayingHero
                cover={hasTrack ? (coverUrl || (coverResolving ? "" : coverUrlRef.current)) : (lastPlayed?.image || "")}
                label={hasTrack ? qT.nowPlaying : lastPlayed ? qT.resume : " "}
                title={hasTrack ? String(current?.title ?? "") : (lastPlayed?.name || qT.nothingPlayed)}
                subtitle={(hasTrack ? [current?.artist, current?.album] : [lastPlayed?.artist, lastPlayed?.album]).filter((part) => part && String(part).trim()).join(" · ")}
                playing={hasTrack && isPlaying}
                layout="compact"
                artWidth={u(132)}
                titleSize={22}
                padding={4}
                like={like.show ? { liked: like.liked, onToggle: like.toggle, label: qT.like, labelLiked: qT.unlike } : undefined}
                onCover={coverAction?.onCover}
                coverActionLabel={coverAction?.label}
                onCoverSecondary={coverAction?.onSecondary}
                coverSecondaryLabel={coverAction?.secondaryLabel}
                progress={{
                  position: hasTrack ? Number(current?.position || 0) : resumeTimes.position,
                  length: trackLength,
                  playing: hasTrack && isPlaying,
                  sampledAt: snapshotAt,
                  rate: hasTrack && isLocalMusicActive ? localAudioPlayer.getSnapshot().playbackRate : 1,
                  onSeek: canSeek ? (direction) => localAudioPlayer.seekBy(direction * 10000) : undefined,
                  onSeekTo: canSeek ? (ratio) => localAudioPlayer.seek(ratio * trackLength) : undefined,
                  label: qT.nowPlaying,
                }}
                controls={{
                  playing: hasTrack && isPlaying,
                  shuffleActive: hasTrack && isShuffleActive,
                  repeatMode: hasTrack ? repeatMode : "None",
                  canPrevious: hasTrack && !controlsDisabled && Boolean(current?.canPrevious),
                  canNext: hasTrack && !controlsDisabled && Boolean(current?.canNext),
                  canPlay: hasTrack ? !controlsDisabled && Boolean(current) : Boolean(lastPlayed),
                  canShuffle: hasTrack && !controlsDisabled && Boolean(current?.canShuffle),
                  canRepeat: hasTrack && !controlsDisabled && Boolean(current?.canRepeat),
                  onShuffle: () => void runAction(() => shuffleAction(), () => patchCurrentPlayer((player) => ({ ...player, shuffleActive: !player.shuffleActive }))),
                  onPrevious: () => void runAction(() => previousAction()),
                  onPlayPause: () => {
                    if (!hasTrack) { resumeLast(); return; }
                    void runAction(() => playPauseAction(), () => patchCurrentPlayer((player) => ({ ...player, status: player.status === "Playing" ? "Paused" : "Playing" })));
                  },
                  onNext: () => void runAction(() => nextAction()),
                  onRepeat: () => void runAction(() => repeatAction(), () => patchCurrentPlayer((player) => ({ ...player, repeatMode: player.repeatMode === "Off" ? "List" : player.repeatMode === "List" ? "Track" : "Off" }))),
                  playSize: 62,
                  iconSize: 22,
                  padding: 0,
                  centered: true,
                  gap: 26,
                  labels: { shuffle: ytT.shuffle, previous: qT.previous, playPause: hasTrack ? qT.playPause : qT.resume, next: qT.next, repeat: ytT.repeat },
                }}
                volume={{
                  wrapperRef: volumeWrapperRef,
                  value: appVolume,
                  enabled: Boolean(current) && volumeReady,
                  label: qT.musicVolume,
                  onStep: (direction) => nudgeAppVolume(direction),
                  onSet: changeAppVolume,
                }}
              />
            </div>

            {snapshot.players.length > 1 ? (
              <Focusable flow-children="vertical" style={{ display: "flex", flexDirection: "column", gap: u(6), marginTop: u(14) }}>
                <CoreLabel>{qT.players}</CoreLabel>
                {snapshot.players.map((player) => (
                  <CoreRow
                    key={player.id}
                    chevron={false}
                    label={player.name}
                    right={player.id === snapshot.selectedPlayer ? <span style={{ color: CORE.crimsonText }}>{"●"}</span> : undefined}
                    onActivate={() => { if (!busy) void runAction(async () => { await python.setMediaPlayer(player.id); }); }}
                  />
                ))}
              </Focusable>
            ) : null}

            <div style={{ marginTop: u(14) }}>
              <PeerTabs tabs={tabs} current={shownTab} onSelect={selectTab} selectOnFocus />
              {/* Icon-only tabs: the open section's name under them (Speed Dial heads its own grid). */}
              {shownTab !== "speedDial" ? <PeerSectionTitle tabs={tabs} current={shownTab} /> : null}
            </div>

            <div style={{ marginTop: u(12) }}>{tabBody()}</div>
          </Focusable>
        </div>
      </PanelSectionRow>
    </PanelSection>
  );
}

// The header's Expand button: the selected source's full-screen page (Apple Music: the Now Playing page).
// Mark V (Quick Access title on the design brief): the button sits on the title row like Core's own Quick Access title
// buttons, clear at rest (Option B: no gunmetal box on the starfield), and takes Core's focus from Core's kit when Core
// publishes it (window.__eternalKit, src/eternalKit.ts), else Mix's own short-line focus, which draws the same.
function qamExpandCss(): string {
  const kitFocus = kitFocusRule([`.npQamExpand${MIX_BOOST}`], "under");
  return [
    `.npQamExpand${MIX_BOOST}{background-color:transparent!important;background-image:none!important;color:${CORE.steel}!important;border:0!important;box-shadow:none!important}`,
    kitFocus || shortFocusRules(".npQamExpand"),
  ].join("\n");
}

function openFullScreenFor(key: string) {
  if (key === "youtubeMusic") navigateToYouTubeMusicBigPicture();
  else if (key === "localMusic") navigateToLocalMusicBigPicture();
  else navigateToFullscreen();
}

function QamExpandButton({ sourceKey }: { sourceKey: string }) {
  const label = getTranslations("qam").expand;
  return (
    <>
      <style>{qamExpandCss()}</style>
      <DialogButton className="npQamExpand" aria-label={label} onOKActionDescription={label} onClick={() => openFullScreenFor(sourceKey)} style={QAM_EXPAND_STYLE}>
        <ExpandGlyph size="1em" />
      </DialogButton>
    </>
  );
}

function NowPlayingTitle() {
  const [key, setKey] = useState<string>(loadEnabledAppKeys()[0]);
  useEffect(() => {
    const syncSource = (event?: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : undefined;
      const next = detail ? normalizeEnabledAppKeys(detail)[0] : loadEnabledAppKeys()[0];
      setKey((previous) => previous === next ? previous : next);
    };
    window.addEventListener(APP_SETTINGS_CHANGED_EVENT, syncSource);
    window.addEventListener("focus", syncSource);
    return () => {
      window.removeEventListener(APP_SETTINGS_CHANGED_EVENT, syncSource);
      window.removeEventListener("focus", syncSource);
    };
  }, []);
  const app = musicApps.find((a) => a.key === key);
  const t = resolveTranslations();
  // The plugin's name is the title; the selected source a quieter label after it.
  const { title, source } = qamTitleParts(PLUGIN_DISPLAY_NAME, app ? appDisplayLabel(app, t) : "");
  const label = source ? `${title} · ${source}` : title;
  // The tab title like Core's Quick Access header: Steam's 22 px bold, white, at the left
  // with Core's 16 px inset; the source small and grey under it. Never grows (see QAM_TITLE_STYLE).
  // Option B: one row, the cassette and the title at the left and the Expand button at the right.
  return (
    <div style={QAM_HEADER_STYLE}>
      <div
        className="core-qam-title"
        aria-label={label}
        title={label}
        style={QAM_TITLE_STYLE}
      >
        <span style={QAM_TITLE_NAME_STYLE}><CassetteIcon size="0.95em" style={QAM_TITLE_ICON_STYLE} />{title}</span>{source ? <span style={QAM_TITLE_SOURCE_STYLE}>{source}</span> : null}
      </div>
      <QamExpandButton sourceKey={key} />
    </div>
  );
}

function duckForGamesEnabled(): boolean {
  try { return window.localStorage.getItem(DUCK_STORAGE_KEY) !== "off"; } catch { return true; }
}

function setDuckForGames(enabled: boolean) {
  try { window.localStorage.setItem(DUCK_STORAGE_KEY, enabled ? "on" : "off"); } catch { /* storage unavailable */ }
}

// Music steps aside while a game runs (src/gameDucking.ts). The music apps themselves
// can be Steam shortcuts, so a running app whose name is a music service never ducks.
function startGameDucking(): () => void {
  const client = (window as any).SteamClient;
  if (typeof client?.GameSessions?.RegisterForAppLifetimeNotifications !== "function") return () => {};
  const remote: MusicAppKey[] = ["youtubeMusic", "appleMusic"];
  return installGameDucking({
    subscribe: (callback) => {
      const handle = client.GameSessions.RegisterForAppLifetimeNotifications((n: any) => callback(Number(n?.unAppID) || 0, Boolean(n?.bRunning)));
      return () => { try { handle?.unregister?.(); } catch { /* already gone */ } };
    },
    read: async () => {
      const volumes: Volumes = {};
      for (const key of remote) {
        try {
          const result: any = await python.getAppVolume(key);
          if (result?.ok && Number.isFinite(result.volume)) volumes[key] = Number(result.volume);
        } catch { /* not running */ }
      }
      const local = localAudioPlayer.getSnapshot();
      if (local.status === "Playing") volumes.localMusic = local.volume;
      return volumes;
    },
    write: async (volumes) => {
      for (const [key, value] of Object.entries(volumes)) {
        if (key === "localMusic") localAudioPlayer.setVolume(value);
        else await python.setAppVolume(value, key);
      }
    },
    enabled: duckForGamesEnabled,
    ignore: (appId) => {
      try {
        const name = String((window as any).appStore?.GetAppOverviewByAppID?.(appId)?.display_name ?? "");
        return /youtube music|apple music|spotify|awesome mix/i.test(name);
      } catch { return false; }
    },
  });
}

// The Resume row's last song: each track the in-plugin player starts playing is kept (per
// source, in localStorage under the nowPlaying prefix). Never restores playback by itself.
function startLastPlayedTracking(): () => void {
  let lastKey = "";
  return localAudioPlayer.subscribe(() => {
    try {
      const state = localAudioPlayer.getSnapshot();
      if (state.status !== "Playing" || !state.track) return;
      // The length is kept too (Resume shows it): from the track, else from the audio once
      // it is known, so the record is written again when the length arrives.
      const length = Math.max(0, Math.floor(Number(state.track.duration_ms || state.length || 0)));
      const key = `${String(state.track.sourceKey ?? "localMusic")}|${String(state.track.id ?? "")}|${length > 0}`;
      if (key === lastKey) return;
      lastKey = key;
      rememberLastPlayed(safeStorage(), { ...state.track, duration_ms: length });
      // Search's Recent music (newest first, per source).
      rememberRecentTrack(safeStorage(), { ...state.track, duration_ms: length });
    } catch { /* storage unavailable */ }
  });
}

let stopGameDucking: () => void = () => {};
let stopLastPlayed: () => void = () => {};
let stopGameSoundtrack: () => void = () => {};
let stopSpeedDialFreshness: () => void = () => {};

function safeStorage(): Storage | undefined {
  try { return window.localStorage; } catch { return undefined; }
}

function soundtrackStorage(): Storage | undefined {
  try { return window.localStorage; } catch { return undefined; }
}

export default definePlugin(() => {
  fullscreenUiDisposed = false;
  try { stopGameDucking = startGameDucking(); } catch { stopGameDucking = () => {}; }
  try {
    stopGameSoundtrack = startGameSoundtrack({ appName: PLUGIN_DISPLAY_NAME, available: () => loadEnabledAppKeys()[0] === "youtubeMusic" });
  } catch { stopGameSoundtrack = () => {}; }
  try { stopSpeedDialFreshness = startSpeedDialFreshness(); } catch { stopSpeedDialFreshness = () => {}; }
  try { stopLastPlayed = startLastPlayedTracking(); } catch { stopLastPlayed = () => {}; }
  routerHook.addRoute(FULLSCREEN_ROUTE, FullscreenRoute);
  routerHook.addRoute(LOCAL_MUSIC_BIG_PICTURE_ROUTE, LocalMusicBigPictureRoute);
  routerHook.addRoute(YOUTUBE_MUSIC_BIG_PICTURE_ROUTE, YouTubeMusicBigPictureRoute);
  routerHook.addRoute(FULLSCREEN_SETTINGS_ROUTE, FullscreenSettingsRoute);

  return {
    name: PLUGIN_DISPLAY_NAME,
    titleView: <NowPlayingTitle />,
    content: (
      <InstallCheckGate>
        <Content />
      </InstallCheckGate>
    ),
    icon: <FaMusic />,
    onDismount() {
      fullscreenUiDisposed = true;
      forceRestoreFullscreenChrome();
      try { stopGameDucking(); } catch { /* best effort */ }
      try { stopGameSoundtrack(); } catch { /* best effort */ }
      try { stopSpeedDialFreshness(); } catch { /* best effort */ }
      try { stopLastPlayed(); } catch { /* best effort */ }
      publishPlaybackActivity(false, "Stopped", "", "", "");
      localAudioPlayer.destroy();
      routerHook.removeRoute(FULLSCREEN_ROUTE);
      routerHook.removeRoute(LOCAL_MUSIC_BIG_PICTURE_ROUTE);
      routerHook.removeRoute(YOUTUBE_MUSIC_BIG_PICTURE_ROUTE);
      routerHook.removeRoute(FULLSCREEN_SETTINGS_ROUTE);
    },
  };
});
