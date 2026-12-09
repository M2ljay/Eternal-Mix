// Awesome Mix: the pieces of the Quick Access panel and the full-screen pages that
// need no Steam or React (paging, the Resume row's last song, the sign-in state, which
// YouTube Music rows show). Self-contained, so tests/qam-model.test.mjs can load it alone.

// ---- Speed dial paging (3 x 3 pages, up to 3 pages) ----

export const DIAL_COLUMNS = 3;
export const DIAL_ROWS = 3;
export const DIAL_PAGE_SIZE = DIAL_COLUMNS * DIAL_ROWS;
export const DIAL_MAX_PAGES = 3;

export function dialPageCount(total: number, pageSize = DIAL_PAGE_SIZE, maxPages = DIAL_MAX_PAGES): number {
  const count = Math.ceil(Math.max(0, Math.floor(Number(total) || 0)) / Math.max(1, pageSize));
  return Math.max(0, Math.min(maxPages, count));
}

export function clampPage(page: number, pages: number): number {
  if (pages <= 0) return 0;
  return Math.max(0, Math.min(pages - 1, Math.floor(Number(page) || 0)));
}

export function dialPage<T>(items: T[], page: number, pageSize = DIAL_PAGE_SIZE, maxPages = DIAL_MAX_PAGES): T[] {
  const list = Array.isArray(items) ? items : [];
  const pages = dialPageCount(list.length, pageSize, maxPages);
  if (!pages) return [];
  const index = clampPage(page, pages);
  return list.slice(index * pageSize, index * pageSize + pageSize);
}

/** L1 / R1 (or an edge press): the next page, wrapping round; the same page with one page. */
export function stepPage(page: number, delta: number, pages: number): number {
  if (pages <= 1) return 0;
  return ((clampPage(page, pages) + Math.sign(delta)) % pages + pages) % pages;
}

/** "1 / 3" for the pager; "" with a single page. */
export function pageLabel(page: number, pages: number): string {
  return pages > 1 ? `${clampPage(page, pages) + 1} / ${pages}` : "";
}

/** The tile focus lands on after a page change: the same slot, or the last tile of a shorter page. */
export function focusSlotAfterPaging(slot: number, itemsOnPage: number): number {
  if (itemsOnPage <= 0) return -1;
  return Math.max(0, Math.min(itemsOnPage - 1, Math.floor(Number(slot) || 0)));
}

// ---- Sign-in state ----

export type AuthState = "signed_in" | "expired" | "signed_out" | "unknown";
const AUTH_STATES: readonly AuthState[] = ["signed_in", "expired", "signed_out", "unknown"];

export function normalizeAuthState(value: unknown): AuthState {
  const state = String((value as any)?.state ?? value ?? "");
  return (AUTH_STATES as readonly string[]).includes(state) ? (state as AuthState) : "unknown";
}

/** Whether the panel shows the sign-in message (expired, or no sign-in stored at all). */
export function needsSignIn(state: AuthState): boolean {
  return state === "expired" || state === "signed_out";
}

/**
 * Which YouTube Music entries show. Anything derived from the account (its home, playlists,
 * library, followed podcasts) hides while YouTube answers signed out, so guest or generic
 * content is never shown as the user's. Search, New albums & singles (a public shelf) and
 * Continue listening (kept on this device) stay.
 */
export function ytmVisibility(state: AuthState) {
  const account = !needsSignIn(state);
  return {
    search: true,
    library: account,
    podcasts: account,
    home: account,
    continueListening: true,
    playlists: account,
    newReleases: true,
    newEpisodes: account,
  };
}

// ---- Resume: the last song played, per source ----

export const LAST_PLAYED_PREFIX = "nowPlaying.lastPlayed.";

export type StorageLike = { getItem(key: string): string | null; setItem(key: string, value: string): void };

export type LastPlayed = {
  sourceKey: string;
  id: string;
  videoId: string;
  name: string;
  artist: string;
  album: string;
  image: string;
  isPodcast: boolean;
  track: any;
};

function text(value: unknown, max = 300): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function bestImage(track: any): string {
  const images = Array.isArray(track?.images) && track.images.length ? track.images : track?.album?.images;
  if (!Array.isArray(images)) return "";
  const sorted = images.filter((entry: any) => entry?.url).sort((a: any, b: any) => Number(b?.width || 0) * Number(b?.height || 0) - Number(a?.width || 0) * Number(a?.height || 0));
  return text(sorted[0]?.url, 2000);
}

