/**
 * The compressor, limiter and noise gate the editor plays live, as an AudioWorklet so every knob is
 * real (Web Audio's own DynamicsCompressor adds hidden make-up gain and has no gate or limiter).
 * The detector and gain math follow ffmpeg's acompressor / agate / alimiter, which the export uses,
 * so the preview sounds like the export. Each block it reports its input level, output level and
 * gain reduction for the meters.
 */
export const DYNAMICS_WORKLET = `
const dbOf = (v) => (v > 1e-9 ? 20 * Math.log10(v) : -180);
class VkDynamics extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.mode = (options.processorOptions && options.processorOptions.mode) || "comp";
    this.p = Object.assign({ threshold: -24, ratio: 4, attack: 20, release: 250, knee: 9, makeup: 0, mix: 100,
      range: -40, gain: 0, ceiling: -1, bypass: 0 }, (options.processorOptions && options.processorOptions.p) || {});
    this.env = 0; this.g = 1; this.hold = 0; this.target = 1;
    this.line = []; this.pos = 0;
    this.inPk = 0; this.outPk = 0; this.gr = 0; this.n = 0;
    this.dead = false;
    this.port.onmessage = (e) => { if (e.data === "stop") this.dead = true; else Object.assign(this.p, e.data); };
  }
  process(inputs, outputs) {
    if (this.dead) return false;
    const inp = inputs[0], out = outputs[0];
    if (!inp || !inp.length) return true;
    const nch = inp.length, len = inp[0].length, p = this.p, sr = sampleRate;
    const bypass = p.bypass >= 1;
    if (this.mode === "limit") this.limit(inp, out, nch, len, bypass);
    else {
      const ac = Math.min(1, 4000 / (Math.max(0.01, p.attack) * sr));
      const rc = Math.min(1, 4000 / (Math.max(0.01, p.release) * sr));
      const thr = p.threshold, ratio = Math.max(1, p.ratio), knee = Math.max(0, p.knee || 0);
      const mk = Math.pow(10, (p.makeup || 0) / 20), mix = Math.min(1, Math.max(0, (p.mix == null ? 100 : p.mix) / 100));
      const gate = this.mode === "gate";
      // Compressor extras: input gain, output gain and a peak limiter after it.
      const pre = gate || bypass ? 1 : Math.pow(10, (p.inGain || 0) / 20);
      const post = gate || bypass ? 1 : Math.pow(10, (p.outGain || 0) / 20);
      const lim = !gate && !bypass && p.limitOn >= 1 ? Math.pow(10, (p.limit || 0) / 20) : 0;
      const lrc = 1 - Math.exp(-1 / (0.05 * sr));
      if (this.lg == null) this.lg = 1;
      for (let i = 0; i < len; i++) {
        let d = 0, pk = 0;
        for (let c = 0; c < nch; c++) { const x = inp[c][i] * pre; d += x * x; const a = x < 0 ? -x : x; if (a > pk) pk = a; }
        d /= nch;
        this.env += (d - this.env) * (d > this.env ? ac : rc);
        const lvl = this.env > 1e-18 ? 10 * Math.log10(this.env) : -180;
        let gdb = 0;
        if (gate) {
          const over = lvl - thr;
          if (over < 0) gdb = Math.max(p.range, over * (ratio - 1));
        } else {
          const over = lvl - thr, slope = 1 / ratio - 1;
          if (knee > 0 && 2 * Math.abs(over) <= knee) gdb = slope * (over + knee / 2) * (over + knee / 2) / (2 * knee);
          else if (over > 0) gdb = slope * over;
        }
        const g = bypass ? 1 : Math.pow(10, gdb / 20);
        let k = bypass ? 1 : (gate ? g : (g * mk * mix + (1 - mix)) * pre * post);
        if (lim) {
          let ypk = 0;
          for (let c = 0; c < nch; c++) { const a = Math.abs(inp[c][i] * k); if (a > ypk) ypk = a; }
          const need = ypk > lim ? lim / ypk : 1;
          this.lg = need < this.lg ? need : this.lg + (1 - this.lg) * lrc;
          k *= this.lg;
          gdb += 20 * Math.log10(Math.max(1e-6, this.lg));
        }
        let opk = 0;
        for (let c = 0; c < nch; c++) {
          let y = inp[c][i] * k;
          if (lim) y = Math.max(-lim, Math.min(lim, y));
          if (out[c]) out[c][i] = y;
          const a = y < 0 ? -y : y; if (a > opk) opk = a;
        }
        if (pk > this.inPk) this.inPk = pk;
        if (opk > this.outPk) this.outPk = opk;
        if (-gdb > this.gr && !bypass) this.gr = -gdb;
      }
    }
    this.n += len;
    if (this.n >= 1024) {
      this.port.postMessage({ inPk: dbOf(this.inPk), outPk: dbOf(this.outPk), gr: this.gr });
      this.n = 0; this.inPk = 0; this.outPk = 0; this.gr = 0;
    }
    return true;
  }
  /** Look-ahead brickwall limiter: the signal is delayed so the gain is already down when a peak arrives. */
  limit(inp, out, nch, len, bypass) {
    const p = this.p, sr = sampleRate;
    const L = Math.max(1, Math.round((p.attack || 5) * sr / 1000));
    if (this.line.length !== nch || this.line[0].length !== L) { this.line = Array.from({ length: nch }, () => new Float32Array(L)); this.pos = 0; }
    const pre = Math.pow(10, (p.gain || 0) / 20), ceil = Math.pow(10, (p.ceiling || 0) / 20);
    const rc = 1 - Math.exp(-1 / (Math.max(1, p.release) * sr / 1000));
    for (let i = 0; i < len; i++) {
      let pk = 0;
      for (let c = 0; c < nch; c++) { const a = Math.abs(inp[c][i] * pre); if (a > pk) pk = a; }
      const need = pk > ceil ? ceil / pk : 1;
      if (need < this.target) { this.target = need; this.hold = L; }
      else if (this.hold > 0) this.hold--;
      else this.target += (1 - this.target) * rc;
      // Reach the target before the peak leaves the delay line.
      if (this.target < this.g) this.g += (this.target - this.g) / Math.max(1, this.hold * 0.5);
      else this.g += (this.target - this.g) * rc;
      const g = bypass ? 1 : this.g;
      let ipk = 0, opk = 0;
      for (let c = 0; c < nch; c++) {
        const buf = this.line[c], dl = buf[this.pos];
        buf[this.pos] = inp[c][i];
        let y = bypass ? inp[c][i] : dl * pre * g;
        if (!bypass) y = Math.max(-ceil, Math.min(ceil, y));
        if (out[c]) out[c][i] = y;
        const ai = Math.abs(inp[c][i]) * pre; if (ai > ipk) ipk = ai;
        const ao = Math.abs(y); if (ao > opk) opk = ao;
      }
      this.pos = (this.pos + 1) % L;
      if (ipk > this.inPk) this.inPk = ipk;
      if (opk > this.outPk) this.outPk = opk;
      const grdb = bypass ? 0 : -20 * Math.log10(Math.max(1e-6, g));
      if (grdb > this.gr) this.gr = grdb;
    }
  }
}
registerProcessor("vk-dynamics", VkDynamics);
`;

let url: string | null = null;
const loaded = new WeakMap<BaseAudioContext, Promise<boolean>>();

/** Loads the worklet into a context once (live or offline). Resolves false where worklets aren't supported. */
export function loadDynamics(ctx: BaseAudioContext): Promise<boolean> {
  let p = loaded.get(ctx);
  if (!p) {
    url ??= URL.createObjectURL(new Blob([DYNAMICS_WORKLET], { type: "application/javascript" }));
    p = ctx.audioWorklet ? ctx.audioWorklet.addModule(url).then(() => true, () => false) : Promise.resolve(false);
    loaded.set(ctx, p);
  }
  return p;
}
