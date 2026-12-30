"use server";

import { paramsFor } from "@/lib/audio-params";
import { captionFrom, cleanScripts } from "@/lib/ugc-scripts";
import { isPreset } from "@/lib/motion-presets";
import { renderOptionsFrom, sceneSecondsFrom } from "@/lib/render-options";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { ctaFrom } from "@/lib/cta";

export async function createProject(formData: FormData) {
  const title = String(formData.get("title") ?? "").trim();
  const offer = String(formData.get("offer_description") ?? "").trim();
  const aspect = String(formData.get("aspect_ratio") ?? "9:16");
  if (!title) return;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .insert({ title, offer_description: offer || null, aspect_ratio: aspect })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  revalidatePath("/dashboard");
  redirect(`/projects/${data.id}`);
}

export async function deleteProject(formData: FormData) {
  const id = String(formData.get("id"));
  const supabase = await createClient();
  const { data: files } = await supabase.from("assets").select("storage_path").eq("project_id", id);
  if (files?.length) {
    await supabase.storage.from("media").remove(files.map((f) => f.storage_path));
  }
  await supabase.from("projects").delete().eq("id", id);
  revalidatePath("/dashboard");
  redirect("/dashboard");
}

export async function deleteAsset(formData: FormData) {
  const id = String(formData.get("id"));
  const projectId = String(formData.get("project_id"));
  const supabase = await createClient();
  const { data } = await supabase.from("assets").select("storage_path, thumb_path").eq("id", id).single();
  if (data) await supabase.storage.from("media").remove([data.storage_path, data.thumb_path].filter((p): p is string => !!p));
  await supabase.from("assets").delete().eq("id", id);
  revalidatePath(`/projects/${projectId}`);
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

export async function startGeneration(formData: FormData) {
  const projectId = String(formData.get("project_id"));
  const sceneCount = Math.min(Math.max(Number(formData.get("scene_count") ?? 1), 1), 5);
  const idea = String(formData.get("idea") ?? "").trim().slice(0, 3000);
  const supabase = await createClient();

  // RLS guarantees this only returns the caller's own project.
  const { data: project } = await supabase.from("projects").select("id").eq("id", projectId).maybeSingle();
  if (!project) throw new Error("Project not found");

  // One generation at a time per project, so a double click can't start two runs.
  const { count } = await supabase
    .from("generation_jobs")
    .select("id", { count: "exact", head: true })
    .eq("project_id", projectId)
    .in("status", ["queued", "running"]);
  if (count) return;

  // Keep the product/avatar chosen when the project was created.
  const { data: prev } = await supabase
    .from("generation_jobs")
    .select("input")
    .eq("project_id", projectId)
    .eq("job_type", "script")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const prevIn = (prev?.input ?? {}) as { product_path?: string | null; avatar_path?: string | null; voice?: string | null; product_name?: string | null; cta_line?: string | null; caption_title?: string | null; caption_sub?: string | null; narrator?: boolean | null; style?: string | null; resolution?: string | null; enhance?: boolean | null; thinking?: string | null; seconds?: number | null };
  const voice = formData.has("voice") ? voiceFrom(formData) : (prevIn.voice ?? null);

  const { data: job, error } = await supabase
    .from("generation_jobs")
    .insert({
      project_id: projectId,
      job_type: "script",
      input: {
        scene_count: sceneCount,
        idea,
        product_path: prevIn.product_path ?? null,
        avatar_path: prevIn.avatar_path ?? null,
        model_shot: formData.get("model_shot") === "on",
        voice,
        product_name: prevIn.product_name ?? null,
        cta_line: formData.has("cta") ? ctaFrom(formData.get("cta")) : (prevIn.cta_line ?? null),
        narrator: formData.has("narrator") ? formData.get("narrator") === "on" : !!prevIn.narrator,
        style: formData.has("style") ? (formData.get("style") === "tv" ? "tv" : null) : (prevIn.style ?? null),
        ...(formData.has("resolution") ? { ...renderOptionsFrom(formData), seconds: sceneSecondsFrom(formData) ?? prevIn.seconds ?? null }
          : { resolution: prevIn.resolution ?? "720p", enhance: prevIn.enhance ?? true, thinking: prevIn.thinking ?? "standard", seconds: prevIn.seconds ?? null }),
        ...(formData.has("caption_title")
          ? captionFrom(formData.get("caption_title"), formData.get("caption_sub"))
          : { caption_title: prevIn.caption_title ?? null, caption_sub: prevIn.caption_sub ?? null }),
      },
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  await supabase.from("projects").update({ status: "generating" }).eq("id", projectId);

  const failure = await submitToWorker(job.id);

  if (failure) {
    // Users can't update jobs under RLS, so record the failure on the project instead.
    await supabase.from("projects").update({ status: "failed" }).eq("id", projectId);
    await supabase.from("generation_jobs").delete().eq("id", job.id);
    revalidatePath(`/projects/${projectId}`);
    redirect(`/projects/${projectId}?error=${encodeURIComponent(failure)}`);
  }
  revalidatePath(`/projects/${projectId}`);
}

const VOICES = ["af_heart", "af_bella", "am_michael", "am_fenrir", "bf_emma", "bm_george"];
/** Talking avatar settings from the form: voice id, or null when the avatar stays silent. */
function voiceFrom(formData: FormData): string | null {
  const v = String(formData.get("voice") ?? "");
  return VOICES.includes(v) ? v : null;
}

/** What the web app shows the AI worker: the signed-in person's own Supabase login token. The worker checks
 * it with Supabase and only lets a person start jobs on their own projects and files, so no shared password
 * has to be copied into Cloudflare and Modal. */
async function workerToken(): Promise<string | null> {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  return session?.access_token ?? null;
}

/** UGC Studio jobs are written by the worker (after the checks here), like Motion control. */
async function submitStudioJob(job: { project_id: string; owner_id: string; job_type: "photo" | "clip"; input: Record<string, unknown> }): Promise<string | null> {
  const url = process.env.WORKER_SUBMIT_URL;
  const secret = await workerToken();
  if (!url || !secret) return "The GPU worker isn't connected yet (WORKER_SUBMIT_URL is not set).";
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
      body: JSON.stringify({ studio: job }),
      cache: "no-store",
      signal: AbortSignal.timeout(30_000), // the worker only queues the job; never hold the server longer
    });
    if (res.status === 429) return "Modal paused the GPU worker (spend limit reached). Raise the limit at modal.com/settings/usage, then try again.";
    return res.ok ? null : `GPU worker refused the job (${res.status}).`;
  } catch (e) {
    return `Could not reach the GPU worker: ${(e as Error).message}`;
  }
}

