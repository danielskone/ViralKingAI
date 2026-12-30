import type { SupabaseClient } from "@supabase/supabase-js";

export type LibItem = {
  id: string;
  kind: string;
  storage_path: string;
  file_name: string | null;
  mime_type: string | null;
  project_id: string | null;
  liked: boolean;
  created_at: string;
  thumb_path?: string | null;
  url?: string;
  thumb?: string;
};

// Signed links are reused while they have a while left to run. A new link for the same file is a
// new address to the browser, so re-signing on every page load downloaded every photo and video
// again from Supabase, which used up the free plan's download allowance.
const SIGN_SECONDS = 24 * 3600;
const REUSE_MS = (SIGN_SECONDS - 3 * 3600) * 1000;
const signed = new Map<string, { url: string; at: number }>();

/**
 * Attach signed URLs (the media bucket is private).
 * `url` is the full file; `thumb` is the small preview when one exists, else the full file.
 */
export async function withUrls<T extends { storage_path: string; thumb_path?: string | null }>(supabase: SupabaseClient, rows: T[]) {
  const paths = [...new Set(rows.flatMap((r) => [r.storage_path, r.thumb_path].filter((x): x is string => !!x)))];
  const map = new Map<string, string>();
  const now = Date.now();
  const fresh: string[] = [];
  for (const p of paths) {
    const hit = signed.get(p);
    if (hit && now - hit.at < REUSE_MS) map.set(p, hit.url);
    else fresh.push(p);
  }
  if (fresh.length) {
    const { data } = await supabase.storage.from("media").createSignedUrls(fresh, SIGN_SECONDS);
    data?.forEach((d) => {
      if (!d.path || !d.signedUrl) return;
      map.set(d.path, d.signedUrl);
      signed.set(d.path, { url: d.signedUrl, at: now });
    });
    if (signed.size > 5000) for (const [k, v] of signed) if (now - v.at >= REUSE_MS) signed.delete(k);
  }
  return rows.map((r) => {
    const url = map.get(r.storage_path);
    return { ...r, url, thumb: (r.thumb_path && map.get(r.thumb_path)) || url };
  });
}

/** Photos and videos that still need a small preview image made. */
export const needsThumb = (r: { kind: string; mime_type?: string | null; thumb_path?: string | null }) =>
  !r.thumb_path && (isVideo(r.kind, r.mime_type) || ["image", "product", "avatar", "logo"].includes(r.kind));

/** True when the row has its own small preview (not just the full file standing in). */
export const hasThumb = (r: { url?: string; thumb?: string }) => !!r.thumb && r.thumb !== r.url;

export const isVideo = (kind: string, mime?: string | null) =>
  kind === "video" || kind === "generated_clip" || kind === "export" || !!mime?.startsWith("video/");
