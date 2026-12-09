// Shared list rows, cards and track rows for the music browsers (YouTube Music).
// (Formerly part of the Spotify module, removed in Awesome Mix.)
import { DialogButton, Focusable } from "@decky/ui";
import type { CSSProperties, ReactNode } from "react";
import { FaChevronRight, FaMusic, FaPlay } from "react-icons/fa";
import { CoverImage } from "./coreParts";
import { getTranslations } from "./i18n";
import * as python from "./python";

const controlHeight = 34;

const fullButtonStyle: CSSProperties = {
  width: "100%",
  minWidth: "100%",
  maxWidth: "100%",
  minHeight: `${controlHeight}px`,
  padding: 0,
  lineHeight: 1,
};

const iconButtonStyle: CSSProperties = {
  width: `${controlHeight}px`,
  minWidth: `${controlHeight}px`,
  maxWidth: `${controlHeight}px`,
  height: `${controlHeight}px`,
  minHeight: `${controlHeight}px`,
  padding: 0,
};

function imageUrl(item: any): string {
  const images = item?.images ?? item?.album?.images ?? [];
  if (!Array.isArray(images) || !images.length) return "";
  const medium = images.find((entry: any) => Number(entry?.width || 0) >= 160) ?? images[0];
  return String(medium?.url ?? "");
}

/**
 * Every picture worth trying for `item`, best first: the medium image, then the backend's original (unresized) URL for
 * it, then the others. A podcast's resized Google picture that does not load falls back instead of leaving the
 * browser's broken-image box (Vonn's photo 16).
 */
export function imageCandidates(item: any): string[] {
  const images = item?.images ?? item?.album?.images ?? [];
  if (!Array.isArray(images) || !images.length) return [];
  const medium = images.find((entry: any) => Number(entry?.width || 0) >= 160) ?? images[0];
  const ordered = [medium, ...images.filter((entry: any) => entry !== medium)];
  const urls: string[] = [];
  for (const entry of ordered) {
    for (const value of [entry?.url, entry?.fallback]) {
      const url = String(value ?? "").trim();
      if (url && !urls.includes(url)) urls.push(url);
    }
  }
  return urls;
}

function artistText(item: any): string {
  const artists = item?.artists;
  if (Array.isArray(artists) && artists.length) {
    return artists.map((artist: any) => artist?.name).filter(Boolean).join(", ");
  }
  const singleArtist = typeof item?.artist === "string"
    ? item.artist
    : String(item?.artist?.name ?? "");
  if (singleArtist.trim()) return singleArtist.trim();
  if (String(item?.type ?? "").toLowerCase() === "album") return "";
  return String(item?.owner?.display_name ?? item?.publisher ?? "");
}

function normalizeTrack(entry: any): any {
  return entry?.track ?? entry?.item ?? entry;
}

function itemType(item: any): "track" | "album" | "artist" | "playlist" | "unknown" {
  const type = String(item?.type ?? "").toLowerCase();
  if (type === "track" || type === "album" || type === "artist" || type === "playlist") return type;
  return "unknown";
}

