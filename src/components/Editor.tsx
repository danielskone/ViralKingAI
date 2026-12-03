"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { exportEdit, type EditItem } from "@/app/actions";
import { Film, Play, Plus, Sparkle, Trash } from "@/components/icons";
import { AUDIO_FX, EFFECTS, TRANSITIONS, cats, fxFor } from "@/lib/editor-fx";
import { AudioPreview, PITCH, transitionLook } from "@/lib/editor-preview";

export type EditorAsset = { id: string; url: string; thumb?: string; name: string; group: string };
type Clip = EditItem & { key: string; dur: number };

/** Defaults for every option, so timelines saved before an option existed still load. */
const DEFAULTS = {
  volume: 1, effect: "", zoom: 1, text: "", speed: 1, brightness: 0, contrast: 1, saturation: 1, flip: false,
  panX: 0, panY: 0, fadeIn: 0, fadeOut: 0, audioFx: "", transition: "", transitionDur: 0.6,
};
type Full = Required<EditItem> & { key: string; dur: number };
const norm = (c: Clip): Full => ({ ...DEFAULTS, ...c } as Full);
/** Seconds a clip takes on the timeline (speed changes it). */
const len = (c: Clip) => (c.out - c.in) / (c.speed || 1);
/** Live preview of the color board plus the clip's look. */
const cssFor = (c: Clip | null) => {
  if (!c) return "none";
  const f = norm(c);
  const board = f.brightness || f.contrast !== 1 || f.saturation !== 1
    ? `brightness(${1 + f.brightness}) contrast(${f.contrast}) saturate(${f.saturation}) ` : "";
  const look = fxFor(f.effect).css;
  return (board + (look === "none" ? "" : look)).trim() || "none";
};
const fmt = (t: number) => {
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${String(m).padStart(2, "0")}:${s.toFixed(1).padStart(4, "0")}`;
};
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
  const [tab, setTab] = useState<"effects" | "transitions" | "audio">("effects");
  const [cat, setCat] = useState("All");
  const [status, setStatus] = useState<{ kind: "ok" | "err" | "busy"; text: string } | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const nextVideo = useRef<HTMLVideoElement>(null);
  const audio = useRef<AudioPreview | null>(null);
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
  const cur = clips.length ? at(Math.min(time, Math.max(0, total - 0.001))) : -1;
  const clip = cur >= 0 ? clips[cur] : null;
  const selected = clips.find((c) => c.key === sel) ?? null;
  const selIndex = selected ? clips.indexOf(selected) : -1;

  // Preview of fades: a dark wash at the clip's start or end.
  const fadeWash = (() => {
    if (!clip) return 0;
    const f = norm(clip), u = time - starts[cur], L = len(clip);
    let o = 0;
    if (f.fadeIn > 0 && u < f.fadeIn) o = Math.max(o, 1 - u / f.fadeIn);
    if (f.fadeOut > 0 && u > L - f.fadeOut) o = Math.max(o, (u - (L - f.fadeOut)) / f.fadeOut);
    return Math.min(1, o);
  })();

  // Preview of the transition into the next clip: during its last seconds the next clip is drawn on top.
  const next = cur >= 0 && cur < clips.length - 1 ? clips[cur + 1] : null;
  const trDur = clip && next && clip.transition
    ? Math.min(clip.transitionDur ?? 0.6, len(clip) / 2, len(next) / 2) : 0;
  const trP = clip && trDur > 0 ? (time - starts[cur] - (len(clip) - trDur)) / trDur : -1;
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
    const fx = c.audioFx ?? "";
    if (audio.current?.on) {
      v.volume = 1;
      audio.current.volume(c.volume);
      audio.current.set(fx);
    } else v.volume = Math.min(1, c.volume);
    const pitch = PITCH[fx] ?? 1;
    v.preservesPitch = pitch === 1;
    v.playbackRate = (c.speed || 1) * pitch;
    if (!play) v.pause();
  }, [clips, at, total, starts, byId]);

  useEffect(() => { if (!playing) syncVideo(time, false); }, [time, playing, syncVideo]);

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
          const next = starts[i] + len(c);
          if (i + 1 >= clips.length) { setPlaying(false); setTime(0); v.pause(); return; }
          setTime(next);
          syncVideo(next, true);
        } else {
          setTime(starts[i] + Math.max(0, v.currentTime - c.in) / (c.speed || 1));
        }
      }
      raf = requestAnimationFrame(tick);
    };
    syncVideo(time >= total - 0.05 ? 0 : time, true);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, clips]);

  const update = (key: string, patch: Partial<Clip>) => setClips((cs) => cs.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  const add = async (a: EditorAsset) => {
    const dur = await probe(a.url);
    const c: Clip = { ...DEFAULTS, key: newKey(), assetId: a.id, dur, in: 0, out: dur };
    setClips((cs) => [...cs, c]);
    setSel(c.key);
  };
  const remove = (key: string) => { setClips((cs) => cs.filter((c) => c.key !== key)); setSel(null); };
  const split = () => {
    if (!clip) return;
    const local = clip.in + (time - starts[cur]) * (clip.speed || 1);
    if (local - clip.in < MIN || clip.out - local < MIN) return;
    // The fade out and the transition into the next clip stay at the end; the fade in stays at the start.
    const right: Clip = { ...clip, key: newKey(), in: local, fadeIn: 0 };
    setClips((cs) => cs.flatMap((c) => (c.key === clip.key ? [{ ...c, out: local, fadeOut: 0, transition: "" }, right] : [c])));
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
    const x0 = e.clientX, in0 = c.in, out0 = c.out;
    const onMove = (m: PointerEvent) => {
      const dt = ((m.clientX - x0) / pps) * (c.speed || 1);
      if (side === "in") update(c.key, { in: Math.min(out0 - MIN, Math.max(0, in0 + dt)) });
      else update(c.key, { out: Math.max(in0 + MIN, Math.min(c.dur, out0 + dt)) });
    };
    const onUp = () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  const seekFromTrack = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setPlaying(false);
    setTime(Math.max(0, Math.min(total, (e.clientX - r.left + e.currentTarget.scrollLeft) / pps)));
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

  const groups = [...new Set(assets.map((a) => a.group))];
  const ratio = aspect === "16:9" ? "aspect-video" : aspect === "1:1" ? "aspect-square" : "aspect-[9/16]";
  const width = Math.max(total * pps + 200, 800);
  const ticks = Array.from({ length: Math.ceil(width / pps / 5) + 1 }, (_, i) => i * 5);

  return (
    <div className="flex min-h-[calc(100vh-2rem)] flex-col gap-3 p-3 lg:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <Link href={`/projects/${projectId}`} className="text-sm text-muted hover:text-gold">← Back to project</Link>
          <h1 className="font-display truncate text-xl font-bold">{title} <span className="text-muted">· Editor</span></h1>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-sm text-muted">{fmt(total)}</span>
          <button type="button" onClick={doExport} disabled={status?.kind === "busy"}
            className="rounded-full gold-bg px-5 py-2 text-sm font-semibold text-black disabled:opacity-60">Export video</button>
        </div>
      </div>
      {status && (
        <div className={"panel px-4 py-2 text-sm " + (status.kind === "err" ? "text-danger" : "text-foreground")}>
          {status.text} {status.kind === "ok" && <Link href={`/projects/${projectId}`} className="text-gold underline">Open project</Link>}
        </div>
      )}

      {/* Top: clip browser · viewer · inspector */}
      <div className="grid gap-3 lg:grid-cols-[260px_1fr_280px]">
        <section className="panel max-h-[60vh] overflow-y-auto p-3">
          <h2 className="eyebrow mb-2">Clips</h2>
          {!assets.length && <p className="text-sm text-muted">No videos yet. Make one on the Create page or upload one in Library.</p>}
          {groups.map((g) => (
            <div key={g} className="mb-3">
              <p className="mb-1.5 text-xs text-muted">{g}</p>
              <div className="grid grid-cols-3 gap-2">
                {assets.filter((a) => a.group === g).map((a) => (
                  <button type="button" key={a.id} onClick={() => add(a)} title={`Add ${a.name} to the timeline`}
                    className="group relative overflow-hidden rounded-lg border border-border bg-black text-left hover:border-gold/70">
                    {a.thumb
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={a.thumb} alt="" className="aspect-[9/16] w-full object-cover" />
                      : <video src={`${a.url}#t=0.5`} muted playsInline preload="metadata" className="aspect-[9/16] w-full object-cover" />}
                    <span className="absolute inset-x-0 bottom-0 truncate bg-black/70 px-1 py-0.5 text-[10px]">{a.name}</span>
                    <span className="absolute right-1 top-1 hidden rounded-full bg-gold p-0.5 text-black group-hover:block"><Plus className="h-3 w-3" /></span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>

        <section className="panel flex flex-col items-center justify-center gap-2 p-3">
          <div className={"relative max-h-[56vh] overflow-hidden rounded-lg bg-black " + ratio + (aspect === "9:16" ? " h-[56vh]" : " w-full")}>
            <div className="absolute inset-0" style={tr?.out}>
              <video ref={video} playsInline className="h-full w-full object-cover"
                style={{ filter: cssFor(clip), transform: viewTransform(clip) }} />
            </div>
            <div className="pointer-events-none absolute inset-0" style={{ ...(tr?.in ?? {}), visibility: tr ? "visible" : "hidden" }}>
              <video ref={nextVideo} muted playsInline preload="auto" className="h-full w-full object-cover"
                style={{ filter: cssFor(next), transform: viewTransform(next) }} />
            </div>
            {tr?.wash && <div className="pointer-events-none absolute inset-0" style={{ background: tr.wash.color, opacity: tr.wash.opacity }} />}
            {clip && fxFor(clip.effect).vignette && (
              <div className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(ellipse at center, transparent 45%, rgba(0,0,0,.75) 100%)" }} />
            )}
            <div className="pointer-events-none absolute inset-0 bg-black" style={{ opacity: fadeWash }} />
            {clip?.text && (
              <div className="pointer-events-none absolute inset-x-0 top-[78%] flex justify-center">
                <span className="rounded bg-black/55 px-2 py-1 text-sm font-bold text-white">{clip.text}</span>
              </div>
            )}
            {!clips.length && <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-muted">Tap a clip on the left to add it to the timeline.</p>}
          </div>
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => clips.length && setPlaying(!playing)} className="btn-ghost px-3 py-1.5" title="Play or pause (space)">
              {playing ? "❚❚ Pause" : <><Play className="h-4 w-4" /> Play</>}
            </button>
            <span className="font-mono text-lg">{fmt(time)}</span>
            <button type="button" onClick={split} className="btn-ghost px-3 py-1.5" title="Cut the clip at the playhead (S)">✂ Split</button>
          </div>
        </section>

        <section className="panel max-h-[60vh] space-y-4 overflow-y-auto p-3">
          <h2 className="eyebrow">Inspector</h2>
          {selected ? (
            <>
              <p className="truncate text-sm font-semibold">{byId.get(selected.assetId)?.name}</p>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="space-y-1"><span className="text-muted">Start (s)</span>
                  <input type="number" step={0.1} min={0} max={selected.out - MIN} value={selected.in.toFixed(1)} className="input py-1.5"
                    onChange={(e) => update(selected.key, { in: Math.min(selected.out - MIN, Math.max(0, Number(e.target.value))) })} /></label>
                <label className="space-y-1"><span className="text-muted">End (s)</span>
                  <input type="number" step={0.1} min={selected.in + MIN} max={selected.dur} value={selected.out.toFixed(1)} className="input py-1.5"
                    onChange={(e) => update(selected.key, { out: Math.max(selected.in + MIN, Math.min(selected.dur, Number(e.target.value))) })} /></label>
              </div>
              <label className="block space-y-1 text-xs"><span className="text-muted">Volume {Math.round(selected.volume * 100)}%</span>
                <input type="range" min={0} max={2} step={0.05} value={selected.volume} className="w-full accent-[#d4af37]"
                  onChange={(e) => update(selected.key, { volume: Number(e.target.value) })} /></label>
              <label className="block space-y-1 text-xs"><span className="text-muted">Zoom {Math.round(selected.zoom * 100)}%</span>
                <input type="range" min={1} max={2} step={0.05} value={selected.zoom} className="w-full accent-[#d4af37]"
                  onChange={(e) => update(selected.key, { zoom: Number(e.target.value) })} /></label>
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
              </div>
              <button type="button" onClick={() => remove(selected.key)} className="btn-ghost w-full text-danger"><Trash className="h-4 w-4" /> Remove clip</button>
            </>
          ) : <p className="text-sm text-muted">Select a clip on the timeline to trim it, or change its volume, speed, zoom, color, fades, look or text.</p>}
        </section>
      </div>

      {/* Bottom: timeline · effects */}
      <div className="grid gap-3 lg:grid-cols-[1fr_280px]">
        <section className="panel min-w-0 p-3">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 className="eyebrow flex items-center gap-1.5"><Film className="h-4 w-4" /> Timeline</h2>
            <label className="flex items-center gap-2 text-xs text-muted">Zoom
              <input type="range" min={10} max={160} value={pps} onChange={(e) => setPps(Number(e.target.value))} className="w-28 accent-[#d4af37]" /></label>
          </div>
          <div className="overflow-x-auto" onClick={seekFromTrack}>
            <div className="relative select-none" style={{ width }}>
              <div className="relative h-5 border-b border-border text-[10px] text-muted">
                {ticks.map((t) => <span key={t} className="absolute top-0 border-l border-border pl-1" style={{ left: t * pps }}>{fmt(t)}</span>)}
              </div>
              <div className="relative mt-2 flex h-24"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); if (dragKey) move(dragKey, null); setDragKey(null); }}>
                {clips.map((c, i) => {
                  const a = byId.get(c.assetId);
                  const on = c.key === sel;
                  return (
                    <div key={c.key} draggable
                      onDragStart={() => setDragKey(c.key)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (dragKey) move(dragKey, c.key); setDragKey(null); }}
                      onClick={(e) => { e.stopPropagation(); setSel(c.key); }}
                      className={"relative h-full shrink-0 cursor-grab overflow-hidden rounded-md border-2 bg-[#1d2a44] " + (on ? "border-gold" : "border-[#2f4a7a]")}
                      style={{ width: Math.max(8, len(c) * pps) }}
                      title="Drag to move. Drag the edges to trim.">
                      {a?.thumb
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={a.thumb} alt="" className="h-16 w-full object-cover opacity-80" style={{ filter: cssFor(c) }} />
                        : <div className="h-16 w-full bg-gradient-to-r from-[#2f4a7a] to-[#1d2a44]" />}
                      <div className="flex h-8 items-center gap-1 px-1.5 text-[10px] text-white/90">
                        <span className="truncate">{a?.name}</span>
                        {c.effect && <Sparkle className="h-3 w-3 shrink-0 text-gold" />}
                        {c.text && <span className="shrink-0">T</span>}
                        {(c.speed ?? 1) !== 1 && <span className="shrink-0 text-gold">{c.speed}x</span>}
                        {c.audioFx && <span className="shrink-0" title="Audio effect">♪</span>}
                      </div>
                      <span onPointerDown={(e) => trim(e, c, "in")} className="absolute inset-y-0 left-0 w-2 cursor-ew-resize bg-gold/0 hover:bg-gold/70" />
                      <span onPointerDown={(e) => trim(e, c, "out")} className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-gold/0 hover:bg-gold/70" />
                      {c.transition && i < clips.length - 1 && (
                        <button type="button" title={`Transition: ${TRANSITIONS.find((t) => t.id === c.transition)?.label}`}
                          onClick={(e) => { e.stopPropagation(); setSel(c.key); setTab("transitions"); }}
                          className="absolute right-2 top-1 rounded bg-gold px-1 text-[10px] font-bold leading-4 text-black">⋈</button>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-gold" style={{ left: time * pps }} />
            </div>
          </div>
          <p className="mt-2 text-[11px] text-muted">Space plays · S splits at the playhead · Delete removes the selected clip · drag clips to reorder, drag their edges to trim.</p>
        </section>

        <section className="panel flex max-h-[70vh] flex-col p-3">
          <div className="mb-2 flex gap-1 rounded-full border border-border p-0.5 text-xs">
            {(["effects", "transitions", "audio"] as const).map((t) => (
              <button type="button" key={t} onClick={() => { setTab(t); setCat("All"); }}
                className={"flex-1 rounded-full px-2 py-1 capitalize " + (tab === t ? "gold-bg font-semibold text-black" : "text-muted hover:text-foreground")}>{t}</button>
            ))}
          </div>
          <select value={cat} onChange={(e) => setCat(e.target.value)} className="input mb-2 py-1 text-xs" aria-label="Category">
            {cats(tab === "effects" ? EFFECTS : tab === "transitions" ? TRANSITIONS : AUDIO_FX).map((c) => <option key={c}>{c}</option>)}
          </select>
          {!selected && <p className="mb-2 text-xs text-muted">Select a clip on the timeline first.</p>}
          {tab === "transitions" && selected && selIndex === clips.length - 1 && (
            <p className="mb-2 text-xs text-muted">A transition goes between this clip and the next one. Select a clip that has one after it.</p>
          )}
          {tab === "audio" && <p className="mb-2 text-[11px] text-muted">Press Play to hear the effect. Deep Voice and Chipmunk preview a little slower or faster; the export keeps the timing.</p>}
          <div className="min-h-0 overflow-y-auto">
            {tab === "effects" && (
              <div className="grid grid-cols-3 gap-2">
                {EFFECTS.filter((e) => cat === "All" || e.cat === cat).map((e) => {
                  const a = selected ? byId.get(selected.assetId) : undefined;
                  return (
                    <button type="button" key={e.id || "none"} disabled={!selected} onClick={() => selected && update(selected.key, { effect: e.id })}
                      className={"overflow-hidden rounded-lg border text-[10px] disabled:opacity-50 " + (selected?.effect === e.id ? "border-gold" : "border-border hover:border-gold/60")}>
                      <span className="relative block">
                        {a?.thumb
                          // eslint-disable-next-line @next/next/no-img-element
                          ? <img src={a.thumb} alt="" className="aspect-square w-full object-cover" style={{ filter: e.css }} />
                          : <span className="block aspect-square w-full bg-gradient-to-br from-gold/50 to-[#2f4a7a]" style={{ filter: e.css }} />}
                        {e.vignette && <span className="absolute inset-0" style={{ background: "radial-gradient(ellipse at center, transparent 40%, rgba(0,0,0,.8) 100%)" }} />}
                      </span>
                      <span className="block truncate px-1 py-1">{e.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {tab === "transitions" && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {TRANSITIONS.filter((t) => cat === "All" || t.cat === cat).map((t) => {
                    const ok = !!selected && selIndex < clips.length - 1;
                    return (
                      <button type="button" key={t.id || "cut"} disabled={!ok} onClick={() => selected && update(selected.key, { transition: t.id })}
                        className={"rounded-lg border px-2 py-2 text-left text-xs disabled:opacity-50 " + ((selected?.transition ?? "") === t.id ? "border-gold text-gold" : "border-border hover:border-gold/60")}>
                        <span className="mr-1">{t.id ? "⋈" : "|"}</span>{t.label}
                      </button>
                    );
                  })}
                </div>
                {selected?.transition && (
                  <div className="mt-3">
                    <Slider label={`Transition length ${(selected.transitionDur ?? 0.6).toFixed(1)}s`} min={0.2} max={2} step={0.1}
                      value={selected.transitionDur ?? 0.6} onChange={(v) => update(selected.key, { transitionDur: v })} />
                  </div>
                )}
              </>
            )}
            {tab === "audio" && (
              <div className="grid grid-cols-2 gap-2">
                {AUDIO_FX.filter((x) => cat === "All" || x.cat === cat).map((x) => (
                  <button type="button" key={x.id || "none"} disabled={!selected} onClick={() => selected && update(selected.key, { audioFx: x.id })}
                    className={"rounded-lg border px-2 py-2 text-left text-xs disabled:opacity-50 " + ((selected?.audioFx ?? "") === x.id ? "border-gold text-gold" : "border-border hover:border-gold/60")}>
                    <span className="mr-1">♪</span>{x.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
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
