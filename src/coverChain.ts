// 1.5.0 (Core 3.4.25, P1: 8 of 12 podcast tiles on the placeholder with 1.4.2): the order CoverImage tries a picture
// in, as a pure step function. No imports: CoverImage and the tests use it as it is.
//
// Why 1.4.2 still showed the placeholder: CoverImage started the show's page-art request (`more`) and the backend copy
// (the proxy) inside one effect whose cleanup cancelled the answer, and the state it set to mark the request as started
// re-ran that effect at once. So the cleanup ran before either answer came back and both answers were thrown away; every
// tile whose own pictures did not load stayed on the placeholder. Now each request runs to its end, its answer is kept
// unless the tile has moved on to other pictures, and the proxy waits for the page art.

export type RequestState = "idle" | "pending" | "done";

export type CoverChainState = {
  /** Every candidate in the list has failed to load in the page. */
  exhausted: boolean;
  /** The tile can ask for more pictures (a podcast show's page art). */
  hasMore: boolean;
  more: RequestState;
  proxy: RequestState;
  /** There is at least one candidate the backend could fetch for the page. */
  hasCandidates: boolean;
  /** The backend's copy is showing. */
  proxied: boolean;
};

export type CoverStep = "show" | "ask-more" | "wait" | "ask-proxy" | "placeholder";

/** What CoverImage does next: show the current candidate, ask for more pictures, wait, ask the backend, or give up. */
export function nextCoverStep(state: CoverChainState): CoverStep {
  if (state.proxied || !state.exhausted) return "show";
  if (state.hasMore && state.more === "idle") return "ask-more";
  if (state.more === "pending" || state.proxy === "pending") return "wait";
  if (state.proxy === "idle" && state.hasCandidates) return "ask-proxy";
  return "placeholder";
}

/** How many candidates the backend may fetch for one tile (its own pictures first, then the page art). */
export const PROXY_ATTEMPTS = 6;

/** The candidates to hand the backend, best first: YouTube's picture hosts only, at most PROXY_ATTEMPTS. */
export function proxyCandidates(urls: readonly string[], isProxyHost: (url: string) => boolean): string[] {
  return urls.filter((url) => isProxyHost(url)).slice(0, PROXY_ATTEMPTS);
}
