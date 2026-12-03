import type { CSSProperties } from "react";

/**
 * Live preview of the editor's transitions and audio effects in the browser.
 * The export (worker/modal_app.py) renders the same ids with ffmpeg; this is a close match, not identical.
 */

/** How the outgoing clip (`out`) and the incoming clip (`in`) look at progress p (0..1) of a transition. */
export function transitionLook(id: string, p: number): { out: CSSProperties; in: CSSProperties; wash?: { color: string; opacity: number } } {
  const q = Math.max(0, Math.min(1, p)), r = 1 - q, pct = (x: number) => `${(x * 100).toFixed(2)}%`;
  switch (id) {
    case "fadeblack":
    case "fadewhite":
      return { out: {}, in: { opacity: q < 0.5 ? 0 : 1 }, wash: { color: id === "fadeblack" ? "#000" : "#fff", opacity: 1 - Math.abs(q - 0.5) * 2 } };
    case "hblur":
      return { out: { filter: `blur(${q * 12}px)` }, in: { opacity: q, filter: `blur(${r * 12}px)` } };
    case "pixelize":
      return { out: { filter: `blur(${q * 6}px) contrast(1.2)` }, in: { opacity: q, filter: `blur(${r * 6}px) contrast(1.2)` } };
    case "dissolve":
      return { out: {}, in: { opacity: q, filter: `contrast(${1 + r * 0.6})` } };
    case "wipeleft":
      return { out: {}, in: { clipPath: `inset(0 0 0 ${pct(r)})` } };
    case "wiperight":
      return { out: {}, in: { clipPath: `inset(0 ${pct(r)} 0 0)` } };
    case "wipeup":
      return { out: {}, in: { clipPath: `inset(${pct(r)} 0 0 0)` } };
    case "diagtl":
      return { out: {}, in: { clipPath: `polygon(${pct(1 - 2 * q)} 100%, 100% ${pct(1 - 2 * q)}, 100% 100%)` } };
    case "circleopen":
      return { out: {}, in: { clipPath: `circle(${pct(q * 0.75)} at 50% 50%)` } };
    case "radial": {
      const m = `conic-gradient(#000 ${q * 360}deg, transparent 0)`;
      return { out: {}, in: { maskImage: m, WebkitMaskImage: m } };
    }
    case "slideleft":
    case "smoothleft":
      return { out: { transform: `translateX(${-q * 100}%)` }, in: { transform: `translateX(${r * 100}%)` } };
    case "slideright":
      return { out: { transform: `translateX(${q * 100}%)` }, in: { transform: `translateX(${-r * 100}%)` } };
    case "squeezeh":
      return { out: { transform: `scaleX(${r})` }, in: { opacity: q, transform: `scaleX(${0.3 + 0.7 * q})` } };
    case "zoomin":
      return { out: { transform: `scale(${1 + q})`, opacity: r }, in: { opacity: q } };
    default: // fade (Cross Dissolve)
      return { out: {}, in: { opacity: q } };
  }
}

/** Audio effects that change pitch: previewed by playing faster or slower without keeping the pitch. */
export const PITCH: Record<string, number> = { deep: 0.85, chipmunk: 1.25 };

type Build = (ctx: AudioContext, input: AudioNode, keep: (n: AudioNode | OscillatorNode) => void) => AudioNode;

const filter = (ctx: AudioContext, type: BiquadFilterType, freq: number, gain = 0) => {
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.gain.value = gain;
  return f;
};
const gain = (ctx: AudioContext, g: number) => { const n = ctx.createGain(); n.gain.value = g; return n; };
const chain = (input: AudioNode, ...nodes: AudioNode[]) => nodes.reduce<AudioNode>((a, b) => { a.connect(b); return b; }, input);
const taps = (list: [number, number][]): Build => (ctx, input, keep) => {
  const mix = gain(ctx, 1);
  input.connect(mix);
  for (const [t, g] of list) {
    const d = ctx.createDelay(1); d.delayTime.value = t;
    const w = gain(ctx, g);
    chain(input, d, w, mix);
    keep(d); keep(w);
  }
  return mix;
};

