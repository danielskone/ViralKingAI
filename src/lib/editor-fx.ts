/**
 * The editor's effects, transitions and audio effects. The ids must match the worker's
 * EDIT_EFFECTS, EDIT_TRANSITIONS and EDIT_AUDIO in worker/modal_app.py, which render them on export.
 * `css` is only the live preview in the browser, so it is close to the export, not identical.
 */

export type Fx = { id: string; label: string; cat: string; css: string; vignette?: boolean };

export const EFFECTS: Fx[] = [
  { id: "", label: "None", cat: "Basics", css: "none" },
  { id: "vivid", label: "Vivid", cat: "Color", css: "saturate(1.4) contrast(1.1)" },
  { id: "warm", label: "Warm", cat: "Color", css: "sepia(0.25) saturate(1.2)" },
  { id: "cool", label: "Cool", cat: "Color", css: "hue-rotate(-12deg) saturate(1.05) brightness(1.02)" },
  { id: "teal", label: "Teal & Orange", cat: "Color", css: "saturate(1.25) hue-rotate(-8deg) contrast(1.05)" },
  { id: "bright", label: "Bright", cat: "Light", css: "brightness(1.15)" },
  { id: "glow", label: "Glow", cat: "Light", css: "brightness(1.12) saturate(1.1) contrast(0.95)" },
  { id: "artificial", label: "Artificial Light", cat: "Light", css: "sepia(0.35) brightness(1.06) saturate(1.1)" },
  { id: "vignette", label: "Vignette", cat: "Light", css: "none", vignette: true },
  { id: "fade", label: "Faded", cat: "Looks", css: "contrast(0.85) brightness(1.08) saturate(0.85)" },
  { id: "bw", label: "Black & White", cat: "Looks", css: "grayscale(1)" },
  { id: "noir", label: "Noir", cat: "Looks", css: "grayscale(1) contrast(1.45)", vignette: true },
  { id: "dream", label: "Dreamy", cat: "Looks", css: "brightness(1.1) saturate(1.15) blur(0.6px)" },
  { id: "sepia", label: "Sepia", cat: "Nostalgia", css: "sepia(1)" },
  { id: "tv50s", label: "50s TV", cat: "Nostalgia", css: "grayscale(1) contrast(1.25)", vignette: true },
  { id: "agedfilm", label: "Aged Film", cat: "Nostalgia", css: "sepia(0.8) contrast(1.1)", vignette: true },
  { id: "agedpaper", label: "Aged Paper", cat: "Nostalgia", css: "sepia(1) contrast(0.8) brightness(1.1)" },
  { id: "noise", label: "Add Noise", cat: "Stylize", css: "contrast(1.05)" },
  { id: "pixel", label: "Artifacts", cat: "Stylize", css: "contrast(1.1) saturate(1.1)" },
  { id: "alien", label: "Alien Lab", cat: "Stylize", css: "hue-rotate(90deg) saturate(1.5)" },
  { id: "comic", label: "Comic", cat: "Stylize", css: "contrast(1.5) saturate(1.6)" },
  { id: "invert", label: "Negative", cat: "Stylize", css: "invert(1)" },
  { id: "blur", label: "Blur", cat: "Blur", css: "blur(4px)" },
  { id: "softfocus", label: "Soft Focus", cat: "Blur", css: "blur(1.2px) brightness(1.04)" },
  { id: "sharpen", label: "Sharpen", cat: "Blur", css: "contrast(1.08)" },
];

/** ffmpeg xfade names. The browser preview shows a simple fade at the cut. */
export const TRANSITIONS: { id: string; label: string; cat: string }[] = [
  { id: "", label: "None (cut)", cat: "Basics" },
  { id: "fade", label: "Cross Dissolve", cat: "Dissolves" },
  { id: "dissolve", label: "Noise Dissolve", cat: "Dissolves" },
  { id: "fadeblack", label: "Dip to Black", cat: "Dissolves" },
  { id: "fadewhite", label: "Bloom", cat: "Lights" },
  { id: "hblur", label: "Gaussian Blur", cat: "Blurs" },
  { id: "pixelize", label: "Pixelate", cat: "Blurs" },
  { id: "wipeleft", label: "Wipe Left", cat: "Wipes" },
  { id: "wiperight", label: "Wipe Right", cat: "Wipes" },
  { id: "wipeup", label: "Wipe Up", cat: "Wipes" },
  { id: "diagtl", label: "Diagonal Wipe", cat: "Wipes" },
  { id: "circleopen", label: "Circle Wipe", cat: "Wipes" },
  { id: "radial", label: "Clock Wipe", cat: "Wipes" },
  { id: "slideleft", label: "Slide Left", cat: "Movements" },
  { id: "slideright", label: "Slide Right", cat: "Movements" },
  { id: "smoothleft", label: "Push", cat: "Movements" },
  { id: "squeezeh", label: "Squeeze", cat: "Movements" },
  { id: "zoomin", label: "Zoom In", cat: "Movements" },
];

export const AUDIO_FX: { id: string; label: string; cat: string }[] = [
  { id: "", label: "None", cat: "Basics" },
  { id: "echo", label: "Echo", cat: "Echo" },
  { id: "room", label: "Big Room", cat: "Spaces" },
  { id: "hall", label: "Hall", cat: "Spaces" },
  { id: "bass", label: "Bass Boost", cat: "EQ" },
  { id: "clear", label: "Clear Voice", cat: "Voice" },
  { id: "loud", label: "Even Levels", cat: "Levels" },
  { id: "deep", label: "Deep Voice", cat: "Voice" },
  { id: "chipmunk", label: "Chipmunk", cat: "Voice" },
  { id: "robot", label: "Robot", cat: "Voice" },
  { id: "radio", label: "Radio", cat: "Distortion" },
  { id: "phone", label: "Phone Call", cat: "Distortion" },
  { id: "tremolo", label: "Tremolo", cat: "Modulation" },
];

export const cats = (list: { cat: string }[]) => ["All", ...new Set(list.map((x) => x.cat))];
export const fxFor = (id: string) => EFFECTS.find((e) => e.id === id) ?? EFFECTS[0];
