"use client";

import { useEffect, useRef, useState } from "react";
import {
  type AudioParams, type ParamSpec, BYPASS, COMP_KNOBS, EQ_BANDS, EQ_COLORS, PRO, compMakeup, fmt, fromUnit, specsFor, toUnit,
} from "@/lib/audio-params";
import { type AudioPreview, type Rendered, eqResponse, renderClip } from "@/lib/editor-preview";

/**
 * A plugin window for one pro audio effect, like the ones in a DAW: knobs that change the sound live,
 * IN / GR / OUT meters, the compressor's transfer curve or the EQ curve over a live spectrum, a scrolling
 * before-and-after waveform while it plays, and the whole clip's waveform before and after the effect.
 */
type Props = {
  fxId: string; label: string; clipName: string;
  params: AudioParams;
  onChange: (patch: AudioParams) => void;
  onReset: () => void;
  onClose: () => void;
  preview: () => AudioPreview | null;
  playing: boolean;
  onPlay: () => void;
  /** The clip, for the before/after waveform of the whole clip. */
  clip: { url: string; start: number; end: number; volume: number; list: string[]; params: Record<string, AudioParams | null> };
  /** Where the playhead is inside the clip (0..1), or null when it's elsewhere. */
  playhead: number | null;
};

const C = { bg: "#151517", grid: "#2a2a2e", text: "#8e8e93", gold: "#d4af37", in: "#6b6b72", red: "#e5484d", green: "#46a758", blue: "#6a9be6" };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function setupCanvas(c: HTMLCanvasElement | null) {
  if (!c) return null;
  const dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const g = c.getContext("2d");
  if (!g) return null;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, w, h };
}

/** Static gain curve (input dB → output dB) of the dynamics, matching the worklet. */
function transfer(kind: string, p: AudioParams, x: number) {
  if (p[BYPASS] >= 1) return x;
  if (kind === "limit") return Math.min(x + p.gain, p.ceiling);
  if (kind === "gate") { const o = x - p.threshold; return x + (o < 0 ? Math.max(p.range, o * (p.ratio - 1)) : 0); }
  const xi = x + (p.inGain ?? 0), o = xi - p.threshold, s = 1 / p.ratio - 1, k = p.knee;
  let g = 0;
  if (k > 0 && 2 * Math.abs(o) <= k) g = s * (o + k / 2) ** 2 / (2 * k);
  else if (o > 0) g = s * o;
  const mix = (p.mix ?? 100) / 100, lin = mix * Math.pow(10, (g + compMakeup(p)) / 20) + (1 - mix);
  const y = xi + 20 * Math.log10(lin) + (p.outGain ?? 0);
  return p.limitOn >= 1 ? Math.min(y, p.limit) : y;
}