export function formatTrackDuration(value: any): string {
  const totalSeconds = Math.max(0, Math.floor(Number(value || 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * 1.4.1 (AC5, podcast show art): when a podcast show's library pictures do not load, its own page's pictures are
 * asked for once (the backend keeps them a day). Undefined for anything that is not a show.
 */
export function podcastArtLoader(item: any): (() => Promise<string[]>) | undefined {
  const show = String(item?.id ?? item?.browseId ?? "").replace(/^VL/, "");
  if (!show.startsWith("MPSP")) return undefined;
  return () => python.youtubeMusicGetPodcastArt(show)
    .then((result) => (result?.ok ? imageCandidates({ images: result.data?.images ?? [] }) : []))
    .catch(() => []);
}

/**
 * 1.6.0 (Core 3.4.26 AM9: Home's "Listen again" and "Forgotten favourites" tiles were mostly empty art): the same
 * picture chain as podcast shows (coverChain.ts), with each kind's own source behind it: an album's, a playlist's (or
 * its first tracks'), an artist's picture, a podcast show's page art. Only YouTube Music items (ytmusic: uri); an
 * upload has no public page.
 */
export function itemArtLoader(item: any): (() => Promise<string[]>) | undefined {
  const podcast = podcastArtLoader(item);
  if (podcast) return podcast;
  if (!String(item?.uri ?? "").startsWith("ytmusic:") || item?.isUpload) return undefined;
  const kind = String(item?.type ?? "").toLowerCase();
  const id = String(item?.id ?? "").replace(/[^A-Za-z0-9_-]/g, "");
  if (!id || (kind !== "album" && kind !== "playlist" && kind !== "artist")) return undefined;
  return () => python.youtubeMusicGetItemArt(kind, id)
    .then((result) => (result?.ok ? imageCandidates({ images: result.data?.images ?? [] }) : []))
    .catch(() => []);
}

function releaseYear(item: any): string {
  const value = String(item?.release_date ?? "").trim();
  const match = value.match(/^\d{4}/);
  return match?.[0] ?? "";
}

export function MediaArtwork({ url, urls, more, size = 42, round = false }: { url?: string; urls?: string[]; more?: () => Promise<string[]>; size?: number; round?: boolean }) {
  const radius = round ? "50%" : "6px";
  return (
    <div
      style={{
        width: `${size}px`,
        height: `${size}px`,
        minWidth: `${size}px`,
        borderRadius: radius,
        overflow: "hidden",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
        background: "var(--mix-surface, rgba(255,255,255,0.08))",
        color: "rgba(255,255,255,0.42)",
      }}
    >
      <CoverImage urls={urls?.length ? urls : [url]} more={more} glyph={<FaMusic size={Math.max(14, Math.round(size * 0.38))} />} />
    </div>
  );
}

export function MediaRow({
  item,
  subtitle,
  onActivate,
  leadingImage,
  roundImage,
  sideAction,
  buttonRef,
  preferredFocus,
  onFocus,
  progress,
}: {
  item: any;
  subtitle?: string;
  onActivate: () => void;
  leadingImage?: string;
  roundImage?: boolean;
  sideAction?: { icon: ReactNode; label: string; onActivate: () => void };
  buttonRef?: any;
  preferredFocus?: boolean;
  onFocus?: () => void;
  /** Listened fraction (0-1): a thin crimson bar along the row's bottom (episodes in progress). */
  progress?: number;
}) {
  const t = getTranslations("youtubeMusic");
  const listened = progress && progress > 0 && progress < 1 ? Math.round(progress * 100) : 0;
  const mainButton = (
    <DialogButton
      ref={buttonRef}
      preferredFocus={preferredFocus}
      className="npMediaResultButton"
      {...({ onFocus: (event: any) => {
        event?.currentTarget?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "smooth" });
        onFocus?.();
      } } as any)}
      style={{
        ...fullButtonStyle,
        width: sideAction ? "auto" : "100%",
        minWidth: 0,
        maxWidth: sideAction ? "none" : "100%",
        flex: sideAction ? 1 : undefined,
        height: "54px",
        minHeight: "54px",
        marginBottom: sideAction ? 0 : "6px",
        overflow: "hidden",
        position: "relative",
      }}
      onClick={onActivate}
    >
      <span
        style={{
          width: "100%",
          minWidth: 0,
          boxSizing: "border-box",
          display: "flex",
          alignItems: "center",
          gap: "9px",
          // Room on the left for Core's focus bar (6 px in, 3 px wide).
          padding: "5px 8px 5px 14px",
          textAlign: "left",
        }}
      >
        <MediaArtwork url={leadingImage ?? imageUrl(item)} urls={leadingImage ? undefined : imageCandidates(item)} more={leadingImage ? undefined : itemArtLoader(item)} size={42} round={roundImage} />
        <span style={{ minWidth: 0, flex: 1 }}>
          <strong
            style={{
              display: "block",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              fontSize: "0.88em",
              lineHeight: 1.15,
            }}
          >
            {String(item?.name ?? t.untitled)}
          </strong>
          <span
            style={{
              display: "block",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              fontSize: "max(12px, 0.72em)",
              lineHeight: 1.25,
              minHeight: "1.25em",
              paddingBottom: "2px",
              opacity: 0.62,
              marginTop: "3px",
            }}
          >
            {subtitle ?? artistText(item)}
          </span>
        </span>
        {!sideAction ? <span style={{ display: "inline-flex", alignItems: "center", opacity: 0.68 }}><FaChevronRight size={12} /></span> : null}
      </span>
      {listened ? <span className="npEpisodeProgress" aria-hidden="true" style={{ position: "absolute", left: "14px", right: "14px", bottom: "3px", height: "3px", borderRadius: "3px", background: "rgba(214,220,228,.14)", overflow: "hidden" }}><span style={{ display: "block", height: "100%", width: `${listened}%`, background: "var(--mix-accent, #E0314A)" }} /></span> : null}
    </DialogButton>
  );

  if (!sideAction) return mainButton;

  return (
    <Focusable style={{ display: "flex", alignItems: "stretch", gap: "6px", width: "100%", marginBottom: "6px" }} flow-children="horizontal">
      {mainButton}
      <DialogButton
        className="amCompact"
        style={{ ...iconButtonStyle, height: "54px", minHeight: "54px", width: "38px", minWidth: "38px", maxWidth: "38px" }}
        aria-label={sideAction.label}
        onClick={sideAction.onActivate}
      >
        {sideAction.icon}
      </DialogButton>
    </Focusable>
  );
}

export function MediaTvCard({
  item,
  onActivate,
  round = false,
  preferredFocus = false,
  buttonRef,
  focusKey,
  gridIndex,
  subtitle: subtitleOverride,
  progress,
  wide = false,
  badge,
}: {
  item: any;
  onActivate: () => void;
  round?: boolean;
  preferredFocus?: boolean;
  buttonRef?: any;
  focusKey?: string;
  gridIndex?: number;
  /** Replaces the artist line (e.g. "12 min left" for an episode in progress). */
  subtitle?: string;
  /** Listened fraction (0-1), drawn as a thin crimson bar along the bottom of the art. */
  progress?: number;
  /** 16:9 art (a show or an episode on the Keep listening shelf) instead of square. */
  wide?: boolean;
  /** A small badge over the art's bottom right corner (an episode's length). */
  badge?: string;
}) {
  const t = getTranslations("youtubeMusic");
  const title = String(item?.name ?? t.untitled);
  const subtitle = subtitleOverride ?? (itemType(item) === "album" && releaseYear(item)
    ? `${artistText(item)} · ${releaseYear(item)}`
    : artistText(item));
  return (
    <DialogButton
      ref={buttonRef}
      preferredFocus={preferredFocus}
      className="npMediaTvCard"
      onOKActionDescription={getTranslations("qam").select}
      {...({
        "data-np-focus-key": focusKey || undefined,
        "data-np-grid-index": Number.isFinite(gridIndex) ? gridIndex : undefined,
        onFocus: (event: any) => event?.currentTarget?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "smooth" }),
      } as any)}
      onClick={onActivate}
      style={{
        width: "100%",
        minWidth: 0,
        height: "auto",
        minHeight: 0,
        padding: "10px",
        borderRadius: "12px",
        overflow: "hidden",
        textAlign: "left",
      }}
    >
      <span style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", minWidth: 0 }}>
        <span
          className="npMediaTvArt"
          style={{
            position: "relative",
            width: "100%",
            aspectRatio: wide ? "16 / 9" : "1 / 1",
            borderRadius: round ? "50%" : "8px",
            overflow: "hidden",
            background: "var(--mix-surface, rgba(255,255,255,0.08))",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <CoverImage urls={imageCandidates(item)} more={itemArtLoader(item)} glyph={<FaMusic size="30%" />} />
          {badge ? <span className="npMediaTvBadge" style={{ position: "absolute", right: "8px", bottom: "10px", padding: "2px 7px", borderRadius: "6px", background: "rgba(0,0,0,.78)", color: "#D6DCE4", fontSize: "13px", fontWeight: 650, fontVariantNumeric: "tabular-nums" }}>{badge}</span> : null}
          {progress && progress > 0 ? <span className="npMediaTvProgress" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: "4px", background: "rgba(0,0,0,.6)" }}><span style={{ display: "block", height: "100%", width: `${Math.round(Math.min(1, progress) * 100)}%`, background: "var(--mix-accent, #E0314A)" }} /></span> : null}
        </span>
        <strong style={{ marginTop: "12px", fontSize: "16px", lineHeight: 1.15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 650 }}>
          {title}
        </strong>
        <span style={{ marginTop: "5px", fontSize: "13px", opacity: 0.58, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {subtitle}
        </span>
      </span>
    </DialogButton>
  );
}

export function MediaTvTrack({
  track,
  index,
  onActivate,
  preferredFocus = false,
  buttonRef,
  showArtwork = true,
  onFocus,
  status,
  progress,
  badge,
}: {
  track: any;
  index: number;
  onActivate: () => void;
  preferredFocus?: boolean;
  buttonRef?: any;
  showArtwork?: boolean;
  onFocus?: () => void;
  /** Replaces the duration, e.g. "Played" or "12 min left" for podcast episodes. */
  status?: string;
  /** Listened fraction (0–1), drawn as a thin bar under the subtitle. */
  progress?: number;
  /** A small badge before the status (the podcast playback speed, "1.5×"). */
  badge?: string;
}) {
  const normalized = normalizeTrack(track);
  const listened = progress && progress > 0 && progress < 1 ? Math.round(progress * 100) : 0;
  // One compact line: number, art, the title with the artist after it, then the duration
  // (or the episode's status) and the play icon, all centred vertically. The layout rules
  // (TRACK_ROW_CSS, included once by the page) carry !important so Steam's button styles
  // cannot wrap the row.
  return (
    <DialogButton
      ref={buttonRef}
      preferredFocus={preferredFocus}
      className="npMediaTvTrack"
      onOKActionDescription={getTranslations("qam").select}
      {...({ onFocus: (event: any) => {
        event?.currentTarget?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "smooth" });
        onFocus?.();
      } } as any)}
      onClick={onActivate}
      style={{ width: "100%", minWidth: "100%", height: "52px", minHeight: "52px", padding: "0 16px", borderRadius: "9px", marginBottom: "4px", textAlign: "left", position: "relative" }}
    >
      <span className="npTrackLine">
        <span className="npTrackNumber">{index + 1}</span>
        {showArtwork ? <MediaArtwork url={imageUrl(normalized)} size={36} /> : null}
        <span className="npTrackText">
          <strong>{String(normalized?.name ?? "")}</strong>
          {artistText(normalized) ? <span className="npTrackArtist">{` · ${artistText(normalized)}`}</span> : null}
        </span>
        <span className="npTrackEnd">
          {badge ? <span className="amBadge">{badge}</span> : null}
          {status ? <span className="npEpisodeStatus">{status}</span> : normalized?.duration_ms ? <span style={{ fontVariantNumeric: "tabular-nums" }}>{formatTrackDuration(normalized.duration_ms)}</span> : null}
          <FaPlay size={12} />
        </span>
      </span>
      {listened ? <span className="npEpisodeProgress" style={{ position: "absolute", left: 0, bottom: 0, height: "3px", width: `${listened}%`, background: "var(--mix-accent, #E0314A)" }} /> : null}
    </DialogButton>
  );
}

/** Layout of MediaTvTrack rows; include once in the page that lists them. */
export const TRACK_ROW_CSS = [
  ".npMediaTvTrack{display:flex!important;align-items:center!important;flex-direction:row!important;white-space:nowrap!important;overflow:hidden!important}",
  ".npTrackLine{display:flex!important;flex-direction:row!important;flex-wrap:nowrap!important;align-items:center!important;gap:14px;width:100%;min-width:0;height:100%}",
  ".npTrackNumber{flex:none;width:30px;text-align:right;opacity:.45;font-variant-numeric:tabular-nums;font-size:14px}",
  ".npTrackText{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:16px;line-height:1.2}",
  ".npTrackText strong{font-weight:600}",
  ".npTrackArtist{opacity:.6;font-size:14px}",
  ".npTrackEnd{flex:none;display:inline-flex!important;align-items:center!important;gap:14px;opacity:.62;font-size:13px;white-space:nowrap}",
].join("\n");
