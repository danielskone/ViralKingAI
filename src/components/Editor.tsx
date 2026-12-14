"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { exportEdit, type EditItem } from "@/app/actions";
import { Film, Play, Plus, Sparkle, Trash } from "@/components/icons";
import { AUDIO_CATS, AUDIO_FX, EFFECTS, MAX_STACK, TRANSITIONS, TRANSITION_CATS, VIDEO_CATS, audioFor, fxFor, transitionFor } from "@/lib/editor-fx";
import { type ClipMedia, useClipMedia } from "@/lib/editor-media";
import { AudioPreview, PITCH, transitionLook } from "@/lib/editor-preview";
import { type AudioParams, PRO, paramsFor } from "@/lib/audio-params";
import AudioFxPanel from "@/components/AudioFxPanel";

export type EditorAsset = { id: string; url: string; thumb?: string; name: string; group: string };
type Clip = EditItem & { key: string; dur: number };

/** Defaults for every option, so timelines saved before an option existed still load. */
const DEFAULTS = {
  volume: 1, effect: "", zoom: 1, text: "", speed: 1, brightness: 0, contrast: 1, saturation: 1, flip: false,
  panX: 0, panY: 0, fadeIn: 0, fadeOut: 0, audioFx: "", transition: "", transitionDur: 0.6,
  effects: [] as string[], audioFxs: [] as string[], audioFadeIn: 0, audioFadeOut: 0,
  audioParams: {} as Record<string, Record<string, number>>,
};
type Full = Required<EditItem> & { key: string; dur: number };
/** Older timelines had one look and one audio effect per clip; now each clip has a stack of each. */
const norm = (c: Clip): Full => ({
  ...DEFAULTS, ...c,
  effects: c.effects ?? (c.effect ? [c.effect] : []), audioFxs: c.audioFxs ?? (c.audioFx ? [c.audioFx] : []),
  effect: "", audioFx: "",
} as Full);
const fxList = (c: Clip | null) => (c ? c.effects ?? (c.effect ? [c.effect] : []) : []);
const audioList = (c: Clip | null) => (c ? c.audioFxs ?? (c.audioFx ? [c.audioFx] : []) : []);
/** Each audio effect's live settings (pro effects only; the rest have none). */
const audioParamsOf = (c: Clip | null) =>
  Object.fromEntries(audioList(c).map((id) => [id, paramsFor(id, c?.audioParams?.[id] ?? null)])) as Record<string, AudioParams | null>;
/** Seconds a clip takes on the timeline (speed changes it). */
const len = (c: Clip) => (c.out - c.in) / (c.speed || 1);
/** Live preview of the color board plus the clip's stacked effects (and one being skimmed). */
const cssFor = (c: Clip | null, extra?: string) => {
  if (!c) return "none";
  const f = norm(c);
  const board = f.brightness || f.contrast !== 1 || f.saturation !== 1
    ? `brightness(${1 + f.brightness}) contrast(${f.contrast}) saturate(${f.saturation}) ` : "";
  const looks = [...f.effects, ...(extra ? [extra] : [])].map((id) => fxFor(id)?.css ?? "none").filter((x) => x !== "none");
  return (board + looks.join(" ")).trim() || "none";
};
const overlaysFor = (c: Clip | null, extra?: string) =>
  [...fxList(c), ...(extra ? [extra] : [])].map((id) => fxFor(id)?.overlay).filter(Boolean) as string[];
type Drag = { kind: "effect" | "audio" | "transition"; id: string };

/** Final Cut Pro look: dark graphite panels, hairline borders, small system type. */
const FCP_CSS = `
.fcp{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",Inter,system-ui,sans-serif}
.fcp-panel{background:#232325;border:1px solid #0a0a0b;border-radius:6px;box-shadow:inset 0 1px 0 rgba(255,255,255,.045)}
.fcp-head{font-size:11px;font-weight:600;letter-spacing:.02em;color:#a9a9ae;text-transform:none}
.fcp-btn{display:inline-flex;align-items:center;justify-content:center;height:28px;min-width:28px;padding:0 8px;border-radius:6px;background:#3a3a3e;color:#ececf0;font-size:13px;border:1px solid #0d0d0e;box-shadow:inset 0 1px 0 rgba(255,255,255,.08)}
.fcp-btn:hover{background:#46464b}
.fcp-handle{position:absolute;width:9px;height:9px;border-radius:9999px;background:#fff;border:1px solid #1d3a6b;box-shadow:0 0 0 1px rgba(0,0,0,.35);cursor:ew-resize;z-index:5}
.fcp-handle:hover{transform:scale(1.25)}
.fcp .input{background:#1b1b1d;border-color:#0d0d0e;border-radius:5px;font-size:12px}
`;
const FPS = 24;
/** Final Cut style timecode: HH:MM:SS:FF at 24 fps. */
const tc = (t: number) => {
  const f = Math.max(0, Math.round(t * FPS)), fr = f % FPS, sTot = Math.floor(f / FPS);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(sTot / 3600))}:${p(Math.floor(sTot / 60) % 60)}:${p(sTot % 60)}:${p(fr)}`;
};
/** Short readout like Final Cut's drag tooltips: "06:04" (seconds:frames), with minutes when needed. */
const stc = (t: number) => {
  const f = Math.round(Math.abs(t) * FPS), fr = f % FPS, sTot = Math.floor(f / FPS), p = (n: number) => String(n).padStart(2, "0");
  return (sTot >= 60 ? `${Math.floor(sTot / 60)}:${p(sTot % 60)}` : p(sTot)) + `:${p(fr)}`;
};
const dB = (v: number) => (v <= 0.001 ? "-∞ dB" : `${(20 * Math.log10(v)).toFixed(1)} dB`);
const MIN = 0.3; // shortest a clip can be trimmed to, in seconds
let seq = 0;
const newKey = () => `c${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Length of a video, read from its metadata in the browser. */
function probe(url: string): Promise<number> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => resolve(Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 5);
    v.onerror = () => resolve(5);
    v.src = url;
  });
}

