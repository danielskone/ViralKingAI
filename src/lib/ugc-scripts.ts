/**
 * Ready-made UGC ad scripts (also kept in Daniel's "UGC Scripts" doc). Each spoken line is in quotes,
 * so the worker uses it word for word, and is 8 words or fewer, so each scene is 5 seconds.
 * `caption` stays on screen for the whole video (a call to action like "Comment LINK").
 */
export type UgcScript = { id?: string; hidden?: boolean; label: string; hint: string; scenes: number; text: string; caption?: { title: string; sub: string }; silent?: boolean; narrator?: boolean; style?: "tv"; aspect?: "9:16" | "16:9" | "1:1"; enhance?: boolean; seconds?: number; group?: string };

const SHOT_END = "Bright cozy home, soft window light, handheld phone-style UGC shot.";
const two = (hook: string, cta: string) =>
  `Scene 1: the person holds the product up beside their face with an excited smile and says "${hook}" ` +
  `Scene 2: they show the product up close to the camera, then point down toward the link and say "${cta}" ${SHOT_END}`;

const SELFIE_END = "Bright bathroom vanity, soft natural window light, arm's-length selfie phone shot, real UGC creator look.";
const three = (hook: string, demo: string, cta: string) =>
  `Scene 1: the person holds the product up beside their face, wide-eyed and excited, and says "${hook}" ` +
  `Scene 2: they use the product close to the camera, showing how it works, and say "${demo}" ` +
  `Scene 3: they step back, smile, hold the product up and say "${cta}" ${SELFIE_END}`;

// Daniel's "Stop-the-scroll hooks" (2026-12-29): 30 one-scene outfit lines, spoken word for word. Emojis are left
// out of the spoken line (the voice can't say them). The shot wears the outfit, never holds it (see worker _no_holding).
const HOOK_SHOT = "Vertical phone video on a tripod. The woman from the avatar photo stands full body wearing the outfit in her bright bedroom, " +
  "soft natural window daylight. She flips her hair, smiles, does a small turn to show the outfit, then looks straight at the camera and says ";
const HOOK_END = " Hands empty, whole body in frame, real human skin with visible pores, no airbrushing, no plastic skin.";
export const HOOKS_GROUP = "Stop-the-scroll hooks";
// Daniel, 2026-12-29: "move the hooks to the top ... and delete the other scripts for now". They are hidden,
// not deleted: set this to true to show them again under the hooks.
export const SHOW_OTHER_SCRIPTS = false;
const hook = (n: number, group: string, line: string): UgcScript =>
  ({ label: `Hook ${n}`, hint: "1 scene · talking outfit try-on", scenes: 1, enhance: false, aspect: "9:16", group,
     text: `${HOOK_SHOT}"${line}"${HOOK_END}` });

