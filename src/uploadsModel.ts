// 1.5.0 (Core 3.4.25, queue AI7): YouTube Music Uploads in Library. One "Uploads" pill after Artists (full screen and
// Quick Access > Library) opens a Songs | Albums | Artists switch over the backend's three upload sections. No imports:
// the views and the tests use it as it is.

export const UPLOAD_SECTIONS = ["uploaded_tracks", "uploaded_albums", "uploaded_artists"] as const;
export type UploadSection = (typeof UPLOAD_SECTIONS)[number];

/** The pill that stands for the three upload sections in a Library filter row. */
export const UPLOADS_PILL = "uploads";

export function isUploadSection(section: unknown): section is UploadSection {
  return (UPLOAD_SECTIONS as readonly string[]).includes(String(section));
}

/** The words of the switch for an upload section: the app's own "Songs", "Albums" and "Artists". */
export function uploadSwitchLabelKey(section: UploadSection): "songs" | "albums" | "artists" {
  return section === "uploaded_tracks" ? "songs" : section === "uploaded_albums" ? "albums" : "artists";
}

/** A Library filter row with the Uploads pill right after Artists (at the end when there is no Artists pill). */
export function withUploadsPill<T extends string>(sections: readonly T[]): Array<T | typeof UPLOADS_PILL> {
  const result: Array<T | typeof UPLOADS_PILL> = sections.filter((section) => section !== UPLOADS_PILL);
  const artists = result.indexOf("artists" as T);
  result.splice(artists >= 0 ? artists + 1 : result.length, 0, UPLOADS_PILL);
  return result;
}

/** The section a press on the Uploads pill opens: the switch's last choice, Songs at first. */
export function uploadsPillTarget(current: unknown, remembered: unknown): UploadSection {
  if (isUploadSection(current)) return current;
  return isUploadSection(remembered) ? remembered : "uploaded_tracks";
}

/** Search's uploads: the songs (played as one list, in order) and the albums and artists (opened). */
export function splitUploadResults(items: unknown): { tracks: any[]; others: any[] } {
  const list = Array.isArray(items) ? items : [];
  return {
    tracks: list.filter((item: any) => String(item?.type ?? "").toLowerCase() === "track"),
    others: list.filter((item: any) => String(item?.type ?? "").toLowerCase() !== "track"),
  };
}
