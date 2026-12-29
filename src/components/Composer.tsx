"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createAndGenerate, createMotion, enhancePrompt } from "@/app/actions";
import { uploadToLibrary } from "@/components/LibraryUpload";
import ProductLink from "@/components/ProductLink";
import { CTA_OPTIONS, DEFAULT_CTA } from "@/lib/cta";
import { HOOKS_GROUP, UGC_SCRIPTS, type UgcScript } from "@/lib/ugc-scripts";
import { MOTION_CATS, MOTION_PRESETS, presetUrl } from "@/lib/motion-presets";
import Link from "next/link";
import { Arrow, Box, Check, ChevronDown, Film, Layers, Mic, Play, Plus, Ratio, Sparkle, User } from "@/components/icons";

type Item = { id: string; url?: string; thumb?: string; file_name: string | null };
export type StudioProject = { id: string; title: string; thumb?: string };
type Mode = "ad" | "motion";
const MODES: { value: Mode; label: string; hint: string }[] = [
  { value: "ad", label: "AI ad", hint: "The AI writes the script and films your ad" },
  { value: "motion", label: "Motion control", hint: "Your character copies the moves of a video" },
];
const MOTION_QUALITY = [
  { value: "fast", label: "Fast · 480p", hint: "Saved at 1080p. The cheapest" },
  { value: "hd", label: "HD · 720p", hint: "Sharper, about twice as long and twice the cost" },
];
const MOTION_LENGTH = [
  { value: "5", label: "5 seconds", hint: "About 6 minutes, about $0.50 of GPU time" },
  { value: "10", label: "10 seconds", hint: "About 15 minutes, about $1 of GPU time" },
];
/** Rough GPU cost of one motion clip, from measured runs on an H100 (recreate photo included). */
function motionCost(seconds: string, quality: string) {
  const base = seconds === "10" ? 1 : 0.5;
  return (quality === "hd" ? base * 2 : base).toFixed(2);
}
const MATCH = [
  { value: "video", label: "Matches video", hint: "The clip takes the motion video's shape and framing" },
  { value: "image", label: "Matches image", hint: "The clip keeps your photo's shape and framing" },
];

/** Kling-style Motion Library: the videos in your library whose moves a character can copy. */
function MotionPicker({ items, value, onChange, userId }: { items: Item[]; value: string | null; onChange: (id: string | null) => void; userId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<string>(items.length ? "mine" : "Emotions");
  const ref = useRef<HTMLDivElement>(null);
  const preset = value?.startsWith("preset:") ? MOTION_PRESETS.find((p) => `preset:${p.id}` === value) : undefined;
  const mine = items.find((i) => i.id === value);
  const chosen = preset ? { url: presetUrl(preset.id), file_name: preset.label } : mine;
  const hover = {
    onMouseEnter: (e: React.MouseEvent<HTMLButtonElement>) => void e.currentTarget.querySelector("video")?.play().catch(() => {}),
    onMouseLeave: (e: React.MouseEvent<HTMLButtonElement>) => e.currentTarget.querySelector("video")?.pause(),
  };
  useEffect(() => {
    const close = (e: MouseEvent | TouchEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
    };
  }, []);
  return (
    <div ref={ref} className="relative">
      {open && <div className="fixed inset-0 z-40 bg-black/60 sm:hidden" onClick={() => setOpen(false)} />}
      <button type="button" onClick={() => setOpen(!open)} className={"chip" + (chosen ? " chip-on" : "")}
        title="The video whose moves your character copies (dances, gestures, walking, talking)">
        {chosen?.url
          ? <video src={`${chosen.url}#t=0.1`} muted playsInline preload="metadata" className="h-5 w-4 rounded object-cover" />
          : <Play className="h-4 w-4" />}
        {chosen ? (chosen.file_name ?? "Motion").replace(/\.[a-z0-9]+$/i, "").slice(0, 16) : "Motion video"}
      </button>
      {open && (
        <div className="fixed inset-x-3 bottom-3 z-50 rounded-2xl border border-gold/30 bg-panel p-3 shadow-2xl shadow-black/60 sm:absolute sm:inset-x-auto sm:bottom-auto sm:left-0 sm:top-full sm:mt-2 sm:w-[26rem]">
          <div className="mb-2 flex items-center justify-between">
            <p className="eyebrow">Motion library</p>
            {value && <button type="button" className="text-xs text-muted hover:text-foreground" onClick={() => { onChange(null); setOpen(false); }}>Clear</button>}
          </div>
          <div className="mb-2 flex flex-wrap gap-1 text-xs">
            {["mine", ...MOTION_CATS].map((t) => (
              <button type="button" key={t} onClick={() => setTab(t)}
                className={"rounded-full px-2.5 py-1 " + (tab === t ? "gold-bg font-semibold text-black" : "bg-card text-muted hover:text-foreground")}>
                {t === "mine" ? "My motions" : t}
              </button>
            ))}
          </div>
          {tab !== "mine" ? (
            <div className="grid max-h-[55vh] grid-cols-4 gap-2 overflow-y-auto overscroll-contain sm:max-h-80">
              {MOTION_PRESETS.filter((p) => p.cat === tab).map((p) => (
                <button type="button" key={p.id} onClick={() => { onChange(`preset:${p.id}`); setOpen(false); }} {...hover}
                  className={"relative aspect-[9/16] overflow-hidden rounded-xl border bg-black " + (value === `preset:${p.id}` ? "border-gold" : "border-border hover:border-gold/60")}>
                  <video src={`${presetUrl(p.id)}#t=0.5`} muted loop playsInline preload="metadata" className="absolute inset-0 h-full w-full object-cover" />
                  <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/80 to-transparent px-1.5 pb-1 pt-3 text-left text-[10px] text-white">{p.label}</span>
                  {value === `preset:${p.id}` && <span className="gold-bg absolute right-1 top-1 rounded-full p-0.5 text-black"><Check className="h-3 w-3" /></span>}
                </button>
              ))}
            </div>
          ) : (
          <div className="grid max-h-[55vh] grid-cols-4 gap-2 overflow-y-auto overscroll-contain sm:max-h-80">
            <label className="relative flex aspect-[9/16] cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border text-center text-xs text-muted hover:border-gold/60 hover:text-foreground">
              <Plus className="h-4 w-4" />{busy ? "Uploading…" : "Upload a video"}
              <input type="file" accept="video/*" className="hidden" disabled={busy} onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                setBusy(true);
                try {
                  const id = await uploadToLibrary(f, userId, "auto");
                  onChange(id);
                  setOpen(false);
                  router.refresh();
                } catch (x) { alert((x as Error).message); }
                setBusy(false);
              }} />
            </label>
            {items.map((i, n) => (
              <button type="button" key={i.id} onClick={() => { onChange(i.id); setOpen(false); }}
                {...hover}
                className={"relative aspect-[9/16] overflow-hidden rounded-xl border bg-black " + (i.id === value ? "border-gold" : "border-border hover:border-gold/60")}>
                {i.url && <video src={`${i.url}#t=0.1`} muted loop playsInline preload="metadata" className="absolute inset-0 h-full w-full object-cover" />}
                <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/80 to-transparent px-1.5 pb-1 pt-3 text-left text-[10px] text-white">
                  {(i.file_name ?? `Motion ${items.length - n}`).replace(/\.[a-z0-9]+$/i, "")}
                </span>
                {i.id === value && <span className="gold-bg absolute right-1 top-1 rounded-full p-0.5 text-black"><Check className="h-3 w-3" /></span>}
              </button>
            ))}
          </div>
          )}
          {tab === "mine" && !items.length && <p className="mt-2 text-xs text-muted">Upload a clip of someone dancing, talking or posing. Up to 10 seconds is used.</p>}
        </div>
      )}
    </div>
  );
}

