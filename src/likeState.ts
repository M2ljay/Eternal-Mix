// Like (1.4.1): the heart on Now Playing, the mini player and Quick Access. One rating per YouTube Music song, shared by
// every view on the page: read once from the backend (ytmusicapi's watch playlist "likeStatus"), set with ytmusicapi's
// rate_song. The heart changes at once and goes back if YouTube Music refuses.
import { useCallback, useEffect, useState } from "react";
import * as python from "./python";

export const LIKE_EVENT = "nowPlaying:likeChanged";

const ratings = new Map<string, boolean>();
const reads = new Map<string, Promise<void>>();
// 1.5.0 (AI5): the account's own uploads seen by a heart. Their like is membership of the private "Liked Uploads"
// playlist (the backend adds or removes them there), never a rating.
const uploads = new Set<string>();

/** The song id a heart can rate: a YouTube Music song or episode with a video id; "" for anything else. */
export function likeVideoId(track: any): string {
  if (!track || String(track?.sourceKey ?? "") !== "youtubeMusic") return "";
  const id = String(track?.videoId ?? track?.id ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
  if (id && track?.isUpload === true) uploads.add(id);
  return id;
}

/** Whether `videoId` is an upload a heart has seen (its like goes to "Liked Uploads"). */
export function isLikedUploadTarget(videoId: string): boolean {
  return uploads.has(videoId);
}

function announce(videoId: string) {
  try { window.dispatchEvent(new CustomEvent(LIKE_EVENT, { detail: { videoId } })); } catch { /* window gone */ }
}

function read(videoId: string): Promise<void> {
  const pending = reads.get(videoId);
  if (pending) return pending;
  const request = python.youtubeMusicGetLikeStatus(videoId, uploads.has(videoId))
    .then((result) => {
      const liked = result?.ok ? result.data?.liked : null;
      if (typeof liked === "boolean" && !ratings.has(videoId)) {
        ratings.set(videoId, liked);
        announce(videoId);
      }
    })
    .catch(() => undefined)
    .finally(() => { window.setTimeout(() => reads.delete(videoId), 60_000); });
  reads.set(videoId, request);
  return request;
}

/** Like or unlike `videoId`; the heart changes at once and goes back when the rating is refused. */
export function toggleLike(videoId: string): void {
  if (!videoId) return;
  const before = ratings.get(videoId) === true;
  const next = !before;
  ratings.set(videoId, next);
  announce(videoId);
  void python.youtubeMusicRateSong(videoId, next, uploads.has(videoId))
    .then((result) => {
      if (result?.ok) return;
      ratings.set(videoId, before);
      announce(videoId);
    })
    .catch(() => {
      ratings.set(videoId, before);
      announce(videoId);
    });
}

/** The heart's state for `videoId` ("" or `enabled` false: no heart). */
export function useLike(videoId: string, enabled = true): { show: boolean; liked: boolean; toggle: () => void } {
  const [, setVersion] = useState(0);
  const active = Boolean(videoId) && enabled;
  useEffect(() => {
    if (!active) return;
    const changed = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : null;
      if (!detail || detail.videoId === videoId) setVersion((value) => value + 1);
    };
    window.addEventListener(LIKE_EVENT, changed);
    if (!ratings.has(videoId)) void read(videoId);
    return () => window.removeEventListener(LIKE_EVENT, changed);
  }, [videoId, active]);
  const toggle = useCallback(() => toggleLike(videoId), [videoId]);
  return { show: active, liked: active && ratings.get(videoId) === true, toggle };
}
