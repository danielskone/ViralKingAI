import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/supabase/server";
import Mosaic from "@/components/Mosaic";
import { Wordmark } from "@/components/AppShell";
import { Box, Check, Film, Layers, Link as LinkIcon, Pencil, Play, Ratio, Sparkle, User } from "@/components/icons";

// Sales landing page. Everything below is plain data so copy, plans and FAQ can be edited in one place.

const STYLES = [
  "UGC product review", "TV commercial", "Unboxing", "Talking head", "Product demo", "Before / after",
  "Holiday promo", "Dance trend", "Mirror selfie", "Testimonial style", "Menu reveal", "Launch day",
];

const STEPS = [
  { n: "01", t: "Add your product", d: "Upload a photo or paste a product link. ViralKing pulls the name, photos and selling points for you." },
  { n: "02", t: "Pick a face and a style", d: "Choose an avatar (or yourself) and a look: UGC review, TV commercial, unboxing, dance and more." },
  { n: "03", t: "Get a ready-to-post video", d: "Script, voice, lip sync and scenes are made for you. Polish it in the editor and download in 1080p." },
];

const PIPELINE = [
  "Writes a hook-first script", "Records a natural voiceover", "Puts the product in your avatar's hand",
  "Lip-syncs every word", "Films each scene", "Adds captions and music", "Stitches it into one video", "Exports 1080p, vertical or wide",
];

const FEATURES = [
  { i: <User />, t: "Talking avatars", d: "A real-looking person holds your product and talks to camera, with lips matched to every word." },
  { i: <Box />, t: "Your product, in hand", d: "Save products once. The avatar holds and shows them naturally, never pulling them apart." },
  { i: <LinkIcon />, t: "Product from a link", d: "Paste a store link and the product photo, name and benefits fill themselves in." },
  { i: <Play />, t: "Motion control", d: "Copy a move from any reference clip: dances, struts, selfie poses, talk-to-camera and more." },
  { i: <Pencil />, t: "Pro editor built in", d: "A Final Cut–style timeline to trim, reorder, fade, add text and adjust audio." },
  { i: <Film />, t: "Ad styles that sell", d: "UGC reviews, TV-style commercials, unboxings and testimonials, each with its own pacing." },
  { i: <Ratio />, t: "Every format", d: "9:16 for Reels, TikTok and Shorts, 16:9 for YouTube, square for feeds." },
  { i: <Layers />, t: "Thumbnails and library", d: "Auto thumbnails, liked clips, avatars and products all kept in one media library." },
  { i: <Sparkle />, t: "Install it like an app", d: "Add ViralKing to your iPhone home screen or Mac dock and create on the go." },
];

const COMPARE = [
  {
    t: "Filming it yourself", sub: "Phone, ring light, hours of editing",
    good: ["Full control"], bad: ["Hours per video", "You have to be on camera", "Editing skills needed", "Hard to post every day"],
  },
  {
    t: "Hiring creators or an agency", sub: "Paid per video",
    good: ["Real people", "Professional look"], bad: ["Cost adds up every video", "Days of back-and-forth", "Revisions cost extra"],
  },
  {
    t: "ViralKing AI", sub: "Your own AI video studio", best: true,
    good: ["Minutes, not days", "No camera, no crew", "Same avatar in every ad", "Edit and re-make anytime", "1080p, ready to post"], bad: [],
  },
];

// TODO(Daniel): set real prices before taking payments. Shown as "Early access" until then.
const PLANS = [
  { name: "Starter", price: null as string | null, blurb: "For solo creators and small shops.", items: ["Talking avatar videos", "Product from a link", "Built-in editor", "1080p downloads"] },
  { name: "Pro", price: null as string | null, blurb: "For brands posting every day.", best: true, items: ["Everything in Starter", "Motion control", "TV commercial style", "More videos each month", "Priority rendering"] },
  { name: "Agency", price: null as string | null, blurb: "For marketers with many clients.", items: ["Everything in Pro", "Multiple brands and products", "Saved avatars per client", "Highest monthly volume"] },
];

