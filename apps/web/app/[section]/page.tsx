import Link from "next/link";
import { notFound } from "next/navigation";
import { WorkspacePage } from "../workspace-page";

const planned = {
  mempool: { title: "Mempool observatory", detail: "A dedicated pressure landscape requires source-aware historical aggregates." },
  blocks: { title: "Block forecast", detail: "Block forecasts require observed block inputs and a validated forecast model." },
  transactions: { title: "Transaction explorer", detail: "Transaction lookup requires a configured execution index and historical query service." },
  replay: { title: "Historical replay", detail: "Replay requires time-indexed historical events with documented observation coverage." },
  models: { title: "Model laboratory", detail: "Model comparison requires registered models and evaluation artifacts." },
  research: { title: "Research", detail: "Research results require reproducible experiment artifacts and documented limitations." },
} as const;

export default async function PlannedWorkspace({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (!Object.hasOwn(planned, section)) notFound();
  const page = planned[section as keyof typeof planned];
  return <WorkspacePage title={page.title}>
    <section className="reference-card planned-card">
      <h2>Workspace unavailable</h2>
      <p>{page.detail}</p>
      <p>This view is not configured in the current deployment.</p>
      <div className="planned-links"><Link href="/data">Inspect data coverage</Link><Link href="/methodology">Read methodology</Link></div>
    </section>
  </WorkspacePage>;
}