async function submitToWorker(jobId: string): Promise<string | null> {
  const url = process.env.WORKER_SUBMIT_URL;
  const secret = await workerToken();
  if (!url || !secret) return "The GPU worker isn't connected yet (WORKER_SUBMIT_URL is not set).";
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
      body: JSON.stringify({ job_id: jobId }),
      cache: "no-store",
      signal: AbortSignal.timeout(30_000), // the worker only queues the job; never hold the server longer
    });
    if (res.status === 429) return "Modal paused the GPU worker (spend limit reached). Raise the limit at modal.com/settings/usage, then press Generate again.";
    return res.ok ? null : `GPU worker refused the job (${res.status}).`;
  } catch (e) {
    return `Could not reach the GPU worker: ${(e as Error).message}`;
  }
}

/** Clothing videos stop at the outfit photo: "approve" makes the videos from it, "redo" makes another photo. */
export async function reviewPhoto(formData: FormData) {
  const jobId = String(formData.get("job_id") ?? "");
  const answer = formData.get("answer") === "redo" ? "redo" : "approve";
  const supabase = await createClient();
  // RLS: only the caller's own photo job is found.
  const { data: job } = await supabase.from("generation_jobs").select("id, project_id, job_type, status").eq("id", jobId).maybeSingle();
  if (!job || job.job_type !== "photo" || job.status !== "succeeded") return;
  const url = process.env.WORKER_SUBMIT_URL;
  const secret = await workerToken();
  let failure: string | null = null;
  if (!url || !secret) failure = "The GPU worker isn't connected yet (WORKER_SUBMIT_URL is not set).";
  else {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
        body: JSON.stringify({ review: answer, job_id: jobId }),
        cache: "no-store",
      });
      if (res.status === 429) failure = "Modal paused the GPU worker (spend limit reached). Raise the limit at modal.com/settings/usage, then try again.";
      else if (!res.ok && res.status !== 409) failure = `GPU worker refused the job (${res.status}).`;
    } catch (e) {
      failure = `Could not reach the GPU worker: ${(e as Error).message}`;
    }
  }
  revalidatePath(`/projects/${job.project_id}`);
  if (failure) redirect(`/projects/${job.project_id}?error=${encodeURIComponent(failure)}`);
}