export const UGC_SCRIPTS: UgcScript[] = [
  // Learned from Daniel's outfit try-on reference (2026-12-28): one model and set, a full-body hero, a close-up that tilts
  // down over the fabric, fast same-pose color swaps, then a layered styled look. Used word for word (Enhance off), silent.
  // 2026-12-28: model is Trinity (pick her avatar photo), with real human skin instead of a plastic look.
  { label: "TikTok winter clothing video", hint: "30 s · 6 scenes · silent outfit lookbook, pick Trinity as the avatar", scenes: 6, silent: true, aspect: "9:16", enhance: false,
    text: "A silent fashion try-on lookbook, vertical 3:4. Same model, same set and same outfit cut in every scene, only the color changes.\n" +
      "Scene 1: Trinity, the woman from the avatar photo, with her same face and long curly blonde hair, wearing gold hoop earrings, a gold necklace and stacked gold bangles, stands full body in the lavender outfit in front of a white paneled wall with a tall ornate gold baroque floor mirror on the left, grey wood floor, a small beige bench and a plant. She smiles warmly at the camera, sways her hips and slides one hand into her pocket while the camera slowly pushes in.\n" +
      "Scene 2: close-up on her smiling face with eyes softly closed, then the camera slowly tilts down over the hood, drawstrings, front pocket, drawstring waist and the straight wide pant leg, showing the soft fabric texture up close.\n" +
      "Scene 3: same spot, same outfit in emerald green, she walks a few steps, turns all the way around to show the back and her long hair swings, then faces the camera again.\n" +
      "Scene 4: same spot and pose, same outfit in black, hand in pocket, confident smile, camera still.\n" +
      "Scene 5: same spot and pose, same outfit in dusty pink, hand in pocket, relaxed smile, camera still.\n" +
      "Scene 6: the lavender outfit again with an oversized beige button cardigan layered on top, she pulls the cardigan open and closed and smiles at the camera.\n" +
      "She looks like a real human filmed on a phone, not CGI: natural skin texture with visible pores, fine peach fuzz, tiny natural imperfections and soft natural shine, no airbrushing, no smooth plastic or waxy skin, no doll face. " +
      "Bright soft even daylight, tripod shot with slow gentle push-ins, tack-sharp fabric detail, true-to-life colors, no text on screen." },
  // Daniel's olive hoodie try-on reference (2026-12-27 recording): hair flip, hands in pockets, look back,
  // hood up and a wink. 2026-12-28: one continuous 8-second scene (seconds: 8), silent, word for word.
  // It never mentions on-screen text on purpose: naming text makes the video model draw garbled words.
  { label: "8-second hoodie try-on", hint: "8 s · 1 scene · silent, no trimming", scenes: 1, seconds: 8, silent: true, aspect: "9:16", enhance: false,
    text: "One continuous 8-second silent outfit try-on shot, vertical. " +
      "The woman from the avatar photo stands full body, barefoot, in the matching hoodie and jogger set, in a bright bedroom with white walls and doors, a black slatted wall panel, a black dresser with candles and a cream rug. " +
      "She flips her hair and slides both hands into her pockets, turns to look back over her shoulder so the back of the hoodie and joggers show, then turns to face the camera again, pulls the hood up over her head with both hands, smiles and winks, and lets the hood fall back. " +
      "Phone on a tripod at chest height, static camera, soft natural window daylight, true-to-life fabric color and texture, tack-sharp outfit detail, real human skin with visible pores and natural imperfections, no airbrushing, no plastic skin." },
  // Learned from Daniel's "Viral Attraction" TV commercial (2026-12-02): a host welcomes you by brand name,
  // walks through how it works step by step ("First... Then... After..."), and ends "below today".
  { label: "TV commercial", hint: "30 s · 6 scenes · polished host, wide 16:9", scenes: 6, style: "tv", aspect: "16:9",
    text: "A polished brand TV commercial. Scene 1: the host stands in a bright open-plan glass office, smiles at the camera, welcomes the viewer by the brand name and says they'll show how it works, while glowing gold light trails start circling them. " +
      "Scene 2: floating glass screens and social icons burst out around the host as they explain the first step. " +
      "Scene 3: on a clean set washed in warm gold, the host presents the product or service beside them as they explain the next step. " +
      "Scene 4: the product shown in use on a modern desk or screen, the host gestures toward it and explains what the customer gets. " +
      "Scene 5: happy customers appear on glowing video-call screens around the host, who names the main benefit. " +
      "Scene 6: the host smiles and points to the camera with the product in view and gives the call to action ending with the words below today. " +
      "Same host and outfit in every scene, bright even commercial lighting, smooth slow dolly-in, tack-sharp face." },
  // Learned from Daniel's Medicube reference (2026-12-02 audio): an 8-second quick result, then the sale.
  { label: "Quick result + sale", hint: "10 s · 2 scenes · like the Medicube video", scenes: 2,
    text: "Scene 1: in her bright bedroom, the person flips her hair, holds the product up beside her face toward the camera and says \"I've used these for a month and wow, look!\" " +
      "Scene 2: she uses the product on her face close to the camera, then smiles and says \"They're having a huge sale, so I'll link it below.\" " +
      "Arm's-length selfie phone shot, soft window daylight, real UGC creator look, face and product tack sharp." },
  { label: "Narrator commercial", hint: "25 s · 5 scenes · voice-over, like a top Amazon video", scenes: 5, narrator: true,
    text: "Scene 1: in a bright modern living room, the person feels the everyday problem this product solves, a small relatable moment, and the narrator says \"Tired of dealing with this every single day?\" " +
      "Scene 2: they pick up the product and start using it, slow push-in toward their hands so the details show, narrator: \"Meet the easy fix you'll actually use.\" " +
      "Scene 3: they lean back on the sofa, close their eyes and relax, the product clearly in use, narrator: \"Just turn it on and finally relax.\" " +
      "Scene 4: they use it while doing something normal at home, like working on a laptop or reading, narrator: \"No more stress, and no more wasted time.\" " +
      "Scene 5: they smile, genuinely happy, the product in clear view, narrator: \"Get yours or gift it to someone today!\" " +
      "Same person, outfit and home in every scene, the person never talks, soft window daylight, tripod or very slow push-in, tack-sharp, realistic skin." },
  { label: "Lifestyle problem to relief", hint: "20 s · 4 scenes · silent, like a top Amazon video", scenes: 4, silent: true,
    text: "Scene 1: in a bright modern living room, the person feels the everyday problem this product solves, a small relatable moment (rubbing a sore neck, sighing, looking tired). " +
      "Scene 2: they pick up the product and start using it, slow push-in toward their hands so the buttons, texture and details show. " +
      "Scene 3: they lean back on the sofa, close their eyes and let out a slow relaxed breath, the product clearly in use. " +
      "Scene 4: they open their eyes and smile, genuinely happy, the product in clear view. " +
      "Same person, outfit and home in every scene, soft window daylight, tripod or very slow push-in, tack-sharp, realistic skin, natural colors." },
  { label: "Skincare routine", hint: "15 s · 3 scenes · hook, demo, payoff", scenes: 3,
    text: three("Okay, this is my new holy grail!", "Look how smooth my skin feels already!", "Tap the link below and grab yours!") },
  { label: "Pore pad review", hint: "15 s · 3 scenes · hook, demo, payoff", scenes: 3,
    text: three("My pores have never looked this small!", "Just one swipe every single night.", "Seriously, get these, the link is below!") },
  { label: "Honest first impression", hint: "15 s · 3 scenes · any product", scenes: 3,
    text: three("Okay, I was not expecting this!", "Look at this, it's honestly so good.", "Trust me, grab yours at the link!") },
  {
    label: "Comment to get the link", hint: "5 s · “Comment LINK” on screen", scenes: 1,
    caption: { title: "Comment LINK", sub: "and I will DM you the link" },
    text: "One 5-second shot: in a bright living room with a decorated Christmas tree behind them, the person holds the product at chest height, looks straight into the camera with an excited, wide-eyed smile and says \"Comment LINK and I'll DM you the link!\" Handheld phone-style UGC shot, soft daylight.",
  },
  { label: "Black Friday deal", hint: "10 s · 2 scenes", scenes: 2, text: two("Okay, this is seriously my best find ever!", "Black Friday deal, grab yours at the link!") },
  { label: "Sale is live", hint: "10 s · 2 scenes", scenes: 2, text: two("Okay, I'm obsessed with this, look at it!", "Black Friday sale is live, link below!") },
  { label: "Stocking stuffer", hint: "10 s · 2 scenes", scenes: 2, text: two("Best stocking stuffer of the season, honestly!", "Save big this Black Friday, link below!") },
  { label: "Bestseller", hint: "10 s · 2 scenes", scenes: 2, text: two("Okay, this is the number one bestseller!", "The Black Friday deal ends soon, tap below!") },
  { label: "Perfect gift", hint: "10 s · 2 scenes", scenes: 2, text: two("The perfect gift for literally everyone, look!", "Black Friday special, tap the link below!") },
  { label: "Can't believe the price", hint: "10 s · 2 scenes", scenes: 2, text: two("I can't believe how cheap this is!", "Black Friday price, tap the link right now!") },
  { label: "Christmas party", hint: "10 s · 2 scenes", scenes: 2, text: two("This is perfect for my Christmas party!", "Tap the link below and grab yours!") },
  // Scroll stoppers
  hook(1, "Scroll stoppers", "Girl, why are we not talking about how CUTE this outfit is?! Tap the cart!"),
  hook(2, "Scroll stoppers", "Okayyy, I found your next favorite outfit! Don't walk, RUN!"),
  hook(3, "Scroll stoppers", "If looking expensive without spending a fortune is your thing… GET THIS!"),
  hook(4, "Scroll stoppers", "Girl, this outfit deserves a spot in your closet. Trust me!"),
  hook(5, "Scroll stoppers", "POV: You finally found an outfit that makes you feel THAT GIRL."),
  hook(6, "Scroll stoppers", "Wait… because this outfit is actually EVERYTHING! Shop it below!"),
  hook(7, "Scroll stoppers", "Your closet called. It said you NEED this! Tap the cart!"),
  hook(8, "Scroll stoppers", "Not me falling in love with another outfit… but seriously, LOOK!"),
  // Confidence and compliments
  hook(9, "Confidence and compliments", "You know that outfit that makes you feel instantly prettier? THIS IS IT!"),
  hook(10, "Confidence and compliments", "Wear this and get ready for somebody to ask where you got it!"),
  hook(11, "Confidence and compliments", "Because feeling beautiful shouldn't have to cost a fortune!"),
  hook(12, "Confidence and compliments", "Girl, stop saving cute outfits to your wishlist and actually get one!"),
  hook(13, "Confidence and compliments", "This is your sign to dress up, feel good, and treat yourself!"),
  hook(14, "Confidence and compliments", "The confidence boost this outfit is about to give you? YES!"),
  hook(15, "Confidence and compliments", "Looking good is one thing… feeling GOOD in what you wear is everything!"),
  // Create buying urgency
  hook(16, "Create buying urgency", "If you've been thinking about getting this, girl, here's your sign!"),
  hook(17, "Create buying urgency", "Don't come back tomorrow wishing you had ordered it today!"),
  hook(18, "Create buying urgency", "Add this to your cart before you forget where you found it!"),
  hook(19, "Create buying urgency", "Girl, this one is too cute to scroll past!"),
  hook(20, "Create buying urgency", "Your next outfit is literally one click away. Go get it!"),
  hook(21, "Create buying urgency", "If your size is available, I'd grab it now!"),
  hook(22, "Create buying urgency", "Consider this your permission to buy yourself something cute!"),
  // TikTok Shop conversion CTAs
  hook(23, "TikTok Shop conversion CTAs", "Want this look? Tap the yellow basket and shop it now!"),
  hook(24, "TikTok Shop conversion CTAs", "Girl, the outfit details are right below! Go check it out!"),
  hook(25, "TikTok Shop conversion CTAs", "Click the little shopping cart because you NEED to see this!"),
  hook(26, "TikTok Shop conversion CTAs", "Stop scrolling and start shopping! Your new favorite outfit is waiting!"),
  hook(27, "TikTok Shop conversion CTAs", "Tap below, pick your favorite color, and thank me later!"),
  hook(28, "TikTok Shop conversion CTAs", "Save yourself the outfit stress. I've found the look for you!"),
  hook(29, "TikTok Shop conversion CTAs", "Add to cart, girl! Your wardrobe deserves this upgrade!"),
  hook(30, "TikTok Shop conversion CTAs", "Okay babe, enough admiring it. Let's get this outfit in your closet!"),
];

