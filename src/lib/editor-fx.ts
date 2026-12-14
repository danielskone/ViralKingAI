/**
 * The editor's browser: video effects, transitions and audio effects, named and grouped like
 * Final Cut Pro's Effects and Transitions browsers. Ids must match the worker's EDIT_EFFECTS,
 * EDIT_TRANSITIONS and EDIT_AUDIO in worker/modal_app.py, which render them on export.
 * `css` (and `overlay`) is the live browser preview: close to the export, not identical.
 */

export type Fx = { id: string; label: string; cat: string; css: string; overlay?: string };

const VIGNETTE = "radial-gradient(ellipse at center, transparent 45%, rgba(0,0,0,.75) 100%)";

export const EFFECTS: Fx[] = [
  // Blur
  { id: "blur", label: "Gaussian", cat: "Blur", css: "blur(4px)" },
  { id: "defocus", label: "Defocus", cat: "Blur", css: "blur(2px) brightness(1.03)" },
  { id: "directional", label: "Directional", cat: "Blur", css: "blur(2.5px)" },
  { id: "softfocus", label: "Soft Focus", cat: "Blur", css: "blur(1.2px) brightness(1.04)" },
  { id: "sharpen", label: "Sharpen", cat: "Blur", css: "contrast(1.08)" },
  // Color
  { id: "colorboard", label: "Color Board", cat: "Color", css: "saturate(1.3) contrast(1.05)" },
  { id: "bw", label: "Black & White", cat: "Color", css: "grayscale(1)" },
  { id: "broadcast", label: "Broadcast Safe", cat: "Color", css: "contrast(0.95) saturate(0.9)" },
  { id: "colorize", label: "Colorize", cat: "Color", css: "grayscale(1) sepia(0.7) saturate(2.2) hue-rotate(-15deg)" },
  { id: "huesat", label: "Hue/Saturation", cat: "Color", css: "saturate(1.5) hue-rotate(10deg)" },
  { id: "sepia", label: "Sepia", cat: "Color", css: "sepia(1)" },
  { id: "tint", label: "Tint", cat: "Color", css: "sepia(0.5) hue-rotate(170deg) saturate(1.4)" },
  { id: "warm", label: "Warm", cat: "Color", css: "sepia(0.25) saturate(1.2)" },
  { id: "cool", label: "Cool", cat: "Color", css: "hue-rotate(-12deg) saturate(1.05) brightness(1.02)" },
  // Color Presets
  { id: "vivid", label: "Vivid", cat: "Color Presets", css: "saturate(1.4) contrast(1.1)" },
  { id: "teal", label: "Teal & Orange", cat: "Color Presets", css: "saturate(1.25) hue-rotate(-8deg) contrast(1.05)" },
  { id: "fade", label: "Faded", cat: "Color Presets", css: "contrast(0.85) brightness(1.08) saturate(0.85)" },
  { id: "bleach", label: "Bleach Bypass", cat: "Color Presets", css: "saturate(0.4) contrast(1.3)" },
  { id: "cinematic", label: "Cinematic", cat: "Color Presets", css: "saturate(1.2) hue-rotate(-8deg) contrast(1.12)", overlay: VIGNETTE },
  // Comic Looks
  { id: "comic", label: "Comic Basic", cat: "Comic Looks", css: "contrast(1.5) saturate(1.6)" },
  { id: "comiccool", label: "Comic Cool", cat: "Comic Looks", css: "contrast(1.5) saturate(1.4) hue-rotate(-20deg)" },
  { id: "comicink", label: "Comic Ink", cat: "Comic Looks", css: "grayscale(1) contrast(3) brightness(1.2)" },
  { id: "comicmono", label: "Comic Mono", cat: "Comic Looks", css: "grayscale(1) contrast(1.8)" },
  { id: "comicsepia", label: "Comic Sepia", cat: "Comic Looks", css: "sepia(1) contrast(1.5)" },
  { id: "comicvintage", label: "Comic Vintage", cat: "Comic Looks", css: "sepia(0.5) contrast(1.4) saturate(1.2)" },
  // Distortion
  { id: "pixel", label: "Artifacts", cat: "Distortion", css: "contrast(1.1) saturate(1.1)" },
  // Light
  { id: "bright", label: "Bright", cat: "Light", css: "brightness(1.15)" },
  { id: "glow", label: "Glow", cat: "Light", css: "brightness(1.12) saturate(1.1) contrast(0.95)" },
  { id: "bloom", label: "Bloom", cat: "Light", css: "brightness(1.25) contrast(0.9) saturate(1.1)" },
  { id: "artificial", label: "Artificial Light", cat: "Light", css: "sepia(0.35) brightness(1.06) saturate(1.1)" },
  { id: "spotlight", label: "Spotlight", cat: "Light", css: "brightness(1.1)", overlay: "radial-gradient(ellipse at center, transparent 30%, rgba(0,0,0,.85) 85%)" },
  // Looks
  { id: "noir", label: "Noir", cat: "Looks", css: "grayscale(1) contrast(1.45)", overlay: VIGNETTE },
  { id: "dream", label: "Dreamy", cat: "Looks", css: "brightness(1.1) saturate(1.15) blur(0.6px)" },
  { id: "nightvision", label: "Night Vision", cat: "Looks", css: "grayscale(1) sepia(1) hue-rotate(70deg) saturate(3) brightness(1.1)" },
  // Masks
  { id: "vignette", label: "Vignette Mask", cat: "Masks", css: "none", overlay: VIGNETTE },
  { id: "graduated", label: "Graduated Mask", cat: "Masks", css: "none", overlay: "linear-gradient(to bottom, rgba(0,0,0,.45), transparent 60%)" },
  // Nostalgia
  { id: "tv50s", label: "50s TV", cat: "Nostalgia", css: "grayscale(1) contrast(1.25)", overlay: VIGNETTE },
  { id: "agedfilm", label: "Aged Film", cat: "Nostalgia", css: "sepia(0.8) contrast(1.1)", overlay: VIGNETTE },
  { id: "agedpaper", label: "Aged Paper", cat: "Nostalgia", css: "sepia(1) contrast(0.8) brightness(1.1)" },
  { id: "super8", label: "Super 8mm", cat: "Nostalgia", css: "sepia(0.45) saturate(1.3) contrast(1.1) blur(0.5px)", overlay: VIGNETTE },
  // Stylize
  { id: "noise", label: "Add Noise", cat: "Stylize", css: "contrast(1.05)" },
  { id: "alien", label: "Alien Lab", cat: "Stylize", css: "hue-rotate(90deg) saturate(1.5)" },
  { id: "invert", label: "Negative", cat: "Stylize", css: "invert(1)" },
];

