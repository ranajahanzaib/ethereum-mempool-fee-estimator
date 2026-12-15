import { FeeWorkspace } from "../fee-workspace";
import { WorkspacePage } from "../workspace-page";

export default function PredictPage() {
  return <WorkspacePage title="Inclusion predictor">
    <p className="reference-lead">Configure a transaction and check fee eligibility. Inclusion estimates require a validated model.</p>
    <FeeWorkspace showHeading={false} />
  </WorkspacePage>;
}