const BUILDERS: Record<string, Build> = {
  echo: (ctx, input, keep) => {
    const mix = gain(ctx, 1), d = ctx.createDelay(1), fb = gain(ctx, 0.35), wet = gain(ctx, 0.7);
    d.delayTime.value = 0.12;
    input.connect(mix); input.connect(d); d.connect(fb); fb.connect(d); d.connect(wet); wet.connect(mix);
    [d, fb, wet].forEach(keep);
    return mix;
  },
  room: taps([[0.04, 0.35], [0.07, 0.25], [0.11, 0.15]]),
  hall: taps([[0.09, 0.4], [0.18, 0.3], [0.32, 0.2]]),
  bass: (ctx, input) => chain(input, filter(ctx, "lowshelf", 150, 8)),
  clear: (ctx, input) => chain(input, filter(ctx, "highpass", 90), filter(ctx, "highshelf", 3000, 4), ctx.createDynamicsCompressor()),
  loud: (ctx, input) => {
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = -30; c.ratio.value = 6;
    return chain(input, c, gain(ctx, 1.6));
  },
  radio: (ctx, input) => chain(input, filter(ctx, "highpass", 300), filter(ctx, "lowpass", 3000), gain(ctx, 1.4)),
  phone: (ctx, input) => chain(input, filter(ctx, "highpass", 500), filter(ctx, "lowpass", 2400), gain(ctx, 1.5)),
  tremolo: (ctx, input, keep) => {
    const g = gain(ctx, 0.7), osc = ctx.createOscillator(), depth = gain(ctx, 0.3);
    osc.frequency.value = 6; osc.connect(depth); depth.connect(g.gain); osc.start();
    keep(osc); keep(depth);
    return chain(input, g);
  },
  robot: (ctx, input, keep) => {
    const ring = gain(ctx, 0), osc = ctx.createOscillator();
    osc.frequency.value = 50; osc.connect(ring.gain); osc.start();
    keep(osc);
    return chain(input, ring, gain(ctx, 2));
  },
};

/** Routes a <video>'s sound through Web Audio so the editor plays the selected audio effect live. */
export class AudioPreview {
  private ctx?: AudioContext;
  private src?: MediaElementAudioSourceNode;
  private out?: GainNode;
  private parts: (AudioNode | OscillatorNode)[] = [];
  private fx = "";

  /** Needs the video to be same-origin or loaded with crossOrigin="anonymous". */
  attach(v: HTMLVideoElement) {
    if (this.ctx) return true;
    try {
      this.ctx = new AudioContext();
      this.src = this.ctx.createMediaElementSource(v);
      this.out = this.ctx.createGain();
      this.out.connect(this.ctx.destination);
      this.src.connect(this.out);
      return true;
    } catch {
      this.ctx = undefined;
      return false;
    }
  }

  get on() { return !!this.ctx; }

  resume() { void this.ctx?.resume().catch(() => {}); }

  /** Volume can go up to 200% here, like the export. */
  volume(v: number) { if (this.out) this.out.gain.value = v; }

  set(fx: string) {
    const { ctx, src, out } = this;
    if (!ctx || !src || !out || fx === this.fx) return;
    src.disconnect();
    for (const n of this.parts) {
      try { if (n instanceof OscillatorNode) n.stop(); n.disconnect(); } catch { /* already gone */ }
    }
    this.parts = [];
    this.fx = fx;
    const build = BUILDERS[fx];
    if (!build) { src.connect(out); return; }
    const keep = (n: AudioNode | OscillatorNode) => this.parts.push(n);
    const end = build(ctx, src, keep);
    if (end !== src) keep(end);
    end.connect(out);
  }
}