/** ffmpeg xfade names, grouped like Final Cut's Transitions browser. */
export const TRANSITIONS: { id: string; label: string; cat: string }[] = [
  { id: "hblur", label: "Gaussian Blur", cat: "Blurs" },
  { id: "pixelize", label: "Pixelate", cat: "Blurs" },
  { id: "fade", label: "Cross Dissolve", cat: "Dissolves" },
  { id: "dissolve", label: "Noise Dissolve", cat: "Dissolves" },
  { id: "fadeblack", label: "Fade to Color", cat: "Dissolves" },
  { id: "fadegrays", label: "Black & White Dissolve", cat: "Dissolves" },
  { id: "distance", label: "Flow", cat: "Dissolves" },
  { id: "fadewhite", label: "Bloom", cat: "Lights" },
  { id: "smoothleft", label: "Push Left", cat: "Movements" },
  { id: "smoothright", label: "Push Right", cat: "Movements" },
  { id: "smoothup", label: "Push Up", cat: "Movements" },
  { id: "smoothdown", label: "Push Down", cat: "Movements" },
  { id: "slideleft", label: "Slide Left", cat: "Movements" },
  { id: "slideright", label: "Slide Right", cat: "Movements" },
  { id: "slideup", label: "Slide Up", cat: "Movements" },
  { id: "slidedown", label: "Slide Down", cat: "Movements" },
  { id: "squeezeh", label: "Squeeze", cat: "Movements" },
  { id: "squeezev", label: "Squeeze Sideways", cat: "Movements" },
  { id: "zoomin", label: "Zoom In", cat: "Movements" },
  { id: "circlecrop", label: "Circle Iris", cat: "Objects" },
  { id: "rectcrop", label: "Rectangle Iris", cat: "Objects" },
  { id: "horzopen", label: "Doorway", cat: "Stylized" },
  { id: "vertopen", label: "Band Open", cat: "Stylized" },
  { id: "hlslice", label: "Slices", cat: "Stylized" },
  { id: "vuslice", label: "Slices Up", cat: "Stylized" },
  { id: "wipeleft", label: "Wipe Left", cat: "Wipes" },
  { id: "wiperight", label: "Wipe Right", cat: "Wipes" },
  { id: "wipeup", label: "Wipe Up", cat: "Wipes" },
  { id: "wipedown", label: "Wipe Down", cat: "Wipes" },
  { id: "diagtl", label: "Diagonal Wipe", cat: "Wipes" },
  { id: "wipetl", label: "Corner Wipe", cat: "Wipes" },
  { id: "circleopen", label: "Circle Wipe", cat: "Wipes" },
  { id: "circleclose", label: "Circle Close", cat: "Wipes" },
  { id: "radial", label: "Clock Wipe", cat: "Wipes" },
];

