import Link from "next/link";
import AppShell from "@/components/AppShell";
import { Box, Check, Crown, Film, Media, Mic, Sparkle, User } from "@/components/icons";

export const metadata = { title: "Tutorial · ViralKing AI" };

// Daniel, 2026-12-29: "cover everything from start to end how to use ViralKing AI", in simple numbered
// steps with a link to each page. Keep the button names here the same as the real ones in the app.
type Part = { id: string; icon: React.ReactNode; title: string; intro: string; steps: React.ReactNode[]; tip?: string; links?: { href: string; label: string }[] };

const PARTS: Part[] = [
  {
    id: "setup", icon: <Box className="h-5 w-5" />, title: "Add your product and avatar",
    intro: "Do this once. Everything you add is saved for every future video.",
    steps: [
      <>Open <b>Products</b> and tap <b>Add product</b>. Upload a clean photo of what you sell, or paste a product link (Amazon, TikTok Shop, Shopify) and the app grabs the photo.</>,
      <>Open <b>Avatars</b> and tap <b>New avatar</b>. Upload a photo of the person who stars in your videos: you, a spokesperson or a model.</>,
      <>Tap a name under a photo to rename it, so it&apos;s easy to find later.</>,
    ],
    tip: "Product: a plain background, and only one view of it (crop shop screenshots). Avatar: a clear, chest-up photo where the face is big.",
    links: [{ href: "/media?tab=products", label: "Open Products" }, { href: "/media?tab=avatars", label: "Open Avatars" }],
  },
  {
    id: "ad", icon: <Sparkle className="h-5 w-5" />, title: "Make an AI ad",
    intro: "The AI writes the script, films each scene, and adds the voice with moving lips.",
    steps: [
      <>Open <b>Create</b>. Make sure <b>Mode</b> says <b>AI ad</b>.</>,
      <>Tap <b>Product</b> and <b>Avatar</b> and pick one of each.</>,
      <>Write what should happen in the big box. Or tap <b>Write it for me</b>, one of the <b>or try</b> ideas, or <b>UGC scripts</b> for a ready-made script (see the next part).</>,
      <>Want exact words? Put them in quote marks, like: She says &quot;I love this! Tap the link below.&quot; Each sentence becomes one scene.</>,
      <>Optional: tap <b>Enhance prompt</b> and the AI rewrites your idea in more detail. You can read and edit it, or tap <b>Undo</b>.</>,
      <>Pick <b>Format</b> (Vertical 9:16 for TikTok, Reels and Shorts), <b>Scenes</b> (each is about 5 seconds), and <b>Voice</b> (tap play to hear it, or pick Silent).</>,
      <>With a voice, pick a <b>Call to action</b>. Tap <b>Narrator</b> if you want a voice-over while she just acts, without talking on camera.</>,
      <>Optional: <b>Caption</b> adds words that stay on screen. <b>Quality</b> sets 720p, 1080p, 2K or 4K. <b>Thinking</b>: Minimal is a little faster and cheaper.</>,
      <>Tap the round gold arrow. The app opens your project page. You can close the app while it works.</>,
    ],
    tip: "Fewer scenes is faster and cheaper. A 1-scene video takes about 5 to 10 minutes.",
    links: [{ href: "/dashboard", label: "Open Create" }],
  },
  {
    id: "scripts", icon: <Mic className="h-5 w-5" />, title: "Use a ready-made script",
    intro: "Scripts fill in the idea, scenes, voice and format for you.",
    steps: [
      <>On <b>Create</b>, tap <b>UGC scripts</b>, under the big box.</>,
      <>Pick one of the 30 <b>Stop-the-scroll hooks</b>. They are in 4 groups: Scroll stoppers, Confidence and compliments, Create buying urgency, and TikTok Shop conversion CTAs.</>,
      <>Change any words you like, then tap the gold arrow.</>,
      <>To move, hide, edit or add scripts, tap <b>Edit, move or add scripts</b> at the bottom of the menu. Use the ▲ ▼ arrows to move one, <b>Shown</b>/<b>Hidden</b> to hide it, tap it to change its words, <b>New script</b> to add your own, then tap <b>Save</b>.</>,
    ],
    links: [{ href: "/dashboard", label: "Open Create" }, { href: "/scripts", label: "Open My scripts" }],
  },
  {
    id: "clothing", icon: <Crown className="h-5 w-5" />, title: "Make a clothing video (with a photo check)",
    intro: "For clothes, you see and approve a photo of her wearing your outfit first, so you never pay for a video with the wrong outfit.",
    steps: [
      <>On <b>Create</b>, pick the outfit as the <b>Product</b> and the woman who will wear it as the <b>Avatar</b>.</>,
      <>Pick a script from <b>UGC scripts</b> (a Stop-the-scroll hook), then tap the gold arrow.</>,
      <>The project page shows <b>Making the outfit photo for you to check…</b>. This takes about 2 to 4 minutes and costs about 10¢. No video is made yet.</>,
      <>Look at the <b>Check the outfit photo</b> box. Is she wearing your exact outfit, with nothing in her hands and no second copy of it anywhere?</>,
      <>If yes, tap <b>Use this photo, make the video</b>. If not, tap <b>Try another photo</b> (about 10¢ more) and check the new one.</>,
    ],
    tip: "The video only starts after you approve the photo.",
    links: [{ href: "/dashboard", label: "Make a clothing video" }],
  },
  {
    id: "project", icon: <Film className="h-5 w-5" />, title: "Watch, save and remake",
    intro: "Every video gets its own project page. Your projects are listed in the menu on the left.",
    steps: [
      <>Open your project. While it works, the box shows each step, like <b>Writing your script…</b> and <b>Filming scene 1 of 2…</b>.</>,
      <>When every scene is done, they are joined into one video under <b>Your full video</b>. Tap <b>Save full video</b>.</>,
      <>Each scene is also under <b>Scenes</b> with its own <b>Save video</b> button.</>,
      <>To try again, change the words in <b>Generate again</b> on the right and tap <b>Generate</b>. The same product and avatar are kept.</>,
      <>To delete a video or the whole project, tap <b>Delete</b>. You&apos;ll be asked first.</>,
    ],
  },
  {
    id: "editor", icon: <Film className="h-5 w-5" />, title: "Edit your video",
    intro: "A timeline editor like Final Cut, right in the app.",
    steps: [
      <>On a project page, tap <b>Open editor</b> at the top.</>,
      <>Drag clips to move them, and drag their edges to trim. Press <b>S</b> (the Blade) to cut a clip where the playhead is.</>,
      <>Drag a look, effect or transition from the left onto a clip. Use <b>Text on this clip</b> in the Inspector to add words.</>,
      <>Drag the audio line up or down to change the volume, and use the fade handles for fade in and out.</>,
      <>Tap <b>Export video</b>. The finished video shows on your project page.</>,
    ],
  },
  {
    id: "studio", icon: <Sparkle className="h-5 w-5" />, title: "UGC Studio: one step at a time",
    intro: "Make a few photos, keep your favorite, bring it to life, then add the words that sell.",
    steps: [
      <>Open <b>UGC Studio</b> in the menu.</>,
      <>Pick <b>1. Your product</b> and <b>2. Your creator</b>. For clothing, answer <b>Is it clothing?</b> with <b>She wears it</b>. Otherwise pick <b>She holds it</b>.</>,
      <>Choose <b>3. Where is she?</b> and add anything else in the optional box. Then tap <b>Make photos</b>.</>,
      <>Under <b>Pick your favorite photo</b>, tap the best one.</>,
      <>Choose <b>How does she move?</b>, the <b>Length</b> and the <b>Quality</b>, then tap <b>Bring it to life</b>. The price shows on the button.</>,
      <>Add <b>Words on screen</b>: a <b>Hook</b> at the top and a <b>Call to action</b> at the bottom.</>,
      <>When <b>Your video is ready</b>, tap <b>Download video</b> and pick 720P, 1080P (best for TikTok) or 4K. Or tap <b>Fine-tune in the editor</b>.</>,
    ],
    links: [{ href: "/studio", label: "Open UGC Studio" }],
  },
  {
    id: "motion", icon: <User className="h-5 w-5" />, title: "Motion control: copy a video's moves",
    intro: "Your character does the same dance, walk or pose as a video you upload.",
    steps: [
      <>Open <b>Create</b> and set <b>Mode</b> to <b>Motion control</b>.</>,
      <>Tap <b>Motion video</b> and upload or pick a clip of someone dancing, talking or posing. Up to 10 seconds is used.</>,
      <>Tap <b>Character</b> and pick the photo of who should do the moves.</>,
      <>Pick <b>Length</b> (5 seconds is about $0.50, 10 seconds about $1) and <b>Quality</b> (Fast 480p is the cheapest).</>,
      <>Optional: describe the look, like &quot;bright bedroom, soft daylight&quot;. Then tap the gold arrow.</>,
    ],
    tip: "5 seconds takes about 6 minutes.",
    links: [{ href: "/dashboard", label: "Open Create" }],
  },
  {
    id: "media", icon: <Media className="h-5 w-5" />, title: "Find everything in All media",
    intro: "Every photo, video and finished ad in one place.",
    steps: [
      <><b>Uploads</b>: everything you&apos;ve uploaded. Tap <b>Upload media</b> to add more.</>,
      <><b>Generations</b>: every video the AI made, from every project.</>,
      <><b>Liked</b>: tap the heart on any video to keep it here.</>,
      <><b>Avatars</b> and <b>Products</b>: the same lists as in step 1.</>,
    ],
    links: [{ href: "/media?tab=generations", label: "Open Generations" }],
  },
  {
    id: "post", icon: <Check className="h-5 w-5" />, title: "Post it",
    intro: "Your saved video is ready for any app.",
    steps: [
      <>Save the video to your phone (<b>Save full video</b> or <b>Download video</b>).</>,
      <>Open TikTok, Instagram or YouTube and upload it as a new post.</>,
      <>For TikTok Shop, link your product in the post, so the &quot;tap the cart&quot; line matches.</>,
    ],
  },
];

