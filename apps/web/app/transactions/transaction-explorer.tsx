"use client";

import { useQuery } from "@tanstack/react-query";
import {
  flexRender, getCoreRowModel, useReactTable,
  type ColumnDef, type SortingState, type VisibilityState,
} from "@tanstack/react-table";
import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";
import {
  apiUrl, explorerFetch, readable, timeLabel, transactionUrl,
  type Transaction, type TransactionPage,
} from "../../lib/transactions";

const columns: ColumnDef<Transaction>[] = [
  { accessorKey: "tx_hash", header: "Transaction hash", cell: ({ row }) =>
    <Link className="hash-value" href={transactionUrl(row.original.tx_hash, row.original.chain_id)} prefetch={false}>
      {row.original.tx_hash.slice(0, 12)}…{row.original.tx_hash.slice(-8)}
    </Link> },
  { accessorKey: "observed_at_ms", header: "First observed", cell: ({ getValue }) => timeLabel(getValue<number>()) },
  { accessorKey: "tx_type", header: "Type", cell: ({ getValue }) => readable(getValue<string | null>()) },
  { accessorKey: "fee_cap_wei", header: "Fee cap (wei)", cell: ({ getValue }) => readable(getValue<string | null>()) },
  { accessorKey: "priority_fee_wei", header: "Priority cap (wei)", cell: ({ getValue }) => readable(getValue<string | null>()) },
  { accessorKey: "gas_limit", header: "Gas limit", cell: ({ getValue }) => readable(getValue<string | null>()) },
  { accessorKey: "outcome", header: "Outcome", cell: ({ getValue }) => readable(getValue<string>()) },
  { accessorKey: "duration_lower_bound_ms", header: "Delay bound (ms)", cell: ({ getValue }) => readable(getValue<number | null>()) },
  { accessorKey: "block_number", header: "Included block", cell: ({ getValue }) => readable(getValue<number | null>()) },
  { accessorKey: "source_count", header: "Source values" },
  { accessorKey: "label_quality", header: "Label quality", cell: ({ getValue }) => readable(getValue<string>()) },
];

type Filters = { hash: string; start: string; end: string; minFee: string; maxFee: string;
  type: string; outcome: string; minDuration: string; maxDuration: string };
const empty: Filters = { hash: "", start: "", end: "", minFee: "", maxFee: "", type: "", outcome: "", minDuration: "", maxDuration: "" };
function filterParams(f: Filters) {
  const p = new URLSearchParams();
  const fields = { hash: f.hash.trim(), start_ms: f.start ? String(Date.parse(f.start + "T00:00:00Z")) : "",
    end_ms: f.end ? String(Date.parse(f.end + "T00:00:00Z") + 86_400_000) : "",
    min_fee: f.minFee, max_fee: f.maxFee, tx_type: f.type, outcome: f.outcome,
    min_duration_ms: f.minDuration, max_duration_ms: f.maxDuration };
  for (const [key, value] of Object.entries(fields)) if (value) p.set(key, value);
  return p;
}

