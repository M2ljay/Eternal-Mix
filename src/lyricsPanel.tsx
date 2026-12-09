// 1.6.0 (Core 3.4.26 AN4): lyrics on the full-screen Now Playing page (Centered Stage), for YouTube Music songs.
//
// The panel sits at the left under the album words (never wider than ~28 % of the screen, clear of the cover, the halo
// and the controls; it fades while Up Next is open). Timed lyrics show a window of seven lines that follows the song:
// the sung line is white, the window moves with a transform. Plain lyrics show the first eight lines. Either way, a song
// with more lines gets "Read all": a full view over the stars the controller scrolls (Up / Down), A or B closes it. The
// stage itself never holds a focusable scroller.
//
// Controller: D-pad Left from the leftmost play control (the heart) focuses "Read all"; Right comes back.
import { Focusable, GamepadButton } from "@decky/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import * as python from "./python";
import { CORE } from "./corePalette";
import { u } from "./coreParts";
import { activeLyricLine, createLyricsCache, lyricsView, lyricsWindowOffset, LYRICS_WINDOW, needsReadAll, normalizeLyrics, readAllStep, type Lyrics } from "./lyricsModel";

const cache = createLyricsCache();
/** Line height of the stage window, in board units. */
const LINE = 44;

export const LYRICS_CSS = [
  `.npFsLyrics{position:absolute;left:${u(64)};top:${u(380)};width:${u(520)};max-width:28%;z-index:3;transition:opacity .3s ease-out}`,
  ".npFsDrawerOpen .npFsLyrics,.npFullscreenView-clockOnly .npFsLyrics,.npFullscreenView-effectOnly .npFsLyrics{opacity:0;pointer-events:none}",
  `.npFsLyricsLabel{font-size:${u(14)};font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:${CORE.hint};margin-bottom:${u(12)}}`,
  `.npFsLyricsWindow{position:relative;overflow:hidden;height:${u(LINE * LYRICS_WINDOW)}}`,
  ".npFsLyricsLines{transform:translate3d(0,0,0);transition:transform .45s cubic-bezier(.22,.61,.36,1);will-change:transform}",
  `.npFsLyricsLine{height:${u(LINE)};line-height:${u(LINE)};font-size:${u(24)};color:${CORE.hint};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`,
  `.npFsLyricsLine.npFsLyricsNow{color:${CORE.white};font-weight:700}`,
  `.npFsLyricsPlain .npFsLyricsLine{height:auto;line-height:1.5;font-size:${u(22)};color:${CORE.steel}}`,
  `.npFsLyricsNote{font-size:${u(20)};color:${CORE.hint}}`,
  `.npFsLyricsMore{margin-top:${u(14)};margin-left:${u(-16)}}`,
  // The full view: translucent black over the page, so the stars stay; one column of text, scrolled by the controller.
  `.npFsLyricsAll{position:absolute;inset:0;z-index:9;background:rgba(0,0,0,.78);display:flex;justify-content:center;outline:none}`,
  `.npFsLyricsAllScroll{width:${u(900)};max-width:80%;height:100%;box-sizing:border-box;padding:${u(110)} 0 ${u(140)};overflow-y:auto;overflow-x:hidden;scrollbar-width:none}`,
  ".npFsLyricsAllScroll::-webkit-scrollbar{display:none}",
  `.npFsLyricsAll .npFsLyricsLine{height:auto;line-height:1.45;white-space:normal;font-size:${u(30)};padding:${u(6)} 0;color:${CORE.steel}}`,
  `.npFsLyricsAll .npFsLyricsLine.npFsLyricsNow{color:${CORE.white}}`,
  `.npFsLyricsAll .npFsLyricsBreak{height:${u(26)}}`,
  `.npFsLyricsSource{margin-top:${u(28)};font-size:${u(15)};color:${CORE.hint}}`,
  `.npFsLyricsAllHint{position:absolute;right:${u(64)};bottom:${u(30)};display:flex;gap:${u(28)};font-size:${u(16)};color:${CORE.steel}}`,
].join("\n");

