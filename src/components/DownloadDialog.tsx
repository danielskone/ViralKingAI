"use client";

import { useEffect, useRef, useState } from "react";
import { studioDownload, studioStartDownload } from "@/app/actions";
import { createClient } from "@/lib/supabase/client";

const SIZES = [
  { id: "720p", label: "720P", secs: 15 },
  { id: "1080p", label: "1080P", secs: 25 },
  { id: "4k", label: "4K", secs: 75 },
] as const;

type Size = (typeof SIZES)[number]["id"];

/** Download window: pick 720P / 1080P / 4K, then a progress ring while that size is made. */
export default function DownloadDialog({ path, onClose }: { path: string; onClose: () => void }) {
  const [size, setSize] = useState<Size>("1080p");
  const [pct, setPct] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);

  useEffect(() => () => { cancelled.current = true; }, []);

  function save(url: string) {
    const a = document.createElement("a");
    a.href = url;
    a.download = `viralking-${size}.mp4`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function start() {
    cancelled.current = false;
    setError(null);
    setPct(0);
    const first = await studioDownload(path, size);
    if (first.url) { setPct(100); save(first.url); setTimeout(onClose, 600); return; }
    if (first.error) { setError(first.error); setPct(null); return; }
    const begun = await studioStartDownload(path, size);
    if (begun.error) { setError(begun.error); setPct(null); return; }
    const t0 = Date.now();
    const est = SIZES.find((s) => s.id === size)!.secs * 1000;
    const tick = setInterval(() => {
      if (cancelled.current) return clearInterval(tick);
      setPct(Math.min(95, Math.round(((Date.now() - t0) / est) * 95)));
    }, 250);
    // Wait for the file by asking storage directly from the browser, not through the app's
    // server, so a long 4K export doesn't run hundreds of server calls.
    const supabase = createClient();
    const sized = `${path.slice(0, -4)}-${size}.mp4`;
    while (!cancelled.current && Date.now() - t0 < 10 * 60 * 1000) {
      await new Promise((r) => setTimeout(r, 4000));
      if (cancelled.current) break;
      const { data } = await supabase.storage.from("media").createSignedUrl(sized, 3600, { download: `viralking-${size}.mp4` });
      const r = { url: data?.signedUrl };
      if (r.url) {
        clearInterval(tick);
        setPct(100);
        save(r.url);
        setTimeout(onClose, 600);
        return;
      }
    }
    clearInterval(tick);
    if (!cancelled.current) { setError("The export took too long. Please try again."); setPct(null); }
  }

  const r = 54;
  const c = 2 * Math.PI * r;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={pct === null ? onClose : undefined}>
      <div className="panel w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
        {pct === null ? (
          <>
            <div className="mb-5 flex items-center justify-between">
              <h3 className="font-display text-2xl font-bold">Download</h3>
              <button type="button" onClick={onClose} aria-label="Close" className="text-2xl leading-none text-muted hover:text-gold">×</button>
            </div>
            <p className="mb-2 text-xs text-muted">Resolution</p>
            <div className="grid grid-cols-3 gap-1 rounded-2xl border border-white/10 p-1">
              {SIZES.map((s) => (
                <button key={s.id} type="button" onClick={() => setSize(s.id)}
                  className={"rounded-xl py-3 font-semibold transition " + (size === s.id ? "bg-white text-black" : "text-muted hover:text-white")}>
                  {s.label}
                </button>
              ))}
            </div>
            <p className="mt-3 text-xs text-muted">1080P is best for TikTok. 4K is a sharper upscale and takes about a minute.</p>
            {error && <p className="mt-3 text-sm text-danger">{error}</p>}
            <div className="mt-6 flex justify-end">
              <button type="button" onClick={start} className="gold-bg rounded-2xl px-6 py-3 font-semibold text-black">⬇ Download</button>
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center gap-4 py-4">
            <div className="relative h-[140px] w-[140px]">
              <svg width="140" height="140" viewBox="0 0 140 140" className="-rotate-90">
                <circle cx="70" cy="70" r={r} stroke="rgba(255,255,255,0.12)" strokeWidth="10" fill="none" />
                <circle cx="70" cy="70" r={r} stroke="#E9C46A" strokeWidth="10" fill="none" strokeLinecap="round"
                  strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} style={{ transition: "stroke-dashoffset .3s" }} />
              </svg>
              <span className="absolute inset-0 flex items-center justify-center font-display text-3xl font-bold">{pct}%</span>
            </div>
            <p className="font-semibold">{pct >= 100 ? "Done! Saving to your computer" : "Exporting video"}</p>
            {pct < 100 && (
              <button type="button" onClick={() => { cancelled.current = true; setPct(null); }} className="rounded-xl border border-white/15 px-4 py-2 text-sm hover:border-gold">Cancel export</button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
