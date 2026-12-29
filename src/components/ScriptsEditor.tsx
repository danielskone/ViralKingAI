"use client";

import { useState } from "react";
import Link from "next/link";
import { resetMyScripts, saveMyScripts } from "@/app/actions";
import type { UgcScript } from "@/lib/ugc-scripts";
import { ChevronDown, Plus, Trash } from "@/components/icons";

/** My scripts: one simple list. Arrows move a script, the eye hides it, the pencil opens its words. */
export default function ScriptsEditor({ initial }: { initial: UgcScript[] }) {
  const [list, setList] = useState<UgcScript[]>(initial);
  const [open, setOpen] = useState<string | null>(null);
  const [state, setState] = useState<"" | "saving" | "saved" | "changed">("");
  const [error, setError] = useState("");
  const key = (s: UgcScript, i: number) => s.id ?? `${s.label}-${i}`;

  const change = (next: UgcScript[]) => { setList(next); setState("changed"); setError(""); };
  const edit = (i: number, patch: Partial<UgcScript>) => change(list.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    const next = list.slice();
    [next[i], next[j]] = [next[j], next[i]];
    change(next);
  };
  const add = () => {
    const id = `my-${Date.now()}`;
    change([{ id, label: "My new script", hint: "1 scene", scenes: 1, text: 'She smiles at the camera and says "Your words here!"' }, ...list]);
    setOpen(id);
  };
  const remove = (i: number) => {
    if (!confirm(`Delete "${list[i].label}"? Tap Reset to app scripts to get the built-in ones back.`)) return;
    change(list.filter((_, j) => j !== i));
  };
  const save = async () => {
    setState("saving");
    const r = await saveMyScripts(list);
    if (r.error) { setError(r.error); setState("changed"); } else setState("saved");
  };
  const reset = async () => {
    if (!confirm("Go back to the app's scripts? Your changes and your own scripts will be removed.")) return;
    const r = await resetMyScripts();
    if (r.error) setError(r.error); else window.location.reload();
  };
  const shown = list.filter((s) => !s.hidden).length;

  return (
    <div className="mt-6 space-y-4">
      <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-2xl border border-gold/30 bg-panel/95 p-2 backdrop-blur">
        <button type="button" onClick={add} className="chip"><Plus className="h-4 w-4" /> New script</button>
        <span className="text-xs text-muted">{shown} shown · {list.length - shown} hidden</span>
        <button type="button" onClick={save} disabled={state === "saving" || state === "" || state === "saved"} className="btn ml-auto disabled:opacity-50">
          {state === "saving" ? "Saving…" : state === "saved" ? "Saved ✓" : "Save"}
        </button>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}

      <ol className="space-y-2">
        {list.map((s, i) => {
          const k = key(s, i);
          const isOpen = open === k;
          return (
            <li key={k} className={"rounded-2xl border bg-card p-3 " + (s.hidden ? "border-border opacity-60" : "border-gold/30")}>
              <div className="flex items-center gap-2">
                <div className="flex flex-col">
                  <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" className="rounded px-2 text-lg leading-none text-gold disabled:opacity-20">▲</button>
                  <button type="button" onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label="Move down" className="rounded px-2 text-lg leading-none text-gold disabled:opacity-20">▼</button>
                </div>
                <button type="button" onClick={() => setOpen(isOpen ? null : k)} className="min-w-0 flex-1 text-left">
                  <span className="block truncate text-sm font-medium">{s.label}{s.group && <span className="text-xs font-normal text-gold-light"> · {s.group}</span>}</span>
                  <span className="line-clamp-1 block text-xs text-muted">{(s.text.match(/"[^"]+"/g) ?? [s.text]).join("  ")}</span>
                </button>
                <button type="button" onClick={() => edit(i, { hidden: !s.hidden })} className={"chip shrink-0 " + (s.hidden ? "" : "chip-on")}>
                  {s.hidden ? "Hidden" : "Shown"}
                </button>
                <button type="button" onClick={() => setOpen(isOpen ? null : k)} aria-label="Edit" className="shrink-0 p-1 text-muted">
                  <ChevronDown className={"h-5 w-5 transition " + (isOpen ? "rotate-180" : "")} />
                </button>
              </div>
              {isOpen && (
                <div className="mt-3 space-y-3 border-t border-border pt-3 text-sm">
                  <label className="block">
                    <span className="text-xs text-muted">Name</span>
                    <input value={s.label} maxLength={60} onChange={(e) => edit(i, { label: e.target.value })} className="mt-1 w-full rounded-xl border border-border bg-panel px-3 py-2 outline-none focus:border-gold" />
                  </label>
                  <label className="block">
                    <span className="text-xs text-muted">Section (scripts with the same section show together; leave empty for none)</span>
                    <input value={s.group ?? ""} maxLength={60} onChange={(e) => edit(i, { group: e.target.value || undefined })} className="mt-1 w-full rounded-xl border border-border bg-panel px-3 py-2 outline-none focus:border-gold" />
                  </label>
                  <label className="block">
                    <span className="text-xs text-muted">What happens (put spoken words in &quot;quote marks&quot;)</span>
                    <textarea value={s.text} rows={6} maxLength={3000} onChange={(e) => edit(i, { text: e.target.value })} className="mt-1 w-full resize-y rounded-xl border border-border bg-panel px-3 py-2 leading-relaxed outline-none focus:border-gold" />
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <select value={s.scenes} onChange={(e) => edit(i, { scenes: Number(e.target.value) })} className="chip appearance-none pr-3" aria-label="Scenes">
                      {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} scene{n > 1 ? "s" : ""}</option>)}
                    </select>
                    <label className="chip cursor-pointer">
                      <input type="checkbox" checked={!!s.silent} onChange={(e) => edit(i, { silent: e.target.checked || undefined })} className="accent-[#d4af37]" /> Silent
                    </label>
                    <label className="chip cursor-pointer" title="On: the AI adds detail. Off: your words are used as written.">
                      <input type="checkbox" checked={s.enhance !== false} onChange={(e) => edit(i, { enhance: e.target.checked ? undefined : false })} className="accent-[#d4af37]" /> AI adds detail
                    </label>
                    <button type="button" onClick={() => remove(i)} className="ml-auto flex items-center gap-1 text-xs text-muted hover:text-danger"><Trash className="h-3.5 w-3.5" /> Delete</button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <Link href="/dashboard" className="text-sm text-muted hover:text-gold">← Back to Create</Link>
        <button type="button" onClick={reset} className="text-xs text-muted hover:text-danger">Reset to app scripts</button>
      </div>
    </div>
  );
}