/** One-step create: new project from the composer, attach the chosen product/avatar, start the AI. */
export async function createAndGenerate(formData: FormData) {
  // An empty idea is fine: the AI script writer then picks a strong concept for the product/avatar.
  const idea = String(formData.get("idea") ?? "").trim().slice(0, 3000);
  const aspect = ["9:16", "16:9", "1:1"].includes(String(formData.get("aspect_ratio"))) ? String(formData.get("aspect_ratio")) : "9:16";
  const sceneCount = Math.min(Math.max(Number(formData.get("scene_count") ?? 1), 1), 5);
  const productId = String(formData.get("product_id") ?? "") || null;
  const avatarId = String(formData.get("avatar_id") ?? "") || null;
  const supabase = await createClient();

  // RLS limits these lookups to the caller's own library.
  const ids = [productId, avatarId].filter(Boolean) as string[];
  const { data: picks } = ids.length
    ? await supabase.from("assets").select("id, storage_path, file_name").in("id", ids)
    : { data: [] as { id: string; storage_path: string; file_name: string | null }[] };
  const productPath = picks?.find((p) => p.id === productId)?.storage_path ?? null;
  const avatarPath = picks?.find((p) => p.id === avatarId)?.storage_path ?? null;

  const productName = picks?.find((p) => p.id === productId)?.file_name?.replace(/\.[a-z0-9]+$/i, "") ?? "";
  const words = (idea || (productName ? `${productName} ad` : "AI ad")).replace(/[^\p{L}\p{N}\s'-]/gu, "").split(/\s+/).filter(Boolean);
  const title = words.slice(0, 6).join(" ") + (words.length > 6 ? "…" : "");
  const { data: project, error } = await supabase
    .from("projects")
    .insert({ title: title || "New ad", offer_description: idea || productName || null, aspect_ratio: aspect, status: "generating" })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  const { data: job, error: jobErr } = await supabase
    .from("generation_jobs")
    .insert({
      project_id: project.id,
      job_type: "script",
      input: {
        scene_count: sceneCount,
        idea,
        // Generic names ("Amazon product", "IMG_1234") make the script say them out loud, so skip them.
        product_name: productName && !/^(amazon product|product from |img[_-]?\d|image|photo|screenshot)/i.test(productName) ? productName : null,
        product_path: productPath,
        avatar_path: avatarPath,
        model_shot: !!productPath && (formData.get("model_shot") === "on" || !!avatarPath),
        voice: voiceFrom(formData),
        cta_line: ctaFrom(formData.get("cta")),
        narrator: formData.get("narrator") === "on",
        style: formData.get("style") === "tv" ? "tv" : null,
        ...renderOptionsFrom(formData),
        seconds: sceneSecondsFrom(formData),
        ...captionFrom(formData.get("caption_title"), formData.get("caption_sub")),
      },
    })
    .select("id")
    .single();
  if (jobErr) throw new Error(jobErr.message);

  const failure = await submitToWorker(job.id);
  if (failure) {
    await supabase.from("projects").update({ status: "failed" }).eq("id", project.id);
    await supabase.from("generation_jobs").delete().eq("id", job.id);
  }
  revalidatePath("/dashboard");
  redirect(`/projects/${project.id}${failure ? `?error=${encodeURIComponent(failure)}` : ""}`);
}

/** Motion control (like Kling's): a character photo copies the moves of a motion video. */
export async function createMotion(formData: FormData) {
  const motionId = String(formData.get("motion_id") ?? "");
  const characterId = String(formData.get("character_id") ?? "");
  if (!motionId || !characterId) redirect("/dashboard?error=" + encodeURIComponent("Pick a motion video and a character photo first."));
  const prompt = String(formData.get("idea") ?? "").trim().slice(0, 600);
  const match = formData.get("match") === "image" ? "image" : "video";
  const aspect = ["9:16", "16:9", "1:1"].includes(String(formData.get("aspect_ratio"))) ? String(formData.get("aspect_ratio")) : "9:16";
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  // RLS limits these to the caller's own library.
  const presetId = motionId.startsWith("preset:") ? motionId.slice(7) : "";
  const { data: picks } = await supabase.from("assets").select("id, kind, storage_path, mime_type, file_name").in("id", presetId ? [characterId] : [motionId, characterId]);
  const motion = presetId && isPreset(presetId)
    ? { id: motionId, kind: "video", storage_path: motionId, mime_type: "video/mp4", file_name: presetId }
    : picks?.find((p) => p.id === motionId);
  const character = picks?.find((p) => p.id === characterId);
  if (!motion || !(motion.kind === "video" || motion.kind === "generated_clip" || motion.kind === "export" || motion.mime_type?.startsWith("video/")))
    redirect("/dashboard?error=" + encodeURIComponent("That motion video is gone. Pick another one."));
  if (!character || character.mime_type?.startsWith("video/"))
    redirect("/dashboard?error=" + encodeURIComponent("Pick a photo of your character."));
  const words = (prompt || `${character.file_name?.replace(/\.[a-z0-9]+$/i, "") ?? ""} motion`).replace(/[^\p{L}\p{N}\s'-]/gu, "").split(/\s+/).filter(Boolean);
  const title = "Motion: " + (words.slice(0, 5).join(" ") || "character") + (words.length > 5 ? "…" : "");
  const { data: project, error } = await supabase
    .from("projects")
    .insert({ title, offer_description: prompt || null, aspect_ratio: aspect, status: "generating" })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const submit = process.env.WORKER_SUBMIT_URL;
  const secret = await workerToken();
  const url = process.env.WORKER_MOTION_URL ?? submit?.replace("-submit.", "-motion.");
  let failure: string | null = null;
  if (!url || !secret) failure = "The AI worker isn't connected yet.";
  else {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
        body: JSON.stringify({
          project_id: project.id, owner_id: user.id, motion_path: motion.storage_path, photo_path: character.storage_path,
          prompt, quality: formData.get("motion_quality") === "hd" ? "hd" : "fast",
          seconds: formData.get("motion_seconds") === "10" ? 10 : 5, match, audio: formData.get("audio") !== "off",
          recreate: formData.get("recreate") !== "off",
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(60_000),
      });
      if (res.status === 429) failure = "Modal paused the GPU worker (spend limit reached). Raise the limit at modal.com/settings/usage, then try again.";
      else if (!res.ok) failure = `Motion control didn't start (error ${res.status}). Try again.`;
    } catch {
      failure = "Motion control didn't start. Try again in a moment.";
    }
  }
  if (failure) await supabase.from("projects").update({ status: "failed" }).eq("id", project.id);
  revalidatePath("/dashboard");
  redirect(`/projects/${project.id}${failure ? `?error=${encodeURIComponent(failure)}` : ""}`);
}

export async function toggleLike(formData: FormData) {
  const id = String(formData.get("id"));
  const liked = formData.get("liked") === "true";
  const supabase = await createClient();
  await supabase.from("assets").update({ liked: !liked }).eq("id", id);
  revalidatePath("/media");
}

export async function deleteLibraryItem(formData: FormData) {
  const id = String(formData.get("id"));
  const supabase = await createClient();
  const { data } = await supabase.from("assets").select("storage_path, thumb_path").eq("id", id).single();
  if (data) await supabase.storage.from("media").remove([data.storage_path, data.thumb_path].filter((p): p is string => !!p));
  await supabase.from("assets").delete().eq("id", id);
  revalidatePath("/media");
  revalidatePath("/dashboard");
}

/** Rename a library item (the AI uses a product's name in the script and call to action). */
export async function renameAsset(id: string, name: string) {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!clean) return;
  const supabase = await createClient();
  const { data } = await supabase.from("assets").select("file_name").eq("id", id).single();
  const ext = /\.(jpe?g|png|webp|gif|heic|avif|mp4|mov|webm)$/i.exec(data?.file_name ?? "")?.[0] ?? "";
  await supabase.from("assets").update({ file_name: clean + ext }).eq("id", id);
  revalidatePath("/media");
  revalidatePath("/dashboard");
}

/* ---------- Add a product from a link ---------- */

const UA = "Mozilla/5.0 (compatible; ViralKingAI/1.0; +https://viralkingai.vercel.app)";

function decodeHtml(s: string) {
  return s
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#x2F;/gi, "/").replace(/\\u002F/gi, "/").trim();
}

function meta(html: string, key: string) {
  const a = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=["']([^"']+)["']`, "i").exec(html);
  const b = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${key}["']`, "i").exec(html);
  return decodeHtml((a ?? b)?.[1] ?? "") || null;
}

/** Find the main product photo and name on a shop page (Shopify, Etsy, WooCommerce, Amazon, most stores). */
function findProduct(html: string) {
  let image =
    meta(html, "og:image:secure_url") ?? meta(html, "og:image") ?? meta(html, "twitter:image") ?? meta(html, "twitter:image:src");
  let name = meta(html, "og:title") ?? meta(html, "twitter:title");
  // Structured product data (schema.org JSON-LD)
  if (!image || !name) {
    for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
      try {
        const nodes = [JSON.parse(m[1])].flat().flatMap((n) => (n?.["@graph"] ? n["@graph"] : [n]));
        const p = nodes.find((n) => [n?.["@type"]].flat().includes("Product"));
        if (!p) continue;
        const img = [p.image].flat()[0];
        image ??= typeof img === "string" ? img : img?.url ?? null;
        name ??= p.name ?? null;
        break;
      } catch {}
    }
  }
  // Amazon's main image
  image ??= decodeHtml(/data-old-hires=["']([^"']+)["']/i.exec(html)?.[1] ?? /"hiRes":"([^"]+)"/.exec(html)?.[1] ?? "") || null;
  image ??= decodeHtml(/<link[^>]+rel=["']image_src["'][^>]*href=["']([^"']+)["']/i.exec(html)?.[1] ?? "") || null;
  name ??= decodeHtml(/<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1] ?? "") || null;
  return { image, name };
}

function safeUrl(raw: string) {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  const h = u.hostname;
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[)/.test(h)) return null;
  return u;
}