/** The record kept for the Resume row: what is needed to show and play the track again. */
export function lastPlayedFrom(track: any): LastPlayed | null {
  if (!track || typeof track !== "object") return null;
  const sourceKey = text(track.sourceKey || "localMusic", 40);
  const id = text(track.id, 200);
  const name = text(track.name);
  if (!id || !name) return null;
  const artists = Array.isArray(track.artists) ? track.artists.map((artist: any) => text(artist?.name)).filter(Boolean) : [];
  const keep: any = {
    id: track.id,
    uri: track.uri,
    type: "track",
    name: track.name,
    duration_ms: Number(track.duration_ms || 0),
    artists: Array.isArray(track.artists) ? track.artists.map((artist: any) => ({ name: text(artist?.name), id: text(artist?.id, 200) })) : [],
    album: track.album && typeof track.album === "object" ? { id: text(track.album.id, 200), name: text(track.album.name), images: Array.isArray(track.album.images) ? track.album.images.slice(-3) : [] } : undefined,
    images: Array.isArray(track.images) ? track.images.slice(-3) : [],
    sourceKey,
    videoId: track.videoId,
    isPodcast: Boolean(track.isPodcast),
    coverId: track.coverId,
  };
  return {
    sourceKey,
    id,
    videoId: text(track.videoId, 64),
    name,
    artist: artists.join(", "),
    album: text(track.album?.name),
    image: bestImage(track),
    isPodcast: Boolean(track.isPodcast),
    track: keep,
  };
}

export function rememberLastPlayed(storage: StorageLike | undefined, track: any): LastPlayed | null {
  const record = lastPlayedFrom(track);
  if (!record || !storage) return record;
  try { storage.setItem(LAST_PLAYED_PREFIX + record.sourceKey, JSON.stringify(record)); } catch { /* storage full or gone */ }
  return record;
}

export function recallLastPlayed(storage: StorageLike | undefined, sourceKey: string): LastPlayed | null {
  if (!storage) return null;
  try {
    const raw = JSON.parse(String(storage.getItem(LAST_PLAYED_PREFIX + sourceKey) || "null"));
    const record = raw && typeof raw === "object" ? lastPlayedFrom(raw.track) : null;
    return record && record.sourceKey === sourceKey ? record : null;
  } catch {
    return null;
  }
}

/** The Resume row's words: "<song> — <artist>" (the "Resume ·" prefix is drawn apart). */
export function resumeText(record: Pick<LastPlayed, "name" | "artist"> | null): { song: string; artist: string } {
  if (!record) return { song: "", artist: "" };
  return { song: text(record.name), artist: text(record.artist) };
}

/**
 * The Resume state's times: the track's known length, and the saved position when one is
 * known (a podcast episode's resume point; songs keep none, so they show 0:00 of the length).
 * `saved` is the podcast progress for the record's track, if any.
 */
export function resumeTiming(
  record: Pick<LastPlayed, "track"> | null,
  saved?: { played?: boolean; positionMs?: number; lengthMs?: number } | null,
): { position: number; length: number } {
  if (!record) return { position: 0, length: 0 };
  const own = Math.max(0, Math.floor(Number(record.track?.duration_ms) || 0));
  const savedLength = Math.max(0, Math.floor(Number(saved?.lengthMs) || 0));
  const length = own || savedLength;
  const savedPosition = saved && !saved.played ? Math.max(0, Math.floor(Number(saved.positionMs) || 0)) : 0;
  return { position: length > 0 ? Math.min(savedPosition, length) : 0, length };
}

// ---- Up next (full-screen now playing) ----

/** The tracks after the current one in the player's queue (at most `limit`). */
export function upNext(queue: any[], index: number, limit = 8): any[] {
  if (!Array.isArray(queue) || !queue.length) return [];
  const start = Math.max(0, Math.floor(Number(index) || 0) + 1);
  return queue.slice(start, start + Math.max(0, limit));
}

