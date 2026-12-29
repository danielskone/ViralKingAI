import AppShell from "@/components/AppShell";
import ScriptsEditor from "@/components/ScriptsEditor";
import { createClient, getSessionUser } from "@/lib/supabase/server";
import { myScripts } from "@/lib/my-scripts";

export const metadata = { title: "My scripts · ViralKing AI" };

export default async function ScriptsPage() {
  const supabase = await createClient();
  const user = await getSessionUser();
  const scripts = await myScripts(supabase, user!.id);
  return (
    <AppShell>
      <div className="mx-auto max-w-3xl px-4 py-10">
        <p className="eyebrow">My scripts</p>
        <h1 className="font-display mt-2 text-3xl font-extrabold tracking-tight">Your UGC scripts</h1>
        <p className="mt-2 text-sm text-muted">Move, hide, edit or add the scripts in the <b>UGC scripts</b> menu on Create. Tap <b>Save</b> when you&apos;re done.</p>
        <ScriptsEditor initial={scripts} />
      </div>
    </AppShell>
  );
}