async function get(url: URL, accept: string) {
  return fetch(url, {
    headers: { "user-agent": UA, accept, "accept-language": "en-US,en;q=0.9" },
    redirect: "follow",
    signal: AbortSignal.timeout(15000),
  });
}

/** Paste a product page (or a direct photo link): saves the product photo to your Products library. */
export async function addProductFromUrl(raw: string): Promise<{ id: string } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Please sign in again." };
  const url = safeUrl(raw.trim());
  if (!url) return { error: "That doesn't look like a web link." };

  try {
    let res = await get(url, "text/html,image/*;q=0.9,*/*;q=0.8");
    const amazon = /(^|\.)(amazon(\.[a-z.]+)?|amzn\.(to|eu|asia)|a\.co)$/i.test(url.hostname) && !/media-amazon\.com$/i.test(url.hostname);
    if (!res.ok && amazon) return { error: "Amazon blocks product pages from being read automatically. On the Amazon page, right-click (Mac) or press and hold (iPhone) the main photo, choose Copy Image Address, and paste that here instead." };
    if (!res.ok) return { error: `That site refused the request (${res.status}). Save the product photo and use Upload instead.` };
    let name: string | null = null;

    if (!res.headers.get("content-type")?.startsWith("image/")) {
      const html = (await res.text()).slice(0, 3_000_000);
      const found = findProduct(html);
      if (!found.image) return { error: "Couldn't find a product photo on that page. Save the photo and use Upload instead." };
      name = found.name;
      const imgUrl = safeUrl(new URL(found.image, res.url).toString());
      if (!imgUrl) return { error: "Couldn't load that product photo." };
      res = await get(imgUrl, "image/*");
      if (!res.ok || !res.headers.get("content-type")?.startsWith("image/")) return { error: "Couldn't download that product photo. Save it and use Upload instead." };
    }

    const type = res.headers.get("content-type")!.split(";")[0];
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength > 20_000_000) return { error: "That photo is over 20 MB." };
    if (bytes.byteLength < 2_000) return { error: "That photo is too small to use." };
    const ext = type.split("/")[1]?.replace("jpeg", "jpg").replace(/[^a-z0-9]/g, "") || "jpg";
    const site = url.hostname.replace(/^www\./, "").replace(/^(m\.)?media-amazon\.com$|images-amazon\.com$/, "amazon.com");
    const title = (name ?? `Product from ${site}`).replace(/\s+/g, " ").slice(0, 80);
    const path = `${user.id}/library/${crypto.randomUUID()}-link.${ext}`;

    const { error: upErr } = await supabase.storage.from("media").upload(path, bytes, { contentType: type });
    if (upErr) return { error: upErr.message };
    const { data, error } = await supabase
      .from("assets")
      .insert({ kind: "product", storage_path: path, file_name: title, mime_type: type, size_bytes: bytes.byteLength })
      .select("id")
      .single();
    if (error) {
      await supabase.storage.from("media").remove([path]);
      return { error: error.message };
    }
    revalidatePath("/dashboard");
    revalidatePath("/media");
    return { id: data.id as string };
  } catch (e) {
    return { error: (e as Error).name === "TimeoutError" ? "That site took too long to answer." : "Couldn't open that link." };
  }
}

