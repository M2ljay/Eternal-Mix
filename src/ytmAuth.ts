// Whether YouTube Music still accepts the stored sign-in, shared by the Quick Access panel
// and the full view. The backend keeps the state its answers last showed (and logs each
// change once); asking it sends no request to YouTube.
import { useEffect, useState } from "react";
import * as python from "./python";
import { normalizeAuthState, type AuthState } from "./qamModel";

const EVENT = "nowPlaying:ytmAuthChanged";
let state: AuthState = "unknown";
let inflight: Promise<AuthState> | null = null;

function publish(next: AuthState) {
  if (next === state) return;
  state = next;
  try { window.dispatchEvent(new Event(EVENT)); } catch { /* window gone */ }
}

export function currentAuthState(): AuthState {
  return state;
}

/** Asks the backend for the state (cheap: no network request). */
export function refreshAuthState(): Promise<AuthState> {
  if (inflight) return inflight;
  const request = python.youtubeMusicGetAuthState()
    .then((result) => (result?.ok ? normalizeAuthState(result.data) : state))
    .catch(() => state);
  inflight = request;
  void request.then(publish).finally(() => { if (inflight === request) inflight = null; });
  return request;
}

/** A speed dial answer that says the sign-in expired updates the state at once. */
export function noteSpeedDialAnswer(result: { reason?: string; expired?: boolean } | null) {
  if (result?.expired) publish("expired");
  else if (result && result.reason !== "signed_out") void refreshAuthState();
}

export function useYtmAuthState(enabled = true): AuthState {
  const [value, setValue] = useState<AuthState>(state);
  useEffect(() => {
    if (!enabled) return;
    const changed = () => setValue(state);
    window.addEventListener(EVENT, changed);
    void refreshAuthState();
    const timer = window.setInterval(() => void refreshAuthState(), 20000);
    return () => {
      window.removeEventListener(EVENT, changed);
      window.clearInterval(timer);
    };
  }, [enabled]);
  return value;
}

export const SIGNED_IN_EVENT = "nowPlaying:ytmSignedIn";

/** After a successful sign-in: the state is read again and the views fetch fresh data. */
export function announceSignedIn() {
  void refreshAuthState();
  try { window.dispatchEvent(new Event(SIGNED_IN_EVENT)); } catch { /* window gone */ }
}

/** Starts the browser sign-in (the same flow as Settings' Connect button). */
export async function startYouTubeMusicSignIn(): Promise<boolean> {
  try {
    const result = await python.startYouTubeMusicBrowserAuth();
    return Boolean(result?.ok);
  } catch {
    return false;
  }
}
