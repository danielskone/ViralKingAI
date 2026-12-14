import type { CSSProperties } from "react";
import { type AudioParams, BYPASS, EQ_BANDS, PRO, compMakeup, paramsFor } from "@/lib/audio-params";
import { loadDynamics } from "@/lib/dynamics-worklet";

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

type Build = (ctx: BaseAudioContext, input: AudioNode, keep: (n: AudioNode | OscillatorNode) => void) => AudioNode;

const filter = (ctx: BaseAudioContext, type: BiquadFilterType, freq: number, gain = 0) => {
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.gain.value = gain;
  return f;
};
const gain = (ctx: BaseAudioContext, g: number) => { const n = ctx.createGain(); n.gain.value = g; return n; };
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

const shaper = (ctx: BaseAudioContext, f: (x: number) => number) => {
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
  clear: (ctx, input) => chain(input, filter(ctx, "highpass", 90), filter(ctx, "highshelf", 3000, 4), ctx.createDynamicsCompressor()),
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

/* ---------- Pro effects: real compressor, limiter, gate and channel EQ with live meters ---------- */

type Unit = {
  id: string;
  input: AudioNode;
  output: AudioNode;
  update?: (p: AudioParams) => void;
  stats?: { inPk: number; outPk: number; gr: number; at: number };
};
type Keep = (n: AudioNode | OscillatorNode) => void;

/** Web Audio's lowpass/highpass Q is in dB: -3.01 dB is a Butterworth slope, like ffmpeg's default. */
const BUTTERWORTH_DB = -3.0103;

function setEq(nodes: BiquadFilterNode[], outGain: GainNode, p: AudioParams, sr: number, t: number) {
  const off = p[BYPASS] >= 1;
  const set = (a: AudioParam, v: number) => { a.setTargetAtTime(v, t, 0.015); };
  EQ_BANDS.forEach((b, i) => {
    const n = nodes[i];
    if (b.type === "highpass") set(n.frequency, !off && p.hpOn >= 1 ? p.hpF : 1);
    else if (b.type === "lowpass") set(n.frequency, !off && p.lpOn >= 1 ? Math.min(p.lpF, sr / 2 - 1) : sr / 2 - 1);
    else {
      set(n.frequency, Math.min(p[b.f], sr / 2 - 1));
      set(n.gain, off ? 0 : p[b.g!]);
      if ("q" in b && b.q) set(n.Q, p[b.q]);
    }
  });
  set(outGain.gain, off ? 1 : Math.pow(10, (p.out ?? 0) / 20));
}

function makeEq(ctx: BaseAudioContext, input: AudioNode, keep: Keep, p: AudioParams): Unit["output"] & { update: (p: AudioParams) => void } {
  const nodes = EQ_BANDS.map((b) => {
    const n = ctx.createBiquadFilter();
    n.type = b.type;
    if (b.type === "highpass" || b.type === "lowpass") n.Q.value = BUTTERWORTH_DB;
    keep(n);
    return n;
  });
  const outGain = gain(ctx, 1);
  chain(input, ...nodes, outGain);
  // Knob turns glide for 15 ms so they don't click.
  setEq(nodes, outGain, p, ctx.sampleRate, 0);
  return Object.assign(outGain, { update: (q: AudioParams) => setEq(nodes, outGain, q, ctx.sampleRate, ctx.currentTime) });
}

/** The frequency response (dB) of the channel EQ at these frequencies, for drawing its curve. */
let curveCtx: OfflineAudioContext | null = null;
export function eqResponse(p: AudioParams, freqs: Float32Array<ArrayBuffer>, only?: string): Float32Array {
  curveCtx ??= new OfflineAudioContext(1, 1, 48000);
  const total = new Float32Array(freqs.length);
  const mag = new Float32Array(freqs.length), ph = new Float32Array(freqs.length);
  for (const b of EQ_BANDS) {
    if (only && b.id !== only) continue;
    if (b.type === "highpass" && !(p.hpOn >= 1)) continue;
    if (b.type === "lowpass" && !(p.lpOn >= 1)) continue;
    if (b.g && Math.abs(p[b.g]) < 0.01) continue;
    const n = curveCtx.createBiquadFilter();
    n.type = b.type;
    n.frequency.value = p[b.f];
    if (b.type === "highpass" || b.type === "lowpass") n.Q.value = BUTTERWORTH_DB;
    if (b.g) n.gain.value = p[b.g];
    if ("q" in b && b.q) n.Q.value = p[b.q];
    n.getFrequencyResponse(freqs, mag, ph);
    for (let i = 0; i < freqs.length; i++) total[i] += 20 * Math.log10(Math.max(1e-6, mag[i]));
  }
  if (!only) for (let i = 0; i < freqs.length; i++) total[i] += p.out ?? 0;
  return total;
}

/** Builds one effect into the chain; pro effects get live settings and (for dynamics) a worklet. */
function buildUnit(ctx: BaseAudioContext, prev: AudioNode, id: string, params: AudioParams | null, keep: Keep, worklet: boolean): Unit | null {
  const input = gain(ctx, 1);
  keep(input);
  prev.connect(input);
  const pro = PRO[id];
  if (pro && params) {
    if (pro.kind === "eq") {
      const out = makeEq(ctx, input, keep, params);
      return { id, input, output: out, update: out.update };
    }
    if (!worklet) return { id, input, output: input };
    // The worklet gets the make-up gain it should really apply (Auto gain included).
    const eff = (q: AudioParams) => (pro.kind === "comp" ? { ...q, makeup: compMakeup(q) } : q);
    const node = new AudioWorkletNode(ctx, "vk-dynamics", {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
      processorOptions: { mode: pro.kind, p: eff(params) },
    });
    keep(node);
    input.connect(node);
    const unit: Unit = { id, input, output: node, update: (q) => node.port.postMessage(eff(q)) };
    node.port.onmessage = (e) => { unit.stats = { ...(e.data as { inPk: number; outPk: number; gr: number }), at: performance.now() }; };
    return unit;
  }
  const build = BUILDERS[id];
  if (!build) return { id, input, output: input };
  const out = build(ctx, input, keep);
  if (out !== input) keep(out);
  return { id, input, output: out };
}

export type Meters = {
  inPk: number; inRms: number; outPk: number; outRms: number; gr: number;
  inWave: Float32Array; outWave: Float32Array; spectrum: Float32Array; spectrumIn: Float32Array; sampleRate: number;
};
const dbv = (v: number) => (v > 1e-9 ? 20 * Math.log10(v) : -120);
function levels(buf: Float32Array) {
  let pk = 0, sum = 0;
  for (let i = 0; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > pk) pk = a; sum += buf[i] * buf[i]; }
  return { pk: dbv(pk), rms: dbv(Math.sqrt(sum / Math.max(1, buf.length))) };
}

