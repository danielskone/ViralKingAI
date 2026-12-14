/**
 * Adjustable settings for the editor's "pro" audio effects: the dynamics (Compressor, Even Levels,
 * Limiter, Noise Gate) and every EQ. The browser preview (editor-preview.ts), the export clamp
 * (app/actions.ts) and the worker (worker/modal_app.py, _pro_audio) all read the same keys, so what
 * you hear while dialing it in is what the export renders.
 */

export type ParamSpec = {
  key: string; label: string; min: number; max: number; step: number; unit: string;
  /** Knob travel: "log" for times and frequencies. */
  log?: boolean;
};
export type ProKind = "comp" | "limit" | "gate" | "eq";
export type AudioParams = Record<string, number>;

const p = (key: string, label: string, min: number, max: number, step: number, unit: string, log = false): ParamSpec =>
  ({ key, label, min, max, step, unit, log });

export const COMP_PARAMS: ParamSpec[] = [
  p("inGain", "Input gain", -24, 24, 0.5, "dB"),
  p("threshold", "Threshold", -60, 0, 0.5, "dB"),
  p("ratio", "Ratio", 1, 20, 0.1, ":1", true),
  p("attack", "Attack", 0.1, 200, 0.1, "ms", true),
  p("release", "Release", 10, 2000, 1, "ms", true),
  p("knee", "Knee", 0, 18, 0.5, "dB"),
  p("makeup", "Make-up", 0, 30, 0.5, "dB"),
  p("mix", "Mix", 0, 100, 1, "%"),
  p("outGain", "Output gain", -24, 24, 0.5, "dB"),
  p("limit", "Limiter", -24, 0, 0.1, "dB"),
  p("autoGain", "Auto gain", 0, 1, 1, ""),
  p("limitOn", "Limiter on", 0, 1, 1, ""),
];
/** Knobs the compressor shows (the switches are buttons). */
export const COMP_KNOBS = ["inGain", "threshold", "ratio", "makeup", "knee", "attack", "release", "mix", "outGain"];

/** Make-up gain the compressor actually applies: the knob, plus half the gain it takes away when Auto gain is on. */
export const compMakeup = (q: AudioParams) =>
  (q.makeup ?? 0) + ((q.autoGain ?? 0) >= 1 ? (-(q.threshold ?? 0) * (1 - 1 / Math.max(1, q.ratio ?? 1))) / 2 : 0);
export const LIMIT_PARAMS: ParamSpec[] = [
  p("gain", "Input gain", 0, 24, 0.5, "dB"),
  p("ceiling", "Ceiling", -24, 0, 0.1, "dB"),
  p("attack", "Lookahead", 0.5, 20, 0.1, "ms", true),
  p("release", "Release", 1, 1000, 1, "ms", true),
];
export const GATE_PARAMS: ParamSpec[] = [
  p("threshold", "Threshold", -80, 0, 0.5, "dB"),
  p("range", "Reduction", -80, 0, 0.5, "dB"),
  p("ratio", "Ratio", 1.5, 20, 0.1, ":1", true),
  p("attack", "Attack", 0.1, 100, 0.1, "ms", true),
  p("release", "Release", 10, 2000, 1, "ms", true),
];

/** A 7-band channel EQ: low cut, low shelf, three bells, high shelf, high cut. */
export const EQ_BANDS = [
  { id: "hp", label: "Low cut", type: "highpass" as const, f: "hpF", on: "hpOn" },
  { id: "ls", label: "Low shelf", type: "lowshelf" as const, f: "lsF", g: "lsG" },
  { id: "b1", label: "Low mid", type: "peaking" as const, f: "b1F", g: "b1G", q: "b1Q" },
  { id: "b2", label: "Mid", type: "peaking" as const, f: "b2F", g: "b2G", q: "b2Q" },
  { id: "b3", label: "High mid", type: "peaking" as const, f: "b3F", g: "b3G", q: "b3Q" },
  { id: "hs", label: "High shelf", type: "highshelf" as const, f: "hsF", g: "hsG" },
  { id: "lp", label: "High cut", type: "lowpass" as const, f: "lpF", on: "lpOn" },
];
export type EqBand = (typeof EQ_BANDS)[number];
export const EQ_COLORS: Record<string, string> = {
  hp: "#e05d5d", ls: "#e8a33d", b1: "#d4c63a", b2: "#59c27a", b3: "#3fb8c9", hs: "#5d85e0", lp: "#b36be0",
};