/** The Create box's "Enhance prompt" button: the AI rewrites the idea so the user can read and edit it first. */
export async function enhancePrompt(idea: string, scenes: number, talk: boolean, style: string): Promise<{ text?: string; error?: string }> {
  const text = String(idea ?? "").trim().slice(0, 3000);
  if (!text) return { error: "Type an idea first, then press Enhance prompt." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Please sign in again." };
  const submit = process.env.WORKER_SUBMIT_URL;
  const secret = await workerToken();
  const url = process.env.WORKER_ENHANCE_URL ?? submit?.replace("-submit.", "-enhance.");
  if (!url || !secret) return { error: "The AI worker isn't connected yet." };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
      body: JSON.stringify({ idea: text, scenes: Math.min(Math.max(Number(scenes) || 3, 1), 6), talk: !!talk, style: style === "tv" ? "tv" : "" }),
      cache: "no-store",
      signal: AbortSignal.timeout(170_000),
    });
    if (!res.ok) return { error: `The AI couldn't enhance it (error ${res.status}). Try again.` };
    const out = (await res.json()) as { text?: string };
    return out.text ? { text: out.text.slice(0, 3000) } : { error: "The AI came back empty. Try again." };
  } catch {
    return { error: "The AI took too long. Try again in a moment." };
  }
}