/** Routes a <video>'s sound through Web Audio so the editor plays the clip's audio effects live. */
export class AudioPreview {
  private ctx?: AudioContext;
  private src?: MediaElementAudioSourceNode;
  private pre?: GainNode;
  private out?: GainNode;
  private parts: (AudioNode | OscillatorNode)[] = [];
  private units: Unit[] = [];
  private fx = "";
  private ready = Promise.resolve(false);
  private worklet = false;
  private want: { list: string[]; params: Record<string, AudioParams | null> } = { list: [], params: {} };
  private focused: string | null = null;
  private taps?: { a: AnalyserNode; b: AnalyserNode; from?: Unit };
  private bufs = { a: new Float32Array(2048) as Float32Array<ArrayBuffer>, b: new Float32Array(2048) as Float32Array<ArrayBuffer>, fa: new Float32Array(1024) as Float32Array<ArrayBuffer>, fb: new Float32Array(1024) as Float32Array<ArrayBuffer> };

  /** Needs the video to be same-origin or loaded with crossOrigin="anonymous". */
  attach(v: HTMLVideoElement) {
    if (this.ctx) return true;
    try {
      this.ctx = new AudioContext();
      this.src = this.ctx.createMediaElementSource(v);
      this.pre = this.ctx.createGain();
      this.out = this.ctx.createGain();
      this.out.connect(this.ctx.destination);
      this.src.connect(this.pre);
      this.pre.connect(this.out);
      this.ready = loadDynamics(this.ctx).then((ok) => {
        this.worklet = ok;
        this.fx = "";
        this.apply();
        return ok;
      });
      return true;
    } catch {
      this.ctx = undefined;
      return false;
    }
  }

  get on() { return !!this.ctx; }

  get focusedId() { return this.focused; }

  resume() { void this.ctx?.resume().catch(() => {}); }

  /** The clip's volume, before the effects (as the export applies it), up to 200%. */
  volume(v: number) { if (this.pre) this.pre.gain.value = v; }

  /** The audio fade handles' ramp, after the effects (as the export applies it). */
  fade(r: number) { if (this.out) this.out.gain.value = r; }

  /** The clip's stacked audio effects with their settings, applied in order. Knob turns don't rebuild. */
  set(list: string[], params: Record<string, AudioParams | null> = {}) {
    this.want = { list, params };
    this.apply();
  }

  /** Which effect the meters watch (its input and output), or null for the whole chain. */
  focus(id: string | null) {
    if (id === this.focused && this.taps) return;
    this.focused = id;
    this.retap();
  }

  /** Live levels for the meters, read once per animation frame. */
  meters(): Meters | null {
    const t = this.taps;
    if (!t || !this.ctx) return null;
    const { a, b, fa, fb } = this.bufs;
    t.a.getFloatTimeDomainData(a);
    t.b.getFloatTimeDomainData(b);
    t.a.getFloatFrequencyData(fa);
    t.b.getFloatFrequencyData(fb);
    const li = levels(a), lo = levels(b);
    const st = t.from?.stats;
    const gr = st && performance.now() - st.at < 250 ? st.gr : 0;
    return { inPk: li.pk, inRms: li.rms, outPk: lo.pk, outRms: lo.rms, gr, inWave: a, outWave: b, spectrum: fb, spectrumIn: fa, sampleRate: this.ctx.sampleRate };
  }

