import { loadCoverage } from "../../lib/coverage";
import { WorkspacePage } from "../workspace-rail";
import { CoverageView } from "./coverage-view";

export const dynamic = "force-dynamic";

export default async function DataPage() {
  const data = await loadCoverage();
  return (
    <WorkspacePage title="Data coverage">
      <p className="reference-lead">Inspect the published acquisition and quality manifests for observed Ethereum transactions.</p>
      <CoverageView data={data} />
    </WorkspacePage>
  );
}