export type EditItem = {
  assetId: string; in: number; out: number; volume: number; effect: string; zoom: number; text: string;
  speed?: number; brightness?: number; contrast?: number; saturation?: number; flip?: boolean;
  panX?: number; panY?: number; fadeIn?: number; fadeOut?: number; audioFadeIn?: number; audioFadeOut?: number; audioFx?: string;
  transition?: string; transitionDur?: number;
  /** Stacked effects and audio effects (newer timelines); `effect`/`audioFx` are the older single ones. */
  effects?: string[]; audioFxs?: string[];
  /** Settings of the pro audio effects (compressor, limiter, gate, EQ), by effect id. */
  audioParams?: Record<string, Record<string, number>>;
};

/** The editor's Export button: the worker trims, styles and joins the timeline into a new "Edited video". */
export async function exportEdit(projectId: string, items: EditItem[]): Promise<{ ok?: boolean; error?: string }> {
  if (!Array.isArray(items) || !items.length) return { error: "Add at least one clip to the timeline." };
  if (items.length > 60) return { error: "That's a lot of clips. Keep it to 60 or fewer." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Please sign in again." };
  // Row-level security only returns this user's own project and files.
  const { data: project } = await supabase.from("projects").select("id").eq("id", projectId).maybeSingle();
  if (!project) return { error: "Project not found." };
  const ids = [...new Set(items.map((i) => String(i.assetId)))];
  const { data: rows } = await supabase.from("assets").select("id, storage_path").in("id", ids);
  const paths = new Map((rows ?? []).map((r) => [r.id, r.storage_path as string]));
  if (ids.some((id) => !paths.has(id))) return { error: "One of the clips is gone. Remove it and try again." };
  const num = (v: unknown, lo: number, hi: number, d: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };
  const idList = (v: unknown) => (Array.isArray(v) ? v : []).slice(0, 4).map((x) => String(x).slice(0, 20));
  const payload = items.map((i) => ({
    path: paths.get(String(i.assetId)),
    in: num(i.in, 0, 3600, 0),
    out: num(i.out, 0.1, 3600, 5),
    volume: num(i.volume, 0, 2, 1),
    effect: String(i.effect ?? "").slice(0, 20),
    zoom: num(i.zoom, 1, 2, 1),
    text: String(i.text ?? "").slice(0, 60),
    speed: num(i.speed, 0.5, 2, 1),
    brightness: num(i.brightness, -0.3, 0.3, 0),
    contrast: num(i.contrast, 0.5, 1.5, 1),
    saturation: num(i.saturation, 0, 2, 1),
    flip: Boolean(i.flip),
    panX: num(i.panX, -1, 1, 0),
    panY: num(i.panY, -1, 1, 0),
    fadeIn: num(i.fadeIn, 0, 3, 0),
    fadeOut: num(i.fadeOut, 0, 3, 0),
    audioFadeIn: num(i.audioFadeIn, 0, 30, 0),
    audioFadeOut: num(i.audioFadeOut, 0, 30, 0),
    audioFx: String(i.audioFx ?? "").slice(0, 20),
    transition: String(i.transition ?? "").slice(0, 20),
    transitionDur: num(i.transitionDur, 0.2, 2, 0.6),
    effects: idList(i.effects ?? (i.effect ? [i.effect] : [])),
    audioFxs: idList(i.audioFxs ?? (i.audioFx ? [i.audioFx] : [])),
    // Every pro effect on the clip gets its full, in-range settings (defaults where never touched).
    audioParams: Object.fromEntries(idList(i.audioFxs ?? (i.audioFx ? [i.audioFx] : []))
      .map((id) => [id, paramsFor(id, i.audioParams?.[id] ?? null)]).filter(([, v]) => v)),
  }));
  const submit = process.env.WORKER_SUBMIT_URL;
  const secret = await workerToken();
  const url = process.env.WORKER_EDIT_URL ?? submit?.replace("-submit.", "-edit.");
  if (!url || !secret) return { error: "The AI worker isn't connected yet." };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
      body: JSON.stringify({ project_id: projectId, owner_id: user.id, items: payload }),
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) return { error: `Export didn't start (error ${res.status}). Try again.` };
  } catch {
    return { error: "Export didn't start. Try again in a moment." };
  }
  revalidatePath(`/projects/${projectId}`);
  return { ok: true };
}

