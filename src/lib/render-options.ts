/** Create-box options sent to the worker: final video size, how much the AI rewrites the idea, and how hard it thinks. */
export const RESOLUTIONS = ["720p", "1080p", "2k", "4k"] as const;
export type Resolution = (typeof RESOLUTIONS)[number];
export const CLIP_SECONDS = [8, 10];

export function renderOptionsFrom(formData: FormData) {
  const r = String(formData.get("resolution") ?? "");
  return {
    resolution: (RESOLUTIONS as readonly string[]).includes(r) ? r : "720p",
    enhance: formData.get("enhance") !== "off",
    thinking: formData.get("thinking") === "minimal" ? "minimal" : "standard",
  };
}

/** Length of each silent Create-box scene. Only presets set it (8 or 10 s); otherwise scenes stay 5 s. */
export function sceneSecondsFrom(formData: FormData) {
  const s = Number(formData.get("seconds"));
  return CLIP_SECONDS.includes(s) ? s : null;
}