export default function TutorialPage() {
  return (
    <AppShell>
      <div className="mx-auto max-w-3xl px-4 py-10 sm:py-14">
        <p className="eyebrow">Tutorial</p>
        <h1 className="font-display mt-2 text-3xl font-extrabold tracking-tight sm:text-5xl">
          How to use <span className="gold-text">ViralKing AI</span>
        </h1>
        <p className="mt-3 max-w-xl text-muted">Everything, from your first product photo to a posted video. Tap a part to jump to it.</p>

        <nav className="mt-6 flex flex-wrap gap-2">
          {PARTS.map((p, i) => (
            <a key={p.id} href={`#${p.id}`} className="chip">{i + 1}. {p.title}</a>
          ))}
        </nav>

        <ol className="mt-8 space-y-4">
          {PARTS.map((p, i) => (
            <li key={p.id} id={p.id} className={"scroll-mt-20 p-5 " + (p.id === "clothing" ? "gold-ring rounded-2xl border border-gold/40 bg-card" : "panel")}>
              <div className="flex items-center gap-3">
                <span className="gold-bg flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-display text-sm font-bold text-black">{i + 1}</span>
                <h2 className="flex items-center gap-2 font-display text-lg font-bold"><span className="text-gold">{p.icon}</span>{p.title}</h2>
              </div>
              <p className="mt-2 text-sm text-muted">{p.intro}</p>
              <ol className="mt-3 space-y-2">
                {p.steps.map((s, j) => (
                  <li key={j} className="flex gap-3 text-sm leading-relaxed text-foreground/85">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-gold/40 text-[11px] font-bold text-gold">{j + 1}</span>
                    <span className="min-w-0">{s}</span>
                  </li>
                ))}
              </ol>
              {p.tip && (
                <p className="mt-3 flex gap-2 rounded-xl border border-gold/20 bg-gold/5 px-3 py-2 text-xs leading-relaxed text-gold-light">
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />{p.tip}
                </p>
              )}
              {p.links && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {p.links.map((l) => <Link key={l.href + l.label} href={l.href} className="chip">{l.label} →</Link>)}
                </div>
              )}
            </li>
          ))}
        </ol>

        <section className="panel mt-4 p-5">
          <h2 className="font-display text-lg font-bold">Good to know</h2>
          <ul className="mt-2 space-y-2 text-sm text-foreground/85">
            <li>• Each scene is about 5 seconds. More scenes means a longer video, more time and more cost.</li>
            <li>• Keep each spoken sentence short, about 14 words or fewer, or it gets cut.</li>
            <li>• If her lips don&apos;t move in a scene, the face was too small. A closer avatar photo fixes it.</li>
            <li>• Never write &quot;no text&quot; in a prompt: naming text makes the AI draw messy letters. Use <b>Caption</b> for words on screen.</li>
          </ul>
        </section>

        <div className="mt-10 text-center">
          <Link href="/dashboard" className="btn">Make my first ad</Link>
        </div>
      </div>
    </AppShell>
  );
}