/** The song's YouTube Music video id, "" for anything else (local files, Apple Music, podcasts, uploads have none). */
export function lyricsVideoId(track: any): string {
  if (!track || String(track?.sourceKey ?? "") !== "youtubeMusic" || track?.isPodcast || track?.isUpload) return "";
  return String(track?.videoId ?? track?.id ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
}

function useLyrics(videoId: string): { lyrics: Lyrics | null; loading: boolean } {
  const [state, setState] = useState<{ videoId: string; lyrics: Lyrics | null; loading: boolean }>(() => ({ videoId, lyrics: videoId ? cache.get(videoId) : null, loading: false }));
  useEffect(() => {
    if (!videoId) { setState({ videoId, lyrics: null, loading: false }); return; }
    const known = cache.get(videoId);
    if (known) { setState({ videoId, lyrics: known, loading: false }); return; }
    let cancelled = false;
    setState({ videoId, lyrics: null, loading: true });
    void python.youtubeMusicGetLyrics(videoId).then((result) => {
      if (cancelled) return;
      if (!result?.ok) { setState({ videoId, lyrics: null, loading: false }); return; }
      const lyrics = normalizeLyrics(result.data, videoId);
      cache.set(videoId, lyrics);
      setState({ videoId, lyrics, loading: false });
    }).catch(() => { if (!cancelled) setState({ videoId, lyrics: null, loading: false }); });
    return () => { cancelled = true; };
  }, [videoId]);
  return state.videoId === videoId ? state : { lyrics: null, loading: Boolean(videoId) };
}

/** The playing position, extrapolated between the player's updates, sampled four times a second while it plays. */
function useSungLine(lyrics: Lyrics | null, position: number, playing: boolean, rate: number): number {
  const sample = useRef({ position, at: Date.now() });
  if (sample.current.position !== position) sample.current = { position, at: Date.now() };
  const timed = lyrics?.status === "timed" ? lyrics.lines : null;
  const read = () => (timed ? activeLyricLine(timed, sample.current.position + (playing ? (Date.now() - sample.current.at) * (rate || 1) : 0)) : -1);
  const [active, setActive] = useState(read);
  useEffect(() => {
    setActive(read());
    if (!timed || !playing) return;
    const timer = window.setInterval(() => setActive(read()), 250);
    return () => window.clearInterval(timer);
  }, [timed, playing, position, rate]);
  return active;
}

export type LyricsPanelProps = {
  track: any;
  position: number;
  playing: boolean;
  rate: number;
  labels: { lyrics: string; readAll: string; none: string; loading: string; close: string };
  /** The "Read all" button, for the play controls' Left edge. */
  readAllRef: { current: HTMLElement | null };
  /** Right from "Read all": back to the controls. */
  onRightEdge: () => void;
  /** The full view holds the idle countdown while it is open. */
  onOpenChange: (open: boolean) => void;
};

export function LyricsPanel(props: LyricsPanelProps) {
  const videoId = lyricsVideoId(props.track);
  const { lyrics, loading } = useLyrics(videoId);
  const view = lyricsView({ youtubeSong: Boolean(videoId), loading, lyrics });
  const active = useSungLine(lyrics, props.position, props.playing, props.rate);
  const [open, setOpen] = useState(false);
  const allRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const followRef = useRef(true);
  useEffect(() => { setOpen(false); }, [videoId]);
  useEffect(() => { props.onOpenChange(open); }, [open]);
  useEffect(() => {
    if (!open) return;
    followRef.current = true;
    let tries = 0;
    const focus = () => {
      const element = allRef.current;
      if (element && typeof element.focus === "function") { try { element.focus(); return; } catch { /* retry */ } }
      if (tries++ < 20) window.requestAnimationFrame(focus);
    };
    focus();
  }, [open]);
  // The full view follows the sung line until the user scrolls it.
  useLayoutEffect(() => {
    if (!open || !followRef.current || active < 0) return;
    const box = scrollRef.current;
    const line = box?.querySelector(`[data-line="${active}"]`) as HTMLElement | null;
    if (box && line) box.scrollTop = Math.max(0, line.offsetTop - box.clientHeight * 0.35);
  }, [open, active]);
  if (view.state === "hidden") return null;

  const close = () => {
    setOpen(false);
    window.requestAnimationFrame(() => { try { props.readAllRef.current?.focus?.(); } catch { /* keep focus */ } });
  };
  const offset = view.state === "timed" ? lyricsWindowOffset(active, view.lines.length) : 0;
  const more = lyrics ? needsReadAll(lyrics) : false;
  return <>
    <div className="npFsLyrics" aria-label={props.labels.lyrics}>
      <div className="npFsLyricsLabel">{props.labels.lyrics}</div>
      {view.state === "loading" ? <div className="npFsLyricsNote">{props.labels.loading}</div> : null}
      {view.state === "none" ? <div className="npFsLyricsNote">{props.labels.none}</div> : null}
      {view.state === "timed" ? (
        <div className="npFsLyricsWindow">
          <div className="npFsLyricsLines" style={{ transform: `translate3d(0, calc(${u(LINE)} * ${-offset}), 0)` }}>
            {view.lines.map((line, index) => <div key={index} className={`npFsLyricsLine${index === active ? " npFsLyricsNow" : ""}`}>{line.text || " "}</div>)}
          </div>
        </div>
      ) : null}
      {view.state === "plain" ? (
        <div className="npFsLyricsPlain">
          {view.lines.map((line, index) => <div key={index} className="npFsLyricsLine">{line.text || " "}</div>)}
        </div>
      ) : null}
      {more ? (
        <Focusable
          ref={(element: any) => { props.readAllRef.current = element as HTMLElement | null; }}
          className="amFocus amGhost npFsLyricsMore npFullscreenControlsFade"
          noFocusRing
          role="button"
          onActivate={() => setOpen(true)}
          onOKActionDescription={props.labels.readAll}
          onButtonDown={(event: any) => {
            if (event?.detail?.button !== GamepadButton.DIR_RIGHT) return;
            event?.preventDefault?.();
            event?.stopPropagation?.();
            props.onRightEdge();
          }}
        >
          {props.labels.readAll}
        </Focusable>
      ) : null}
    </div>
    {open && lyrics ? (
      <Focusable
        ref={(element: any) => { allRef.current = element as HTMLElement | null; }}
        className="npFsLyricsAll"
        noFocusRing
        role="document"
        aria-label={props.labels.lyrics}
        onActivate={close}
        onCancelButton={(event: any) => { event?.stopPropagation?.(); close(); }}
        onOKActionDescription={props.labels.close}
        onButtonDown={(event: any) => {
          const button = event?.detail?.button;
          event?.stopPropagation?.();
          if (button !== GamepadButton.DIR_UP && button !== GamepadButton.DIR_DOWN) return;
          event?.preventDefault?.();
          const box = scrollRef.current;
          if (!box) return;
          followRef.current = false;
          box.scrollBy({ top: (button === GamepadButton.DIR_DOWN ? 1 : -1) * readAllStep(box.clientHeight), behavior: "smooth" });
        }}
      >
        <div ref={scrollRef} className="npFsLyricsAllScroll">
          <div className="npFsLyricsLabel">{props.labels.lyrics}</div>
          {lyrics.lines.map((line, index) => line.text
            ? <div key={index} data-line={index} className={`npFsLyricsLine${lyrics.status === "timed" && index === active ? " npFsLyricsNow" : ""}`}>{line.text}</div>
            : <div key={index} data-line={index} className="npFsLyricsBreak" />)}
        </div>
        <div className="npFsLyricsAllHint"><span style={{ display: "inline-flex", alignItems: "center", gap: u(10) }}><span className="npFullscreenPadRound">B</span>{props.labels.close}</span></div>
      </Focusable>
    ) : null}
  </>;
}