const FAQ = [
  { q: "Do I need to be on camera?", a: "No. Pick one of the avatars, or create one of yourself once and reuse it in every video." },
  { q: "Do I need editing skills?", a: "No. ViralKing writes, voices, films and assembles the video. The editor is there if you want to fine-tune it." },
  { q: "How long does a video take?", a: "You set it up in a couple of minutes. The AI then renders it in the background, and you can leave the page while it works." },
  { q: "What can I make?", a: "Product reviews, TV-style commercials, unboxings, talking-head promos, dance and trend clips, testimonials and more." },
  { q: "Which platforms is it for?", a: "TikTok, Instagram Reels, YouTube Shorts, Facebook and YouTube. Download vertical, wide or square." },
  { q: "What quality are the videos?", a: "Videos export in 1080p, sharp enough for any social platform." },
  { q: "Will the avatar hold my real product?", a: "Yes. Upload a photo or paste a link, and the avatar holds and shows your actual product while talking." },
  { q: "Does it work on my phone?", a: "Yes. It runs in any browser and installs to your iPhone home screen or Mac like an app." },
  { q: "Is my content private?", a: "Yes. Your uploads, products and videos are private to your account." },
];

const Arrow = () => <span aria-hidden className="transition group-hover:translate-x-0.5">→</span>;

function Cta({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <Link href="/login" className={`btn group px-7 py-3.5 text-base ${className}`}>
      {children} <Arrow />
    </Link>
  );
}

function PhoneMock() {
  return (
    <div className="relative mx-auto w-[260px] sm:w-[290px]">
      <div className="absolute -inset-10 rounded-full bg-gold/20 blur-3xl" aria-hidden />
      <div className="gold-ring relative aspect-[9/19] overflow-hidden rounded-[2.6rem] border-[6px] border-[#1a1a1a] bg-black">
        <div className="tile-bg absolute inset-[-20%]" style={{ background: "radial-gradient(circle at 50% 38%, #f3d77b 0%, transparent 30%), radial-gradient(circle at 30% 80%, #a67c1a 0%, transparent 40%), linear-gradient(170deg, #2a2108, #050403)" }} />
        <div className="absolute left-1/2 top-2 h-5 w-24 -translate-x-1/2 rounded-full bg-black" />
        {/* Stylised presenter holding a product */}
        <div className="absolute inset-x-0 top-[22%] flex flex-col items-center" aria-hidden>
          <div className="h-20 w-20 rounded-full bg-gradient-to-b from-[#f5e2c0] to-[#c9a676] shadow-lg" />
          <div className="-mt-2 h-40 w-36 rounded-t-[3.5rem] bg-gradient-to-b from-[#1c1c1c] to-[#0a0a0a]" />
          <div className="gold-bg absolute top-[7.5rem] h-16 w-10 rotate-[-8deg] rounded-lg shadow-xl ring-2 ring-black/30" />
        </div>
        <div className="absolute inset-x-3 bottom-[8.5rem] text-center">
          <span className="rounded-md bg-black/70 px-2 py-1 text-sm font-bold leading-relaxed text-white [box-decoration-break:clone]">
            I can&apos;t believe this <span className="text-gold-light">actually works</span>
          </span>
        </div>
        <div className="absolute inset-x-3 bottom-4 space-y-1.5 text-[11px]">
          {["Script", "Voice + lip sync", "Captions"].map((s) => (
            <div key={s} className="flex items-center justify-between rounded-full bg-black/60 px-3 py-1.5 backdrop-blur">
              <span className="text-white/80">{s}</span>
              <Check className="h-3.5 w-3.5 text-gold" />
            </div>
          ))}
        </div>
      </div>
      <div className="panel absolute -left-10 top-16 hidden px-3 py-2 text-xs shadow-xl sm:block">
        <p className="text-muted">Format</p>
        <p className="font-semibold">9:16 · 1080p</p>
      </div>
      <div className="panel absolute -right-12 top-1/2 hidden px-3 py-2 text-xs shadow-xl sm:block">
        <p className="text-muted">Style</p>
        <p className="font-semibold text-gold-light">UGC review</p>
      </div>
    </div>
  );
}

