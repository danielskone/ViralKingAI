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
    case "smoothright":
      return { out: { transform: `translateX(${q * 100}%)` }, in: { transform: `translateX(${-r * 100}%)` } };
    case "smoothup":
    case "slideup":
      return { out: { transform: `translateY(${-q * 100}%)` }, in: { transform: `translateY(${r * 100}%)` } };
    case "smoothdown":
    case "slidedown":
      return { out: { transform: `translateY(${q * 100}%)` }, in: { transform: `translateY(${-r * 100}%)` } };
    case "squeezev":
      return { out: { transform: `scaleX(${r})` }, in: { opacity: q, transform: `scaleX(${0.3 + 0.7 * q})` } };
    case "fadegrays":
      return { out: { filter: `grayscale(${Math.min(1, q * 2)})` }, in: { opacity: q < 0.5 ? 0 : (q - 0.5) * 2, filter: `grayscale(${Math.max(0, 1 - (q - 0.5) * 2)})` } };
    case "distance":
      return { out: { filter: `blur(${q * 4}px)` }, in: { opacity: q, filter: `blur(${r * 4}px)` } };
    case "circlecrop":
      return q < 0.5
        ? { out: { clipPath: `circle(${pct((1 - 2 * q) * 0.75)} at 50% 50%)` }, in: { opacity: 0 } }
        : { out: { opacity: 0 }, in: { clipPath: `circle(${pct((2 * q - 1) * 0.75)} at 50% 50%)` } };
    case "rectcrop":
      return q < 0.5
        ? { out: { clipPath: `inset(${pct(q)})` }, in: { opacity: 0 } }
        : { out: { opacity: 0 }, in: { clipPath: `inset(${pct(1 - q)})` } };
    case "horzopen":
      return { out: {}, in: { clipPath: `inset(${pct(r / 2)} 0)` } };
    case "vertopen":
      return { out: {}, in: { clipPath: `inset(0 ${pct(r / 2)})` } };
    case "hlslice": {
      const m = `repeating-linear-gradient(to left, #000 0 ${q * 20}px, transparent ${q * 20}px 20px)`;
      return { out: {}, in: { clipPath: `inset(0 0 0 ${pct(r * 0.6)})`, maskImage: q > 0.95 ? "none" : m, WebkitMaskImage: q > 0.95 ? "none" : m } };
    }
    case "vuslice": {
      const m = `repeating-linear-gradient(to top, #000 0 ${q * 20}px, transparent ${q * 20}px 20px)`;
      return { out: {}, in: { clipPath: `inset(${pct(r * 0.6)} 0 0 0)`, maskImage: q > 0.95 ? "none" : m, WebkitMaskImage: q > 0.95 ? "none" : m } };
    }
    case "wipedown":
      return { out: {}, in: { clipPath: `inset(0 0 ${pct(r)} 0)` } };
    case "wipetl":
      return { out: {}, in: { clipPath: `polygon(${pct(r)} 0, 100% 0, 100% 100%, 0 100%, 0 ${pct(r)}, ${pct(r)} ${pct(r)})` } };
    case "circleclose": {
      const m = `radial-gradient(circle at 50% 50%, transparent ${pct(r * 0.75)}, #000 ${pct(r * 0.75)})`;
      return { out: {}, in: { maskImage: m, WebkitMaskImage: m } };
    }
    case "zoomin":
      return { out: { transform: `scale(${1 + q})`, opacity: r }, in: { opacity: q } };
    default: // fade (Cross Dissolve)
      return { out: {}, in: { opacity: q } };
  }
}

/** Voice effects that change pitch: previewed by playing faster or slower without keeping the pitch. */
export const PITCH: Record<string, number> = {
  deep: 0.85, chipmunk: 1.25, helium: 1.5, monster: 0.7, alienvoice: 1.2, disguised: 0.9, transformer: 0.75,
};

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

const shaper = (ctx: AudioContext, f: (x: number) => number) => {
  const w = ctx.createWaveShaper(), n = 1024, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) curve[i] = f((i / (n - 1)) * 2 - 1);
  w.curve = curve;
  return w;
};
const steps = (levels: number) => (x: number) => Math.round(x * levels) / levels;
/** A short delay whose time wobbles: chorus, flanger and vibrato. */
const wobble = (base: number, depth: number, rate: number, wet: number, dry: number, fb = 0): Build => (ctx, input, keep) => {
  const mix = gain(ctx, 1), d = ctx.createDelay(0.1), osc = ctx.createOscillator(), amt = gain(ctx, depth), w = gain(ctx, wet);
  d.delayTime.value = base; osc.frequency.value = rate; osc.connect(amt); amt.connect(d.delayTime); osc.start();
  if (dry) { const g = gain(ctx, dry); input.connect(g); g.connect(mix); keep(g); }
  input.connect(d); d.connect(w); w.connect(mix);
  if (fb) { const f = gain(ctx, fb); d.connect(f); f.connect(d); keep(f); }
  [d, osc, amt, w].forEach(keep);
  return mix;
};