/** Audio effects, grouped like Final Cut's AUDIO categories. */
export const AUDIO_FX: { id: string; label: string; cat: string }[] = [
  { id: "bitcrusher", label: "Bitcrusher", cat: "Distortion" },
  { id: "overdrive", label: "Overdrive", cat: "Distortion" },
  { id: "radio", label: "Car Radio", cat: "Distortion" },
  { id: "shortwave", label: "Shortwave Radio", cat: "Distortion" },
  { id: "phone", label: "Telephone", cat: "Distortion" },
  { id: "television", label: "Television", cat: "Distortion" },
  { id: "lowtech", label: "Low Tech", cat: "Distortion" },
  { id: "echo", label: "Echo Delay", cat: "Echo" },
  { id: "stereodelay", label: "Stereo Delay", cat: "Echo" },
  { id: "multitap", label: "Multi-Tap", cat: "Echo" },
  { id: "eq", label: "Channel EQ", cat: "EQ" },
  { id: "bass", label: "Bass Enhancer", cat: "EQ" },
  { id: "lessbass", label: "Less Bass", cat: "EQ" },
  { id: "lesstreble", label: "Less Treble", cat: "EQ" },
  { id: "brighter", label: "Brighter", cat: "EQ" },
  { id: "removehigh", label: "Remove High Frequencies", cat: "EQ" },
  { id: "removelow", label: "Remove Low Frequencies", cat: "EQ" },
  { id: "muffled", label: "Muffled", cat: "EQ" },
  { id: "loud", label: "Even Levels", cat: "Levels" },
  { id: "compressor", label: "Compressor", cat: "Levels" },
  { id: "limiter", label: "Limiter", cat: "Levels" },
  { id: "noisegate", label: "Noise Gate", cat: "Levels" },
  { id: "tremolo", label: "Tremolo", cat: "Modulation" },
  { id: "chorus", label: "Chorus", cat: "Modulation" },
  { id: "flanger", label: "Flanger", cat: "Modulation" },
  { id: "phaser", label: "Phaser", cat: "Modulation" },
  { id: "vibrato", label: "Scanner Vibrato", cat: "Modulation" },
  { id: "smallroom", label: "Small Room", cat: "Spaces" },
  { id: "room", label: "Medium Room", cat: "Spaces" },
  { id: "largeroom", label: "Large Room", cat: "Spaces" },
  { id: "hall", label: "Hall", cat: "Spaces" },
  { id: "cathedral", label: "Cathedral", cat: "Spaces" },
  { id: "rumble", label: "Rumble Reducer", cat: "Specialized" },
  { id: "humremove", label: "Hum Removal", cat: "Specialized" },
  { id: "deesser", label: "DeEsser", cat: "Specialized" },
  { id: "clear", label: "Clear Voice", cat: "Voice" },
  { id: "helium", label: "Helium", cat: "Voice" },
  { id: "chipmunk", label: "Cartoon Animals", cat: "Voice" },
  { id: "deep", label: "Deep Voice", cat: "Voice" },
  { id: "monster", label: "Monster", cat: "Voice" },
  { id: "robot", label: "Robot", cat: "Voice" },
  { id: "alienvoice", label: "Alien", cat: "Voice" },
  { id: "disguised", label: "Disguised", cat: "Voice" },
  { id: "transformer", label: "Transformer", cat: "Voice" },
];

export const VIDEO_CATS = [...new Set(EFFECTS.map((e) => e.cat))];
export const AUDIO_CATS = [...new Set(AUDIO_FX.map((e) => e.cat))];
export const TRANSITION_CATS = [...new Set(TRANSITIONS.map((e) => e.cat))];
export const fxFor = (id: string) => EFFECTS.find((e) => e.id === id);
export const audioFor = (id: string) => AUDIO_FX.find((e) => e.id === id);
export const transitionFor = (id: string) => TRANSITIONS.find((e) => e.id === id);
export const MAX_STACK = 4; // effects per clip, like stacking effects in Final Cut's inspector
