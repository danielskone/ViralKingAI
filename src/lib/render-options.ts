/** Create-box options sent to the worker: final video size, how much the AI rewrites the idea, and how hard it thinks. */
export const RESOLUTIONS = ["720p", "1080p", "2k", "4k"] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

export function renderOptionsFrom(formData: FormData) {
  const r = String(formData.get("resolution") ?? "");
  return {
    resolution: (RESOLUTIONS as readonly string[]).includes(r) ? r : "720p",
    enhance: formData.get("enhance") !== "off",
    thinking: formData.get("thinking") === "minimal" ? "minimal" : "standard",
  };
}
