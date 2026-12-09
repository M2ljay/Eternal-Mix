// "Up next" for YouTube Music, as the app does it: picking one song plays that song's
// radio (its watch playlist, the song first) and keeps going; an album or playlist
// plays in its own order, then its radio continues. Podcast episodes never get one.
// No imports: the player and the tests drive it with their own fetcher.

/** How a track was picked: "song" (one song on its own) or "list" (from an album,
 *  playlist, library list or artist's songs, played in that order). */
export type PickKind = "song" | "list";

export type UpNextContext = {
  /** The watch playlist to continue: a song radio (RDAMVM...), the radio YouTube Music
   *  answered, or an album/playlist id ("radio" true asks for its radio). "" = the
   *  last queued song's own radio. */
  playlistId: string;
  radio: boolean;
};

export type UpNextRequest = { videoId: string; playlistId: string; radio: boolean; exclude: string[] };
export type UpNextAnswer = { tracks: any[]; playlistId: string } | null;
export type UpNextFetcher = (request: UpNextRequest) => Promise<UpNextAnswer>;
export type UpNextSource = { more: (queue: any[]) => Promise<any[]> };

/** Fetch more when this many tracks or fewer are left after the current one. */
export const UP_NEXT_LOW_WATER = 3;
/** Stop asking after this many answers in a row brought nothing new. */
export const UP_NEXT_MAX_MISSES = 2;
/** The queue keeps at most this many tracks; older played ones are dropped. */
export const UP_NEXT_MAX_QUEUE = 400;
/** Tracks kept behind the current one when the queue is trimmed. */
export const UP_NEXT_KEEP_PLAYED = 50;
const EXCLUDE_LIMIT = 300;

export function trackId(track: any): string {
  return String(track?.videoId ?? track?.id ?? "").trim();
}

function isYouTubeSong(track: any): boolean {
  return Boolean(trackId(track)) && String(track?.sourceKey ?? "youtubeMusic") === "youtubeMusic" && track?.isPodcast !== true
    && String(track?.type ?? "track").toLowerCase() === "track";
}

export type StartPlan = { tracks: any[]; index: number; context: UpNextContext | null };

/**
 * What a pick plays now and how it continues.
 * - song: just that song now; its radio (RDAMVM + id) follows.
 * - list: the list in order from the pick; then the collection's radio when its
 *   playlist id is known, else the last song's radio.
 * - a podcast episode: as before (the one episode, or the list), nothing follows.
 */
export function startPlan(items: any[], index: number, pick: PickKind, collectionPlaylistId = ""): StartPlan {
  const tracks = (Array.isArray(items) ? items : []).filter((item) => String(item?.type ?? "").toLowerCase() === "track" && trackId(item));
  if (!tracks.length) return { tracks: [], index: 0, context: null };
  const selectedIndex = Math.max(0, Math.min(Math.floor(Number(index) || 0), tracks.length - 1));
  const selected = tracks[selectedIndex];
  // 1.5.0 (AI4): an upload has no radio. Up next is the rest of the list it was picked from (its album, the Uploads
  // list, a search's uploads), the other uploads in it, in order; nothing follows the last one.
  if (selected?.isUpload === true) {
    const list = tracks.filter((track) => track?.isUpload === true);
    return { tracks: list, index: Math.max(0, list.indexOf(selected)), context: null };
  }
  if (selected?.isPodcast === true) {
    return pick === "song" ? { tracks: [selected], index: 0, context: null } : { tracks, index: selectedIndex, context: null };
  }
  if (pick === "song") {
    return { tracks: [selected], index: 0, context: { playlistId: `RDAMVM${trackId(selected)}`, radio: false } };
  }
  const playlistId = cleanPlaylistId(collectionPlaylistId);
  // An album or playlist id asks for its radio; a radio (RD...) is continued as it is.
  return { tracks, index: selectedIndex, context: { playlistId, radio: Boolean(playlistId) && !playlistId.startsWith("RD") } };
}

export function cleanPlaylistId(value: any): string {
  const id = String(value ?? "").replace(/[^A-Za-z0-9_-]/g, "");
  return id.startsWith("VL") ? id.slice(2) : id;
}

/** True when the queue is running low and more should be fetched. */
export function needsMore(queueLength: number, index: number, lowWater = UP_NEXT_LOW_WATER): boolean {
  if (queueLength <= 0 || index < 0) return false;
  return queueLength - 1 - index <= lowWater;
}

/** The request for the songs after `queue`, or null when its last track takes none. */
export function upNextRequest(context: UpNextContext, queue: any[]): UpNextRequest | null {
  const last = queue[queue.length - 1];
  if (!isYouTubeSong(last)) return null;
  const exclude = Array.from(new Set(queue.map(trackId).filter(Boolean))).slice(-EXCLUDE_LIMIT);
  return { videoId: trackId(last), playlistId: context.playlistId, radio: context.radio && Boolean(context.playlistId), exclude };
}

/** The incoming tracks that are playable songs not already queued (first copy wins). */
export function newTracks(queue: any[], incoming: any[]): any[] {
  const seen = new Set(queue.map(trackId).filter(Boolean));
  const result: any[] = [];
  for (const track of Array.isArray(incoming) ? incoming : []) {
    const id = trackId(track);
    if (!id || seen.has(id) || !isYouTubeSong(track)) continue;
    seen.add(id);
    result.push(track);
  }
  return result;
}

/** How many played tracks to drop from the front so the queue stays bounded. */
export function trimCount(queueLength: number, index: number, max = UP_NEXT_MAX_QUEUE, keepPlayed = UP_NEXT_KEEP_PLAYED): number {
  if (queueLength <= max) return 0;
  return Math.max(0, Math.min(index - keepPlayed, queueLength - max));
}

/**
 * The source the player asks for more. After the first answer it continues the watch
 * playlist YouTube Music answered (no longer asking for a new radio), as the app does.
 * Gives up after UP_NEXT_MAX_MISSES answers in a row with nothing new.
 */
export function createUpNext(context: UpNextContext, fetcher: UpNextFetcher): UpNextSource {
  let current: UpNextContext = { ...context };
  let misses = 0;
  return {
    async more(queue: any[]) {
      if (misses >= UP_NEXT_MAX_MISSES) return [];
      const request = upNextRequest(current, queue);
      if (!request) return [];
      let answer: UpNextAnswer = null;
      try {
        answer = await fetcher(request);
      } catch {
        answer = null;
      }
      const fresh = newTracks(queue, answer?.tracks ?? []);
      if (!fresh.length) {
        misses += 1;
        return [];
      }
      misses = 0;
      const playlistId = cleanPlaylistId(answer?.playlistId);
      if (playlistId) current = { playlistId, radio: false };
      return fresh;
    },
  };
}
