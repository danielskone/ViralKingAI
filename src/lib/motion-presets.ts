/** Ready-made motion videos for Motion control (like Kling's Motion Library presets).
 * Rendered once by the worker (`modal run worker/modal_app.py::make_motion_presets`) into the
 * public `motion-presets` bucket. Ids must match MOTION_PRESETS in worker/modal_app.py. */
export type MotionPreset = { id: string; label: string; cat: string };

export const MOTION_CATS = ["Emotions", "UGC", "Fashion", "Dance"] as const;

export const MOTION_PRESETS: MotionPreset[] = [
  { id: "excited", label: "Excited", cat: "Emotions" },
  { id: "shocked", label: "Shocked gasp", cat: "Emotions" },
  { id: "laughing", label: "Laughing", cat: "Emotions" },
  { id: "love", label: "In love", cat: "Emotions" },
  { id: "thinking", label: "Thinking", cat: "Emotions" },
  { id: "convinced", label: "Skeptical → wow", cat: "Emotions" },
  { id: "sadhappy", label: "Sad → happy", cat: "Emotions" },
  { id: "holdup", label: "Hold it up", cat: "UGC" },
  { id: "pointdown", label: "Link below", cat: "UGC" },
  { id: "talking", label: "Talking hands", cat: "UGC" },
  { id: "thumbsup", label: "Nod + thumbs up", cat: "UGC" },
  { id: "mirrorwalk", label: "Mirror walk", cat: "Fashion" },
  { id: "outfitspin", label: "Outfit spin", cat: "Fashion" },
  { id: "hairflip", label: "Hair flip", cat: "Fashion" },
  { id: "poses", label: "Model poses", cat: "Fashion" },
  { id: "groove", label: "Groove", cat: "Dance" },
  { id: "armwave", label: "Arm wave", cat: "Dance" },
  { id: "bounce", label: "Happy bounce", cat: "Dance" },
];

export const PRESET_BASE = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/motion-presets`;
export const presetUrl = (id: string) => `${PRESET_BASE}/${id}.mp4`;
export const isPreset = (id: string) => MOTION_PRESETS.some((p) => p.id === id);
