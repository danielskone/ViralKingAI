import { notFound } from "next/navigation";
import AppShell from "@/components/AppShell";
import Editor, { type EditorAsset } from "@/components/Editor";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { isVideo, withUrls } from "@/lib/library";

export default async function EditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const [user, { data: project }, { data: own }, { data: library }] = await Promise.all([
    getSessionUser(),
    supabase.from("projects").select("id, title, aspect_ratio").eq("id", id).maybeSingle(),
    supabase.from("assets").select("id, kind, storage_path, thumb_path, file_name, mime_type, created_at")
      .eq("project_id", id).in("kind", ["generated_clip", "export"]).order("created_at", { ascending: true }),
    supabase.from("assets").select("id, kind, storage_path, thumb_path, file_name, mime_type, created_at")
      .is("project_id", null).order("created_at", { ascending: false }).limit(60),
  ]);
  if (!project || !user) notFound();
  const videos = [...(own ?? []), ...(library ?? []).filter((a) => isVideo(a.kind, a.mime_type))];
  const withLinks = await withUrls(supabase, videos);
  let scene = 0;
  const assets: EditorAsset[] = withLinks.filter((a) => a.url).map((a) => ({
    id: a.id,
    url: a.url as string,
    thumb: a.thumb_path ? a.thumb : undefined,
    name: a.kind === "export" ? (a.file_name || "Full video") : a.kind === "generated_clip" ? `Scene ${++scene}` : (a.file_name || "Upload"),
    group: a.kind === "export" ? "Full videos" : a.kind === "generated_clip" ? "This project's scenes" : "Your uploads",
  }));
  return (
    <AppShell>
      <Editor projectId={project.id} title={project.title} aspect={project.aspect_ratio || "9:16"} assets={assets} />
    </AppShell>
  );
}