function SectionHead({ eyebrow, title, sub }: { eyebrow: string; title: React.ReactNode; sub?: string }) {
  return (
    <div className="mx-auto max-w-3xl text-center">
      <p className="eyebrow text-gold-light">{eyebrow}</p>
      <h2 className="font-display mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">{title}</h2>
      {sub && <p className="mt-4 text-lg text-muted">{sub}</p>}
    </div>
  );
}

export default async function Home() {
  const user = await getSessionUser();
  if (user) redirect("/dashboard");

  return (
    <main className="pb-20 sm:pb-0">
      {/* Offer bar */}
      <div className="gold-bg relative z-40 px-4 py-2 text-center text-xs font-semibold text-black sm:text-sm">
        Early access is open. Join now and be first in line for founding-member pricing.
      </div>

      <header className="sticky top-0 z-30 border-b border-white/5 bg-black/70 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
          <Wordmark href="/" />
          <nav className="hidden items-center gap-7 text-sm text-white/70 md:flex">
            <a href="#how" className="hover:text-white">How it works</a>
            <a href="#features" className="hover:text-white">Features</a>
            <a href="#pricing" className="hover:text-white">Pricing</a>
            <a href="#faq" className="hover:text-white">FAQ</a>
          </nav>
          <div className="flex items-center gap-2">
            <Link href="/login" className="btn-ghost hidden sm:inline-flex">Log in</Link>
            <Link href="/login" className="btn">Start now</Link>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden px-4 pb-16 pt-14 sm:pt-20">
        <div className="absolute inset-0 bg-[radial-gradient(60%_50%_at_70%_30%,rgba(212,175,55,0.14),transparent)]" aria-hidden />
        <div className="relative mx-auto grid max-w-6xl items-center gap-14 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="text-center lg:text-left">
            <p className="chip mb-6 border-gold/40 text-gold-light">
              <Sparkle className="h-3.5 w-3.5" /> AI video ads, made by your own AI
            </p>
            <h1 className="font-display text-[2.6rem] font-extrabold leading-[0.95] tracking-tight sm:text-6xl lg:text-7xl">
              Scroll-stopping product videos, <span className="gold-text">without a camera</span>
            </h1>
            <p className="mx-auto mt-6 max-w-xl text-lg text-white/75 lg:mx-0">
              Add your product, pick a face and a style. ViralKing writes the script, voices it, puts your product in the avatar&apos;s hand and films a ready-to-post video.
            </p>
            <div className="mt-9 flex flex-col items-center gap-4 sm:flex-row lg:justify-start sm:justify-center">
              <Cta>Make my first video</Cta>
              <a href="#how" className="btn-ghost px-6 py-3.5 text-base">See how it works</a>
            </div>
            <ul className="mt-7 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-muted lg:justify-start">
              {["No editing skills needed", "No filming", "1080p, ready to post"].map((t) => (
                <li key={t} className="flex items-center gap-1.5"><Check className="h-4 w-4 text-gold" /> {t}</li>
              ))}
            </ul>
          </div>
          <PhoneMock />
        </div>
      </section>

      {/* Style ticker */}
      <section className="border-y border-white/5 bg-panel py-4" aria-label="Video styles">
        <div className="marquee">
          <div className="marquee-track">
            {[...STYLES, ...STYLES].map((s, i) => (
              <span key={i} className="flex shrink-0 items-center gap-2 px-6 text-sm text-white/70">
                <span className="h-1.5 w-1.5 rounded-full bg-gold" /> {s}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Showcase */}
      <section className="mx-auto max-w-7xl px-4 py-24">
        <SectionHead eyebrow="One studio, every style" title={<>Ads for every product, <span className="gold-text">every feed</span></>} sub="From a quick UGC review to a polished TV-style commercial, all made from a single product photo." />
        <div className="mt-12 h-[520px] sm:h-[620px]"><Mosaic /></div>
        <div className="mt-10 text-center"><Cta>Create my first ad</Cta></div>
      </section>

      {/* How it works */}
      <section id="how" className="scroll-mt-20 mx-auto max-w-6xl px-4 py-24">
        <SectionHead eyebrow="How it works" title={<>Set it up in <span className="gold-text">three steps</span></>} />
        <div className="mt-12 grid gap-4 md:grid-cols-3">
          {STEPS.map((s) => (
            <div key={s.n} className="panel p-7 transition hover:border-gold/50">
              <span className="font-display gold-text text-5xl font-extrabold">{s.n}</span>
              <h3 className="mt-5 text-xl font-semibold">{s.t}</h3>
              <p className="mt-2 text-muted">{s.d}</p>
            </div>
          ))}
        </div>
        <div className="mt-10 text-center"><Cta>Get my first video now</Cta></div>
      </section>

      {/* Pipeline */}
      <section className="px-4 py-24">
        <div className="mx-auto grid max-w-6xl items-center gap-12 rounded-3xl border border-border bg-[radial-gradient(70%_100%_at_0%_0%,rgba(212,175,55,0.12),transparent_60%)] p-8 sm:p-14 lg:grid-cols-2">
          <div>
            <p className="eyebrow text-gold-light">On autopilot</p>
            <h2 className="font-display mt-3 text-3xl font-extrabold tracking-tight sm:text-5xl">You bring the product. <span className="gold-text">We do the rest.</span></h2>
            <p className="mt-5 text-lg text-muted">Every step that normally takes a creator, an editor and a voice actor happens inside ViralKing, in the background, while you get on with your day.</p>
          </div>
          <ol className="space-y-3">
            {PIPELINE.map((p, i) => (
              <li key={p} className="flex items-center gap-4 rounded-2xl border border-border bg-black/40 px-5 py-3.5">
                <span className="gold-bg flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-black">{i + 1}</span>
                <span className="font-medium">{p}</span>
                <Check className="ml-auto h-5 w-5 text-gold" />
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="scroll-mt-20 mx-auto max-w-6xl px-4 py-24">
        <SectionHead eyebrow="Features" title={<>Everything you need to <span className="gold-text">go viral</span></>} sub="A full AI video studio: avatars, products, motion, editing and export in one place." />
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.t} className="panel p-6 transition hover:border-gold/50">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gold/10 text-gold">{f.i}</span>
              <h3 className="mt-4 text-lg font-semibold">{f.t}</h3>
              <p className="mt-1.5 text-muted">{f.d}</p>
            </div>
          ))}
        </div>
        <div className="mt-10 text-center"><Cta>Unlock every feature</Cta></div>
      </section>

      {/* Comparison */}
      <section className="mx-auto max-w-6xl px-4 py-24">
        <SectionHead eyebrow="Why ViralKing" title={<>The faster way to <span className="gold-text">make video ads</span></>} />
        <div className="mt-12 grid gap-4 lg:grid-cols-3">
          {COMPARE.map((c) => (
            <div key={c.t} className={`rounded-2xl border p-7 ${c.best ? "gold-ring border-gold/50 bg-[radial-gradient(90%_80%_at_50%_0%,rgba(212,175,55,0.16),transparent)]" : "border-border bg-card"}`}>
              {c.best && <span className="gold-bg mb-4 inline-block rounded-full px-3 py-1 text-xs font-bold text-black">Best choice</span>}
              <h3 className="text-xl font-bold">{c.t}</h3>
              <p className="mt-1 text-sm text-muted">{c.sub}</p>
              <ul className="mt-6 space-y-2.5">
                {c.good.map((g) => <li key={g} className="flex gap-2.5"><Check className="mt-0.5 h-5 w-5 shrink-0 text-gold" />{g}</li>)}
                {c.bad.map((b) => <li key={b} className="flex gap-2.5 text-muted"><span className="w-5 shrink-0 text-center text-danger">✕</span>{b}</li>)}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-10 text-center"><Cta>Make the switch</Cta></div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="scroll-mt-20 mx-auto max-w-6xl px-4 py-24">
        <SectionHead eyebrow="Pricing" title={<>Simple plans for <span className="gold-text">every business</span></>} sub="ViralKing is in early access. Join now to lock in founding-member pricing when plans open." />
        <div className="mt-12 grid gap-4 lg:grid-cols-3">
          {PLANS.map((p) => (
            <div key={p.name} className={`flex flex-col rounded-2xl border p-7 ${p.best ? "gold-ring border-gold/50 bg-card" : "border-border bg-card"}`}>
              <div className="flex items-center justify-between">
                <h3 className="text-xl font-bold">{p.name}</h3>
                {p.best && <span className="gold-bg rounded-full px-3 py-1 text-xs font-bold text-black">Most popular</span>}
              </div>
              <p className="mt-1 text-sm text-muted">{p.blurb}</p>
              <p className="font-display mt-6 text-4xl font-extrabold">{p.price ?? <span className="gold-text">Early access</span>}</p>
              <ul className="mt-6 flex-1 space-y-2.5">
                {p.items.map((i) => <li key={i} className="flex gap-2.5"><Check className="mt-0.5 h-5 w-5 shrink-0 text-gold" />{i}</li>)}
              </ul>
              <Link href="/login" className={`${p.best ? "btn" : "btn-ghost"} group mt-8 w-full py-3`}>Join early access <Arrow /></Link>
            </div>
          ))}
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="scroll-mt-20 mx-auto max-w-3xl px-4 py-24">
        <SectionHead eyebrow="FAQ" title="Questions, answered" />
        <div className="mt-10 space-y-3">
          {FAQ.map((f) => (
            <details key={f.q} className="faq panel group px-6 py-4 open:border-gold/40">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-semibold">
                {f.q}
                <span className="text-2xl text-gold transition group-open:rotate-45">+</span>
              </summary>
              <p className="mt-3 text-muted">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* Closing CTA */}
      <section className="px-4 pb-24">
        <div className="gold-ring mx-auto max-w-4xl rounded-3xl border border-gold/30 bg-[radial-gradient(80%_120%_at_50%_0%,rgba(212,175,55,0.2),transparent_60%)] px-6 py-16 text-center">
          <h2 className="font-display text-4xl font-extrabold tracking-tight sm:text-6xl">Your next viral ad is <span className="gold-text">one photo away</span></h2>
          <p className="mx-auto mt-5 max-w-xl text-lg text-muted">Join early access and make your first video today.</p>
          <Cta className="mt-9">Start creating now</Cta>
        </div>
      </section>

      <footer className="border-t border-border px-4 py-10">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-6 text-sm text-muted sm:flex-row">
          <Wordmark href="/" />
          <nav className="flex flex-wrap justify-center gap-6">
            <a href="#how" className="hover:text-white">How it works</a>
            <a href="#features" className="hover:text-white">Features</a>
            <a href="#pricing" className="hover:text-white">Pricing</a>
            <a href="#faq" className="hover:text-white">FAQ</a>
            <Link href="/login" className="hover:text-white">Log in</Link>
          </nav>
          <span>© {new Date().getFullYear()} ViralKing AI</span>
        </div>
      </footer>

      {/* Sticky phone CTA */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-gold/30 bg-black/85 p-3 backdrop-blur-xl sm:hidden">
        <Link href="/login" className="btn w-full py-3 text-base">Make my first video →</Link>
      </div>
    </main>
  );
}