/** Keep the on-screen caption short and plain. */
export function captionFrom(title: FormDataEntryValue | null, sub: FormDataEntryValue | null) {
  const t = String(title ?? "").replace(/\s+/g, " ").trim().slice(0, 110);
  const s = String(sub ?? "").replace(/\s+/g, " ").trim().slice(0, 90);
  return t ? { caption_title: t, caption_sub: s || null } : { caption_title: null, caption_sub: null };
}


/** The starting list for "My scripts": the hooks first, then every other script (hidden while
 * SHOW_OTHER_SCRIPTS is off). Each gets a stable id so the person's changes can find it again. */
export function defaultScripts(): UgcScript[] {
  const hooks = UGC_SCRIPTS.filter((s) => s.group);
  const rest = UGC_SCRIPTS.filter((s) => !s.group).map((s) => ({ ...s, hidden: !SHOW_OTHER_SCRIPTS }));
  return [...hooks, ...rest].map((s) => ({ ...s, id: s.id ?? s.label }));
}

const ASPECTS = ["9:16", "16:9", "1:1"] as const;
/** A saved list from the database, cleaned so a bad value can never break the Create box. */
export function cleanScripts(raw: unknown): UgcScript[] | null {
  if (!Array.isArray(raw)) return null;
  const out: UgcScript[] = [];
  for (const r of raw.slice(0, 300)) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const text = typeof o.text === "string" ? o.text.slice(0, 3000) : "";
    const label = typeof o.label === "string" ? o.label.trim().slice(0, 60) : "";
    if (!text.trim() || !label) continue;
    const scenes = Math.min(Math.max(Math.round(Number(o.scenes) || 1), 1), 5);
    const s: UgcScript = {
      id: typeof o.id === "string" && o.id ? o.id.slice(0, 80) : label, label, text, scenes,
      hint: typeof o.hint === "string" ? o.hint.slice(0, 80) : "",
      hidden: o.hidden === true,
      group: typeof o.group === "string" && o.group.trim() ? o.group.trim().slice(0, 60) : undefined,
      silent: o.silent === true || undefined, narrator: o.narrator === true || undefined,
      style: o.style === "tv" ? "tv" : undefined,
      aspect: ASPECTS.includes(o.aspect as (typeof ASPECTS)[number]) ? (o.aspect as UgcScript["aspect"]) : undefined,
      enhance: typeof o.enhance === "boolean" ? o.enhance : undefined,
      seconds: o.seconds === 8 || o.seconds === 10 ? o.seconds : undefined,
    };
    const c = o.caption as { title?: unknown; sub?: unknown } | undefined;
    if (c && typeof c.title === "string" && c.title.trim()) s.caption = { title: c.title.slice(0, 60), sub: typeof c.sub === "string" ? c.sub.slice(0, 80) : "" };
    out.push(s);
  }
  return out;
}
