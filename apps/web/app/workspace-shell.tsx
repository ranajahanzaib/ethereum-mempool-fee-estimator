"use client";

import { createApiClient } from "@blocksignal/api-client";
import { resolveApiUrl } from "@blocksignal/config";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { destinations, destinationFor, isTimeWindow, isTransactionHash, type TimeWindow } from "../lib/workspace-navigation";
import { usePreferences } from "./preferences-provider";

const api = createApiClient(resolveApiUrl(process.env.NEXT_PUBLIC_API_URL));
const WindowContext = createContext<{ window: TimeWindow; setWindow: (value: TimeWindow) => void }>({
  window: "all", setWindow: () => {},
});
export function useWorkspaceWindow() { return useContext(WindowContext); }

export function WorkspaceShell({ children }: { children: ReactNode }) {
  const { preferences, update } = usePreferences();
  const pathname = usePathname();
  const router = useRouter();
  const [window, setWindowState] = useState<TimeWindow>("all");
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hash, setHash] = useState("");
  const [searchError, setSearchError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const paletteInput = useRef<HTMLInputElement>(null);
  const sequence = useRef(0);
  const health = useQuery({ queryKey: ["health"], queryFn: api.health });

  useEffect(() => {
    try {
      const stored = sessionStorage.getItem("blocksignal.time-window");
      if (isTimeWindow(stored)) setWindowState(stored);
    } catch { /* Storage may be disabled. */ }
  }, []);
  useEffect(() => { setMenuOpen(false); setPaletteOpen(false); setSearchError(""); }, [pathname]);
  useEffect(() => {
    if (paletteOpen && !dialog.current?.open) {
      dialog.current?.showModal();
      paletteInput.current?.focus();
    } else if (!paletteOpen && dialog.current?.open) dialog.current.close();
  }, [paletteOpen]);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setQuery("");
        setPaletteOpen((open) => !open);
        sequence.current = 0;
        return;
      }
      const target = event.target as HTMLElement | null;
      if (paletteOpen || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
          target?.closest("input, textarea, select, [contenteditable=true]")) return;
      const now = Date.now();
      if (sequence.current && now - sequence.current < 900) {
        const destination = destinations.find((item) => item.key === event.key.toLowerCase());
        sequence.current = 0;
        if (destination) { event.preventDefault(); router.push(destination.href); }
      } else sequence.current = event.key.toLowerCase() === "g" ? now : 0;
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [paletteOpen, router]);

  function setWindow(value: TimeWindow) {
    setWindowState(value);
    try { sessionStorage.setItem("blocksignal.time-window", value); } catch { /* Storage may be disabled. */ }
  }
  function searchHash(event: FormEvent) {
    event.preventDefault();
    const value = hash.trim();
    if (!isTransactionHash(value)) { setSearchError("Enter a 0x-prefixed 64-digit transaction hash."); return; }
    setSearchError(""); setHash(""); setMenuOpen(false);
    router.push("/transactions/" + value.toLowerCase());
  }
  function navigate(href: string) {
    setPaletteOpen(false); setMenuOpen(false); setQuery("");
    router.push(href);
  }
  const matches = destinations.filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase()) || item.href.includes(query.trim().toLowerCase()));
  const current = destinationFor(pathname);
  const model = health.data?.model_status ?? (health.isPending ? "checking" : "offline");
  return (
    <WindowContext.Provider value={{ window, setWindow }}>
      <div className="shell workspace-shell">
        <a className="skip-link" href="#workspace-content">Skip to workspace content</a>
        <aside className={`rail workspace-rail ${menuOpen ? "menu-open" : ""}`}>
          <div className="rail-brand-row">
            <Link className="brand" href="/" onClick={() => setMenuOpen(false)}>
              <span className="brand-mark">B</span>
              <span>BLOCK<span className="muted">SIGNAL</span><small>ETHEREUM INTELLIGENCE</small></span>
            </Link>
            <button className="mobile-menu-toggle" type="button" aria-expanded={menuOpen} aria-controls="workspace-navigation" onClick={() => setMenuOpen(!menuOpen)}>
              {menuOpen ? "Close menu" : "Menu"}
            </button>
          </div>
          <div className="rail-label">WORKSPACE</div>
          <nav id="workspace-navigation" aria-label="Workspace">
            {destinations.map((item) => {
              const active = current.href === item.href;
              return <Link key={item.href} href={item.href} prefetch={false} className={active ? "active" : ""}
                aria-current={active ? "page" : undefined} onClick={() => setMenuOpen(false)}>
                <span aria-hidden="true">{item.icon}</span>{item.label}
              </Link>;
            })}
          </nav>
          <div className="rail-bottom"><div className="pulse" /><div><b>Historical mode</b><small>Ethereum mainnet</small></div></div>
        </aside>
        <div className="content">
          <header className="workspace-command">
            <div className="command-location"><span>NETWORK INTELLIGENCE</span><b>{current.label}</b></div>
            <div className="command-controls">
              <label>Dataset<select aria-label="Dataset mode" value="historical" onChange={() => {}}><option value="historical">Historical</option></select></label>
              <label>Time window<select title="Days ending at the latest date in each view" value={window} onChange={(e) => { if (isTimeWindow(e.target.value)) setWindow(e.target.value); }}>
                <option value="all">All history</option><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option>
              </select></label>
              <div className="command-model"><span>Model status</span><b>{model}</b></div>
              <form className="hash-search" onSubmit={searchHash}>
                <label className="sr-only" htmlFor="transaction-search">Transaction hash</label>
                <input id="transaction-search" placeholder="Search transaction hash" autoComplete="off" spellCheck={false} value={hash} onChange={(e) => { setHash(e.target.value); setSearchError(""); }} />
                <button type="submit" aria-label="Search transaction hash">⌕</button>
              </form>
              <button className="palette-trigger" type="button" aria-label={`Switch to ${preferences.theme === "dark" ? "light" : "dark"} theme`}
                onClick={() => update({ theme: preferences.theme === "dark" ? "light" : "dark" })}>
                {preferences.theme === "dark" ? "Light" : "Dark"}
              </button>
              <button className="palette-trigger" type="button" onClick={() => { setQuery(""); setPaletteOpen(true); }} aria-label="Open command palette" aria-keyshortcuts="Control+K Meta+K">⌘ K</button>
            </div>
            {searchError && <p className="command-error" role="alert">{searchError}</p>}
          </header>
          <main id="workspace-content" tabIndex={-1}>{children}</main>
        </div>
        <dialog ref={dialog} className="command-palette" aria-labelledby="palette-title" onClose={() => setPaletteOpen(false)}
          onClick={(event) => { if (event.target === event.currentTarget) setPaletteOpen(false); }}>
          <div className="palette-inner">
            <div className="palette-heading"><h2 id="palette-title">Command palette</h2><button type="button" onClick={() => setPaletteOpen(false)}>Close</button></div>
            <input ref={paletteInput} aria-label="Find a destination or transaction hash" placeholder="Find a destination or transaction hash"
              value={query} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                if (isTransactionHash(query.trim())) navigate("/transactions/" + query.trim().toLowerCase());
                else if (query.trim() && matches[0]) navigate(matches[0].href);
              }} />
            {isTransactionHash(query.trim()) ?
              <button className="palette-option" type="button" onClick={() => navigate("/transactions/" + query.trim().toLowerCase())}>Open transaction</button> :
              <div className="palette-options">
                {matches.map((item) => <button key={item.href} className="palette-option" type="button" onClick={() => navigate(item.href)}>
                  <span>{item.label}</span><kbd>G {item.key.toUpperCase()}</kbd>
                </button>)}
                {!matches.length && <p>No matching destinations.</p>}
              </div>}
            <p className="palette-help">Use Ctrl/⌘ K to open. Press G followed by a destination key to navigate.</p>
          </div>
        </dialog>
      </div>
    </WindowContext.Provider>
  );
}
