"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Upload } from "@/components/icons";
import { saveThumb } from "@/lib/thumbs";

/** Upload straight into the user's library (no project): kind is product, avatar, or auto (image/video). */
export async function uploadToLibrary(file: File, userId: string, kind: "product" | "avatar" | "auto") {
  const supabase = createClient();
  const k = kind !== "auto" ? kind : file.type.startsWith("video/") ? "video" : file.type.startsWith("image/") ? "image" : null;
  if (!k) throw new Error("Only images and videos are supported.");
  const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const path = `${userId}/library/${crypto.randomUUID()}-${safe}`;
  const { error } = await supabase.storage.from("media").upload(path, file, { contentType: file.type });
  if (error) throw new Error(error.message);
  const { data, error: dbErr } = await supabase
    .from("assets")
    .insert({ kind: k, storage_path: path, file_name: file.name, mime_type: file.type, size_bytes: file.size })
    .select("id")
    .single();
  if (dbErr) {
    await supabase.storage.from("media").remove([path]);
    throw new Error(dbErr.message);
  }
  if (k !== "video") await saveThumb(supabase, userId, data.id, file);
  return data.id as string;
}

export default function LibraryUpload({ userId, kind, label }: { userId: string; kind: "product" | "avatar" | "auto"; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function upload(files: File[]) {
    const ok = files.filter((f) => f.type.startsWith("image/") || (kind === "auto" && f.type.startsWith("video/")));
    if (!ok.length) {
      if (files.length) setErr(kind === "auto" ? "Only images and videos are supported." : "Only images are supported.");
      return;
    }
    setErr(null);
    try {
      for (let i = 0; i < ok.length; i++) {
        setBusy(ok.length > 1 ? `Uploading ${i + 1} of ${ok.length}…` : "Uploading…");
        await uploadToLibrary(ok[i], userId, kind);
      }
      router.refresh();
    } catch (x) {
      setErr((x as Error).message);
    }
    setBusy(null);
  }

  return (
    <label
      onDragOver={(e) => { e.preventDefault(); if (!busy) setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!busy) upload(Array.from(e.dataTransfer.files));
      }}
      className={"group flex aspect-[4/5] cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border border-dashed text-center transition hover:border-gold/60 hover:bg-card " + (over ? "border-gold bg-card" : "border-border bg-card/60")}>
      <span className="flex h-12 w-12 items-center justify-center rounded-full border border-border bg-panel text-gold transition group-hover:scale-105">
        <Upload />
      </span>
      <span className="text-sm font-medium">{busy ?? (over ? "Drop to upload" : label)}</span>
      {!busy && !over && <span className="text-xs text-muted">or drag files here</span>}
      {err && <span className="px-3 text-xs text-danger">{err}</span>}
      <input
        type="file"
        multiple
        accept={kind === "auto" ? "image/*,video/*" : "image/*"}
        className="hidden"
        disabled={!!busy}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          upload(files);
        }}
      />
    </label>
  );
}