/** Motion control, like Kling 3.0: pick a motion video and a character photo, and the AI makes the character do the moves. */
function MotionComposer({ avatars, motions, userId, onMode }: { avatars: Item[]; motions: Item[]; userId: string; onMode: (m: Mode) => void }) {
  const [idea, setIdea] = useState("");
  const [motion, setMotion] = useState<string | null>(null);
  const [character, setCharacter] = useState<string | null>(null);
  const [aspect, setAspect] = useState<"9:16" | "16:9" | "1:1">("9:16");
  const [audio, setAudio] = useState(true);
  const [quality, setQuality] = useState("fast");
  const [seconds, setSeconds] = useState("5");
  const [match, setMatch] = useState("video");
  const [recreate, setRecreate] = useState(true);
  const [pending, setPending] = useState(false);
  const ready = !!motion && !!character;
  return (
    <form action={createMotion} onSubmit={(e) => { if (!ready) { e.preventDefault(); alert("Pick a motion video and a character photo first."); return; } setPending(true); }}
      className="gold-ring rounded-3xl border border-gold/30 bg-card p-4 sm:p-5">
      <input type="hidden" name="motion_id" value={motion ?? ""} />
      <input type="hidden" name="character_id" value={character ?? ""} />
      <input type="hidden" name="aspect_ratio" value={aspect} />
      <input type="hidden" name="audio" value={audio ? "on" : "off"} />
      <input type="hidden" name="motion_quality" value={quality} />
      <input type="hidden" name="motion_seconds" value={seconds} />
      <input type="hidden" name="match" value={recreate ? "video" : match} />
      <input type="hidden" name="recreate" value={recreate ? "on" : "off"} />
      <textarea name="idea" value={idea} onChange={(e) => setIdea(e.target.value)} rows={3} maxLength={600}
        placeholder="Pick a motion video and a character photo. Optionally describe the look, e.g. bright bedroom, soft daylight."
        className="w-full resize-none bg-transparent text-base leading-relaxed text-foreground outline-none placeholder:text-muted/70" />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Dropdown icon={<Sparkle className="h-4 w-4" />} label="Mode" options={MODES} value={"motion" as Mode} onChange={onMode} />
        <MotionPicker items={motions} value={motion} onChange={setMotion} userId={userId} />
        <Picker icon={<User className="h-4 w-4" />} label="Character" items={avatars} value={character} onChange={setCharacter} kind="avatar" userId={userId} />
        <button type="button" onClick={() => setAudio(!audio)} title="Keep the motion video's own sound in the new clip"
          className={"chip" + (audio ? " chip-on" : "")}>
          {audio ? <Check className="h-4 w-4" /> : <Mic className="h-4 w-4" />} Audio
        </button>
        <Dropdown icon={<Sparkle className="h-4 w-4" />} label="Quality" options={MOTION_QUALITY} value={quality} onChange={setQuality} />
        <Dropdown icon={<Film className="h-4 w-4" />} label="Length" options={MOTION_LENGTH} value={seconds} onChange={setSeconds} />
        <button type="button" onClick={() => setRecreate(!recreate)}
          title="First puts your character into the motion video's first frame (same pose, framing and background, your character's face and outfit), so the moves line up. Best results."
          className={"chip" + (recreate ? " chip-on" : "")}>
          <Sparkle className="h-4 w-4" /> Recreate in scene
        </button>
        {!recreate && <Dropdown icon={<User className="h-4 w-4" />} label="Character orientation" options={MATCH} value={match} onChange={setMatch} />}
        {!recreate && match === "image" && <Dropdown icon={<Ratio className="h-4 w-4" />} label="Format" options={FORMATS} value={aspect} onChange={setAspect} />}
        <span className="ml-auto text-xs text-muted" title="Estimated Modal GPU cost for this clip">≈ ${motionCost(seconds, quality)}</span>
        <button disabled={pending} title="Generate"
          className={"gold-bg flex h-11 w-11 items-center justify-center rounded-full text-black transition hover:brightness-110 disabled:opacity-40" + (ready ? "" : " opacity-60")}>
          {pending ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-black/30 border-t-black" /> : <Arrow />}
        </button>
      </div>
      <p className="mt-3 border-t border-border pt-3 text-xs text-muted">
        Your character copies the body, hand and face moves of the motion video. Uses the first {seconds} seconds of the motion video. A 5 second clip takes about 6 minutes.
      </p>
    </form>
  );
}

/** Opens the Final Cut style Studio editor on one of the user's projects. */
function StudioMenu({ projects }: { projects: StudioProject[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent | TouchEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
      document.removeEventListener("keydown", esc);
    };
  }, []);
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}
        title="Cut, trim and add effects, transitions and sound to your scenes, like Final Cut Pro"
        className={"chip" + (open ? " chip-on" : "")}>
        <Film className="h-4 w-4" /> Studio editor
        <ChevronDown className={"h-3.5 w-3.5 opacity-70 transition " + (open ? "rotate-180" : "")} />
      </button>
      {open && (
        <div role="menu" className="absolute left-0 top-full z-40 mt-2 max-h-[60vh] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border border-gold/30 bg-panel p-1.5 shadow-2xl shadow-black/60">
          <p className="eyebrow px-3 pb-1 pt-1.5">Edit a project in the Studio</p>
          {projects.length ? projects.map((p) => (
            <Link key={p.id} href={`/projects/${p.id}/edit`} role="menuitem"
              className="flex items-center gap-3 rounded-xl px-2 py-1.5 text-sm text-foreground transition hover:bg-card">
              {p.thumb
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={p.thumb} alt="" loading="lazy" className="h-10 w-8 shrink-0 rounded-md object-cover" />
                : <span className="flex h-10 w-8 shrink-0 items-center justify-center rounded-md bg-card text-muted"><Film className="h-4 w-4" /></span>}
              <span className="min-w-0 flex-1 truncate">{p.title || "Untitled ad"}</span>
            </Link>
          )) : <p className="px-3 py-2 text-sm text-muted">Make your first ad, then open it here to edit it.</p>}
        </div>
      )}
    </div>
  );
}

