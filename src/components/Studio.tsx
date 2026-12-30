"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import { studioAnimate, studioPhotos } from "@/app/actions";
import { CTAS, ENGINES, HOOKS, LENGTHS, MOTION_BASE, MOVES, MUSE_LIMIT, SCENES, clipCost, museCost, photoPrompt, type Engine } from "@/lib/studio";
import { Check, Film, Sparkle, Upload } from "@/components/icons";
import DownloadDialog from "@/components/DownloadDialog";
import { createClient } from "@/lib/supabase/client";

type Item = { id: string; file_name: string | null; url?: string; thumb?: string };
export type StudioJob = {
  id: string; job_type: string; status: string; error: string | null; created_at: string;
  input: Record<string, unknown> | null; output: { stage?: string; photos?: { asset_id: string }[] } | null;
};

const busy = (j?: StudioJob) => !!j && (j.status === "queued" || j.status === "running");

/** What the page shows about the jobs: status, stage and photo count. A change means reload. */
const fingerprint = (jobs: Pick<StudioJob, "id" | "status" | "output">[], photoCount: number) =>
  jobs.map((j) => `${j.id}:${j.status}:${j.output?.stage ?? ""}`).join(",") + `|${photoCount}`;

function Steps({ at }: { at: 1 | 2 | 3 }) {
  const steps = ["Photo", "Video", "Download"];
  return (
    <ol className="mx-auto mb-8 flex w-fit items-center gap-2 text-sm">
      {steps.map((s, i) => {
        const n = (i + 1) as 1 | 2 | 3;
        const done = n < at, on = n === at;
        return (
          <li key={s} className="flex items-center gap-2">
            <span className={"flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold transition " +
              (done ? "gold-bg text-black" : on ? "border-2 border-gold text-gold-light" : "border border-border text-muted")}>
              {done ? <Check className="h-3.5 w-3.5" /> : n}
            </span>
            <span className={on ? "font-semibold" : "text-muted"}>{s}</span>
            {i < steps.length - 1 && <span className="mx-1 h-px w-8 bg-border sm:w-14" />}
          </li>
        );
      })}
    </ol>
  );
}

