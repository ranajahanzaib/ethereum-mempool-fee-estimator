"use client";

export function WorkspacePage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="page-wrap reference-page">
      <div className="eyebrow"><span className="eyebrow-line" /> RESEARCH WORKSPACE</div>
      <h1>{title}</h1>
      {children}
    </div>
  );
}