export default function AudioFxPanel(props: Props) {
  const { fxId, label, clipName, params, onChange, onReset, onClose, preview, playing, onPlay, clip, playhead } = props;
  const kind = PRO[fxId]?.kind ?? "comp";
  const defaults = PRO[fxId]?.defaults ?? {};
  const graph = useRef<HTMLCanvasElement>(null);
  const meters = useRef<HTMLCanvasElement>(null);
  const hist = useRef<HTMLCanvasElement>(null);
  const wave = useRef<HTMLCanvasElement>(null);
  const [band, setBand] = useState("b2");
  const [view, setView] = useState<"meter" | "graph">("meter"); // dynamics: analog GR meter or transfer graph
  const needle = useRef(0);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [rendered, setRendered] = useState<Rendered | null>(null);
  const [rendering, setRendering] = useState(false);
  const live = useRef({ params, kind, band, playhead, rendered, view });
  live.current = { params, kind, band, playhead, rendered, view };
  const history = useRef<{ i: number; o: number; gr: number }[]>([]);
  const peaks = useRef({ in: -120, out: -120, gr: 0 });
  const off = params[BYPASS] >= 1;

  // Watch this effect with the meters while the panel is open.
  useEffect(() => {
    preview()?.focus(fxId);
    return () => preview()?.focus(null);
  }, [fxId, preview]);

  // Re-render the whole clip through the effects a moment after the knobs stop moving.
  const clipKey = JSON.stringify(clip);
  useEffect(() => {
    let alive = true;
    setRendering(true);
    const t = setTimeout(() => {
      renderClip(clip.url, clip.start, clip.end, clip.volume, clip.list, clip.params)
        .then((r) => { if (alive) { setRendered(r); setRendering(false); } })
        .catch(() => { if (alive) setRendering(false); });
    }, 220);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipKey]);

  // One animation loop draws every canvas.
  useEffect(() => {
    let raf = 0;
    const freqs = new Float32Array(240);
    for (let i = 0; i < freqs.length; i++) freqs[i] = 20 * Math.pow(1000, i / (freqs.length - 1));
    const draw = () => {
      const ap = preview();
      if (ap?.on && ap.focusedId !== fxId) ap.focus(fxId); // the sound may have started after the window opened
      const m = ap?.meters() ?? null;
      const { params: p, kind: k, band: sb, playhead: ph, rendered: rd, view: vw } = live.current;
      const inPk = m && playing ? m.inPk : -120, outPk = m && playing ? m.outPk : -120;
      const gr = m && playing ? m.gr : 0;
      const pk = peaks.current;
      pk.in = Math.max(inPk, pk.in - 0.6); pk.out = Math.max(outPk, pk.out - 0.6); pk.gr = Math.max(gr, pk.gr - 0.3);

      // Graph: transfer curve (dynamics) or EQ curve over the spectrum.
      const G = setupCanvas(graph.current);
      if (G) {
        const { g, w, h } = G;
        g.fillStyle = C.bg; g.fillRect(0, 0, w, h);
        g.font = "10px -apple-system, system-ui, sans-serif";
        if (k === "eq") {
          const fx = (f: number) => (Math.log(f / 20) / Math.log(1000)) * w;
          const gy = (db: number) => h / 2 - (db / 24) * (h / 2 - 8);
          g.strokeStyle = C.grid; g.lineWidth = 1; g.fillStyle = C.text;
          for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
            g.beginPath(); g.moveTo(fx(f), 0); g.lineTo(fx(f), h); g.stroke();
            g.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, fx(f) + 2, h - 3);
          }
          for (const db of [-18, -12, -6, 0, 6, 12, 18]) {
            g.strokeStyle = db === 0 ? "#3c3c42" : C.grid;
            g.beginPath(); g.moveTo(0, gy(db)); g.lineTo(w, gy(db)); g.stroke();
            g.fillText(`${db > 0 ? "+" : ""}${db}`, 3, gy(db) - 2);
          }
          // Live spectrum (after the EQ) behind the curve.
          if (m && playing) {
            const bins = m.spectrum.length, ny = m.sampleRate / 2;
            g.beginPath(); g.moveTo(0, h);
            for (let x = 0; x < w; x += 2) {
              const f = 20 * Math.pow(1000, x / w), b = Math.min(bins - 1, Math.round((f / ny) * bins));
              const v = clamp((m.spectrum[b] + 100) / 80, 0, 1);
              g.lineTo(x, h - v * h);
            }
            g.lineTo(w, h); g.closePath();
            g.fillStyle = "rgba(106,155,230,.28)"; g.fill();
          }
          // Each band's own curve, faint, then the total.
          for (const b of EQ_BANDS) {
            const r = eqResponse(p, freqs, b.id);
            if (!r.some((v) => Math.abs(v) > 0.05)) continue;
            g.beginPath();
            r.forEach((v, i) => { const x = (i / (freqs.length - 1)) * w, y = gy(clamp(v, -30, 30)); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
            g.strokeStyle = EQ_COLORS[b.id] + "66"; g.lineWidth = 1; g.stroke();
          }
          const tot = eqResponse(p, freqs);
          g.beginPath();
          tot.forEach((v, i) => { const x = (i / (freqs.length - 1)) * w, y = gy(clamp(v, -30, 30)); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
          g.strokeStyle = p[BYPASS] >= 1 ? "#666" : "#f3d77b"; g.lineWidth = 2; g.stroke();
          // Band handles.
          for (const b of EQ_BANDS) {
            const on = b.on ? p[b.on] >= 1 : true;
            const x = fx(p[b.f]), y = b.g ? gy(p[b.g]) : gy(0);
            g.beginPath(); g.arc(x, y, b.id === sb ? 7 : 5.5, 0, Math.PI * 2);
            g.fillStyle = on ? EQ_COLORS[b.id] : "#444"; g.fill();
            g.strokeStyle = b.id === sb ? "#fff" : "#000"; g.lineWidth = b.id === sb ? 2 : 1; g.stroke();
          }
        } else if (vw === "meter") {
          // Analog gain-reduction meter: the needle swings left as the compressor works.
          needle.current += (Math.min(50, gr) - needle.current) * (gr > needle.current ? 0.35 : 0.12);
          const cx = w / 2, cy = h + 40, R = Math.min(w * 0.55, h + 10);
          const ang = (db: number) => -Math.PI / 2 + (Math.sqrt(Math.min(50, db) / 50) * -1 + 0.5) * 1.6 + 0.0;
          const face = g.createLinearGradient(0, 0, 0, h);
          face.addColorStop(0, "#2b2a26"); face.addColorStop(1, "#191816");
          g.fillStyle = face; g.fillRect(0, 0, w, h);
          g.lineWidth = 2; g.strokeStyle = "rgba(212,175,55,.55)";
          g.beginPath(); g.arc(cx, cy, R - 18, ang(50), ang(0)); g.stroke();
          g.strokeStyle = "rgba(229,72,77,.8)";
          g.beginPath(); g.arc(cx, cy, R - 18, ang(50), ang(20)); g.stroke();
          g.textAlign = "center"; g.font = "11px -apple-system, system-ui, sans-serif";
          for (const db of [0, 1, 2, 3, 5, 7, 10, 15, 20, 30, 40, 50]) {
            const a = ang(db), major = [0, 5, 10, 20, 30, 50].includes(db);
            g.strokeStyle = db >= 20 ? "#e5484d" : "#d4af37"; g.lineWidth = major ? 2 : 1;
            g.beginPath(); g.moveTo(cx + Math.cos(a) * (R - 18), cy + Math.sin(a) * (R - 18));
            g.lineTo(cx + Math.cos(a) * (R - (major ? 30 : 25)), cy + Math.sin(a) * (R - (major ? 30 : 25))); g.stroke();
            if (major) { g.fillStyle = "#e9e2c8"; g.fillText(db ? `-${db}` : "0", cx + Math.cos(a) * (R - 4), cy + Math.sin(a) * (R - 4) + 4); }
          }
          g.fillStyle = "#8e8e93"; g.fillText("GAIN REDUCTION  dB", cx, h - 30);
          const a = ang(needle.current);
          g.strokeStyle = "#f3d77b"; g.lineWidth = 2;
          g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * (R - 12), cy + Math.sin(a) * (R - 12)); g.stroke();
          g.fillStyle = "#0b0b0c"; g.fillRect(0, h - 22, w, 22);
          g.fillStyle = "#ececf0"; g.font = "12px ui-monospace, monospace";
          g.fillText(`${needle.current > 0.05 ? "-" : ""}${needle.current.toFixed(1)} dB`, cx, h - 7);
          g.textAlign = "left";
        } else {
          const lo = k === "gate" ? -80 : -60;
          const sx = (db: number) => ((db - lo) / -lo) * w, sy = (db: number) => h - ((db - lo) / -lo) * h;
          g.strokeStyle = C.grid; g.fillStyle = C.text; g.lineWidth = 1;
          for (let db = lo; db <= 0; db += k === "gate" ? 20 : 12) {
            g.beginPath(); g.moveTo(sx(db), 0); g.lineTo(sx(db), h); g.stroke();
            g.beginPath(); g.moveTo(0, sy(db)); g.lineTo(w, sy(db)); g.stroke();
            g.fillText(`${db}`, sx(db) + 2, h - 3);
          }
          g.setLineDash([3, 3]); g.strokeStyle = "#444";
          g.beginPath(); g.moveTo(sx(lo), sy(lo)); g.lineTo(sx(0), sy(0)); g.stroke(); g.setLineDash([]);
          const thr = k === "limit" ? p.ceiling - p.gain : k === "comp" ? p.threshold - (p.inGain ?? 0) : p.threshold;
          g.strokeStyle = "rgba(229,72,77,.5)";
          g.beginPath(); g.moveTo(sx(thr), 0); g.lineTo(sx(thr), h); g.stroke();
          g.fillStyle = "rgba(229,72,77,.9)"; g.fillText(k === "limit" ? "limit" : "threshold", clamp(sx(thr) + 3, 2, w - 50), 12);
          g.beginPath();
          for (let x = 0; x <= w; x += 2) {
            const i = lo + (x / w) * -lo, o = transfer(k, p, i);
            const y = sy(clamp(o, lo - 10, 12));
            if (x) g.lineTo(x, y); else g.moveTo(x, y);
          }
          g.strokeStyle = p[BYPASS] >= 1 ? "#666" : C.gold; g.lineWidth = 2; g.stroke();
          if (m && playing && inPk > lo) {
            const lvl = clamp(m.inRms + 3, lo, 0), o = transfer(k, p, lvl);
            g.beginPath(); g.arc(sx(lvl), sy(clamp(o, lo, 6)), 6, 0, Math.PI * 2);
            g.fillStyle = "#fff"; g.fill(); g.strokeStyle = C.gold; g.lineWidth = 2; g.stroke();
          }
          g.fillStyle = C.text; g.fillText("input dB →", w - 62, h - 14);
          g.save(); g.translate(10, 64); g.rotate(-Math.PI / 2); g.fillText("output dB →", 0, 0); g.restore();
        }
      }

      // Meters: IN, GR, OUT.
      const M = setupCanvas(meters.current);
      if (M) {
        const { g, w, h } = M;
        g.fillStyle = C.bg; g.fillRect(0, 0, w, h);
        const top = 14, bot = h - 16, mh = bot - top, bw = 16;
        const my = (db: number) => top + (1 - clamp((db + 60) / 66, 0, 1)) * mh;
        const cols = [w * 0.2, w * 0.5, w * 0.8];
        g.font = "9px -apple-system, system-ui, sans-serif"; g.textAlign = "center";
        const bar = (x: number, db: number, hold: number, rms: number | null, name: string) => {
          g.fillStyle = "#0b0b0c"; g.fillRect(x - bw / 2, top, bw, mh);
          const grd = g.createLinearGradient(0, bot, 0, top);
          grd.addColorStop(0, C.green); grd.addColorStop(0.75, "#e6c84a"); grd.addColorStop(0.92, C.red);
          g.fillStyle = grd; g.fillRect(x - bw / 2, my(db), bw, bot - my(db));
          if (rms !== null) { g.fillStyle = "rgba(255,255,255,.35)"; g.fillRect(x - bw / 2, my(rms), bw, 2); }
          g.fillStyle = hold > -0.1 ? C.red : "#fff"; g.fillRect(x - bw / 2, my(hold), bw, 1.5);
          g.fillStyle = C.text; g.fillText(name, x, h - 4);
          g.fillStyle = hold > -0.1 ? C.red : "#ddd"; g.fillText(hold <= -119 ? "-∞" : hold.toFixed(1), x, 10);
        };
        bar(cols[0], inPk, pk.in, m && playing ? m.inRms : null, "IN");
        bar(cols[2], outPk, pk.out, m && playing ? m.outRms : null, "OUT");
        // Gain reduction falls from the top, 0..30 dB.
        const gx = cols[1], gh = (v: number) => (clamp(v, 0, 30) / 30) * mh;
        g.fillStyle = "#0b0b0c"; g.fillRect(gx - bw / 2, top, bw, mh);
        g.fillStyle = C.red; g.fillRect(gx - bw / 2, top, bw, gh(gr));
        g.fillStyle = "#fff"; g.fillRect(gx - bw / 2, top + gh(pk.gr), bw, 1.5);
        g.fillStyle = C.text; g.fillText("GR", gx, h - 4);
        g.fillStyle = pk.gr > 0.1 ? "#ff9b9e" : "#ddd"; g.fillText(pk.gr > 0.05 ? `-${pk.gr.toFixed(1)}` : "0.0", gx, 10);
        g.textAlign = "left"; g.fillStyle = "#55555a";
        for (const db of [0, -12, -24, -48]) g.fillRect(cols[0] + bw / 2 + 1, my(db), 3, 1);
      }

      // Scrolling live waveform: before (gray), after (gold), gain reduction (red line from the top).
      const hs = history.current;
      if (m && playing) {
        let a = 0, b = 0;
        for (let i = 0; i < m.inWave.length; i++) { a = Math.max(a, Math.abs(m.inWave[i])); b = Math.max(b, Math.abs(m.outWave[i])); }
        hs.push({ i: a, o: b, gr });
        if (hs.length > 400) hs.shift();
      }
      const H = setupCanvas(hist.current);
      if (H) {
        const { g, w, h } = H, mid = h / 2, n = 400, cw = w / n;
        g.fillStyle = C.bg; g.fillRect(0, 0, w, h);
        g.strokeStyle = C.grid; g.beginPath(); g.moveTo(0, mid); g.lineTo(w, mid); g.stroke();
        const start = n - hs.length;
        const area = (key: "i" | "o", color: string) => {
          g.fillStyle = color;
          // dB scale (-60..0) so quiet speech still shows, like a DAW's waveform zoom.
          hs.forEach((s, j) => { const v = clamp((20 * Math.log10(Math.max(1e-6, s[key])) + 60) / 60, 0, 1) * (mid - 2); g.fillRect((start + j) * cw, mid - v, cw + 0.5, v * 2); });
        };
        area("i", "rgba(150,150,160,.45)");
        area("o", "rgba(212,175,55,.85)");
        g.beginPath();
        hs.forEach((s, j) => { const x = (start + j) * cw, y = (clamp(s.gr, 0, 24) / 24) * mid; if (j) g.lineTo(x, y); else g.moveTo(x, y); });
        g.strokeStyle = C.red; g.lineWidth = 1.5; g.stroke();
        if (!hs.length) { g.fillStyle = C.text; g.font = "11px -apple-system, system-ui, sans-serif"; g.textAlign = "center"; g.fillText("Press play to see the levels and waves move", w / 2, mid - 6); g.textAlign = "left"; }
      }

      // The whole clip, before and after.
      const W = setupCanvas(wave.current);
      if (W) {
        const { g, w, h } = W, mid = h / 2;
        g.fillStyle = C.bg; g.fillRect(0, 0, w, h);
        if (rd) {
          const n = rd.before.length, cw = w / n;
          const top = Math.max(0.05, ...rd.before, ...rd.after);
          g.fillStyle = "rgba(150,150,160,.45)";
          rd.before.forEach((v, i) => { const y = (v / top) * (mid - 2); g.fillRect(i * cw, mid - y, cw + 0.5, y * 2); });
          g.fillStyle = "rgba(212,175,55,.85)";
          rd.after.forEach((v, i) => { const y = (v / top) * (mid - 2); g.fillRect(i * cw, mid - y, cw + 0.5, y * 2); });
        }
        if (ph !== null) { g.fillStyle = "#fff"; g.fillRect(clamp(ph, 0, 1) * w, 0, 1.5, h); }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [preview, playing, fxId]);

  // EQ: drag the band dots on the curve; the wheel changes a bell's width (Q).
  const eqPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (kind !== "eq") return;
    const c = e.currentTarget, r = c.getBoundingClientRect();
    const w = r.width, h = r.height;
    const fx = (f: number) => (Math.log(f / 20) / Math.log(1000)) * w, gy = (db: number) => h / 2 - (db / 24) * (h / 2 - 8);
    const px = e.clientX - r.left, py = e.clientY - r.top;
    let best: (typeof EQ_BANDS)[number] | null = null, bd = 18;
    for (const b of EQ_BANDS) {
      const d = Math.hypot(fx(params[b.f]) - px, (b.g ? gy(params[b.g]) : gy(0)) - py);
      if (d < bd) { bd = d; best = b; }
    }
    if (!best) return;
    const b = best;
    setBand(b.id);
    c.setPointerCapture(e.pointerId);
    const moveTo = (ev: PointerEvent) => {
      const x = clamp(ev.clientX - r.left, 0, w), y = clamp(ev.clientY - r.top, 0, h);
      const f = Math.round(20 * Math.pow(1000, x / w));
      const patch: AudioParams = { [b.f]: clamp(f, 20, 20000) };
      if (b.g) patch[b.g] = Math.round(clamp(((h / 2 - y) / (h / 2 - 8)) * 24, -24, 24) * 10) / 10;
      if (b.on) patch[b.on] = 1;
      onChange(patch);
    };
    const up = () => { c.removeEventListener("pointermove", moveTo); c.removeEventListener("pointerup", up); };
    c.addEventListener("pointermove", moveTo);
    c.addEventListener("pointerup", up);
  };
  const eqWheel = (e: React.WheelEvent) => {
    if (kind !== "eq") return;
    const b = EQ_BANDS.find((x) => x.id === band);
    if (!b || !("q" in b) || !b.q) return;
    onChange({ [b.q]: clamp(Math.round(params[b.q] * (e.deltaY > 0 ? 0.9 : 1.1) * 100) / 100, 0.1, 10) });
  };

  // Drag the window by its title bar.
  const dragWin = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const el = (e.currentTarget as HTMLElement).parentElement!, r = el.getBoundingClientRect();
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    const move = (ev: PointerEvent) => setPos({ x: clamp(ev.clientX - dx, 0, window.innerWidth - 120), y: clamp(ev.clientY - dy, 0, window.innerHeight - 40) });
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const spec = (key: string) => specsFor(kind).find((s) => s.key === key)!;
  const knobs: ParamSpec[] = kind === "comp"
    ? [...COMP_KNOBS, ...(params.limitOn >= 1 ? ["limit"] : [])].map(spec)
    : specsFor(kind);
  const toggleBtn = (key: string, text: string) => (
    <button type="button" onClick={() => onChange({ [key]: params[key] >= 1 ? 0 : 1 })}
      className={"rounded border px-2 py-0.5 text-[11px] " + (params[key] >= 1 ? "border-gold bg-gold/15 text-gold" : "border-black bg-[#2a2a2d] text-[#b0b0b5]")}>
      {text} {params[key] >= 1 ? "on" : "off"}
    </button>
  );

  return (
    <div className="fcp fixed z-50 w-[min(780px,calc(100vw-16px))] rounded-lg border border-black bg-[#1e1e20] shadow-2xl shadow-black/70"
      style={pos ? { left: pos.x, top: pos.y } : { right: 12, bottom: 12 }}>
      <div onPointerDown={dragWin} className="flex cursor-move items-center gap-2 rounded-t-lg border-b border-black bg-gradient-to-b from-[#3a3a3e] to-[#2c2c2f] px-3 py-1.5">
        <button type="button" title={off ? "Turn the effect on" : "Bypass: hear the clip without this effect"}
          onClick={() => onChange({ [BYPASS]: off ? 0 : 1 })}
          className={"flex h-6 w-6 items-center justify-center rounded-full border text-[11px] " + (off ? "border-[#555] text-[#777]" : "border-gold bg-gold/15 text-gold")}>⏻</button>
        <span className="text-[13px] font-semibold text-[#ececf0]">{label}</span>
        <span className="truncate text-[11px] text-[#8e8e93]">· {clipName}{off ? " · bypassed" : ""}</span>
        <div className="ml-auto flex items-center gap-1.5">
          <button type="button" onClick={onPlay} className="fcp-btn h-6 text-[12px]" title="Play or pause (space)">{playing ? "❚❚ Pause" : "▶ Play"}</button>
          <button type="button" onClick={onReset} className="fcp-btn h-6 text-[12px]">Reset</button>
          <button type="button" onClick={onClose} className="fcp-btn h-6 w-6 text-[12px]" title="Close" aria-label="Close">✕</button>
        </div>
      </div>

      <div className="max-h-[calc(100vh-80px)] space-y-2 overflow-y-auto p-3">
        <div className="flex gap-2">
          <canvas ref={graph} onPointerDown={eqPointer} onWheel={eqWheel}
            className={"h-[210px] min-w-0 flex-1 rounded border border-black " + (kind === "eq" ? "cursor-crosshair" : "")} />
          <canvas ref={meters} className="h-[210px] w-[120px] shrink-0 rounded border border-black" />
        </div>

        {kind !== "eq" && (
          <div className="flex flex-wrap items-center gap-1">
            {(["meter", "graph"] as const).map((v) => (
              <button key={v} type="button" onClick={() => setView(v)}
                className={"rounded border px-2 py-0.5 text-[11px] " + (view === v ? "border-white/60 bg-white/10 text-white" : "border-black bg-[#2a2a2d] text-[#b0b0b5]")}>
                {v === "meter" ? "Meter" : "Graph"}
              </button>
            ))}
            {kind === "comp" && <span className="ml-auto flex gap-1">{toggleBtn("autoGain", "Auto gain")}{toggleBtn("limitOn", "Limiter")}</span>}
          </div>
        )}
        {kind === "eq" && (
          <div className="flex flex-wrap gap-1">
            {EQ_BANDS.map((b) => {
              const on = b.on ? params[b.on] >= 1 : !!b.g && Math.abs(params[b.g]) > 0.01;
              return (
                <button key={b.id} type="button" onClick={() => setBand(b.id)}
                  className={"flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] " + (band === b.id ? "border-white/60 bg-white/10 text-white" : "border-black bg-[#2a2a2d] text-[#b0b0b5]")}>
                  <span className="h-2 w-2 rounded-full" style={{ background: on ? EQ_COLORS[b.id] : "#555" }} />{b.label}
                </button>
              );
            })}

          </div>
        )}

        {kind === "eq" ? (
          <div className="flex gap-1 overflow-x-auto rounded border border-black bg-[#232325] px-1 py-2">
            {EQ_BANDS.map((b) => {
              const on = b.on ? params[b.on] >= 1 : true;
              return (
                <div key={b.id} onPointerDown={() => setBand(b.id)}
                  className={"flex shrink-0 flex-col items-center gap-1 rounded px-0.5 py-1 " + (band === b.id ? "bg-white/5" : "") + (on ? "" : " opacity-50")}>
                  <span className="text-[10px] font-semibold" style={{ color: EQ_COLORS[b.id] }}>{b.label}</span>
                  <Knob spec={spec(b.f)} value={params[b.f]} def={defaults[b.f]} label="Freq" color={EQ_COLORS[b.id]}
                    onChange={(v) => onChange({ [b.f]: v, ...(b.on ? { [b.on]: 1 } : {}) })} />
                  {b.g ? <Knob spec={spec(b.g)} value={params[b.g]} def={defaults[b.g]} label="Gain" color={EQ_COLORS[b.id]} onChange={(v) => onChange({ [b.g!]: v })} />
                    : <div className="flex h-[96px] items-center">{toggleBtn(b.on!, "")}</div>}
                  {"q" in b && b.q ? <Knob spec={spec(b.q)} value={params[b.q]} def={defaults[b.q]} label="Q" color={EQ_COLORS[b.id]} onChange={(v) => onChange({ [b.q!]: v })} />
                    : <div className="h-[96px]" />}
                </div>
              );
            })}
            <div className="flex shrink-0 flex-col items-center justify-center gap-1 border-l border-black pl-1">
              <span className="text-[10px] font-semibold text-gold">Master</span>
              <Knob spec={spec("out")} value={params.out} def={0} label="Output" color={C.gold} onChange={(v) => onChange({ out: v })} />
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap justify-around gap-2 rounded border border-black bg-[#232325] px-2 py-2">
            {knobs.map((s) => (
              <Knob key={s.key} spec={s} value={params[s.key]} def={defaults[s.key] ?? s.min} label={s.label} color={C.gold}
                onChange={(v) => onChange({ [s.key]: v })} />
            ))}
          </div>
        )}

        <div>
          <div className="mb-1 flex items-center justify-between text-[10px] text-[#8e8e93]">
            <span>LIVE <span className="text-[#9a9aa2]">■ before</span> <span className="text-gold">■ after</span> <span className="text-[#e5484d]">— gain reduction</span></span>
            <span>{kind === "eq" ? "blue = live spectrum · drag the dots · scroll to change width" : "white dot = the level going in right now"}</span>
          </div>
          <canvas ref={hist} className="h-[78px] w-full rounded border border-black" />
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between text-[10px] text-[#8e8e93]">
            <span>WHOLE CLIP <span className="text-[#9a9aa2]">■ before</span> <span className="text-gold">■ after all its audio effects</span> (what the export renders)</span>
            <span>{rendering ? "updating…" : ""}</span>
          </div>
          <canvas ref={wave} className="h-[64px] w-full rounded border border-black" />
        </div>
      </div>
    </div>
  );
}

/** A rotary knob: drag up or down (Shift for fine), scroll, or double-click to reset. */
function Knob({ spec, value, def, label, color, onChange }: { spec: ParamSpec; value: number; def: number; label: string; color: string; onChange: (v: number) => void }) {
  const u = clamp(toUnit(spec, value ?? def), 0, 1);
  const a0 = -135, a = a0 + u * 270, R = 17;
  const pt = (deg: number, r = R) => { const t = ((deg - 90) * Math.PI) / 180; return `${22 + r * Math.cos(t)},${22 + r * Math.sin(t)}`; };
  const arc = (from: number, to: number) => `M ${pt(from)} A ${R} ${R} 0 ${to - from > 180 ? 1 : 0} 1 ${pt(to)}`;
  const down = (e: React.PointerEvent) => {
    e.preventDefault();
    const y0 = e.clientY, u0 = u;
    const move = (ev: PointerEvent) => onChange(fromUnit(spec, u0 + (y0 - ev.clientY) / (ev.shiftKey ? 600 : 150)));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <div className="flex w-[74px] flex-col items-center gap-0.5 select-none" title={`${spec.label}: drag up/down, Shift for fine, double-click to reset`}>
      <svg width={44} height={44} onPointerDown={down} onDoubleClick={() => onChange(def)}
        onWheel={(e) => onChange(fromUnit(spec, u + (e.deltaY < 0 ? 0.02 : -0.02)))} className="cursor-ns-resize touch-none">
        <circle cx={22} cy={22} r={14} fill="#2f2f33" stroke="#0b0b0c" />
        <path d={arc(a0, 135)} stroke="#0f0f10" strokeWidth={3.5} fill="none" strokeLinecap="round" />
        {u > 0.002 && <path d={arc(a0, a)} stroke={color} strokeWidth={3.5} fill="none" strokeLinecap="round" />}
        <line x1={22} y1={22} x2={pt(a, 11).split(",")[0]} y2={pt(a, 11).split(",")[1]} stroke="#f2f2f5" strokeWidth={2} strokeLinecap="round" />
      </svg>
      <span className="text-[10px] leading-tight text-[#9a9aa2]">{label}</span>
      <input type="number" step={spec.step} min={spec.min} max={spec.max} value={Number((value ?? def).toFixed(2))}
        onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(clamp(v, spec.min, spec.max)); }}
        className="w-[66px] rounded border border-black bg-[#151517] px-1 py-0.5 text-center font-mono text-[10px] text-[#ececf0]" aria-label={spec.label} />
      <span className="font-mono text-[9px] text-gold">{fmt(spec, value ?? def)}</span>
    </div>
  );
}