const STARTERS = [
  { label: "Product hero", text: "Slow cinematic push-in on the product on a dark marble pedestal, soft golden rim light, floating dust particles, luxury commercial look." },
  { label: "UGC review", text: "A friendly creator holds the product up to the camera in a bright, cozy apartment, smiles and nods, handheld phone-style shot, natural window light." },
  { label: "Lifestyle", text: "A confident person wearing the product walks down a busy downtown street at golden hour, slow tracking shot, shallow depth of field, warm film look." },
  { label: "Holiday promo", text: "The product in a festive living room with a glowing Christmas tree, gentle snowfall outside the window, slow orbit shot, warm cozy lighting." },
];

function Picker({
  icon, label, items, value, onChange, kind, userId,
}: {
  icon: React.ReactNode; label: string; items: Item[]; value: string | null;
  onChange: (id: string | null) => void; kind: "product" | "avatar"; userId: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const chosen = items.find((i) => i.id === value);

  // Upload tile and drag-and-drop share this: every image is added, the last one is picked.
  async function addFiles(files: File[]) {
    const images = files.filter((f) => f.type.startsWith("image/") || /\.(heic|heif|jpe?g|png|webp)$/i.test(f.name));
    if (!images.length) return alert("Drop a photo (JPG, PNG, WebP or HEIC).");
    setBusy(true);
    try {
      let id: string | null = null;
      for (const f of images) id = await uploadToLibrary(f, userId, kind);
      if (id) onChange(id);
      router.refresh();
    } catch (x) { alert((x as Error).message); }
    setBusy(false);
  }

  useEffect(() => {
    const close = (e: MouseEvent | TouchEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
    };
  }, []);

  return (
    <div ref={ref} className="relative">
      {/* Phones: dim the page behind the sheet; tapping it closes the picker. */}
      {open && <div className="fixed inset-0 z-40 bg-black/60 sm:hidden" onClick={() => setOpen(false)} />}
      <button type="button" onClick={() => setOpen(!open)} className={"chip" + (chosen ? " chip-on" : "")}>
        {chosen?.thumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={chosen.thumb} alt="" className="h-4 w-4 rounded-full object-cover" />
        ) : icon}
        {chosen ? (chosen.file_name ?? label).replace(/\.[a-z0-9]+$/i, "").slice(0, 18) : label}
      </button>
      {open && (
        <div
          onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
          onDrop={(e) => { e.preventDefault(); setDragging(false); if (!busy) addFiles(Array.from(e.dataTransfer.files)); }}
          className={"fixed inset-x-3 bottom-3 z-50 rounded-2xl border bg-panel p-3 shadow-2xl shadow-black/60 sm:absolute sm:inset-x-auto sm:bottom-auto sm:left-0 sm:top-full sm:mt-2 sm:w-[22rem] " + (dragging ? "border-gold ring-2 ring-gold/60" : "border-gold/30")}>
          {dragging && (
            <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 rounded-2xl bg-black/75 text-sm font-semibold text-gold">
              <Plus className="h-6 w-6" /> Drop photos to add them
            </div>
          )}
          <div className="mb-2 flex items-center justify-between">
            <p className="eyebrow">Choose {label.toLowerCase()}</p>
            {value && <button type="button" className="text-xs text-muted hover:text-foreground" onClick={() => { onChange(null); setOpen(false); }}>Clear</button>}
          </div>
          {kind === "product" && (
            <div className="mb-3">
              <ProductLink compact onAdded={(id) => { onChange(id); setOpen(false); }} />
            </div>
          )}
          <div className="grid max-h-[55vh] grid-cols-3 gap-2 overflow-y-auto overscroll-contain sm:max-h-64">
            <label className="relative flex h-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border pb-[100%] text-xs text-muted hover:border-gold/60 hover:text-foreground">
              <span className="absolute inset-0 flex flex-col items-center justify-center gap-1">
              <Plus className="h-4 w-4" />{busy ? "Uploading…" : "Upload"}
              {!busy && <span className="hidden text-[10px] text-muted sm:block">or drag photos here</span>}
              </span>
              <input type="file" accept="image/*" multiple className="hidden" disabled={busy} onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                if (files.length) addFiles(files);
              }} />
            </label>
            {items.map((i) => (
              <button type="button" key={i.id} onClick={() => { onChange(i.id); setOpen(false); }}
                className={"relative h-0 overflow-hidden rounded-xl border pb-[100%] " + (i.id === value ? "border-gold" : "border-border hover:border-gold/60")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {i.thumb && <img src={i.thumb} alt={i.file_name ?? ""} loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />}
                {i.id === value && <span className="gold-bg absolute right-1 top-1 rounded-full p-0.5 text-black"><Check className="h-3 w-3" /></span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** A chip that opens a small menu of choices (used for Format and Scenes). */
function Dropdown<T extends string | number>({ icon, label, options, value, onChange }: {
  icon: React.ReactNode; label: string; options: { value: T; label: string; hint?: string; shape?: React.ReactNode; preview?: string }[]; value: T; onChange: (v: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  const stop = () => { audio.current?.pause(); setPlaying(null); };
  const listen = (src: string) => {
    if (playing === src) return stop();
    audio.current?.pause();
    const a = new Audio(src);
    audio.current = a;
    a.onended = a.onerror = () => setPlaying((p) => (p === src ? null : p));
    setPlaying(src);
    a.play().catch(() => setPlaying(null));
  };
  useEffect(() => { if (!open) stop(); }, [open]);
  const current = options.find((o) => o.value === value);

  useEffect(() => {
    const close = (e: MouseEvent | TouchEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
      document.removeEventListener("keydown", esc);
    };
  }, []);

  return (
    <div ref={ref} className="relative">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={label} onClick={() => setOpen(!open)} className={"chip" + (open ? " chip-on" : "")}>
        {icon}{current?.label}
        <ChevronDown className={"h-3.5 w-3.5 opacity-70 transition " + (open ? "rotate-180" : "")} />
      </button>
      {open && (
        <div role="listbox" className="absolute left-0 top-full z-40 mt-2 max-h-[60vh] w-60 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border border-gold/30 bg-panel p-1.5 shadow-2xl shadow-black/60">
          <p className="eyebrow px-3 pb-1 pt-1.5">{label}</p>
          {options.map((o) => (
            <div key={String(o.value)} className={"flex items-center rounded-xl transition hover:bg-card " + (o.value === value ? "bg-gold/10 text-gold" : "text-foreground")}>
              {o.preview && (
                <button type="button" onClick={() => listen(o.preview!)} aria-label={(playing === o.preview ? "Stop " : "Hear ") + o.label}
                  title={playing === o.preview ? "Stop" : "Hear this voice"}
                  className={"ml-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition " + (playing === o.preview ? "gold-bg border-transparent text-black" : "border-gold/40 text-gold hover:bg-gold/10")}>
                  {playing === o.preview ? <span className="h-2.5 w-2.5 rounded-[2px] bg-black" /> : <Play className="ml-0.5 h-3.5 w-3.5" />}
                </button>
              )}
              <button type="button" role="option" aria-selected={o.value === value}
                onClick={() => { onChange(o.value); setOpen(false); }}
                className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left text-sm">
                {o.shape && <span className="flex h-7 w-7 shrink-0 items-center justify-center">{o.shape}</span>}
                <span className="min-w-0 flex-1 leading-tight">
                  {o.label}
                  {o.hint && <span className="mt-0.5 block truncate text-xs text-muted">{o.hint}</span>}
                </span>
                {o.value === value && <Check className="h-4 w-4" />}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const Shape = ({ w, h }: { w: number; h: number }) => <span className="block rounded-[3px] border-[1.5px] border-current" style={{ width: w, height: h }} />;
const FORMATS: { value: "9:16" | "16:9" | "1:1"; label: string; hint: string; shape: React.ReactNode }[] = [
  { value: "9:16", label: "Vertical 9:16", hint: "TikTok, Reels, Shorts", shape: <Shape w={13} h={22} /> },
  { value: "16:9", label: "Wide 16:9", hint: "YouTube, website", shape: <Shape w={24} h={14} /> },
  { value: "1:1", label: "Square 1:1", hint: "Instagram & Facebook feed", shape: <Shape w={18} h={18} /> },
];
const SAMPLES = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/voice-samples`;
const VOICE_OPTS: { value: string; label: string; hint: string; preview?: string }[] = [
  { value: "", label: "Silent", hint: "No voice, just video" },
  { value: "af_heart", label: "Woman · warm", hint: "American, friendly", preview: `${SAMPLES}/af_heart.mp3` },
  { value: "af_bella", label: "Woman · bright", hint: "American, upbeat", preview: `${SAMPLES}/af_bella.mp3` },
  { value: "am_michael", label: "Man · natural", hint: "American, relaxed", preview: `${SAMPLES}/am_michael.mp3` },
  { value: "am_fenrir", label: "Man · deep", hint: "American, bold", preview: `${SAMPLES}/am_fenrir.mp3` },
  { value: "bf_emma", label: "Woman · British", hint: "British, polished", preview: `${SAMPLES}/bf_emma.mp3` },
  { value: "bm_george", label: "Man · British", hint: "British, classic", preview: `${SAMPLES}/bm_george.mp3` },
];
const QUALITY = [
  { value: "720p", label: "720p", hint: "The TikTok UGC look, smallest file" },
  { value: "1080p", label: "1080p", hint: "Full HD" },
  { value: "2k", label: "2K", hint: "Sharper, upscaled to 1440p" },
  { value: "4k", label: "4K", hint: "Biggest file, upscaled to 2160p" },
];
const THINKING = [
  { value: "standard", label: "Standard thinking", hint: "The AI double-checks the script (best results)" },
  { value: "minimal", label: "Minimal thinking", hint: "One quick pass, faster and a little cheaper" },
];
const SCENES = [1, 2, 3, 4, 5].map((n) => ({ value: n, label: `${n} scene${n > 1 ? "s" : ""}`, hint: `About ${n * 5} seconds` }));

/** Ready-made ad ideas, matched to what's picked (avatar + product, product only, avatar only, nothing). */
type Idea = { label: string; text: string };
const AUTO: Record<"both" | "product" | "avatar" | "none", Idea[]> = {
  both: [
    { label: "Holds it up and loves it", text: "The person holds the product up to the camera with a big genuine smile and talks about why they love it, turning it so we see every detail, then tells viewers to tap the link and grab one. Bright cozy home, soft window light, handheld phone-style UGC shot." },
    { label: "TikTok Shop Christmas pick", text: "UGC TikTok Shop style: the person holds the product in a cozy decorated home with a glowing Christmas tree, smiles at the camera and says: \"Okay, I'm obsessed with these. They make every gift look so cute, and they're perfect for the holidays. Tap the link and grab yours before they sell out!\" Warm Christmas lighting, natural hand movements, slow handheld push-in." },
    { label: "Unboxing reaction", text: "Unboxing review: the person lifts the product out, reacts with excitement and describes their favorite detail, then holds it next to their face and says to grab one before they sell out. Clean bright room, handheld selfie-style shot." },
    { label: "Wearing it outside", text: "The person is wearing the product, walks toward the camera and explains what makes it so good, then points to it and tells viewers to get theirs today. Golden-hour city street, slow tracking shot, warm cinematic film look." },
    { label: "Perfect gift", text: "The person shows the product in a festive living room with a glowing Christmas tree, talks about why it makes the perfect gift, then tells viewers to tap the link and order now. Slow gentle push-in, warm cozy holiday lighting." },
    { label: "Solves my problem", text: "The person stands in a bright modern kitchen, picks up the product, explains the one problem it solves for them, then gives a thumbs up and tells viewers to shop it now. Steady medium shot slowly pushing in, soft morning light." },
    { label: "Honest review", text: "The person sits on a couch, holds the product and gives an honest friend-to-friend review: what surprised them, what they use it for, and why it's worth it, then says to tap the link below. Cozy evening lamp light, handheld vertical shot." },
  ],
  product: [
    { label: "Luxury pedestal", text: "Slow cinematic push-in on the product on a dark marble pedestal, soft golden rim light, floating dust particles in the air, luxury commercial look, rich deep shadows." },
    { label: "Clean studio spin", text: "The product slowly rotates on a clean white surface while soft light sweeps across it, highlighting textures and details, minimal premium studio commercial style." },
    { label: "Christmas scene", text: "The product sits in a festive scene with a glowing Christmas tree, gift boxes and gentle snowfall outside the window, slow orbit shot, warm cozy holiday lighting." },
    { label: "Sunset reveal", text: "Dynamic product reveal: the camera glides past soft-focus foreground objects to reveal the product in sharp focus, warm sunset light streaming through a window, cinematic commercial look." },
  ],
  avatar: [
    { label: "Sharing a favorite find", text: "The person looks into the camera with a warm confident smile, nods and starts talking enthusiastically like they're sharing a favorite find. Bright home, soft window light, handheld UGC phone shot." },
    { label: "Walks in and waves", text: "The person walks through a bright sunny room toward the camera, waves hello and smiles, natural friendly energy, slow tracking shot, warm natural light." },
    { label: "Big news", text: "The person laughs, turns to the camera and gestures excitedly as if revealing big news, cozy living room, warm lighting, handheld vertical selfie-style shot." },
  ],
  none: [
    { label: "Creator with product", text: "A confident young creator in a bright apartment smiles at the camera and holds up a sleek new product, handheld phone-style UGC shot, soft natural window light." },
    { label: "Luxury product", text: "Slow cinematic push-in on a luxury product on a dark marble pedestal, golden rim light, floating dust particles, premium commercial look." },
  ],
};

/** "Write it for me" button with an arrow that opens a list of every ready-made idea. */
function IdeaMenu({ ideas, label, onNext, onPick }: { ideas: Idea[]; label: string; onNext: () => void; onPick: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent | TouchEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
      document.removeEventListener("keydown", esc);
    };
  }, []);
  const groups: { title: string; items: Idea[] }[] = [
    { title: "Ideas for your pick", items: ideas },
    { title: "More styles", items: STARTERS },
  ];
  return (
    <div ref={ref} className="relative">
      <div className="inline-flex items-stretch overflow-hidden rounded-full border border-gold/70 bg-gold/10 text-xs font-medium text-gold-light">
        <button type="button" onClick={onNext} className="inline-flex items-center gap-1.5 py-1.5 pl-3 pr-2.5 transition hover:bg-gold/15">
          <Sparkle className="h-4 w-4" /> {label}
        </button>
        <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-label="See all ideas" onClick={() => setOpen(!open)}
          className={"flex items-center border-l border-gold/40 px-2 transition hover:bg-gold/15 " + (open ? "bg-gold/15" : "")}>
          <ChevronDown className={"h-4 w-4 transition " + (open ? "rotate-180" : "")} />
        </button>
      </div>
      {open && (
        <div role="listbox" className="absolute left-0 top-full z-40 mt-2 max-h-[60vh] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border border-gold/30 bg-panel p-1.5 shadow-2xl shadow-black/60">
          {groups.map((g) => (
            <div key={g.title}>
              <p className="eyebrow px-3 pb-1 pt-2">{g.title}</p>
              {g.items.map((it) => (
                <button type="button" role="option" aria-selected={false} key={g.title + it.label}
                  onClick={() => { onPick(it.text); setOpen(false); }}
                  className="block w-full rounded-xl px-3 py-2 text-left transition hover:bg-card">
                  <span className="block text-sm font-medium text-foreground">{it.label}</span>
                  <span className="line-clamp-2 block text-xs text-muted">{it.text}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** "UGC scripts" chip: ready-made ads with exact spoken lines (and an optional on-screen caption). */
function ScriptMenu({ onPick }: { onPick: (s: UgcScript) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent | TouchEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
      document.removeEventListener("keydown", esc);
    };
  }, []);
  const [hooksOpen, setHooksOpen] = useState(false);
  const item = (it: UgcScript) => (
    <button type="button" role="option" aria-selected={false} key={it.label}
      onClick={() => { onPick(it); setOpen(false); }}
      className="block w-full rounded-xl px-3 py-2 text-left transition hover:bg-card">
      <span className="block text-sm font-medium text-foreground">{it.label} <span className="text-xs font-normal text-gold-light">· {it.hint}</span></span>
      <span className="line-clamp-2 block text-xs text-muted">{(it.text.match(/"[^"]+"/g) ?? []).join("  ")}</span>
    </button>
  );
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)} className={"chip" + (open ? " chip-on" : "")}>
        <Mic className="h-4 w-4" /> UGC scripts <ChevronDown className={"h-4 w-4 transition " + (open ? "rotate-180" : "")} />
      </button>
      {open && (
        <div role="listbox" className="absolute left-0 top-full z-40 mt-2 max-h-[60vh] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border border-gold/30 bg-panel p-1.5 shadow-2xl shadow-black/60">
          <p className="eyebrow px-3 pb-1 pt-2">Ready-made UGC scripts</p>
          {UGC_SCRIPTS.filter((it) => !it.group).map(item)}
          <button type="button" aria-expanded={hooksOpen} onClick={() => setHooksOpen(!hooksOpen)}
            className="mt-1 flex w-full items-center justify-between rounded-xl border border-gold/30 px-3 py-2 text-left text-sm font-medium text-gold-light transition hover:bg-card">
            {HOOKS_GROUP} <span className="text-xs font-normal">{UGC_SCRIPTS.filter((it) => it.group).length} lines <ChevronDown className={"inline h-4 w-4 transition " + (hooksOpen ? "rotate-180" : "")} /></span>
          </button>
          {hooksOpen && UGC_SCRIPTS.filter((it) => it.group).map((it, i, arr) => (
            <div key={it.label}>
              {(i === 0 || arr[i - 1].group !== it.group) && <p className="eyebrow px-3 pb-1 pt-3">{it.group}</p>}
              {item(it)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Composer({ products, avatars, userId, projects = [], motions = [] }: { products: Item[]; avatars: Item[]; userId: string; projects?: StudioProject[]; motions?: Item[] }) {
  const [mode, setMode] = useState<Mode>("ad");
  const [idea, setIdea] = useState("");
  const [product, setProduct] = useState<string | null>(null);
  const [avatar, setAvatar] = useState<string | null>(null);
  const [aspect, setAspect] = useState<"9:16" | "16:9" | "1:1">("9:16");
  const [scenes, setScenes] = useState(1);
  const [modelShot, setModelShot] = useState(true);
  const [voice, setVoice] = useState("af_heart");
  const [cta, setCta] = useState(DEFAULT_CTA);
  const [caption, setCaption] = useState<{ title: string; sub: string } | null>(null);
  const [narrator, setNarrator] = useState(false);
  const [style, setStyle] = useState("");
  // Off once the Enhance prompt button has rewritten the idea: the worker then follows the text as written.
  const [enhance, setEnhance] = useState(true);
  const [enhancing, setEnhancing] = useState(false);
  const [beforeEnhance, setBeforeEnhance] = useState<string | null>(null);
  const runEnhance = async () => {
    if (enhancing) return;
    // Empty box: start from a ready-made idea for these settings instead of stopping with a pop-up.
    const start = idea.trim() || ideas[autoN % ideas.length].text;
    if (!idea.trim()) { setIdea(start); setAutoN(autoN + 1); }
    setEnhancing(true);
    try {
      const out = await enhancePrompt(start, scenes, !!voice, style);
      if (out.text) {
        setBeforeEnhance(idea.trim() ? idea : start);
        setIdea(out.text);
        setEnhance(false);
      } else window.alert(out.error ?? "Couldn't enhance it. Try again.");
    } finally {
      setEnhancing(false);
    }
  };
  const undoEnhance = () => {
    if (beforeEnhance === null) return;
    setIdea(beforeEnhance);
    setBeforeEnhance(null);
    setEnhance(true);
  };
  const [quality, setQuality] = useState("720p");
  const [thinking, setThinking] = useState("standard");
  // Seconds per silent scene, set only by presets that need a longer single shot (e.g. 8 s).
  const [seconds, setSeconds] = useState<number | null>(null);
  const pickScript = (s: UgcScript) => {
    setIdea(s.text);
    setBeforeEnhance(null);
    setEnhance(s.enhance ?? true);
    setScenes(s.scenes);
    setSeconds(s.seconds ?? null);
    setCaption(s.caption ?? null);
    setNarrator(!!s.narrator);
    setStyle(s.style ?? "");
    if (s.aspect) setAspect(s.aspect);
    if (s.silent) setVoice("");
    else if (!voice) setVoice("af_heart");
  };
  const editCaption = () => {
    const title = window.prompt("Words on screen (big line at the top, like a hook). Leave empty for no caption.", caption?.title ?? "Comment LINK");
    if (title === null) return;
    if (!title.trim()) return setCaption(null);
    const sub = window.prompt("Small yellow line lower down, like a call to action (optional)", caption?.sub ?? "and I will DM you the link");
    setCaption({ title: title.trim(), sub: (sub ?? "").trim() });
  };
  const [pending, setPending] = useState(false);
  const [autoN, setAutoN] = useState(0);
  const ideas = AUTO[product && avatar ? "both" : product ? "product" : avatar ? "avatar" : "none"];
  const writeForMe = () => {
    setIdea(ideas[autoN % ideas.length].text);
    setAutoN(autoN + 1);
  };

  if (mode === "motion") return <MotionComposer avatars={avatars} motions={motions} userId={userId} onMode={setMode} />;
  return (
    <form action={createAndGenerate} onSubmit={() => setPending(true)} className="gold-ring rounded-3xl border border-gold/30 bg-card p-4 sm:p-5">
      <input type="hidden" name="product_id" value={product ?? ""} />
      <input type="hidden" name="avatar_id" value={avatar ?? ""} />
      <input type="hidden" name="aspect_ratio" value={aspect} />
      <input type="hidden" name="scene_count" value={scenes} />
      <input type="hidden" name="model_shot" value={product && modelShot ? "on" : ""} />
      <input type="hidden" name="voice" value={voice} />
      <input type="hidden" name="cta" value={cta} />
      <input type="hidden" name="narrator" value={voice && narrator ? "on" : ""} />
      <input type="hidden" name="style" value={style} />
      <input type="hidden" name="enhance" value={enhance ? "on" : "off"} />
      <input type="hidden" name="resolution" value={quality} />
      <input type="hidden" name="thinking" value={thinking} />
      {seconds && <input type="hidden" name="seconds" value={seconds} />}
      <input type="hidden" name="caption_title" value={caption?.title ?? ""} />
      <input type="hidden" name="caption_sub" value={caption?.sub ?? ""} />
      <textarea
        name="idea"
        value={idea}
        onChange={(e) => { setIdea(e.target.value); if (!e.target.value.trim()) { setBeforeEnhance(null); setEnhance(true); setSeconds(null); } }}
        rows={3}
        maxLength={3000}
        placeholder={'Describe your ad, press "Write it for me", or leave it empty and the AI picks the idea.'}
        className="w-full resize-none bg-transparent text-base leading-relaxed text-foreground outline-none placeholder:text-muted/70"
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) (e.currentTarget.form as HTMLFormElement).requestSubmit(); }}
      />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Dropdown icon={<Sparkle className="h-4 w-4" />} label="Mode" options={MODES} value={mode} onChange={setMode} />
        <Picker icon={<Box className="h-4 w-4" />} label="Product" items={products} value={product} onChange={setProduct} kind="product" userId={userId} />
        <Picker icon={<User className="h-4 w-4" />} label="Avatar" items={avatars} value={avatar} onChange={setAvatar} kind="avatar" userId={userId} />
        <Dropdown icon={<Ratio className="h-4 w-4" />} label="Format" options={FORMATS} value={aspect} onChange={setAspect} />
        <Dropdown icon={<Layers className="h-4 w-4" />} label="Scenes" options={SCENES} value={scenes} onChange={setScenes} />
        <Dropdown icon={<Mic className="h-4 w-4" />} label="Voice" options={VOICE_OPTS} value={voice} onChange={setVoice} />
        {voice && <Dropdown icon={<Sparkle className="h-4 w-4" />} label="Call to action" options={CTA_OPTIONS} value={cta} onChange={setCta} />}
        {voice && (product || avatar) && (
          <button type="button" onClick={() => setNarrator(!narrator)} title="A voice-over reads the lines while the person just acts (no talking on camera)"
            className={"chip" + (narrator ? " chip-on" : "")}>
            <Mic className="h-4 w-4" /> Narrator
          </button>
        )}
        {style === "tv" && (
          <button type="button" onClick={() => setStyle("")} title="Polished TV commercial look with a host. Tap to turn off."
            className="chip chip-on">
            <Sparkle className="h-4 w-4" /> TV commercial ✕
          </button>
        )}
        <button type="button" onClick={runEnhance} disabled={enhancing}
          title="The AI rewrites your idea into a detailed, realistic prompt right here, so you can read and edit it first"
          className={"chip" + (enhancing ? " opacity-70" : beforeEnhance !== null ? " chip-on" : "")}>
          <Sparkle className={"h-4 w-4" + (enhancing ? " animate-spin" : "")} />
          {enhancing ? "Enhancing… (up to a minute)" : beforeEnhance !== null ? "Enhance again" : "Enhance prompt"}
        </button>
        {beforeEnhance !== null && !enhancing && (
          <button type="button" onClick={undoEnhance} title="Put back what you wrote" className="chip">Undo</button>
        )}
        <Dropdown icon={<Sparkle className="h-4 w-4" />} label="Quality" options={QUALITY} value={quality} onChange={setQuality} />
        <Dropdown icon={<Sparkle className="h-4 w-4" />} label="Thinking" options={THINKING} value={thinking} onChange={setThinking} />
        <button type="button" onClick={editCaption} title="Words that stay on screen for the whole video" className={"chip max-w-[14rem]" + (caption ? " chip-on" : "")}>
          <Plus className="h-4 w-4 shrink-0" /> <span className="truncate">{caption ? `Caption: ${caption.title}` : "Caption"}</span>
        </button>
        <StudioMenu projects={projects} />
        {product && !avatar && (
          <button type="button" onClick={() => setModelShot(!modelShot)} className={"chip" + (modelShot ? " chip-on" : "")}>
            <Sparkle className="h-4 w-4" /> On a model
          </button>
        )}
        <button disabled={pending} title="Generate (Ctrl+Enter)"
          className="gold-bg ml-auto flex h-11 w-11 items-center justify-center rounded-full text-black transition hover:brightness-110 disabled:opacity-40">
          {pending ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-black/30 border-t-black" /> : <Arrow />}
        </button>
      </div>
      <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
        <IdeaMenu ideas={ideas} label={idea && autoN ? "Another idea" : "Write it for me"} onNext={writeForMe} onPick={setIdea} />
        <ScriptMenu onPick={pickScript} />
        <span className="eyebrow mx-1 self-center">or try</span>
        {STARTERS.map((s) => (
          <button type="button" key={s.label} className="chip" onClick={() => setIdea(s.text)}>{s.label}</button>
        ))}
      </div>
    </form>
  );
}
