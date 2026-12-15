import { FeeWorkspace } from "../fee-workspace";
import { WorkspacePage } from "../workspace-page";

export default function SimulatePage() {
  return <WorkspacePage title="Fee simulator">
    <p className="reference-lead">Check execution fee eligibility for a hypothetical transaction at a specified base fee.</p>
    <FeeWorkspace showHeading={false} />
  </WorkspacePage>;
}
