import AppShell from "@/components/AppShell";
import Studio, { type StudioJob } from "@/components/Studio";
import { createClient } from "@/lib/supabase/server";
import { withUrls } from "@/lib/library";

export const metadata = { title: "UGC Studio · ViralKing" };

export default async function StudioPage({ searchParams }: { searchParams: Promise<{ project?: string; error?: string }> }) {
  const { project: projectId, error } = await searchParams;
  const supabase = await createClient();
  const { data: library } = await supabase
    .from("assets").select("id, kind, storage_path, thumb_path, file_name, mime_type")
    .in("kind", ["product", "avatar"]).order("created_at", { ascending: false });
  const lib = await withUrls(supabase, library ?? []);

  let project: { id: string; title: string } | null = null;
  let jobs: StudioJob[] = [];
  let photos: { id: string; url?: string; storage_path: string }[] = [];
  let video: { url?: string; file_name: string | null } | null = null;
  if (projectId) {
    const [{ data: p }, { data: j }, { data: imgs }, { data: exports }] = await Promise.all([
      supabase.from("projects").select("id, title").eq("id", projectId).maybeSingle(),
      supabase.from("generation_jobs").select("id, job_type, status, input, output, error, created_at")
        .eq("project_id", projectId).in("job_type", ["photo", "clip"]).order("created_at", { ascending: false }),
      supabase.from("assets").select("id, storage_path, thumb_path").eq("project_id", projectId).eq("kind", "image")
        .order("created_at", { ascending: true }),
      supabase.from("assets").select("storage_path, file_name").eq("project_id", projectId).eq("kind", "export")
        .order("created_at", { ascending: false }).limit(1),
    ]);
    project = p;
    jobs = (j ?? []) as StudioJob[];
    photos = await withUrls(supabase, imgs ?? []);
    video = exports?.[0] ? (await withUrls(supabase, exports))[0] : null;
  }

  // Muse 2 dollars sent to Meta this month (the worker marks each clip it sends with muse_charged).
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();
  const { data: museJobs } = await supabase.from("generation_jobs").select("input")
    .eq("job_type", "clip").gte("created_at", monthStart).not("input->muse_charged", "is", null);
  const museSpent = (museJobs ?? []).reduce((t, r) => t + Number((r.input as { muse_charged?: number } | null)?.muse_charged ?? 0), 0);

  return (
    <AppShell>
      <Studio
        products={lib.filter((i) => i.kind === "product")}
        avatars={lib.filter((i) => i.kind === "avatar")}
        project={project}
        jobs={jobs}
        photos={photos}
        video={video}
        error={error}
        museSpent={Math.round(museSpent * 100) / 100}
      />
    </AppShell>
  );
}
