"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  ["◈", "Overview", "/"], ["⌁", "Inclusion predictor", "/#predictor"],
  ["⇄", "Fee simulator", "/#fees"], ["▥", "Observed timing", "/#observatory"],
  ["▦", "Data coverage", "/data"], ["ƒ", "Methodology", "/methodology"],
  ["⚙", "Settings", "/settings"],
] as const;

export function WorkspaceRail() {
  const pathname = usePathname();
  return (
    <aside className="rail workspace-rail">
      <Link className="brand" href="/">
        <span className="brand-mark">B</span>
        <span>BLOCK<span className="muted">SIGNAL</span><small>ETHEREUM INTELLIGENCE</small></span>
      </Link>
      <div className="rail-label">WORKSPACE</div>
      <nav aria-label="Workspace">
        {links.map(([icon, label, href]) => (
          <Link key={href} href={href} className={pathname === href ? "active" : ""} aria-current={pathname === href ? "page" : undefined}>
            <span aria-hidden="true">{icon}</span>{label}
          </Link>
        ))}
      </nav>
      <div className="rail-bottom"><div className="pulse" /><div><b>Historical mode</b><small>Live RPC not configured</small></div></div>
    </aside>
  );
}

export function WorkspacePage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="shell">
      <WorkspaceRail />
      <section className="content">
        <header className="topbar"><div className="crumb">NETWORK INTELLIGENCE <span>/</span> {title.toUpperCase()}</div></header>
        <div className="page-wrap reference-page">
          <div className="eyebrow"><span className="eyebrow-line" /> RESEARCH WORKSPACE</div>
          <h1>{title}</h1>
          {children}
        </div>
      </section>
    </main>
  );
}
