/** UGC Studio presets: where the photo is taken, how she moves, and the words on screen. */

export type Preset = { id: string; label: string; emoji: string; prompt: string };

const PHOTO_BASE =
  "Make it a candid, believable phone photo, like a real TikTok try-on, with natural fabric texture, realistic " +
  "proportions and soft natural light, not a glossy fashion campaign. ";
const WEAR = "She is WEARING the complete outfit from the product photo (her own clothes are fully replaced). ";
const HOLD = "She holds the product naturally, its front facing the camera. ";

export const SCENES: Preset[] = [
  { id: "fitting", label: "Fitting room", emoji: "🪞", prompt: "Full-body mirror selfie in a clean, upscale mall fitting room with a beige curtain, a wooden bench, clothes on hooks and soft fitting-room light. She holds her phone up beside her face and the whole outfit shows in the mirror." },
  { id: "bedroom", label: "Bedroom mirror", emoji: "🛏️", prompt: "Full-body mirror selfie in a bright, tidy bedroom with a tall floor mirror, a made bed and window daylight. She holds her phone up beside her face and the whole outfit shows." },
  { id: "gym", label: "Gym mirror", emoji: "🏋️", prompt: "Full-body mirror selfie in a busy modern gym with treadmills, racks and bright ceiling lights. She holds her phone up beside her face, one hand on her hip, the whole outfit showing." },
  { id: "living", label: "Living room", emoji: "🛋️", prompt: "Full-body shot from a phone on a tripod in a cozy, bright living room with a sofa and plants. She stands facing the camera with a relaxed smile, the whole outfit showing." },
  { id: "street", label: "Street style", emoji: "🏙️", prompt: "Full-body street-style photo on a sunny city sidewalk with shop windows behind her, taken by a friend on a phone. She walks toward the camera, the whole outfit showing." },
  { id: "car", label: "Car selfie", emoji: "🚗", prompt: "Selfie in the driver's seat of a parked car with daylight through the windows, framed from the waist up, holding the product up beside her face." },
  { id: "kitchen", label: "Kitchen", emoji: "☕", prompt: "Phone photo in a bright modern kitchen in the morning, standing by the counter with a coffee mug, framed from the knees up, the product clearly visible." },
];

export const MOVES: Preset[] = [
  { id: "turn", label: "Small turn", emoji: "🔄", prompt: "She does one slow, small turn to show the fit from the side, then faces the mirror again." },
  { id: "pose", label: "Hip pop & pose", emoji: "💁‍♀️", prompt: "She pops one hip, shifts her weight and strikes two relaxed poses, adjusting the outfit lightly." },
  { id: "walk", label: "Walk to camera", emoji: "🚶‍♀️", prompt: "She takes a few easy steps toward the camera, smiling, the outfit moving naturally as she walks." },
  { id: "hair", label: "Hair touch", emoji: "✨", prompt: "She runs a hand through her hair, smiles, then smooths the front of the outfit." },
  { id: "show", label: "Show it off", emoji: "🛍️", prompt: "She holds the product up toward the camera, turns it slightly to show it off, and smiles." },
];

export const MOTION_BASE =
  " Handheld phone-camera feel with a tiny natural shake. The outfit and product stay exactly as in the photo, with " +
  "realistic fabric movement. Her face stays the same person throughout. Candid and believable, no glossy ad styling.";

export const HOOKS = [
  "Girl, why are we not talking about how CUTE this outfit is?!",
  "Okayyy, I found your next favorite outfit! Don't walk, RUN!",
  "If looking expensive without spending a fortune is your thing… GET THIS!",
  "POV: You finally found an outfit that makes you feel THAT GIRL",
  "Your closet called. It said you NEED this!",
  "Wear this and get ready for somebody to ask where you got it!",
  "This is your sign to dress up, feel good, and treat yourself!",
  "If you've been thinking about getting this, girl, here's your sign!",
  "Girl, this one is too cute to scroll past!",
  "If this is your style, RUN to the cart",
];

export const CTAS = [
  "Tap the yellow basket and shop it now!",
  "Add this to your cart before you forget where you found it!",
  "Tap below, pick your favorite color, and thank me later!",
  "Click the little shopping cart, you NEED to see this!",
  "Add to cart, girl! Your wardrobe deserves this upgrade!",
  "If your size is available, I'd grab it now!",
];

export const LENGTHS = [5, 8, 10] as const;
/** Rough GPU cost, in dollars, shown next to the buttons. */
// About $0.03 a photo of GPU time, covered by the monthly Modal credit, so the button shows "Free".
export const PHOTO_COST = 0.03;
export const clipCost = (seconds: number) => (seconds <= 5 ? 0.15 : seconds <= 8 ? 0.22 : 0.3);

/** Meta's Muse Video 2: 8¢ per second of video, paid to Meta (dev.meta.ai pricing, 2026-12-30).
 *  The worker stops at MUSE_MONTHLY_LIMIT (a Modal secret, $10 unless changed); this copy is only for the label. */
export const MUSE_PRICE = 0.08;
export const MUSE_LIMIT = 10;
export const museCost = (seconds: number) => Math.round(seconds * MUSE_PRICE * 100) / 100;
export const ENGINES = [
  { id: "viralking", label: "ViralKing", note: "Silent clip · from your free Modal credit" },
  { id: "muse", label: "Muse 2 by Meta", note: "She can talk · 8¢ a second, paid to Meta" },
] as const;
export type Engine = (typeof ENGINES)[number]["id"];

export const photoPrompt = (scene: Preset, extra: string, wear = true) =>
  PHOTO_BASE + (wear ? WEAR : HOLD) + scene.prompt + (extra.trim() ? " " + extra.trim() : "");
