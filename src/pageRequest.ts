// 1.4.0 (Option B): the Now Playing page's ghost links (Search, Library) open the source's full-screen page on a given
// tab. The link leaves its wish here just before navigating; the page takes it once when it mounts (and only within a
// few seconds, so a stale wish never steers a later visit). No imports: the tests drive it with their own clock.

export type PageTabRequest = { tab: string; search: boolean; at: number };

const MAX_AGE_MS = 5000;
let pending: PageTabRequest | null = null;

/** Ask the next full-screen page to open on `tab` (with `search`, its search field focused). */
export function requestPageTab(tab: string, search = false, now = Date.now()): void {
  pending = { tab: String(tab || ""), search: Boolean(search), at: now };
}

/** The wish, once: later calls answer null. A wish older than a few seconds is dropped. */
export function takePageTabRequest(now = Date.now()): PageTabRequest | null {
  const wish = pending;
  pending = null;
  if (!wish || !wish.tab || now - wish.at > MAX_AGE_MS || now < wish.at) return null;
  return wish;
}
