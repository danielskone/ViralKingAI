"use client";

// Links here skip prefetching: the sidebar shows on every page, and prefetching each
// project ran a server render per link on every page view (free hosting limits).
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Box, Brand, Film, Folder, Home, Media, Mic, Plus, Sparkle, User } from "@/components/icons";

type Project = { id: string; title: string };

export default function SidebarNav({ projects }: { projects: Project[] }) {
  const path = usePathname();
  const tab = useSearchParams().get("tab");
  const on = (href: string, t?: string) =>
    (t ? path === href && tab === t : path === href && (!tab || href !== "/media" || tab === "uploads")) ? " nav-on" : "";

  return (
    <nav className="flex flex-1 flex-col gap-1 overflow-y-auto text-sm">
      <Link prefetch={false} href="/dashboard" className={"nav-item" + on("/dashboard")}><Home /> Create</Link>
      <Link prefetch={false} href="/studio" className={"nav-item" + on("/studio")}><Film /> UGC Studio <span className="gold-bg ml-auto rounded-full px-1.5 py-0.5 text-[10px] font-bold text-black">NEW</span></Link>
      <Link prefetch={false} href="/media" className={"nav-item" + on("/media")}><Media /> All media</Link>
      <Link prefetch={false} href="/scripts" className={"nav-item" + on("/scripts")}><Mic /> My scripts</Link>
      <Link prefetch={false} href="/tutorial" className={"nav-item" + on("/tutorial")}><Sparkle /> Tutorial</Link>

      <p className="eyebrow mt-6 mb-1 px-3">Assets</p>
      <Link prefetch={false} href="/brand" className={"nav-item" + on("/brand")}><Brand /> Brand kit</Link>
      <Link prefetch={false} href="/media?tab=products" className={"nav-item" + on("/media", "products")}><Box /> Products</Link>
      <Link prefetch={false} href="/media?tab=avatars" className={"nav-item" + on("/media", "avatars")}><User /> Avatars</Link>

      <div className="mt-6 mb-1 flex items-center justify-between px-3">
        <p className="eyebrow">Projects</p>
        <Link prefetch={false} href="/dashboard" title="New project" className="text-muted hover:text-gold"><Plus className="h-4 w-4" /></Link>
      </div>
      {projects.length === 0 && <p className="px-3 text-xs text-muted">No projects yet</p>}
      {projects.map((p) => (
        <Link prefetch={false} key={p.id} href={`/projects/${p.id}`} className={"nav-item" + (path === `/projects/${p.id}` ? " nav-on" : "")}>
          <Folder className="h-4 w-4 shrink-0 text-gold" />
          <span className="truncate">{p.title}</span>
        </Link>
      ))}
    </nav>
  );
}