const freq = (key: string, label: string) => p(key, label, 20, 20000, 1, "Hz", true);
const eqGain = (key: string, label: string) => p(key, label, -24, 24, 0.1, "dB");
const eqQ = (key: string, label: string) => p(key, label, 0.1, 10, 0.01, "", true);
const toggle = (key: string, label: string) => p(key, label, 0, 1, 1, "");
export const EQ_PARAMS: ParamSpec[] = [
  toggle("hpOn", "Low cut on"), freq("hpF", "Low cut"),
  freq("lsF", "Low shelf freq"), eqGain("lsG", "Low shelf gain"),
  freq("b1F", "Low mid freq"), eqGain("b1G", "Low mid gain"), eqQ("b1Q", "Low mid Q"),
  freq("b2F", "Mid freq"), eqGain("b2G", "Mid gain"), eqQ("b2Q", "Mid Q"),
  freq("b3F", "High mid freq"), eqGain("b3G", "High mid gain"), eqQ("b3Q", "High mid Q"),
  freq("hsF", "High shelf freq"), eqGain("hsG", "High shelf gain"),
  toggle("lpOn", "High cut on"), freq("lpF", "High cut"),
  eqGain("out", "Output"),
];

const EQ_FLAT: AudioParams = {
  hpOn: 0, hpF: 80, lsF: 120, lsG: 0, b1F: 400, b1G: 0, b1Q: 1, b2F: 1500, b2G: 0, b2Q: 1,
  b3F: 4500, b3G: 0, b3Q: 1, hsF: 8000, hsG: 0, lpOn: 0, lpF: 16000, out: 0,
};
const eq = (patch: AudioParams = {}) => ({ kind: "eq" as const, defaults: { ...EQ_FLAT, ...patch } });

/** Effects that open the pro panel, with their starting settings (close to how they sounded before). */
export const PRO: Record<string, { kind: ProKind; defaults: AudioParams }> = {
  compressor: { kind: "comp", defaults: { inGain: 0, threshold: -24, ratio: 4, attack: 20, release: 250, knee: 9, makeup: 3.5, mix: 100, outGain: 0, limit: -1, autoGain: 0, limitOn: 0 } },
  loud: { kind: "comp", defaults: { inGain: 0, threshold: -32, ratio: 3, attack: 10, release: 300, knee: 12, makeup: 9, mix: 100, outGain: 0, limit: -1, autoGain: 0, limitOn: 1 } },
  limiter: { kind: "limit", defaults: { gain: 3, ceiling: -1, attack: 5, release: 50 } },
  noisegate: { kind: "gate", defaults: { threshold: -40, range: -40, ratio: 4, attack: 2, release: 200 } },
  eq: eq(),
  bass: eq({ lsF: 150, lsG: 8 }),
  lessbass: eq({ lsF: 200, lsG: -10 }),
  lesstreble: eq({ hsF: 3000, hsG: -10 }),
  brighter: eq({ hsF: 3000, hsG: 6 }),
  removehigh: eq({ lpOn: 1, lpF: 4000 }),
  removelow: eq({ hpOn: 1, hpF: 150 }),
  muffled: eq({ lpOn: 1, lpF: 600 }),
  rumble: eq({ hpOn: 1, hpF: 80 }),
};

export const specsFor = (kind: ProKind) =>
  kind === "comp" ? COMP_PARAMS : kind === "limit" ? LIMIT_PARAMS : kind === "gate" ? GATE_PARAMS : EQ_PARAMS;

/** Bypass switch every pro effect has (1 = off, like the power button on a plugin). */
export const BYPASS = "bypass";

/** A pro effect's settings: saved values over its defaults, each kept in range. */
export function paramsFor(id: string, saved?: Record<string, unknown> | null): AudioParams | null {
  const pro = PRO[id];
  if (!pro) return null;
  const out: AudioParams = { ...pro.defaults, [BYPASS]: 0 };
  for (const s of specsFor(pro.kind)) {
    const v = Number(saved?.[s.key]);
    if (saved && s.key in saved && Number.isFinite(v)) out[s.key] = Math.min(s.max, Math.max(s.min, v));
  }
  out[BYPASS] = Number(saved?.[BYPASS]) === 1 ? 1 : 0;
  return out;
}

/** Knob position 0..1 for a value, and back (log knobs for times and frequencies). */
export const toUnit = (s: ParamSpec, v: number) =>
  s.log ? Math.log(v / s.min) / Math.log(s.max / s.min) : (v - s.min) / (s.max - s.min);
export const fromUnit = (s: ParamSpec, u: number) => {
  const x = Math.min(1, Math.max(0, u));
  const v = s.log ? s.min * Math.pow(s.max / s.min, x) : s.min + x * (s.max - s.min);
  return Math.min(s.max, Math.max(s.min, Math.round(v / s.step) * s.step));
};
export const fmt = (s: ParamSpec, v: number) => {
  if (s.unit === "Hz") return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)} kHz` : `${Math.round(v)} Hz`;
  if (s.unit === ":1") return `${v >= 19.95 ? "∞" : v.toFixed(1)}:1`;
  if (s.unit === "ms") return v < 10 ? `${v.toFixed(1)} ms` : `${Math.round(v)} ms`;
  if (s.unit === "dB") return `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`;
  if (s.unit === "%") return `${Math.round(v)}%`;
  return v.toFixed(2);
};