/** UGC Studio step 1: a new project and a few photo options of the avatar with the product. */
export async function studioPhotos(formData: FormData) {
  const productId = String(formData.get("product_id") ?? "") || null;
  const avatarId = String(formData.get("avatar_id") ?? "") || null;
  const prompt = String(formData.get("prompt") ?? "").trim().slice(0, 2500);
  const count = Math.min(Math.max(Number(formData.get("count") ?? 4), 1), 4);
  if (!productId && !avatarId) redirect("/studio?error=" + encodeURIComponent("Pick a product or an avatar first."));
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const ids = [productId, avatarId].filter(Boolean) as string[];
  // RLS limits this to the caller's own library.
  const { data: picks } = await supabase.from("assets").select("id, storage_path, file_name").in("id", ids);
  const product = picks?.find((p) => p.id === productId);
  const avatar = picks?.find((p) => p.id === avatarId);
  const name = (product?.file_name ?? avatar?.file_name ?? "UGC").replace(/\.[a-z0-9]+$/i, "").slice(0, 60);
  const { data: project, error } = await supabase
    .from("projects")
    .insert({ title: `Studio: ${name}`, offer_description: prompt || null, aspect_ratio: "9:16", status: "generating" })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const failure = await submitStudioJob({
    project_id: project.id, owner_id: user.id, job_type: "photo",
    input: { product_path: product?.storage_path ?? null, avatar_path: avatar?.storage_path ?? null, prompt, count,
             wear: formData.get("wear") === "on" },
  });
  if (failure) await supabase.from("projects").update({ status: "failed" }).eq("id", project.id);
  revalidatePath("/dashboard");
  redirect(`/studio?project=${project.id}${failure ? `&error=${encodeURIComponent(failure)}` : ""}`);
}

/** UGC Studio step 2: animate the picked photo into one short clip with text on it (silent on ViralKing,
 * or with her talking on Muse 2). */
