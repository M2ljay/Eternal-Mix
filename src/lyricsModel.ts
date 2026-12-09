// 1.6.0 (Core 3.4.26 AN4, Vonn: "lyrics are a new feature, add them"): the rules of the Now Playing page's lyrics panel
// as plain functions (no imports), so the page and the tests share them.
//
// The backend answers {status: "timed" | "plain" | "none", lines}. Timed lines carry start / end (ms): the panel shows a
// window of lines around the one being sung and moves it with a transform. Plain text shows a preview; a song with more
// lines than the preview gets "Read all", a full view the controller scrolls (B closes it), so the stage never holds a
// focusable scroller.

export type LyricLine = { text: string; start?: number; end?: number };
export type Lyrics = { videoId: string; status: "timed" | "plain" | "none"; lines: LyricLine[] };
export type LyricsView = { state: "hidden" | "loading" | "none" | "timed" | "plain"; lines: LyricLine[] };

/** Lines on the stage: the timed window, and the plain preview. */
export const LYRICS_WINDOW = 7;
/** The sung line's slot in the timed window (0-based): two lines of what came before stay above it. */
export const LYRICS_ACTIVE_SLOT = 2;
export const LYRICS_PREVIEW = 8;
/** A timed line shows this much before its start (the eye leads the voice a little). */
export const LYRICS_LEAD_MS = 250;

/** A backend answer as the panel reads it; anything malformed is "none". */
export function normalizeLyrics(value: any, videoId: string): Lyrics {
  const none: Lyrics = { videoId, status: "none", lines: [] };
  if (!value || typeof value !== "object" || String(value.videoId ?? "") !== videoId) return none;
  const status = value.status === "timed" || value.status === "plain" ? value.status : "none";
  if (status === "none" || !Array.isArray(value.lines)) return none;
  const lines: LyricLine[] = value.lines
    .filter((line: any) => line && typeof line === "object")
    .map((line: any) => status === "timed"
      ? { text: String(line.text ?? ""), start: Math.max(0, Number(line.start) || 0), end: Math.max(0, Number(line.end) || 0) }
      : { text: String(line.text ?? "") });
  if (!lines.some((line) => line.text.trim())) return none;
  if (status === "timed") lines.sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  return { videoId, status, lines };
}

/** The line being sung at `positionMs` (the last one that has started), -1 before the first. */
export function activeLyricLine(lines: readonly LyricLine[], positionMs: number): number {
  const at = Number(positionMs) + LYRICS_LEAD_MS;
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if ((lines[middle].start ?? 0) <= at) { found = middle; low = middle + 1; } else high = middle - 1;
  }
  return found;
}

/** The timed window's offset in lines (a translateY of -offset lines), so the sung line sits in its slot. */
export function lyricsWindowOffset(active: number, count: number): number {
  if (count <= LYRICS_WINDOW) return 0;
  return Math.max(0, Math.min(count - LYRICS_WINDOW, active - LYRICS_ACTIVE_SLOT));
}

/** Whether the stage shows "Read all": plain text longer than the preview, or timed lyrics longer than the window. */
export function needsReadAll(lyrics: Lyrics): boolean {
  if (lyrics.status === "plain") return lyrics.lines.length > LYRICS_PREVIEW;
  if (lyrics.status === "timed") return lyrics.lines.length > LYRICS_WINDOW;
  return false;
}

/** The panel's state: hidden off YouTube Music and for podcasts, loading until the answer comes, then the answer. */
export function lyricsView(options: { youtubeSong: boolean; loading: boolean; lyrics: Lyrics | null }): LyricsView {
  if (!options.youtubeSong) return { state: "hidden", lines: [] };
  if (!options.lyrics) return { state: options.loading ? "loading" : "none", lines: [] };
  if (options.lyrics.status === "none") return { state: "none", lines: [] };
  const lines = options.lyrics.status === "plain" ? options.lyrics.lines.slice(0, LYRICS_PREVIEW) : options.lyrics.lines;
  return { state: options.lyrics.status, lines };
}

/** The full view's scroll step for one D-pad press: 40 % of what shows, at least 80 px. */
export function readAllStep(viewportHeight: number): number {
  return Math.max(80, Math.round(Number(viewportHeight || 0) * 0.4));
}

/** Per-session answers by videoId (the backend keeps them on disk too), at most `max` songs. */
export function createLyricsCache(max = 120) {
  const entries = new Map<string, Lyrics>();
  return {
    get: (videoId: string) => entries.get(videoId) ?? null,
    set(videoId: string, lyrics: Lyrics) {
      entries.delete(videoId);
      entries.set(videoId, lyrics);
      while (entries.size > max) entries.delete(entries.keys().next().value as string);
    },
    size: () => entries.size,
  };
}