  private apply() {
    const { ctx, pre, out } = this;
    if (!ctx || !pre || !out) return;
    const { list, params } = this.want;
    const key = list.join(",") + (this.worklet ? ":w" : "");
    if (key === this.fx) {
      for (const u of this.units) { const p = params[u.id]; if (p && u.update) u.update(p); }
      return;
    }
    pre.disconnect();
    for (const n of this.parts) {
      try {
        if (n instanceof OscillatorNode) n.stop();
        if (typeof AudioWorkletNode !== "undefined" && n instanceof AudioWorkletNode) n.port.postMessage("stop");
        n.disconnect();
      } catch { /* already gone */ }
    }
    this.parts = [];
    this.units = [];
    this.taps = undefined;
    this.fx = key;
    const keep: Keep = (n) => this.parts.push(n);
    let end: AudioNode = pre;
    for (const id of list) {
      const u = buildUnit(ctx, end, id, params[id] ?? paramsFor(id, null), keep, this.worklet);
      if (!u) continue;
      this.units.push(u);
      end = u.output;
    }
    end.connect(out);
    this.retap();
  }

  private retap() {
    const { ctx, pre, out } = this;
    if (!ctx || !pre || !out) return;
    if (this.taps) { try { this.taps.a.disconnect(); this.taps.b.disconnect(); } catch { /* gone */ } }
    const a = ctx.createAnalyser(), b = ctx.createAnalyser();
    a.fftSize = b.fftSize = 2048;
    a.smoothingTimeConstant = b.smoothingTimeConstant = 0.75;
    const u = this.units.find((x) => x.id === this.focused);
    (u ? u.input : pre).connect(a);
    (u ? u.output : this.units.at(-1)?.output ?? pre).connect(b);
    this.taps = { a, b, from: u };
  }
}

/* ---------- Offline render: the clip's waveform before and after the effects ---------- */

const decoded = new Map<string, Promise<AudioBuffer | null>>();
function decode(url: string) {
  let p = decoded.get(url);
  if (!p) {
    p = (async () => {
      try {
        const buf = await (await fetch(url)).arrayBuffer();
        return await new OfflineAudioContext(1, 1, 44100).decodeAudioData(buf);
      } catch { return null; }
    })();
    decoded.set(url, p);
  }
  return p;
}

export type Rendered = { before: Float32Array; after: Float32Array; duration: number };

/** Renders the trimmed clip through its effects (as the export will) and returns peak envelopes. */
export async function renderClip(url: string, start: number, end: number, volume: number, list: string[],
  params: Record<string, AudioParams | null>, points = 480): Promise<Rendered | null> {
  const src = await decode(url);
  if (!src) return null;
  const s = Math.max(0, Math.min(start, src.duration)), e = Math.max(s + 0.05, Math.min(end, src.duration, s + 60));
  const frames = Math.ceil((e - s) * src.sampleRate);
  const ctx = new OfflineAudioContext(2, frames, src.sampleRate);
  const worklet = await loadDynamics(ctx);
  const node = ctx.createBufferSource();
  node.buffer = src;
  const pre = gain(ctx, volume);
  node.connect(pre);
  const tapIn = gain(ctx, 1);
  pre.connect(tapIn);
  let endNode: AudioNode = pre;
  for (const id of list) {
    const u = buildUnit(ctx, endNode, id, params[id] ?? paramsFor(id, null), () => {}, worklet);
    if (u) endNode = u.output;
  }
  // Two passes in one render: left = before (dry), right = after (processed), mixed to mono each.
  const merger = ctx.createChannelMerger(2);
  const dry = gain(ctx, 1), wet = gain(ctx, 1);
  dry.channelCount = 1; dry.channelCountMode = "explicit"; dry.channelInterpretation = "speakers";
  wet.channelCount = 1; wet.channelCountMode = "explicit"; wet.channelInterpretation = "speakers";
  tapIn.connect(dry); endNode.connect(wet);
  dry.connect(merger, 0, 0); wet.connect(merger, 0, 1);
  merger.connect(ctx.destination);
  node.start(0, s, e - s);
  const out = await ctx.startRendering();
  const peaks = (ch: Float32Array) => {
    const r = new Float32Array(points), step = ch.length / points;
    for (let i = 0; i < points; i++) {
      let m = 0;
      for (let j = Math.floor(i * step), k = Math.floor((i + 1) * step); j < k; j++) { const a = Math.abs(ch[j]); if (a > m) m = a; }
      r[i] = m;
    }
    return r;
  };
  return { before: peaks(out.getChannelData(0)), after: peaks(out.getChannelData(1)), duration: e - s };
}