function Picker({ title, items, value, onChange, optional }: { title: string; items: Item[]; value: string; onChange: (id: string) => void; optional?: boolean }) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-semibold">{title}{optional && <span className="ml-1 font-normal text-muted">(optional)</span>}</p>
        <Link href="/media" className="flex items-center gap-1 text-xs text-muted hover:text-gold"><Upload className="h-3.5 w-3.5" /> Upload</Link>
      </div>
      {items.length === 0 ? (
        <Link href="/media" className="flex h-24 items-center justify-center rounded-xl border border-dashed border-border text-sm text-muted hover:border-gold/60">Add one in your Library</Link>
      ) : (
        <div className="flex gap-2.5 overflow-x-auto pb-1">
          {items.map((i) => (
            <button key={i.id} type="button" onClick={() => onChange(value === i.id && optional ? "" : i.id)} title={i.file_name ?? ""}
              className={"relative h-24 w-20 shrink-0 overflow-hidden rounded-xl border-2 bg-panel transition " +
                (value === i.id ? "border-gold gold-ring" : "border-transparent opacity-80 hover:opacity-100")}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {i.thumb && <img src={i.thumb} alt="" className="h-full w-full object-cover" />}
              {value === i.id && <span className="gold-bg absolute right-1 top-1 rounded-full p-0.5 text-black"><Check className="h-3 w-3" /></span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Chips<T extends { id: string; label: string; emoji: string }>({ items, value, onChange }: { items: T[]; value: string; onChange: (id: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((s) => (
        <button key={s.id} type="button" onClick={() => onChange(s.id)} className={"chip" + (value === s.id ? " chip-on" : "")}>
          <span>{s.emoji}</span> {s.label}
        </button>
      ))}
    </div>
  );
}

function Go({ children }: { children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <button disabled={pending} className="gold-bg flex w-full items-center justify-center gap-2 rounded-2xl px-5 py-3.5 font-semibold text-black shadow-lg transition hover:brightness-110 disabled:opacity-60">
      {pending ? "Starting…" : children}
    </button>
  );
}

function Working({ label, stage }: { label: string; stage?: string }) {
  return (
    <div className="panel flex items-center gap-4 p-5">
      <span className="relative flex h-10 w-10 shrink-0 items-center justify-center">
        <span className="absolute inset-0 animate-ping rounded-full bg-gold/20" />
        <Sparkle className="h-5 w-5 text-gold" />
      </span>
      <div>
        <p className="font-semibold">{label}</p>
        <p className="text-sm text-muted">{stage ? stage[0].toUpperCase() + stage.slice(1) : "Waiting for a GPU"}… this page updates by itself.</p>
      </div>
    </div>
  );
}

export default function Studio({ products, avatars, project, jobs, photos, video, error, museSpent = 0 }: {
  products: Item[]; avatars: Item[]; project: { id: string; title: string } | null; jobs: StudioJob[];
  photos: { id: string; url?: string; thumb?: string }[]; video: { url?: string; storage_path?: string } | null; error?: string;
  museSpent?: number;
}) {
  const router = useRouter();
  const photoJob = jobs.find((j) => j.job_type === "photo");
  const clipJob = jobs.find((j) => j.job_type === "clip");
  const working = busy(photoJob) || busy(clipJob);
  // While the GPU works, check the job straight from the database (no server render) and
  // only reload the page when something visible changed. A full refresh every few seconds
  // ran this page on the server hundreds of times per video, which used up the free hosting.
  const projectId = project?.id;
  const shownKey = fingerprint(jobs, photos.length);
  useEffect(() => {
    if (!working || !projectId) return;
    const supabase = createClient();
    let last = shownKey;
    const t = setInterval(async () => {
      if (document.hidden) return; // nobody is looking; check again when the tab is back
      const [{ data: j }, { count }] = await Promise.all([
        supabase.from("generation_jobs").select("id, job_type, status, output")
          .eq("project_id", projectId).in("job_type", ["photo", "clip"]).order("created_at", { ascending: false }),
        supabase.from("assets").select("id", { count: "exact", head: true })
          .eq("project_id", projectId).eq("kind", "image"),
      ]);
      if (!j) return;
      const now = fingerprint(j as StudioJob[], count ?? 0);
      if (now !== last) { last = now; router.refresh(); }
    }, 5000);
    return () => clearInterval(t);
  }, [working, projectId, shownKey, router]);

  // Step 1 choices
  // A face close-up works best for try-ons: there are no old clothes for the photo model to keep.
  const trinity = avatars.find((a) => /trinity/i.test(a.file_name ?? "") && /face/i.test(a.file_name ?? ""))
    ?? avatars.find((a) => /trinity/i.test(a.file_name ?? ""));
  const [product, setProduct] = useState(products[0]?.id ?? "");
  const [avatar, setAvatar] = useState(trinity?.id ?? avatars[0]?.id ?? "");
  const [scene, setScene] = useState(SCENES[0].id);
  const [extra, setExtra] = useState("");
  const [count, setCount] = useState(4);
  const [wear, setWear] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const scenePreset = SCENES.find((s) => s.id === scene)!;

  // Step 2 choices
  const [picked, setPicked] = useState("");
  const [move, setMove] = useState(MOVES[0].id);
  const [seconds, setSeconds] = useState<number>(5);
  const [hook, setHook] = useState(HOOKS[0]);
  const [cta, setCta] = useState(CTAS[0]);
  const [quality, setQuality] = useState("1080p");
  const [engine, setEngine] = useState<Engine>("viralking");
  const [speech, setSpeech] = useState("");
  const muse = engine === "muse";
  const [fit, setFit] = useState("");
  // Muse invents the back of an outfit it never saw (jeans pockets in Daniel's first test), so on Muse
  // she stays facing the camera: no turning move.
  const moves = muse ? MOVES.filter((m) => m.id !== "turn") : MOVES;
  const words = speech.trim() ? speech.trim().split(/\s+/).length : 0;
  const wordsNeeded = Math.round(seconds * 2.8); // about 28 words filled 10 s in Daniel's second Muse test
  const overLimit = muse && museSpent + museCost(seconds) > MUSE_LIMIT + 1e-9;
  const movePreset = MOVES.find((m) => m.id === move)!;
  const choice = picked || photos[0]?.id || "";
  const at: 1 | 2 | 3 = video?.url && !busy(clipJob) ? 3 : project ? 2 : 1;
  const shownMove = muse && move === "turn" ? MOVES.find((m) => m.id === "pose")! : movePreset;
  const motionPrompt = useMemo(() => shownMove.prompt + MOTION_BASE, [shownMove]);

  return (
    <div className="relative">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[380px] bg-[radial-gradient(55%_60%_at_50%_0%,rgba(212,175,55,0.16),transparent_70%)]" />
      <section className="relative mx-auto max-w-4xl px-4 pb-16 pt-12">
        <div className="mb-6 text-center">
          <p className="eyebrow mb-2">UGC Studio</p>
          <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-5xl">
            Try-on videos, <span className="gold-text">one step at a time</span>
          </h1>
          <p className="mx-auto mt-3 max-w-lg text-muted">Make a few photos, keep your favorite, bring it to life, then add the words that sell.</p>
        </div>
        <Steps at={at} />
        {error && <p className="mb-5 rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger">{error}</p>}

        {!project && (
          <form action={studioPhotos} className="panel space-y-6 p-5 sm:p-7">
            <input type="hidden" name="product_id" value={product} />
            <input type="hidden" name="avatar_id" value={avatar} />
            <input type="hidden" name="count" value={count} />
            <input type="hidden" name="prompt" value={photoPrompt(scenePreset, extra, wear)} />
            <input type="hidden" name="wear" value={wear && product ? "on" : ""} />
            <div className="grid gap-6 md:grid-cols-2">
              <Picker title="1. Your product" items={products} value={product} onChange={setProduct} optional />
              <Picker title="2. Your creator" items={avatars} value={avatar} onChange={setAvatar} optional />
            </div>
            {product && (
              <div>
                <p className="mb-2 text-sm font-semibold">Is it clothing?</p>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setWear(true)} className={"chip" + (wear ? " chip-on" : "")}>👗 She wears it</button>
                  <button type="button" onClick={() => setWear(false)} className={"chip" + (!wear ? " chip-on" : "")}>🛍️ She holds it</button>
                </div>
                {wear && <p className="mt-2 text-xs text-muted">Tip: a face close-up of your creator (like Trinity Face) gives the cleanest outfit swap.</p>}
              </div>
            )}
            <div>
              <p className="mb-2 text-sm font-semibold">3. Where is she?</p>
              <Chips items={SCENES} value={scene} onChange={setScene} />
              <p className="mt-3 rounded-xl bg-panel px-4 py-3 text-sm leading-relaxed text-muted">{scenePreset.prompt}</p>
            </div>
            <label className="block">
              <span className="mb-2 block text-sm font-semibold">Anything to add? <span className="font-normal text-muted">(optional)</span></span>
              <input value={extra} onChange={(e) => setExtra(e.target.value)} maxLength={400} className="input w-full"
                placeholder="e.g. white sneakers, a small shoulder bag, golden hour light" />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3 text-sm">
                <span className="font-semibold">Photos</span>
                <div className="flex items-center rounded-full border border-border">
                  <button type="button" onClick={() => setCount(Math.max(1, count - 1))} className="px-3 py-1.5 text-muted hover:text-foreground">−</button>
                  <span className="w-10 text-center font-semibold">{count}</span>
                  <button type="button" onClick={() => setCount(Math.min(4, count + 1))} className="px-3 py-1.5 text-muted hover:text-foreground">+</button>
                </div>
              </div>
              <div className="w-full sm:w-72">
                <Go><Sparkle className="h-4 w-4" /> Make {count} photo{count > 1 ? "s" : ""} · Free</Go>
              </div>
            </div>
          </form>
        )}

        {project && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold">{project.title}</h2>
              <Link href="/studio" className="text-sm text-muted hover:text-gold">+ Start a new one</Link>
            </div>

            {busy(photoJob) && <Working label={`Making your photos (${photos.length} ready)`} stage={photoJob?.output?.stage} />}
            {photoJob?.status === "failed" && <p className="panel p-4 text-sm text-danger">The photos failed: {photoJob.error?.slice(0, 200)}</p>}

            {photos.length > 0 && (
              <div className="panel p-5 sm:p-6">
                <p className="mb-3 text-sm font-semibold">Pick your favorite photo</p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {photos.map((p) => (
                    <button key={p.id} type="button" onClick={() => setPicked(p.id)}
                      className={"relative aspect-[9/16] overflow-hidden rounded-2xl border-2 bg-panel transition " +
                        (choice === p.id ? "border-gold gold-ring" : "border-transparent hover:border-border")}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {p.url && <img src={p.thumb ?? p.url} alt="" className="h-full w-full object-cover" />}
                      {choice === p.id && <span className="gold-bg absolute right-2 top-2 rounded-full p-1 text-black"><Check className="h-3.5 w-3.5" /></span>}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {photos.length > 0 && !busy(photoJob) && !busy(clipJob) && (
              <form action={studioAnimate} className="panel space-y-6 p-5 sm:p-7">
                <input type="hidden" name="project_id" value={project.id} />
                <input type="hidden" name="image_id" value={choice} />
                <input type="hidden" name="prompt" value={motionPrompt} />
                <input type="hidden" name="seconds" value={seconds} />
                <input type="hidden" name="resolution" value={quality} />
                <input type="hidden" name="engine" value={engine} />
                <div>
                  <p className="mb-2 text-sm font-semibold">Video maker</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {ENGINES.map((e) => (
                      <button key={e.id} type="button" onClick={() => setEngine(e.id)}
                        className={"rounded-2xl border-2 px-4 py-3 text-left transition " +
                          (engine === e.id ? "border-gold gold-ring" : "border-border hover:border-gold/50")}>
                        <span className="block font-semibold">{e.label}</span>
                        <span className="block text-xs text-muted">{e.note}</span>
                      </button>
                    ))}
                  </div>
                  {muse && (
                    <p className="mt-2 text-xs text-muted">
                      This month: ${museSpent.toFixed(2)} of your ${MUSE_LIMIT} Muse limit used. Muse also gets your product photo, so the outfit keeps its real shape.
                    </p>
                  )}
                </div>
                {muse && (
                  <label className="block">
                    <span className="mb-2 block text-sm font-semibold">What does she say? <span className="font-normal text-muted">(optional, leave empty for no talking)</span></span>
                    <textarea name="speech" value={speech} onChange={(e) => setSpeech(e.target.value)} maxLength={300} rows={2} className="input w-full"
                      placeholder="Okay, this set is so soft. I love the off-shoulder top, the pants are super comfy, and it goes with everything." />
                    <span className={"mt-1 block text-xs " + (words && words < wordsNeeded - 5 ? "text-gold-light" : "text-muted")}>
                      {words}/{wordsNeeded} words. Aim for about {wordsNeeded} so she talks the whole {seconds} seconds.
                    </span>
                  </label>
                )}
                {muse && (
                  <label className="block">
                    <span className="mb-2 block text-sm font-semibold">How does it fit? <span className="font-normal text-muted">(optional, helps Muse get the shape right)</span></span>
                    <input name="fit" value={fit} onChange={(e) => setFit(e.target.value)} maxLength={200} className="input w-full"
                      placeholder="e.g. baggy wide-leg pants gathered at the ankles, loose off-shoulder top" />
                  </label>
                )}
                <div>
                  <p className="mb-2 text-sm font-semibold">How does she move?</p>
                  <Chips items={moves} value={muse && move === "turn" ? "pose" : move} onChange={setMove} />
                </div>
                <div className="grid gap-6 sm:grid-cols-2">
                  <div>
                    <p className="mb-2 text-sm font-semibold">Length</p>
                    <div className="flex rounded-full border border-border p-1">
                      {LENGTHS.map((s) => (
                        <button key={s} type="button" onClick={() => setSeconds(s)}
                          className={"flex-1 rounded-full py-1.5 text-sm transition " + (seconds === s ? "bg-foreground font-semibold text-black" : "text-muted hover:text-foreground")}>{s}s</button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <p className="mb-2 text-sm font-semibold">Quality</p>
                    <div className="flex rounded-full border border-border p-1">
                      {["720p", "1080p"].map((q) => (
                        <button key={q} type="button" onClick={() => setQuality(q)}
                          className={"flex-1 rounded-full py-1.5 text-sm transition " + (quality === q ? "bg-foreground font-semibold text-black" : "text-muted hover:text-foreground")}>{q}</button>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="space-y-3">
                  <p className="text-sm font-semibold">Words on screen</p>
                  <label className="block">
                    <span className="mb-1 block text-xs text-muted">Hook (big, at the top)</span>
                    <input name="caption_title" value={hook} onChange={(e) => setHook(e.target.value)} maxLength={110} className="input w-full" />
                  </label>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {HOOKS.map((h) => <button key={h} type="button" onClick={() => setHook(h)} className={"chip shrink-0" + (hook === h ? " chip-on" : "")}>{h.length > 34 ? h.slice(0, 34) + "…" : h}</button>)}
                  </div>
                  <label className="block">
                    <span className="mb-1 block text-xs text-muted">Call to action (small, yellow)</span>
                    <input name="caption_sub" value={cta} onChange={(e) => setCta(e.target.value)} maxLength={90} className="input w-full" />
                  </label>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {CTAS.map((c) => <button key={c} type="button" onClick={() => setCta(c)} className={"chip shrink-0" + (cta === c ? " chip-on" : "")}>{c.length > 34 ? c.slice(0, 34) + "…" : c}</button>)}
                  </div>
                </div>
                {overLimit
                  ? <p className="rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger">This {seconds}s Muse clip (${museCost(seconds).toFixed(2)}) would go over your ${MUSE_LIMIT} monthly Muse limit. Pick a shorter length or the ViralKing maker.</p>
                  : <Go><Film className="h-4 w-4" /> {video?.url ? "Make another video" : "Bring it to life"} · {muse ? `$${museCost(seconds).toFixed(2)} to Meta` : `≈ $${clipCost(seconds).toFixed(2)}`}</Go>}
              </form>
            )}

            {busy(clipJob) && <Working label="Filming your video" stage={clipJob?.output?.stage} />}
            {clipJob?.status === "failed" && <p className="panel p-4 text-sm text-danger">The video failed: {clipJob.error?.slice(0, 200)}</p>}

            {video?.url && !busy(clipJob) && (
              <div className="panel flex flex-col items-center gap-5 p-5 sm:flex-row sm:items-start sm:p-7">
                <video src={video.url} controls playsInline className="aspect-[9/16] w-full max-w-[280px] rounded-2xl bg-black" />
                <div className="space-y-3">
                  <h3 className="font-display text-2xl font-bold">Your video is ready 🎉</h3>
                  <p className="text-sm text-muted">Download it and post it to TikTok. Turn on TikTok&apos;s &quot;AI-generated content&quot; label, then add the product link.</p>
                  {video.storage_path
                    ? <button type="button" onClick={() => setDownloading(true)} className="gold-bg inline-flex items-center gap-2 rounded-2xl px-5 py-3 font-semibold text-black">⬇ Download video</button>
                    : <a href={video.url} download="viralking-ugc.mp4" className="gold-bg inline-flex items-center gap-2 rounded-2xl px-5 py-3 font-semibold text-black">Download video</a>}
                  {downloading && video.storage_path && <DownloadDialog path={video.storage_path} onClose={() => setDownloading(false)} />}
                  <div className="flex gap-4 text-sm">
                    <Link href={`/projects/${project.id}/edit`} className="text-muted hover:text-gold">Fine-tune in the editor →</Link>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