export default function Editor({ projectId, title, aspect, assets }: { projectId: string; title: string; aspect: string; assets: EditorAsset[] }) {
  const byId = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);
  const storeKey = `vk-edit-${projectId}`;
  const [clips, setClips] = useState<Clip[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pps, setPps] = useState(40); // timeline zoom: pixels per second
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [tab, setTab] = useState<"effects" | "transitions">("effects");
  const [cat, setCat] = useState("v:All");
  const [search, setSearch] = useState("");
  const [hover, setHover] = useState<(Drag & { p: number }) | null>(null);
  const [skim, setSkim] = useState<number | null>(null); // Final Cut's red skimmer
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [dropAt, setDropAt] = useState<{ key: string; edge: "start" | "end" | "mid" } | null>(null);
  const [status, setStatus] = useState<{ kind: "ok" | "err" | "busy"; text: string } | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const nextVideo = useRef<HTMLVideoElement>(null);
  const audio = useRef<AudioPreview | null>(null);
  const getAudio = useCallback(() => audio.current, []);
  const [openFx, setOpenFx] = useState<string | null>(null); // the audio effect whose plugin window is open
  const loopKey = useRef<string | null>(null); // while a plugin window is open, its clip plays on a loop
  const cors = useRef(true); // load clips with crossOrigin so Web Audio can hear them; off if the host refuses
  const loaded = useRef(false);

  // Restore the last timeline for this project (links are re-signed on every visit, so only ids are kept).
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storeKey) || "[]") as Clip[];
      const ok = saved.filter((c) => byId.has(c.assetId)).map(norm);
      if (ok.length) setClips(ok);
    } catch { /* private window or bad data: start empty */ }
    loaded.current = true;
  }, [storeKey, byId]);
  useEffect(() => {
    if (!loaded.current) return;
    try { localStorage.setItem(storeKey, JSON.stringify(clips)); } catch { /* storage off */ }
  }, [clips, storeKey]);

  const starts = useMemo(() => {
    let t = 0;
    return clips.map((c) => { const s = t; t += len(c); return s; });
  }, [clips]);
  const total = clips.reduce((n, c) => n + len(c), 0);
  const at = useCallback((t: number) => {
    for (let i = 0; i < clips.length; i++) if (t < starts[i] + len(clips[i]) - 1e-3) return i;
    return clips.length - 1;
  }, [clips, starts]);
  const view = !playing && skim !== null ? skim : time; // what the viewer shows: the skimmer, else the playhead
  const cur = clips.length ? at(Math.min(view, Math.max(0, total - 0.001))) : -1;
  const clip = cur >= 0 ? clips[cur] : null;
  const selected = clips.find((c) => c.key === sel) ?? null;
  const target = selected ?? clip; // what the browser's thumbnails show and a click applies to
  const media = useClipMedia(useMemo(() => {
    const seen = new Set<string>();
    return clips.filter((c) => !seen.has(c.assetId) && seen.add(c.assetId))
      .map((c) => ({ id: c.assetId, url: byId.get(c.assetId)?.url ?? "" })).filter((x) => x.url);
  }, [clips, byId]));
  const frameOf = (c: Clip | null | undefined, at = 0.5) => {
    if (!c) return undefined;
    const m = media[c.assetId], a = byId.get(c.assetId);
    if (m?.frames.length) return m.frames[Math.min(m.frames.length - 1, Math.floor(at * m.frames.length))];
    return a?.thumb;
  };

  // Preview of fades: a dark wash at the clip's start or end.
  const fadeWash = (() => {
    if (!clip) return 0;
    const f = norm(clip), u = view - starts[cur], L = len(clip);
    let o = 0;
    if (f.fadeIn > 0 && u < f.fadeIn) o = Math.max(o, 1 - u / f.fadeIn);
    if (f.fadeOut > 0 && u > L - f.fadeOut) o = Math.max(o, (u - (L - f.fadeOut)) / f.fadeOut);
    return Math.min(1, o);
  })();

  // Preview of the transition into the next clip: during its last seconds the next clip is drawn on top.
  const next = cur >= 0 && cur < clips.length - 1 ? clips[cur + 1] : null;
  const trDur = clip && next && clip.transition
    ? Math.min(clip.transitionDur ?? 0.6, len(clip) / 2, len(next) / 2) : 0;
  const trP = clip && trDur > 0 ? (view - starts[cur] - (len(clip) - trDur)) / trDur : -1;
  const tr = clip && next && trP >= 0 ? transitionLook(clip.transition ?? "", trP) : null;

  // Keep the next clip's first frame ready in the overlay video.
  useEffect(() => {
    const v = nextVideo.current;
    if (!v || !next) return;
    const url = byId.get(next.assetId)?.url;
    if (!url || v.dataset.key === `${next.key}:${next.in}`) return;
    v.dataset.key = `${next.key}:${next.in}`;
    if (cors.current) v.crossOrigin = "anonymous"; else v.removeAttribute("crossorigin");
    v.src = url;
    v.addEventListener("loadedmetadata", () => { v.currentTime = next.in; }, { once: true });
  }, [next, byId]);

  // Show the frame under the playhead (when paused, or after jumping to another clip).
  const syncVideo = useCallback((t: number, play: boolean) => {
    const v = video.current;
    if (!v || !clips.length) return;
    const i = at(Math.min(t, total - 0.001));
    const c = clips[i];
    const url = byId.get(c.assetId)?.url;
    if (!url) return;
    const local = c.in + (t - starts[i]) * (c.speed || 1);
    if (v.dataset.key !== c.key) {
      v.dataset.key = c.key;
      if (cors.current) v.crossOrigin = "anonymous"; else v.removeAttribute("crossorigin");
      // If the file host refuses cross-origin loading, play it plainly (no live audio effects).
      v.onerror = () => {
        if (!cors.current || audio.current?.on) return;
        cors.current = false;
        v.removeAttribute("crossorigin");
        v.dataset.key = "";
        syncVideo(t, play);
      };
      v.src = url;
      v.addEventListener("loadedmetadata", () => {
        v.currentTime = local;
        if (play) void v.play().catch(() => setPlaying(false));
      }, { once: true });
    } else {
      if (Math.abs(v.currentTime - local) > 0.15) v.currentTime = local;
      if (play && v.paused) void v.play().catch(() => setPlaying(false));
    }
    // Live audio effects through Web Audio (needs a click first, which Play is).
    if (play && cors.current) {
      audio.current ??= new AudioPreview();
      if (audio.current.attach(v)) audio.current.resume();
    }
    const fx = audioList(c);
    if (audio.current?.on) {
      v.volume = 1;
      audio.current.volume(c.volume);
      audio.current.set(fx, audioParamsOf(c));
    } else v.volume = Math.min(1, c.volume);
    const pitch = fx.reduce((n, id) => n * (PITCH[id] ?? 1), 1);
    v.preservesPitch = pitch === 1;
    v.playbackRate = (c.speed || 1) * pitch;
    if (!play) v.pause();
  }, [clips, at, total, starts, byId]);

  useEffect(() => { if (!playing) syncVideo(view, false); }, [view, playing, syncVideo]);

  // While playing, follow the video and hop to the next clip at each out point.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const v = video.current;
      const i = clips.findIndex((c) => c.key === v?.dataset.key);
      if (v && i >= 0) {
        const c = clips[i];
        if (v.currentTime >= c.out - 0.04 || v.ended) {
          if (loopKey.current === c.key) { setTime(starts[i]); syncVideo(starts[i], true); raf = requestAnimationFrame(tick); return; }
          const next = starts[i] + len(c);
          if (i + 1 >= clips.length) { setPlaying(false); setTime(0); v.pause(); return; }
          setTime(next);
          syncVideo(next, true);
        } else {
          const u = Math.max(0, v.currentTime - c.in) / (c.speed || 1);
          setTime(starts[i] + u);
          // Audio fade handles: ramp the clip's sound in and out.
          const ai = c.audioFadeIn ?? 0, ao = c.audioFadeOut ?? 0, L = len(c);
          const ramp = Math.min(ai > 0 ? Math.min(1, u / ai) : 1, ao > 0 ? Math.min(1, (L - u) / ao) : 1);
          if (audio.current?.on) audio.current.fade(ramp);
          else v.volume = Math.max(0, Math.min(1, c.volume * ramp));
        }
      }
      raf = requestAnimationFrame(tick);
    };
    syncVideo(time >= total - 0.05 ? 0 : time, true);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, clips]);

  // Knob turns reach the sound at once, without restarting playback.
  useEffect(() => {
    const v = video.current, c = clips.find((x) => x.key === v?.dataset.key);
    if (c && audio.current?.on) { audio.current.volume(c.volume); audio.current.set(audioList(c), audioParamsOf(c)); }
  }, [clips]);

  const update = (key: string, patch: Partial<Clip>) => setClips((cs) => cs.map((c) => (c.key === key ? { ...c, ...patch } : c)));

  /** Put an effect, audio effect or transition on a clip, the way dropping one in Final Cut does.
   *  Effects stack (up to MAX_STACK). A transition goes on the chosen edit point; on the outer
   *  edges of the timeline it becomes a fade from or to black. */
  const apply = (key: string, d: Drag, edge: "start" | "end" | "both" = "both") => {
    setClips((cs) => {
      const i = cs.findIndex((c) => c.key === key);
      if (i < 0) return cs;
      const out = cs.map(norm) as Clip[];
      const c = out[i] as Full;
      if (d.kind === "effect") {
        const list = c.effects.filter((x) => x !== d.id);
        out[i] = { ...c, effects: [...list, d.id].slice(-MAX_STACK) };
      } else if (d.kind === "audio") {
        const list = c.audioFxs.filter((x) => x !== d.id);
        out[i] = { ...c, audioFxs: [...list, d.id].slice(-MAX_STACK) };
        if (PRO[d.id]) setOpenFx(d.id); // open its plugin window, like dropping a plugin on a channel
      } else {
        if (edge !== "end") {
          if (i === 0) out[i] = { ...out[i], fadeIn: Math.max(out[i].fadeIn ?? 0, 1) };
          else out[i - 1] = { ...out[i - 1], transition: d.id };
        }
        if (edge !== "start") {
          if (i === out.length - 1) out[i] = { ...out[i], fadeOut: Math.max(out[i].fadeOut ?? 0, 1) };
          else out[i] = { ...out[i], transition: d.id };
        }
      }
      return out;
    });
    setSel(key);
  };
  const dragData = (e: React.DragEvent): Drag | null => {
    try { return JSON.parse(e.dataTransfer.getData("text/vk-fx")) as Drag; } catch { return null; }
  };
  const add = async (a: EditorAsset, before?: string) => {
    const dur = await probe(a.url);
    const c: Clip = { ...DEFAULTS, key: newKey(), assetId: a.id, dur, in: 0, out: dur };
    setClips((cs) => {
      const i = before ? cs.findIndex((x) => x.key === before) : -1;
      return i < 0 ? [...cs, c] : [...cs.slice(0, i), c, ...cs.slice(i)];
    });
    setSel(c.key);
  };
  const remove = (key: string) => { setClips((cs) => cs.filter((c) => c.key !== key)); setSel(null); };
  const split = () => {
    const cur = clips.length ? at(Math.min(time, Math.max(0, total - 0.001))) : -1;
    const clip = cur >= 0 ? clips[cur] : null;
    if (!clip) return;
    const local = clip.in + (time - starts[cur]) * (clip.speed || 1);
    if (local - clip.in < MIN || clip.out - local < MIN) return;
    // The fade out and the transition into the next clip stay at the end; the fade in stays at the start.
    const right: Clip = { ...clip, key: newKey(), in: local, fadeIn: 0, audioFadeIn: 0 };
    setClips((cs) => cs.flatMap((c) => (c.key === clip.key ? [{ ...c, out: local, fadeOut: 0, audioFadeOut: 0, transition: "" }, right] : [c])));
    setSel(right.key);
  };
  const move = (from: string, before: string | null) => setClips((cs) => {
    const c = cs.find((x) => x.key === from);
    if (!c || from === before) return cs;
    const rest = cs.filter((x) => x.key !== from);
    const i = before ? rest.findIndex((x) => x.key === before) : rest.length;
    return [...rest.slice(0, i), c, ...rest.slice(i)];
  });

  // Keyboard: space plays, S splits, Delete removes the selected clip.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") { e.preventDefault(); if (clips.length) setPlaying((p) => !p); }
      else if (e.key === "s" || e.key === "S") split();
      else if ((e.key === "Delete" || e.key === "Backspace") && sel) remove(sel);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Drag a clip's left or right edge to trim it.
  const trim = (e: React.PointerEvent, c: Clip, side: "in" | "out") => {
    e.stopPropagation();
    e.preventDefault();
    setPlaying(false);
    setSel(c.key);
    const x0 = e.clientX, in0 = c.in, out0 = c.out, sp = c.speed || 1;
    const i = clips.findIndex((x) => x.key === c.key), base = starts[i] ?? 0;
    const onMove = (m: PointerEvent) => {
      const dt = ((m.clientX - x0) / pps) * sp;
      let nIn = in0, nOut = out0;
      if (side === "in") nIn = Math.min(out0 - MIN, Math.max(0, in0 + dt));
      else nOut = Math.max(in0 + MIN, Math.min(c.dur, out0 + dt));
      update(c.key, { in: nIn, out: nOut });
      // Final Cut's trim readout: new length, then how much it changed. The viewer shows the edge frame.
      const change = side === "in" ? (in0 - nIn) / sp : (nOut - out0) / sp;
      const edge = side === "in" ? base : base + (nOut - nIn) / sp - 0.001;
      setTip({ x: edge * pps, y: 24, text: `${stc((nOut - nIn) / sp)}  ${change >= 0 ? "+" : "-"}${stc(change)}` });
      setSkim(edge);
    };
    const onUp = () => {
      setTip(null); setSkim(null);
      window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  const trackX = (e: { clientX: number; currentTarget: EventTarget & HTMLDivElement }) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(total, (e.clientX - r.left + e.currentTarget.scrollLeft) / pps));
  };
  const seekFromTrack = (e: React.MouseEvent<HTMLDivElement>) => { setPlaying(false); setTime(trackX(e)); };

  /** Final Cut's audio fade handles: drag the dot at a waveform's top corner inward to fade the sound. */
  const dragFade = (e: React.PointerEvent, c: Clip, side: "in" | "out") => {
    e.stopPropagation(); e.preventDefault();
    setSel(c.key);
    const i = clips.findIndex((x) => x.key === c.key), base = starts[i] ?? 0, L = len(c);
    const x0 = e.clientX, v0 = side === "in" ? c.audioFadeIn ?? 0 : c.audioFadeOut ?? 0;
    const onMove = (m: PointerEvent) => {
      const d = (m.clientX - x0) / pps * (side === "in" ? 1 : -1);
      const v = Math.max(0, Math.min(L / 2, v0 + d));
      update(c.key, side === "in" ? { audioFadeIn: v } : { audioFadeOut: v });
      setTip({ x: (side === "in" ? base + v : base + L - v) * pps, y: 76, text: `+${stc(v)}` });
    };
    const onUp = () => { setTip(null); window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  /** Final Cut's volume line: drag it up or down on the waveform (0 dB = unchanged, up to +6 dB). */
  const dragVolume = (e: React.PointerEvent, c: Clip) => {
    e.stopPropagation(); e.preventDefault();
    setSel(c.key);
    const i = clips.findIndex((x) => x.key === c.key), base = starts[i] ?? 0;
    const y0 = e.clientY, db0 = c.volume > 0.001 ? 20 * Math.log10(c.volume) : -40;
    const onMove = (m: PointerEvent) => {
      const db = Math.max(-40, Math.min(6, db0 - (m.clientY - y0) * 0.5));
      const v = db <= -39.5 ? 0 : Math.pow(10, db / 20);
      update(c.key, { volume: Math.min(2, v) });
      setTip({ x: (base + len(c) / 2) * pps, y: 76, text: dB(v) });
    };
    const onUp = () => { setTip(null); window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const doExport = async () => {
    if (!clips.length) return setStatus({ kind: "err", text: "Add clips to the timeline first." });
    setPlaying(false);
    setStatus({ kind: "busy", text: "Starting your export…" });
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const out = await exportEdit(projectId, clips.map(({ key, dur, ...item }) => item));
    setStatus(out.ok
      ? { kind: "ok", text: "Exporting now. Your edited video shows up on the project page in about a minute." }
      : { kind: "err", text: out.error ?? "Export didn't start. Try again." });
  };

  // The browser list for the chosen tab, category and search, like Final Cut's browser.
  const [ck, cname] = cat.split(":") as [string, string];
  const q = search.trim().toLowerCase();
  const browserItems: (Drag & { label: string })[] = tab === "transitions"
    ? TRANSITIONS.filter((t) => cname === "All" || t.cat === cname).map((t) => ({ kind: "transition" as const, id: t.id, label: t.label }))
    : [
      ...(ck === "v" || q ? EFFECTS.filter((e) => q || cname === "All" || e.cat === cname).map((e) => ({ kind: "effect" as const, id: e.id, label: e.label })) : []),
      ...(ck === "a" || q ? AUDIO_FX.filter((e) => q || cname === "All" || e.cat === cname).map((e) => ({ kind: "audio" as const, id: e.id, label: e.label })) : []),
    ];
  if (q) browserItems.splice(0, browserItems.length, ...browserItems.filter((x) => x.label.toLowerCase().includes(q)));
  const hoverLook = hover?.kind === "effect" && !playing ? hover.id : undefined;
  const isOn = (it: Drag) => !!target && (it.kind === "effect" ? fxList(target).includes(it.id)
    : it.kind === "audio" ? audioList(target).includes(it.id) : norm(target).transition === it.id);

  const groups = [...new Set(assets.map((a) => a.group))];
  const ratio = aspect === "16:9" ? "aspect-video" : aspect === "1:1" ? "aspect-square" : "aspect-[9/16]";
  const width = Math.max(total * pps + 200, 800);
  const every = [1, 2, 5, 10, 15, 30, 60].find((n) => n * pps >= 100) ?? 60; // label spacing like Final Cut's ruler
  const ticks = Array.from({ length: Math.ceil(width / pps / every) + 1 }, (_, i) => i * every);

  // The open plugin window: the selected clip's pro audio effect.
  const panel = (() => {
    if (!selected || !openFx || !audioList(selected).includes(openFx) || !PRO[openFx]) return null;
    const i = clips.indexOf(selected), u = (view - starts[i]) / len(selected);
    return { id: openFx, clip: selected, params: paramsFor(openFx, selected.audioParams?.[openFx] ?? null)!, playhead: u >= 0 && u <= 1 ? u : null };
  })();
  loopKey.current = panel ? panel.clip.key : null;
  const setAudioParams = (key: string, id: string, patch: AudioParams | null) => setClips((cs) => cs.map((c) => {
    if (c.key !== key) return c;
    const all = { ...(c.audioParams ?? {}) };
    if (patch) all[id] = { ...paramsFor(id, all[id] ?? null), ...patch };
    else delete all[id];
    return { ...c, audioParams: all };
  }));

  return (
    <div className="fcp flex min-h-[calc(100vh-2rem)] flex-col gap-1.5 bg-[#141415] p-1.5 text-[#d8d8dc] lg:p-2">
      <style>{FCP_CSS}</style>
      <div className="fcp-panel flex flex-wrap items-center justify-between gap-3 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-3">
          <Link href={`/projects/${projectId}`} className="text-[12px] text-[#9a9aa0] hover:text-white">‹ Project</Link>
          <h1 className="truncate text-[13px] font-semibold text-[#ececf0]">{title} <span className="font-normal text-[#8e8e93]">· Editor</span></h1>
        </div>
        <div className="flex items-center gap-3">
          <span className="font-mono text-[12px] text-[#8e8e93]">{tc(total)}</span>
          <button type="button" onClick={doExport} disabled={status?.kind === "busy"}
            className="rounded-md gold-bg px-4 py-1 text-[12px] font-semibold text-black disabled:opacity-60">Export video</button>
        </div>
      </div>
      {status && (
        <div className={"panel px-4 py-2 text-sm " + (status.kind === "err" ? "text-danger" : "text-foreground")}>
          {status.text} {status.kind === "ok" && <Link href={`/projects/${projectId}`} className="text-gold underline">Open project</Link>}
        </div>
      )}

      {/* Top: clip browser · viewer · inspector */}
      <div className="grid gap-1.5 lg:grid-cols-[260px_1fr_300px]">
        <section className="fcp-panel max-h-[60vh] overflow-y-auto p-3">
          <h2 className="fcp-head mb-2">Clips</h2>
          {!assets.length && <p className="text-sm text-muted">No videos yet. Make one on the Create page or upload one in Library.</p>}
          {groups.map((g) => (
            <div key={g} className="mb-3">
              <p className="mb-1.5 text-xs text-muted">{g}</p>
              <div className="grid grid-cols-3 gap-2">
                {assets.filter((a) => a.group === g).map((a) => (
                  <button type="button" key={a.id} onClick={() => add(a)} title={`Add ${a.name} to the timeline (or drag it there)`}
                    draggable onDragStart={(e) => e.dataTransfer.setData("text/vk-asset", a.id)}
                    className="group relative overflow-hidden rounded-lg border border-border bg-black text-left hover:border-gold/70">
                    {a.thumb
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={a.thumb} alt="" className="aspect-[9/16] w-full object-cover" draggable={false} />
                      : <video src={`${a.url}#t=0.5`} muted playsInline preload="metadata" className="aspect-[9/16] w-full object-cover" />}
                    <span className="absolute inset-x-0 bottom-0 truncate bg-black/70 px-1 py-0.5 text-[10px]">{a.name}</span>
                    <span className="absolute right-1 top-1 hidden rounded-full bg-gold p-0.5 text-black group-hover:block"><Plus className="h-3 w-3" /></span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>

        <section className="fcp-panel flex flex-col items-center justify-between gap-2 px-3 pb-2 pt-1.5">
          <div className="flex w-full items-center justify-between text-[11px] text-[#8e8e93]">
            <span>{aspect === "16:9" ? "1920×1080" : aspect === "1:1" ? "1080×1080" : "1080×1920"} | 24 fps, Stereo</span>
            <span className="truncate px-2 font-medium text-[#cfcfd4]">{title}</span>
            <span>Fit</span>
          </div>
          <div className={"relative max-h-[56vh] overflow-hidden bg-black " + ratio + (aspect === "9:16" ? " h-[56vh]" : " w-full")}>
            <div className="absolute inset-0" style={tr?.out}>
              <video ref={video} playsInline className="h-full w-full object-cover"
                style={{ filter: cssFor(clip, hoverLook), transform: viewTransform(clip) }} />
              {overlaysFor(clip, hoverLook).map((o, i) => <div key={i} className="pointer-events-none absolute inset-0" style={{ background: o }} />)}
            </div>
            <div className="pointer-events-none absolute inset-0" style={{ ...(tr?.in ?? {}), visibility: tr ? "visible" : "hidden" }}>
              <video ref={nextVideo} muted playsInline preload="auto" className="h-full w-full object-cover"
                style={{ filter: cssFor(next), transform: viewTransform(next) }} />
              {overlaysFor(next).map((o, i) => <div key={i} className="absolute inset-0" style={{ background: o }} />)}
            </div>
            {tr?.wash && <div className="pointer-events-none absolute inset-0" style={{ background: tr.wash.color, opacity: tr.wash.opacity }} />}
            <div className="pointer-events-none absolute inset-0 bg-black" style={{ opacity: fadeWash }} />
            {clip?.text && (
              <div className="pointer-events-none absolute inset-x-0 top-[78%] flex justify-center">
                <span className="rounded bg-black/55 px-2 py-1 text-sm font-bold text-white">{clip.text}</span>
              </div>
            )}
            {hoverLook && <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/60 px-2 py-0.5 text-[11px] text-gold">Preview: {fxFor(hoverLook)?.label}</span>}
            {!clips.length && <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-muted">Tap or drag a clip on the left to add it to the timeline.</p>}
          </div>
          <div className="flex w-full items-center justify-center gap-4">
            <button type="button" onClick={split} className="fcp-btn" title="Blade: cut the clip at the playhead (S)">✂</button>
            <button type="button" onClick={() => clips.length && setPlaying(!playing)} className="fcp-btn w-9" title="Play or pause (space)">
              {playing ? "❚❚" : <Play className="h-3.5 w-3.5" />}
            </button>
            <span className="min-w-[132px] text-center font-mono text-[19px] tracking-wider text-[#ededf2]">{tc(view)}</span>
          </div>
        </section>

        <section className="fcp-panel max-h-[60vh] space-y-4 overflow-y-auto p-3">
          <h2 className="fcp-head">Inspector</h2>
          {selected ? (() => {
            const f = norm(selected), si = clips.indexOf(selected), prev = si > 0 ? clips[si - 1] : null;
            return (
            <>
              <p className="truncate text-sm font-semibold">{byId.get(selected.assetId)?.name}</p>
              <Stack title="Video effects" empty="Drag an effect onto the clip, or tap one in Effects."
                items={f.effects.map((id) => ({ id, label: fxFor(id)?.label ?? id }))}
                onRemove={(id) => update(selected.key, { effects: f.effects.filter((x) => x !== id), effect: "" })} />
              <Stack title="Audio effects" empty="Tap an effect in the AUDIO list to add it."
                items={f.audioFxs.map((id) => ({ id, label: audioFor(id)?.label ?? id, open: !!PRO[id], off: f.audioParams?.[id]?.bypass === 1 }))}
                onOpen={(id) => setOpenFx(id)}
                onRemove={(id) => { update(selected.key, { audioFxs: f.audioFxs.filter((x) => x !== id), audioFx: "" }); if (openFx === id) setOpenFx(null); }} />
              {(f.transition && si < clips.length - 1) || (prev && norm(prev).transition) ? (
                <div className="space-y-2 border-t border-border pt-3 text-xs">
                  <h3 className="font-semibold">Transitions</h3>
                  {prev && norm(prev).transition && (
                    <div className="flex items-center justify-between gap-2"><span className="text-muted">In: {transitionFor(norm(prev).transition)?.label}</span>
                      <button type="button" className="text-muted hover:text-danger" onClick={() => update(prev.key, { transition: "" })}>Remove</button></div>
                  )}
                  {f.transition && si < clips.length - 1 && (
                    <>
                      <div className="flex items-center justify-between gap-2"><span className="text-muted">Out: {transitionFor(f.transition)?.label}</span>
                        <button type="button" className="text-muted hover:text-danger" onClick={() => update(selected.key, { transition: "" })}>Remove</button></div>
                      <Slider label={`Duration ${f.transitionDur.toFixed(1)}s`} min={0.2} max={2} step={0.1} value={f.transitionDur}
                        onChange={(v) => update(selected.key, { transitionDur: v })} />
                    </>
                  )}
                </div>
              ) : null}
              <div className="grid grid-cols-2 gap-2 border-t border-border pt-3 text-xs">
                <label className="space-y-1"><span className="text-muted">Start (s)</span>
                  <input type="number" step={0.1} min={0} max={selected.out - MIN} value={selected.in.toFixed(1)} className="input py-1.5"
                    onChange={(e) => update(selected.key, { in: Math.min(selected.out - MIN, Math.max(0, Number(e.target.value))) })} /></label>
                <label className="space-y-1"><span className="text-muted">End (s)</span>
                  <input type="number" step={0.1} min={selected.in + MIN} max={selected.dur} value={selected.out.toFixed(1)} className="input py-1.5"
                    onChange={(e) => update(selected.key, { out: Math.max(selected.in + MIN, Math.min(selected.dur, Number(e.target.value))) })} /></label>
              </div>
              <Slider label={`Volume ${Math.round(selected.volume * 100)}%`} min={0} max={2} step={0.05} value={selected.volume}
                onChange={(v) => update(selected.key, { volume: v })} />
              <Slider label={`Zoom ${Math.round(selected.zoom * 100)}%`} min={1} max={2} step={0.05} value={selected.zoom}
                onChange={(v) => update(selected.key, { zoom: v })} />
              <label className="block space-y-1 text-xs"><span className="text-muted">Text on this clip</span>
                <input value={selected.text} maxLength={60} placeholder="e.g. Comment LINK" className="input py-1.5"
                  onChange={(e) => update(selected.key, { text: e.target.value })} /></label>
              <Slider label={`Speed ${(selected.speed ?? 1).toFixed(2)}x`} min={0.5} max={2} step={0.05} value={selected.speed ?? 1}
                onChange={(v) => update(selected.key, { speed: v })} />
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted">Flip</span>
                <button type="button" onClick={() => update(selected.key, { flip: !selected.flip })}
                  className={"rounded-full border px-3 py-1 " + (selected.flip ? "border-gold text-gold" : "border-border")}>⇋ Mirror {selected.flip ? "on" : "off"}</button>
              </div>
              {selected.zoom > 1 && (
                <div className="grid grid-cols-2 gap-2">
                  <Slider label="Move left / right" min={-1} max={1} step={0.05} value={selected.panX ?? 0} onChange={(v) => update(selected.key, { panX: v })} />
                  <Slider label="Move up / down" min={-1} max={1} step={0.05} value={selected.panY ?? 0} onChange={(v) => update(selected.key, { panY: v })} />
                </div>
              )}
              <div className="space-y-2 border-t border-border pt-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold">Color board</h3>
                  <button type="button" className="text-[11px] text-muted hover:text-gold"
                    onClick={() => update(selected.key, { brightness: 0, contrast: 1, saturation: 1 })}>Reset</button>
                </div>
                <Slider label={`Exposure ${Math.round((selected.brightness ?? 0) * 100)}`} min={-0.3} max={0.3} step={0.01} value={selected.brightness ?? 0}
                  onChange={(v) => update(selected.key, { brightness: v })} />
                <Slider label={`Contrast ${Math.round((selected.contrast ?? 1) * 100)}%`} min={0.5} max={1.5} step={0.01} value={selected.contrast ?? 1}
                  onChange={(v) => update(selected.key, { contrast: v })} />
                <Slider label={`Saturation ${Math.round((selected.saturation ?? 1) * 100)}%`} min={0} max={2} step={0.01} value={selected.saturation ?? 1}
                  onChange={(v) => update(selected.key, { saturation: v })} />
              </div>
              <div className="grid grid-cols-2 gap-2 border-t border-border pt-3">
                <Slider label={`Fade in ${(selected.fadeIn ?? 0).toFixed(1)}s`} min={0} max={2} step={0.1} value={selected.fadeIn ?? 0}
                  onChange={(v) => update(selected.key, { fadeIn: v })} />
                <Slider label={`Fade out ${(selected.fadeOut ?? 0).toFixed(1)}s`} min={0} max={2} step={0.1} value={selected.fadeOut ?? 0}
                  onChange={(v) => update(selected.key, { fadeOut: v })} />
                <Slider label={`Audio fade in ${stc(selected.audioFadeIn ?? 0)}`} min={0} max={Math.max(0.5, len(selected) / 2)} step={1 / FPS} value={selected.audioFadeIn ?? 0}
                  onChange={(v) => update(selected.key, { audioFadeIn: v })} />
                <Slider label={`Audio fade out ${stc(selected.audioFadeOut ?? 0)}`} min={0} max={Math.max(0.5, len(selected) / 2)} step={1 / FPS} value={selected.audioFadeOut ?? 0}
                  onChange={(v) => update(selected.key, { audioFadeOut: v })} />
              </div>
              <button type="button" onClick={() => remove(selected.key)} className="btn-ghost w-full text-danger"><Trash className="h-4 w-4" /> Remove clip</button>
            </>
            );
          })() : <p className="text-sm text-muted">Select a clip on the timeline to see its effects, trim it, or change its volume, speed, zoom, color, fades or text.</p>}
        </section>
      </div>

      {/* Bottom: timeline · effects and transitions browser */}
      <div className="grid gap-1.5 lg:grid-cols-[1fr_400px]">
        <section className="fcp-panel min-w-0 p-3">
          <div className="mb-1 flex items-center justify-between gap-3 border-b border-black/50 pb-1.5">
            <h2 className="fcp-head flex items-center gap-1.5"><Film className="h-3.5 w-3.5" /> Timeline</h2>
            <span className="hidden truncate text-[11px] text-[#a9a9ae] sm:block">{title} <span className="font-mono text-[#8e8e93]">{stc(time)} / {stc(total)}</span></span>
            <label className="flex items-center gap-2 text-[11px] text-[#8e8e93]">Zoom
              <input type="range" min={10} max={160} value={pps} onChange={(e) => setPps(Number(e.target.value))} className="w-24 accent-[#d4af37]" /></label>
          </div>
          <div className="overflow-x-auto bg-[#1a1a1c]" onClick={seekFromTrack}
            onMouseMove={(e) => { if (!playing) setSkim(trackX(e)); }} onMouseLeave={() => setSkim(null)}>
            <div className="relative select-none pb-3" style={{ width }}>
              <div className="relative h-6 border-b border-black/60 text-[10px] text-[#8e8e93]"
                style={{ backgroundImage: `repeating-linear-gradient(to right, #46464a 0 1px, transparent 1px ${pps}px)`, backgroundSize: "100% 5px", backgroundPosition: "0 100%", backgroundRepeat: "repeat-x" }}>
                {ticks.map((t) => <span key={t} className="absolute top-0.5 border-l border-[#55555a] pl-1 font-mono" style={{ left: t * pps }}>{tc(t)}</span>)}
              </div>
              <div className="relative mt-5 flex h-[92px] gap-px"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const asset = e.dataTransfer.getData("text/vk-asset");
                  if (asset && byId.get(asset)) void add(byId.get(asset)!);
                  else if (dragKey) move(dragKey, null);
                  setDragKey(null);
                }}>
                {clips.map((c) => {
                  const a = byId.get(c.assetId);
                  const on = c.key === sel;
                  const w = Math.max(8, len(c) * pps);
                  const fx = fxList(c), au = audioList(c);
                  const drop = dropAt?.key === c.key ? dropAt.edge : null;
                  return (
                    <div key={c.key} draggable
                      onDragStart={(e) => { e.dataTransfer.setData("text/vk-clip", c.key); setDragKey(c.key); }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        const r = e.currentTarget.getBoundingClientRect();
                        const edge = e.clientX - r.left < r.width / 2 ? "start" : "end";
                        if (dropAt?.key !== c.key || dropAt.edge !== edge) setDropAt({ key: c.key, edge });
                      }}
                      onDragLeave={() => setDropAt(null)}
                      onDrop={(e) => {
                        e.preventDefault(); e.stopPropagation(); setDropAt(null);
                        const d = dragData(e);
                        const r = e.currentTarget.getBoundingClientRect();
                        const edge = e.clientX - r.left < r.width / 2 ? "start" : "end";
                        const asset = e.dataTransfer.getData("text/vk-asset");
                        if (d) apply(c.key, d, edge);
                        else if (asset && byId.get(asset)) void add(byId.get(asset)!, c.key);
                        else if (dragKey) move(dragKey, c.key);
                        setDragKey(null);
                      }}
                      onClick={(e) => { e.stopPropagation(); setSel(c.key); }}
                      className={"relative h-full shrink-0 cursor-grab overflow-hidden rounded-[4px] border bg-[#1e3a6e] " + (on ? "border-[#f5c518] shadow-[0_0_0_2px_#f5c518]" : "border-[#0f1c36]")}
                      style={{ width: w }}
                      title="Drag to move. Drag the edges to trim. Drop effects and transitions here.">
                      <div className="pointer-events-none flex h-4 items-center gap-1 bg-[#2b4f93] px-1.5 text-[10px] leading-none text-[#e8efff]">
                        <span className="truncate">{a?.name}</span>
                        {fx.length > 0 && <span className="flex shrink-0 items-center text-gold" title={fx.map((id) => fxFor(id)?.label).join(", ")}><Sparkle className="h-3 w-3" />{fx.length > 1 ? fx.length : ""}</span>}
                        {c.text && <span className="shrink-0">T</span>}
                        {(c.speed ?? 1) !== 1 && <span className="shrink-0 text-gold">{c.speed}x</span>}
                        {au.length > 0 && <span className="shrink-0" title={au.map((id) => audioFor(id)?.label).join(", ")}>♪{au.length > 1 ? au.length : ""}</span>}
                      </div>
                      <Filmstrip c={c} m={media[c.assetId]} thumb={a?.thumb} w={w} pps={pps} />
                      <Wave c={c} m={media[c.assetId]} w={w} pps={pps} />
                      {/* Audio fade handles and the volume line, on the waveform like Final Cut */}
                      {(() => {
                        const afi = Math.min(c.audioFadeIn ?? 0, len(c) / 2) * pps, afo = Math.min(c.audioFadeOut ?? 0, len(c) / 2) * pps;
                        const db = c.volume > 0.001 ? 20 * Math.log10(c.volume) : -40, vy = Math.max(2, Math.min(28, 30 * (1 - (db + 40) / 46)));
                        return (
                          <div className="absolute inset-x-0 bottom-0 h-[30px]">
                            <svg width={w} height={30} className="pointer-events-none absolute inset-0" aria-hidden>
                              {afi > 0 && <polygon points={`0,0 ${afi},0 ${afi},${vy} 0,30`} fill="rgba(0,0,0,.4)" />}
                              {afo > 0 && <polygon points={`${w},0 ${w - afo},0 ${w - afo},${vy} ${w},30`} fill="rgba(0,0,0,.4)" />}
                              <polyline points={`0,${afi > 0 ? 30 : vy} ${afi},${vy} ${w - afo},${vy} ${w},${afo > 0 ? 30 : vy}`} fill="none" stroke="#eef2fb" strokeWidth={1} opacity={0.9} />
                            </svg>
                            <span onPointerDown={(e) => dragVolume(e, c)} onClick={(e) => e.stopPropagation()} title="Drag up or down to change the volume"
                              className="absolute h-2 -translate-y-1/2 cursor-ns-resize" style={{ top: vy, left: afi + 6, right: afo + 6 }} />
                            <span onPointerDown={(e) => dragFade(e, c, "in")} onClick={(e) => e.stopPropagation()} title="Audio fade in: drag right"
                              className="fcp-handle" style={{ left: Math.max(1, afi - 4), top: vy - 4 }} />
                            <span onPointerDown={(e) => dragFade(e, c, "out")} onClick={(e) => e.stopPropagation()} title="Audio fade out: drag left"
                              className="fcp-handle" style={{ left: Math.min(w - 10, w - afo - 5), top: vy - 4 }} />
                          </div>
                        );
                      })()}
                      {drop && <span className={"pointer-events-none absolute inset-y-0 w-1/2 bg-gold/25 " + (drop === "start" ? "left-0" : "right-0")} />}
                      <span onPointerDown={(e) => trim(e, c, "in")} className="absolute inset-y-0 left-0 w-2 cursor-ew-resize bg-gold/0 hover:bg-gold/70" />
                      <span onPointerDown={(e) => trim(e, c, "out")} className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-gold/0 hover:bg-gold/70" />
                    </div>
                  );
                })}
                {/* Transitions sit on the edit points, like Final Cut's gray transition blocks. */}
                {clips.map((c, i) => {
                  const f = norm(c), end = (starts[i] + len(c)) * pps, begin = starts[i] * pps;
                  const blocks: { left: number; w: number; label: string }[] = [];
                  if (f.transition && i < clips.length - 1) {
                    const d = Math.min(f.transitionDur, len(c) / 2, len(clips[i + 1]) / 2) * pps;
                    blocks.push({ left: end - Math.max(14, d) / 2, w: Math.max(14, d), label: transitionFor(f.transition)?.label ?? "Transition" });
                  }
                  if (f.fadeIn > 0) blocks.push({ left: begin, w: Math.max(12, Math.min(f.fadeIn, len(c) / 2) * pps), label: "Fade from black" });
                  if (f.fadeOut > 0) { const d = Math.max(12, Math.min(f.fadeOut, len(c) / 2) * pps); blocks.push({ left: end - d, w: d, label: "Fade to black" }); }
                  return blocks.map((b, j) => (
                    <button type="button" key={`${c.key}-t${j}`} title={b.label}
                      onClick={(e) => { e.stopPropagation(); setSel(c.key); }}
                      className="absolute top-4 z-10 flex h-[46px] items-center justify-center rounded-[3px] border border-white/45 bg-[#6e6e74]/95 text-[12px] text-white shadow-md"
                      style={{ left: b.left, width: b.w }}>⋈</button>
                  ));
                })}
              </div>
              <div className="pointer-events-none absolute inset-y-0 z-20 w-px bg-[#e5e5ea]" style={{ left: time * pps }}>
                <span className="absolute -left-[5px] top-0 h-0 w-0 border-x-[5px] border-t-[7px] border-x-transparent border-t-[#e5e5ea]" />
              </div>
              {skim !== null && !playing && <div className="pointer-events-none absolute inset-y-0 z-20 w-px bg-[#ff3b30]" style={{ left: skim * pps }} />}
              {tip && (
                <div className="pointer-events-none absolute z-30 -translate-x-1/2 whitespace-pre rounded-md border border-white/25 bg-[#1c1c1e]/95 px-2 py-0.5 font-mono text-[12px] text-white shadow-lg"
                  style={{ left: tip.x, top: tip.y }}>{tip.text}</div>
              )}
            </div>
          </div>
          <p className="mt-2 text-[11px] text-muted">Space plays · S splits · Delete removes · drag clips to reorder, their edges to trim · drop effects on a clip and transitions on an edit point.</p>
        </section>

        <section className="fcp-panel flex max-h-[70vh] min-h-[360px] flex-col overflow-hidden">
          <div className="flex items-center gap-1 border-b border-border p-2 text-xs">
            {(["effects", "transitions"] as const).map((t) => (
              <button type="button" key={t} onClick={() => { setTab(t); setCat(t === "effects" ? "v:All" : "t:All"); setSearch(""); }}
                className={"rounded-[5px] px-3 py-0.5 text-[12px] capitalize " + (tab === t ? "bg-[#5a5a60] font-medium text-white" : "text-[#a9a9ae] hover:text-white")}>{t}</button>
            ))}
            <span className="ml-auto text-[11px] text-muted">Installed {tab === "effects" ? "Effects" : "Transitions"}</span>
          </div>
          <div className="grid min-h-0 flex-1 grid-cols-[108px_1fr]">
            <nav className="overflow-y-auto border-r border-border py-2 text-[12px]">
              {(tab === "effects"
                ? [["VIDEO", "v", VIDEO_CATS], ["AUDIO", "a", AUDIO_CATS]] as const
                : [["TRANSITIONS", "t", TRANSITION_CATS]] as const
              ).map(([head, k, list]) => (
                <div key={k} className="mb-2">
                  <p className="px-3 py-1 text-[10px] font-bold tracking-wide text-muted">{head}</p>
                  {["All", ...list].map((c) => (
                    <button type="button" key={c} onClick={() => setCat(`${k}:${c}`)}
                      className={"block w-full truncate px-3 py-0.5 text-left " + (cat === `${k}:${c}` ? "bg-[#2f5ec4] text-white" : "text-[#d0d0d5] hover:bg-white/5")}>{c}</button>
                  ))}
                </div>
              ))}
            </nav>
            <div className="min-h-0 overflow-y-auto p-2">
              {!target && <p className="mb-2 text-xs text-muted">Add a clip to the timeline, then drag an item onto it.</p>}
              <div className="grid grid-cols-2 gap-2">
                {browserItems.map((it) => (
                  <button type="button" key={`${it.kind}:${it.id}`} draggable
                    onDragStart={(e) => { e.dataTransfer.setData("text/vk-fx", JSON.stringify({ kind: it.kind, id: it.id })); e.dataTransfer.effectAllowed = "copy"; }}
                    onClick={() => target && apply(target.key, it)}
                    onMouseEnter={() => setHover({ ...it, p: 0.5 })}
                    onMouseMove={(e) => { if (it.kind === "transition") { const r = e.currentTarget.getBoundingClientRect(); setHover({ ...it, p: (e.clientX - r.left) / r.width }); } }}
                    onMouseLeave={() => setHover(null)}
                    title={it.kind === "transition" ? `${it.label}: drag onto an edit point, or tap to add to both ends of the selected clip` : `${it.label}: drag onto a clip, or tap to add to the selected clip`}
                    className={"overflow-hidden rounded-md border text-left text-[11px] " + (isOn(it) ? "border-gold" : "border-transparent hover:border-gold/60")}>
                    <Tile it={it} a={target} b={target ? clips[clips.indexOf(target) + 1] ?? target : null} frameOf={frameOf}
                      p={hover && hover.kind === it.kind && hover.id === it.id ? hover.p : 0.5} />
                    <span className="block truncate px-0.5 pt-1 text-center text-foreground/90">{it.label}</span>
                  </button>
                ))}
              </div>
              {!browserItems.length && <p className="p-3 text-center text-xs text-muted">Nothing matches “{search}”.</p>}
            </div>
          </div>
          <div className="flex items-center gap-2 border-t border-border p-2">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" className="input flex-1 py-1 text-xs" aria-label="Search" />
            <span className="shrink-0 text-[11px] text-muted">{browserItems.length} items</span>
          </div>
        </section>
      </div>
      {panel && (
        <AudioFxPanel key={`${panel.clip.key}:${panel.id}`} fxId={panel.id} label={audioFor(panel.id)?.label ?? panel.id}
          clipName={byId.get(panel.clip.assetId)?.name ?? "Clip"} params={panel.params}
          onChange={(patch) => setAudioParams(panel.clip.key, panel.id, patch)}
          onReset={() => setAudioParams(panel.clip.key, panel.id, null)}
          onClose={() => setOpenFx(null)} preview={getAudio} playing={playing}
          onPlay={() => {
            if (playing) { setPlaying(false); return; }
            const i = clips.indexOf(panel.clip), s0 = starts[i];
            if (time < s0 || time >= s0 + len(panel.clip) - 0.05) setTime(s0);
            setPlaying(true);
          }}
          clip={{ url: byId.get(panel.clip.assetId)?.url ?? "", start: panel.clip.in, end: panel.clip.out, volume: panel.clip.volume,
            list: audioList(panel.clip), params: audioParamsOf(panel.clip) }}
          playhead={panel.playhead} />
      )}
    </div>
  );
}

/** A browser thumbnail: the clip with the effect, an audio icon, or the two clips mid-transition (skim to scrub). */
function Tile({ it, a, b, frameOf, p }: { it: Drag & { label: string }; a: Clip | null; b: Clip | null; frameOf: (c: Clip | null | undefined, at?: number) => string | undefined; p: number }) {
  const box = "relative block aspect-video w-full overflow-hidden rounded bg-black";
  const img = (src: string | undefined, style: React.CSSProperties = {}) => src
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={src} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" style={style} />
    : <span className="absolute inset-0 bg-gradient-to-br from-[#c79a3a] via-[#7a5b8f] to-[#2f4a7a]" style={style} />;
  if (it.kind === "audio") {
    return (
      <span className={box + " flex items-center justify-center bg-[#2b2f36]"}>
        <svg viewBox="0 0 64 24" className="h-7 w-16 text-white/70" aria-hidden><path fill="currentColor" d="M2 11h2v2H2zm4-4h2v10H6zm4 2h2v6h-2zm4-6h2v18h-2zm4 4h2v10h-2zm4 3h2v4h-2zm4-5h2v14h-2zm4 2h2v10h-2zm4 4h2v2h-2zm4-6h2v14h-2zm4 3h2v8h-2zm4 2h2v4h-2zm4-4h2v12h-2z" /></svg>
        <span className="absolute bottom-0.5 right-1 text-[9px] text-white/60">♪</span>
      </span>
    );
  }
  if (it.kind === "effect") {
    const fx = fxFor(it.id);
    return (
      <span className={box}>
        {img(frameOf(a), { filter: fx?.css })}
        {fx?.overlay && <span className="absolute inset-0" style={{ background: fx.overlay }} />}
      </span>
    );
  }
  const look = transitionLook(it.id, p);
  return (
    <span className={box}>
      <span className="absolute inset-0" style={look.out}>{img(frameOf(a, 0.2))}</span>
      <span className="absolute inset-0" style={look.in}>{img(frameOf(b, b === a ? 0.8 : 0.2), b === a ? { filter: "hue-rotate(160deg)" } : {})}</span>
      {look.wash && <span className="absolute inset-0" style={{ background: look.wash.color, opacity: look.wash.opacity }} />}
    </span>
  );
}

/** The clip's video frames across its length, like Final Cut's filmstrip. */
function Filmstrip({ c, m, thumb, w, pps }: { c: Clip; m?: ClipMedia; thumb?: string; w: number; pps: number }) {
  const look = cssFor(c);
  if (!m?.frames.length) {
    return thumb
      // eslint-disable-next-line @next/next/no-img-element
      ? <img src={thumb} alt="" draggable={false} className="h-[46px] w-full object-cover opacity-90" style={{ filter: look }} />
      : <div className="h-[46px] w-full bg-gradient-to-r from-[#2b4f93] to-[#1e3a6e]" />;
  }
  const tw = 32, n = Math.max(1, Math.ceil(w / tw)), dur = m.duration || c.dur || 1;
  return (
    <div className="flex h-[46px] w-full overflow-hidden" style={{ filter: look }}>
      {Array.from({ length: n }, (_, j) => {
        const t = c.in + ((j + 0.5) * tw / pps) * (c.speed || 1);
        const f = m.frames[Math.max(0, Math.min(m.frames.length - 1, Math.floor((t / dur) * m.frames.length)))];
        // eslint-disable-next-line @next/next/no-img-element
        return <img key={j} src={f} alt="" draggable={false} className="h-full shrink-0 object-cover" style={{ width: tw }} />;
      })}
    </div>
  );
}

/** The clip's audio waveform under the filmstrip (blue, like Final Cut). */
function Wave({ c, m, w, pps }: { c: Clip; m?: ClipMedia; w: number; pps: number }) {
  const h = 30;
  if (!m?.peaks.length) return <div className="h-[30px] w-full bg-[#1d3a6b]" />;
  const dur = m.duration || c.dur || 1, n = m.peaks.length;
  const i0 = Math.floor((c.in / dur) * n), i1 = Math.max(i0 + 1, Math.ceil((c.out / dur) * n));
  const part = m.peaks.slice(i0, i1), vol = Math.min(1.6, c.volume || 0);
  // The waveform shrinks under the audio fades, as Final Cut draws it.
  const fi = Math.min(c.audioFadeIn ?? 0, len(c) / 2) * pps, fo = Math.min(c.audioFadeOut ?? 0, len(c) / 2) * pps;
  const pts = part.map((v, i) => {
    const x = (i / Math.max(1, part.length - 1)) * w;
    const ramp = Math.min(1, fi > 0 ? x / fi : 1, fo > 0 ? (w - x) / fo : 1);
    return `${x},${h - Math.min(h - 1, v * vol * ramp * (h - 4))}`;
  });
  return (
    <svg width={w} height={h} className="block bg-[#1d3a6b]" aria-hidden>
      <polygon points={`0,${h} ${pts.join(" ")} ${w},${h}`} fill="#6a9be6" />
    </svg>
  );
}

function Stack({ title, empty, items, onRemove, onOpen }: {
  title: string; empty: string; items: { id: string; label: string; open?: boolean; off?: boolean }[];
  onRemove: (id: string) => void; onOpen?: (id: string) => void;
}) {
  return (
    <div className="space-y-1.5 border-t border-border pt-3 text-xs first:border-0 first:pt-0">
      <h3 className="font-semibold">{title}</h3>
      {!items.length && <p className="text-muted">{empty}</p>}
      {items.map((x) => (
        <div key={x.id} className="flex items-center justify-between gap-1 rounded-md bg-white/5 px-2 py-1">
          {x.open && onOpen ? (
            <button type="button" onClick={() => onOpen(x.id)} title={`Open ${x.label}: knobs, meters and curve`}
              className={"flex min-w-0 flex-1 items-center gap-1.5 text-left hover:text-gold " + (x.off ? "text-muted line-through" : "")}>
              <span className="rounded bg-gold/20 px-1 text-[10px] text-gold">🎛</span><span className="truncate">{x.label}</span>
            </button>
          ) : <span>{x.label}</span>}
          <button type="button" onClick={() => onRemove(x.id)} className="text-muted hover:text-danger" title={`Remove ${x.label}`}>✕</button>
        </div>
      ))}
    </div>
  );
}

/** Zoom, mirror and move the preview the same way the export crops it. */
function viewTransform(c: Clip | null) {
  if (!c) return "none";
  const z = c.zoom || 1, k = (z - 1) / (2 * z) * 100;
  return `scale(${c.flip ? -z : z}, ${z}) translate(${-(c.panX ?? 0) * k * (c.flip ? -1 : 1)}%, ${-(c.panY ?? 0) * k}%)`;
}

function Slider({ label, min, max, step, value, onChange }: { label: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void }) {
  return (
    <label className="block space-y-1 text-xs"><span className="text-muted">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} className="w-full accent-[#d4af37]"
        onChange={(e) => onChange(Number(e.target.value))} /></label>
  );
}