export function formatClock(milliseconds: number): string {
  const total = Math.max(0, Math.floor(Number(milliseconds || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

// A user-uploaded video (YouTube's "UGC" type; or no type and no album at all) names the
// uploader as its artist, and the real artist often sits in the title as "Artist - Title".
// For display only: such a title is shown split into artist and title. Anything else keeps
// the track's own name and artists.
const UPLOAD_TYPE = "MUSIC_VIDEO_TYPE_UGC";
const DASH_SPLIT = /^(.{1,80}?)\s+[-–—]\s+(.+)$/;

function joinArtists(track: any): string {
  return Array.isArray(track?.artists) ? track.artists.map((entry: any) => String(entry?.name ?? "").trim()).filter(Boolean).join(", ") : "";
}

function looksUploaded(track: any): boolean {
  // 1.5.0: the account's own music uploads carry their file's tags (title, artist, album); only a video upload's name
  // is "Artist - Title".
  if (track?.isUpload === true) return false;
  const type = String(track?.videoType ?? "");
  if (type) return type === UPLOAD_TYPE;
  if (String(track?.sourceKey ?? "") !== "youtubeMusic" || track?.isPodcast) return false;
  const album = track?.album;
  return !String(album?.id ?? "").trim() && !String(album?.name ?? "").trim();
}

export function displayTrackNames(track: any): { title: string; artist: string } {
  const title = String(track?.name ?? "").trim();
  const artist = joinArtists(track);
  if (!title || !looksUploaded(track)) return { title, artist };
  const match = DASH_SPLIT.exec(title);
  if (!match) return { title, artist };
  const left = match[1].trim();
  const right = match[2].trim();
  if (!left || !right) return { title, artist };
  return { title: right, artist: left };
}

// ---- The tab title (titleView) ----

// Core hands titleView to Steam as a Quick Access tab's own title, where it sits directly in
// the tab's column flex box above the content; in Decky's own panel it sits in a title row.
// It must never grow: a flex-grow there (1.1.5's `flex: 0.9`, basis 0) took 0.9 / 1.9 of the
// panel's height and pushed the player to the bottom. Shrinks (ellipsis) in a row.
// Core wraps the title row (flex-wrap, so other tabs' buttons never run off the panel): a title whose
// natural width (name plus source label) left no room beside the Back button went to a row of its own
// (Core's 3.4.11 tour 53). It is capped to the row minus the Back button, so it stays beside it like
// Armory's and The Collector's and ellipsizes instead; Steam's Quick Access title size (22 px, bold).
// 1.3.5 (owner's photo V21): the header sat centred, the only Quick Access header that did. `alignSelf: "center"` in
// the tab's column flex box centres a child across the column, so the title shrank to its text in the middle. Like
// Core's own Quick Access header (Core's qam.ts title: a full-width block, 16 px inset each side, left), it now
// stretches across the column and lays its two lines out at the left; in a title row it stays vertically centred.
// 1.4.1 (AB9, Gemini 68: the title read "Awesome …" beside the Expand button): 17 px bold, the size of Core's other
// Quick Access titles, so "Awesome Mix" and the cassette fit beside the 34 px button.
export const QAM_TITLE_FONT_PX = 17;
export const QAM_TITLE_BACK_ROOM_PX = 64;
export const QAM_TITLE_INSET_PX = 16;
export const QAM_TITLE_STYLE = {
  flex: "0 1 auto",
  minWidth: 0,
  maxWidth: `calc(100% - ${QAM_TITLE_BACK_ROOM_PX}px)`,
  alignSelf: "stretch",
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
  alignItems: "stretch",
  paddingInline: QAM_TITLE_INSET_PX,
  boxSizing: "border-box",
  textAlign: "left",
  fontSize: `${QAM_TITLE_FONT_PX}px`,
  fontWeight: "bold",
  lineHeight: 1.2,
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
} as const;

// The title's own line: white (CORE.white), Steam's 22 px bold from the box above.
export const QAM_TITLE_NAME_STYLE = { display: "block", color: "#FFFFFF", textAlign: "left", overflow: "hidden", textOverflow: "ellipsis" } as const;

// Core's 3.4.9 tour 47 (the tab said "YouTube Music"): the tab's title is the plugin's name; the selected source
// follows it as a quieter label (never instead of it), and not at all when it would only repeat the name.
export function qamTitleParts(pluginName: string, sourceLabel: string | undefined): { title: string; source: string } {
  const title = String(pluginName || "").trim();
  const source = String(sourceLabel || "").trim();
  return { title, source: source && source.toLowerCase() !== title.toLowerCase() ? source : "" };
}
// Core 3.4.15 (Vonn's photo 24: "Awesome Mix  YouTube ..."): beside the title there was no room for the source's whole
// name, so it sits on its own short line under the title (12 px at Steam's 22 px title), whole. 1.3.5: grey (Core's hint
// grey, CORE.hint) rather than a faded copy of the title's colour, and left like the title.
// 1.4.1: 0.72em of the 17 px title (12 px, Core's smallest label size).
export const QAM_TITLE_SOURCE_STYLE = { display: "block", marginLeft: 0, marginTop: 1, fontSize: "0.72em", lineHeight: 1.15, fontWeight: 500, color: "#9AA4AE", textAlign: "left", overflow: "hidden", textOverflow: "ellipsis" } as const;

// 1.4.0 (Option B): the header is one row across the tab's column: the cassette and "Awesome Mix" (the source under it)
// at the left, a 34 x 34 Expand icon button at the right (like Core's own Quick Access utility buttons; no "Full" text
// box). The row never grows (Core lays the title out in the tab's column, see QAM_TITLE_STYLE); the title keeps room for
// the button (QAM_TITLE_BACK_ROOM_PX).
export const QAM_HEADER_STYLE = {
  display: "flex",
  flexDirection: "row",
  alignItems: "center",
  alignSelf: "stretch",
  flex: "0 1 auto",
  width: "100%",
  minWidth: 0,
  boxSizing: "border-box",
  paddingInlineEnd: 8,
} as const;
export const QAM_EXPAND_SIZE_PX = 34;
export const QAM_EXPAND_STYLE = {
  marginLeft: "auto",
  flex: "none",
  width: QAM_EXPAND_SIZE_PX,
  minWidth: QAM_EXPAND_SIZE_PX,
  height: QAM_EXPAND_SIZE_PX,
  minHeight: QAM_EXPAND_SIZE_PX,
  padding: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: 9,
  fontSize: 18,
  lineHeight: 1,
} as const;
// The cassette sits on the title's line, in Core crimson.
export const QAM_TITLE_ICON_STYLE = { display: "inline-block", verticalAlign: "-3px", marginRight: 7 } as const;

// Recent YouTube Music searches (full view), newest first, kept on this PC only.
export const RECENT_SEARCHES_KEY = "nowPlaying:ytmRecentSearches:v1";
export const RECENT_SEARCHES_MAX = 8;

export function recallRecentSearches(storage: StorageLike | undefined): string[] {
  try {
    const parsed = JSON.parse(storage?.getItem(RECENT_SEARCHES_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry) => typeof entry === "string" && entry.trim()).map((entry) => entry.trim().slice(0, 120)).slice(0, RECENT_SEARCHES_MAX);
  } catch {
    return [];
  }
}

export function rememberSearch(storage: StorageLike | undefined, query: string): string[] {
  const text = String(query ?? "").trim().slice(0, 120);
  const before = recallRecentSearches(storage);
  if (text.length < 2) return before;
  const next = [text, ...before.filter((entry) => entry.toLowerCase() !== text.toLowerCase())].slice(0, RECENT_SEARCHES_MAX);
  try { storage?.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
  return next;
}

// ---- Recent music (Search shows it before anything is typed) ----
// The songs the in-plugin player started, newest first, per source, under the nowPlaying
// prefix. Kept on this PC only; never the queue.

export const RECENT_TRACKS_PREFIX = "nowPlaying.recentTracks.";
export const RECENT_TRACKS_MAX = 12;

export function recallRecentTracks(storage: StorageLike | undefined, sourceKey: string): LastPlayed[] {
  if (!storage) return [];
  try {
    const raw = JSON.parse(String(storage.getItem(RECENT_TRACKS_PREFIX + sourceKey) || "[]"));
    if (!Array.isArray(raw)) return [];
    const out: LastPlayed[] = [];
    for (const entry of raw) {
      const record = entry && typeof entry === "object" ? lastPlayedFrom(entry.track) : null;
      if (record && record.sourceKey === sourceKey && !out.some((seen) => seen.id === record.id)) out.push(record);
      if (out.length >= RECENT_TRACKS_MAX) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function rememberRecentTrack(storage: StorageLike | undefined, track: any): LastPlayed[] {
  const record = lastPlayedFrom(track);
  if (!record) return [];
  const before = recallRecentTracks(storage, record.sourceKey);
  const next = [record, ...before.filter((entry) => entry.id !== record.id)].slice(0, RECENT_TRACKS_MAX);
  try { storage?.setItem(RECENT_TRACKS_PREFIX + record.sourceKey, JSON.stringify(next)); } catch { /* storage full or gone */ }
  return next;
}

// 1.6.0 (Core 3.4.26 AN7, video 9040: switching Quick Access to Library or Podcasts froze 1.5-2 s and flashed "Nothing
// here yet"): the tab renders from what is known at once (this session's list, else the peek kept on this PC from the
// last visit), draws the first rows in the same frame and the rest a chunk at a time, and refreshes behind. A fetch
// never blocks the switch; "Nothing here yet" shows only for an answer that is really empty.

/** A session list older than this is refreshed behind the shown one. */
export const QAM_LIBRARY_STALE_MS = 5 * 60_000;
export const LIBRARY_PEEK_PREFIX = "nowPlaying.qamLibraryPeek.";
export const LIBRARY_PEEK_ITEMS = 30;

// 1.6.1 (Core AV5, Vonn's TV pass on 3.4.26: "the first scroll of Library and Podcasts is smooth, every later one
// stutters heavily"): 1.6.0 kept adding a chunk of rows every frame until the whole list (hundreds of rows, each with its
// picture) was mounted, and every row re-drew on each podcast-progress tick. The list is now a window: QAM_LIST_FIRST
// rows, QAM_LIST_STEP more only when focus comes within QAM_LIST_LEAD rows of its end (one state change per step, none
// per scroll), each row memoised on plain values and its picture lazy at a fixed size.

/** Rows mounted when a list opens. */
export const QAM_LIST_FIRST = 30;
/** Rows added when focus nears the end of the window. */
export const QAM_LIST_STEP = 30;
/** How close (in rows) focus comes to the window's end before it grows. */
export const QAM_LIST_LEAD = 8;

/** The rows a list opens with: QAM_LIST_FIRST, never more than `total`. */
export function firstListWindow(total: number): number {
  return Math.min(Math.max(0, Math.floor(Number(total) || 0)), QAM_LIST_FIRST);
}

/** The window after focus reached row `focused`: one step more when it is near the end, else unchanged (the same
 *  number, so the caller sets no state). Never more than `total`, never fewer than the first window. */
export function grownListWindow(current: number, focused: number, total: number): number {
  const count = Math.max(0, Math.floor(Number(total) || 0));
  const shown = Math.min(count, Math.max(firstListWindow(count), Math.floor(Number(current) || 0)));
  if (shown < count && Number(focused) >= shown - QAM_LIST_LEAD) return Math.min(count, shown + QAM_LIST_STEP);
  return shown;
}

/** A library answer cut to its first rows for the peek (the artists section keeps its own container). */
export function libraryPeek(payload: any, section: string): any | null {
  const container = section === "artists" ? payload?.artists : payload;
  const items = Array.isArray(container?.items) ? container.items.slice(0, LIBRARY_PEEK_ITEMS) : null;
  if (!items || !items.length) return null;
  return section === "artists" ? { artists: { items } } : { items };
}

export function readLibraryPeek(storage: Storage | undefined, section: string): any | null {
  try {
    const raw = JSON.parse(String(storage?.getItem(LIBRARY_PEEK_PREFIX + section) || "null"));
    return raw && typeof raw === "object" && raw.payload ? libraryPeek(raw.payload, section) : null;
  } catch {
    return null;
  }
}

export function writeLibraryPeek(storage: Storage | undefined, section: string, payload: any): void {
  const peek = libraryPeek(payload, section);
  try {
    if (peek) storage?.setItem(LIBRARY_PEEK_PREFIX + section, JSON.stringify({ at: Date.now(), payload: peek }));
  } catch { /* storage unavailable */ }
}

/** Forget every peek (sign-out, cache cleared). */
export function clearLibraryPeeks(storage: Storage | undefined, sections: readonly string[]): void {
  for (const section of sections) {
    try { storage?.removeItem(LIBRARY_PEEK_PREFIX + section); } catch { /* storage unavailable */ }
  }
}

