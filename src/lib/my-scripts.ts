import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanScripts, defaultScripts, type UgcScript } from "@/lib/ugc-scripts";

/** The person's own UGC scripts (My scripts), or the app's default list if they haven't changed it. */
export async function myScripts(supabase: SupabaseClient, userId: string): Promise<UgcScript[]> {
  // Older databases may not have the column yet: fall back to the defaults instead of failing.
  const { data } = await supabase.from("profiles").select("ugc_scripts").eq("id", userId).maybeSingle();
  return cleanScripts((data as { ugc_scripts?: unknown } | null)?.ugc_scripts) ?? defaultScripts();
}