export function TransactionExplorer() {
  const [draft, setDraft] = useState(empty);
  const [filters, setFilters] = useState(empty);
  const [sorting, setSorting] = useState<SortingState>([{ id: "observed_at_ms", desc: true }]);
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(50);
  const [visibility, setVisibility] = useState<VisibilityState>({});
  const [error, setError] = useState("");
  const base = useMemo(() => {
    const p = filterParams(filters);
    p.set("sort", sorting[0]?.id ?? "observed_at_ms");
    p.set("descending", String(sorting[0]?.desc ?? true));
    return p;
  }, [filters, sorting]);
  const queryString = useMemo(() => {
    const p = new URLSearchParams(base);
    p.set("offset", String(page * size)); p.set("limit", String(size));
    return p.toString();
  }, [base, page, size]);
  const result = useQuery({ queryKey: ["transactions", queryString],
    queryFn: ({ signal }) => explorerFetch<TransactionPage>("/api/v1/transactions?" + queryString, signal) });
  const table = useReactTable({
    data: result.data?.rows ?? [], columns, getCoreRowModel: getCoreRowModel(),
    manualSorting: true, manualPagination: true, enableMultiSort: false,
    state: { sorting, columnVisibility: visibility, pagination: { pageIndex: page, pageSize: size } },
    onSortingChange: (next) => { setSorting(next); setPage(0); },
    onColumnVisibilityChange: setVisibility,
    getRowId: (row) => row.chain_id + ":" + row.tx_hash,
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    const hash = draft.hash.trim();
    if (hash && !/^0x[0-9a-fA-F]{64}$/.test(hash)) { setError("Enter a complete 0x-prefixed transaction hash."); return; }
    if ([draft.minFee, draft.maxFee, draft.minDuration, draft.maxDuration].some(v => v && !/^(0|[1-9]\d*)$/.test(v))) {
      setError("Enter nonnegative whole numbers without leading zeros."); return;
    }
    if (draft.start && draft.end && draft.start > draft.end) { setError("The end date must follow the start date."); return; }
    setError(""); setFilters(draft); setPage(0);
  }
  const csv = new URLSearchParams(base); csv.set("format", "csv");
  function change(key: keyof Filters, value: string) { setDraft(old => ({ ...old, [key]: value })); }
  return <div className="reference-stack">
    <section className="reference-card">
      <h2>Search observed transactions</h2>
      <p>Results describe the published archive. Missing inclusion metadata leaves the outcome unknown.</p>
      <form className="explorer-filters" onSubmit={submit}>
        <label>Transaction hash<input value={draft.hash} onChange={e => change("hash", e.target.value)} placeholder="0x…" /></label>
        <label>First date (UTC)<input type="date" value={draft.start} onChange={e => change("start", e.target.value)} /></label>
        <label>Last date (UTC)<input type="date" value={draft.end} onChange={e => change("end", e.target.value)} /></label>
        <label>Minimum fee cap (wei)<input inputMode="numeric" value={draft.minFee} onChange={e => change("minFee", e.target.value)} /></label>
        <label>Maximum fee cap (wei)<input inputMode="numeric" value={draft.maxFee} onChange={e => change("maxFee", e.target.value)} /></label>
        <label>Transaction type<select value={draft.type} onChange={e => change("type", e.target.value)}>
          <option value="">All types</option>{["0", "1", "2", "3", "4", "unknown"].map(v => <option key={v}>{v}</option>)}
        </select></label>
        <label>Outcome<select value={draft.outcome} onChange={e => change("outcome", e.target.value)}>
          <option value="">All outcomes</option>{["included", "unknown_outcome", "conflicting_block_metadata"].map(v => <option key={v} value={v}>{readable(v)}</option>)}
        </select></label>
        <label>Minimum delay bound (ms)<input inputMode="numeric" value={draft.minDuration} onChange={e => change("minDuration", e.target.value)} /></label>
        <label>Maximum delay bound (ms)<input inputMode="numeric" value={draft.maxDuration} onChange={e => change("maxDuration", e.target.value)} /></label>
        <div className="explorer-actions"><button type="submit">Apply filters</button>
          <button type="button" onClick={() => { setDraft(empty); setFilters(empty); setPage(0); setError(""); }}>Reset</button></div>
      </form>
      {error && <p role="alert">{error}</p>}
    </section>
    <section className="reference-card">
      <h2>Transaction results</h2>
      <div className="explorer-actions">
        <details><summary>Column visibility</summary>{table.getAllLeafColumns().map(c =>
          <label className="column-choice" key={c.id}><input type="checkbox" checked={c.getIsVisible()} onChange={c.getToggleVisibilityHandler()} /> {String(c.columnDef.header)}</label>)}</details>
        <a href={apiUrl + "/api/v1/transactions?" + csv.toString()} download>Export CSV</a>
        <small>Exports all matching rows using the current sort and filters.</small>
      </div>
      {result.isPending && <p role="status">Loading transactions…</p>}
      {result.isError && <p role="alert">{result.error.message} <button type="button" onClick={() => result.refetch()}>Retry</button></p>}
      {result.data && <>
        <div className="explorer-table"><table><thead>{table.getHeaderGroups().map(group => <tr key={group.id}>
          {group.headers.map(h => <th key={h.id} aria-sort={h.column.getIsSorted() === "asc" ? "ascending" : h.column.getIsSorted() === "desc" ? "descending" : "none"}>
            <button type="button" onClick={h.column.getToggleSortingHandler()}>{flexRender(h.column.columnDef.header, h.getContext())}
              {h.column.getIsSorted() === "asc" ? " ↑" : h.column.getIsSorted() === "desc" ? " ↓" : ""}</button>
          </th>)}</tr>)}</thead><tbody>{table.getRowModel().rows.map(row => <tr key={row.id}>
            {row.getVisibleCells().map(cell => <td key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>)}
          </tr>)}</tbody></table></div>
        {!result.data.rows.length && <p>No matching observations.</p>}
        <div className="explorer-actions">
          <button type="button" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Previous</button>
          <span>Page {page + 1} of {Math.max(1, Math.ceil(result.data.total / size))} · {result.data.total.toLocaleString()} transactions</span>
          <button type="button" disabled={(page + 1) * size >= result.data.total} onClick={() => setPage(p => p + 1)}>Next</button>
          <label>Rows per page <select value={size} onChange={e => { setSize(Number(e.target.value)); setPage(0); }}>
            {[25, 50, 100].map(n => <option key={n}>{n}</option>)}</select></label>
        </div>
      </>}
    </section>
  </div>;
}