export async function studioAnimate(formData: FormData) {
  const projectId = String(formData.get("project_id") ?? "");
  const imageId = String(formData.get("image_id") ?? "");
  const prompt = String(formData.get("prompt") ?? "").trim().slice(0, 2500);
  const seconds = [5, 8, 10].includes(Number(formData.get("seconds"))) ? Number(formData.get("seconds")) : 5;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  // RLS: the photo must be one of the caller's own, in this project.
  const { data: photo } = await supabase.from("assets").select("id, storage_path, project_id").eq("id", imageId).maybeSingle();
  if (!photo || photo.project_id !== projectId) redirect(`/studio?project=${projectId}&error=${encodeURIComponent("Pick one of the photos first.")}`);
  await supabase.from("projects").update({ status: "generating" }).eq("id", projectId);
  const failure = await submitStudioJob({
    project_id: projectId, owner_id: user.id, job_type: "clip",
    input: { image_path: photo.storage_path, image_id: photo.id, prompt, seconds, ...renderOptionsFrom(formData),
             ...(formData.get("engine") === "muse"
               ? { engine: "muse", speech: String(formData.get("speech") ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || null,
                   fit: String(formData.get("fit") ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || null }
               : {}),
             ...captionFrom(formData.get("caption_title"), formData.get("caption_sub")) },
  });
  if (failure) await supabase.from("projects").update({ status: "failed" }).eq("id", projectId);
  revalidatePath(`/studio`);
  redirect(`/studio?project=${projectId}${failure ? `&error=${encodeURIComponent(failure)}` : ""}`);
}

const EXPORT_SIZES = ["720p", "1080p", "4k"] as const;

/** UGC Studio download: a signed link to the video at the chosen size, or { pending } while it is made. */
export async function studioDownload(path: string, res: string): Promise<{ url?: string; pending?: boolean; error?: string }> {
  if (!(EXPORT_SIZES as readonly string[]).includes(res)) return { error: "Pick 720p, 1080p or 4K." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !path.startsWith(`${user.id}/`) || path.includes("..") || !path.endsWith(".mp4")) return { error: "Video not found." };
  const sized = `${path.slice(0, -4)}-${res}.mp4`;
  const name = `viralking-${res}.mp4`;
  const { data } = await supabase.storage.from("media").createSignedUrl(sized, 3600, { download: name });
  if (data?.signedUrl) return { url: data.signedUrl };
  return { pending: true };
}

/** Starts making the chosen size (the worker writes it next to the original video). */
export async function studioStartDownload(path: string, res: string): Promise<{ error?: string }> {
  if (!(EXPORT_SIZES as readonly string[]).includes(res)) return { error: "Pick 720p, 1080p or 4K." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !path.startsWith(`${user.id}/`) || path.includes("..") || !path.endsWith(".mp4")) return { error: "Video not found." };
  const url = process.env.WORKER_SUBMIT_URL;
  const secret = await workerToken();
  if (!url || !secret) return { error: "The worker isn't connected yet." };
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
      body: JSON.stringify({ resize: { owner_id: user.id, path, res } }),
      cache: "no-store",
    });
    if (r.status === 429) return { error: "Modal paused the worker (spend limit reached)." };
    return r.ok ? {} : { error: `The worker refused the export (${r.status}).` };
  } catch (e) {
    return { error: `Could not reach the worker: ${(e as Error).message}` };
  }
}

/** My scripts: save the person's own UGC script list (order, wording, hidden, their own new ones). */
export async function saveMyScripts(list: unknown): Promise<{ error?: string }> {
  const scripts = cleanScripts(list);
  if (!scripts) return { error: "Nothing to save." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Please sign in again." };
  const { error } = await supabase.from("profiles").upsert({ id: user.id, ugc_scripts: scripts }, { onConflict: "id" });
  if (error) return { error: error.message };
  revalidatePath("/dashboard");
  revalidatePath("/scripts");
  return {};
}

/** My scripts: go back to the app's default list. */
export async function resetMyScripts(): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Please sign in again." };
  const { error } = await supabase.from("profiles").update({ ugc_scripts: null }).eq("id", user.id);
  if (error) return { error: error.message };
  revalidatePath("/dashboard");
  revalidatePath("/scripts");
  return {};
}
