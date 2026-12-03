"use client";

import { useEffect, useState } from "react";

/** Filmstrip frames and an audio waveform for a clip, like the clips on Final Cut's timeline. */
export type ClipMedia = { frames: string[]; peaks: number[]; duration: number };

const FRAMES = 8;
const PEAKS = 600;
const cache = new Map<string, Promise<ClipMedia>>();
let decoder: AudioContext | null = null;

function filmstrip(url: string): Promise<{ frames: string[]; duration: number }> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.crossOrigin = "anonymous";
    v.muted = true;
    v.preload = "auto";
    v.playsInline = true;
    const frames: string[] = [];
    const done = () => { v.removeAttribute("src"); v.load(); resolve({ frames, duration: v.duration || 0 }); };
    v.onerror = done;
    v.onloadeddata = () => {
      const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
      if (!d) return done();
      const h = 96, w = Math.max(24, Math.round((v.videoWidth / Math.max(1, v.videoHeight)) * h));
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      const g = canvas.getContext("2d");
      let k = 0;
      const grab = () => {
        try {
          g?.drawImage(v, 0, 0, w, h);
          frames.push(canvas.toDataURL("image/jpeg", 0.6));
        } catch { return done(); } // the host refused cross-origin reads: no filmstrip
        if (++k >= FRAMES) return done();
        v.currentTime = (d * (k + 0.5)) / FRAMES;
      };
      v.onseeked = grab;
      v.currentTime = d * 0.5 / FRAMES;
    };
    v.src = url;
  });
}

async function waveform(url: string): Promise<number[]> {
  try {
    const buf = await (await fetch(url)).arrayBuffer();
    decoder ??= new AudioContext();
    const audio = await decoder.decodeAudioData(buf);
    const ch = audio.getChannelData(0), step = Math.max(1, Math.floor(ch.length / PEAKS)), peaks: number[] = [];
    for (let i = 0; i < PEAKS; i++) {
      let m = 0;
      for (let j = i * step, end = Math.min(ch.length, j + step); j < end; j += 8) m = Math.max(m, Math.abs(ch[j]));
      peaks.push(m);
    }
    const top = Math.max(0.05, ...peaks);
    return peaks.map((p) => p / top);
  } catch {
    return []; // no sound track, or the file can't be read here
  }
}

function load(url: string): Promise<ClipMedia> {
  let p = cache.get(url);
  if (!p) {
    p = Promise.all([filmstrip(url), waveform(url)]).then(([f, peaks]) => ({ ...f, peaks }));
    cache.set(url, p);
  }
  return p;
}

/** Media for each asset id that is on the timeline, loaded one file at a time. */
export function useClipMedia(items: { id: string; url: string }[]) {
  const [media, setMedia] = useState<Record<string, ClipMedia>>({});
  const want = items.map((i) => i.id).join(",");
  useEffect(() => {
    let live = true;
    (async () => {
      for (const it of items) {
        if (!live) return;
        const m = await load(it.url);
        if (live) setMedia((prev) => (prev[it.id] ? prev : { ...prev, [it.id]: m }));
      }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want]);
  return media;
}