const BUILDERS: Record<string, Build> = {
  bitcrusher: (ctx, input) => chain(input, shaper(ctx, steps(8))),
  overdrive: (ctx, input) => chain(input, shaper(ctx, (x) => Math.tanh(4 * x)), gain(ctx, 0.6)),
  shortwave: (ctx, input) => chain(input, filter(ctx, "highpass", 400), filter(ctx, "lowpass", 2200), shaper(ctx, steps(64)), gain(ctx, 1.4)),
  television: (ctx, input) => chain(input, filter(ctx, "highpass", 200), filter(ctx, "lowpass", 5000)),
  lowtech: (ctx, input) => chain(input, filter(ctx, "lowpass", 4000), shaper(ctx, steps(32))),
  stereodelay: taps([[0.25, 0.4], [0.3, 0.35]]),
  multitap: taps([[0.15, 0.4], [0.3, 0.3], [0.45, 0.2], [0.6, 0.1]]),
  lessbass: (ctx, input) => chain(input, filter(ctx, "lowshelf", 200, -10)),
  lesstreble: (ctx, input) => chain(input, filter(ctx, "highshelf", 3000, -10)),
  brighter: (ctx, input) => chain(input, filter(ctx, "highshelf", 3000, 6)),
  removehigh: (ctx, input) => chain(input, filter(ctx, "lowpass", 4000)),
  removelow: (ctx, input) => chain(input, filter(ctx, "highpass", 150)),
  muffled: (ctx, input) => chain(input, filter(ctx, "lowpass", 600)),
  compressor: (ctx, input) => {
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = -24; c.ratio.value = 4;
    return chain(input, c, gain(ctx, 1.3));
  },
  limiter: (ctx, input) => {
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = -6; c.ratio.value = 20; c.knee.value = 0;
    return chain(input, c);
  },
  noisegate: (ctx, input) => chain(input, filter(ctx, "highpass", 60)),
  chorus: wobble(0.025, 0.004, 1.5, 0.6, 1),
  flanger: wobble(0.005, 0.004, 0.25, 0.7, 1, 0.5),
  vibrato: wobble(0.005, 0.002, 6, 1, 0),
  phaser: (ctx, input, keep) => {
    const osc = ctx.createOscillator(), amt = gain(ctx, 600), mix = gain(ctx, 1);
    osc.frequency.value = 0.5; osc.connect(amt); osc.start();
    let last: AudioNode = input;
    for (let i = 0; i < 4; i++) {
      const ap = filter(ctx, "allpass", 1000);
      amt.connect(ap.frequency); last.connect(ap); last = ap; keep(ap);
    }
    input.connect(mix); last.connect(mix);
    [osc, amt].forEach(keep);
    return mix;
  },
  smallroom: taps([[0.02, 0.3], [0.035, 0.2], [0.05, 0.1]]),
  largeroom: taps([[0.06, 0.4], [0.11, 0.3], [0.17, 0.2], [0.24, 0.12]]),
  cathedral: (ctx, input, keep) => {
    const mix = gain(ctx, 1), d = ctx.createDelay(1), fb = gain(ctx, 0.55), lp = filter(ctx, "lowpass", 3000), wet = gain(ctx, 0.6);
    d.delayTime.value = 0.35;
    input.connect(mix); input.connect(d); d.connect(lp); lp.connect(fb); fb.connect(d); lp.connect(wet); wet.connect(mix);
    [d, fb, lp, wet].forEach(keep);
    return mix;
  },
  rumble: (ctx, input) => chain(input, filter(ctx, "highpass", 80)),
  humremove: (ctx, input) => chain(input, filter(ctx, "notch", 60), filter(ctx, "notch", 120)),
  deesser: (ctx, input) => { const f = filter(ctx, "peaking", 6500, -8); f.Q.value = 2; return chain(input, f); },
  alienvoice: wobble(0.005, 0.004, 0.5, 0.7, 1, 0.5),
  disguised: (ctx, input) => chain(input, filter(ctx, "highpass", 300), filter(ctx, "lowpass", 3500)),
  transformer: (ctx, input, keep) => {
    const ring = gain(ctx, 0), osc = ctx.createOscillator();
    osc.frequency.value = 30; osc.connect(ring.gain); osc.start();
    keep(osc);
    return chain(input, ring, gain(ctx, 2));
  },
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

  /** The clip's stacked audio effects, applied in order. */
  set(list: string[]) {
    const { ctx, src, out } = this;
    const fx = list.join(",");
    if (!ctx || !src || !out || fx === this.fx) return;
    src.disconnect();
    for (const n of this.parts) {
      try { if (n instanceof OscillatorNode) n.stop(); n.disconnect(); } catch { /* already gone */ }
    }
    this.parts = [];
    this.fx = fx;
    const keep = (n: AudioNode | OscillatorNode) => this.parts.push(n);
    let end: AudioNode = src;
    for (const id of list) {
      const build = BUILDERS[id];
      if (!build) continue;
      const next = build(ctx, end, keep);
      if (next !== end) keep(next);
      end = next;
    }
    end.connect(out);
  }
}
