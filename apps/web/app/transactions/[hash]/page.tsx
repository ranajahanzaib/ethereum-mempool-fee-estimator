import Link from "next/link";
import { notFound } from "next/navigation";
import { isTransactionHash } from "../../../lib/workspace-navigation";
import { WorkspacePage } from "../../workspace-page";

export default async function TransactionPage({ params }: { params: Promise<{ hash: string }> }) {
  const { hash } = await params;
  if (!isTransactionHash(hash)) notFound();
  return <WorkspacePage title="Transaction lookup">
    <section className="reference-card planned-card">
      <h2>Transaction index unavailable</h2>
      <p className="hash-value">{hash.toLowerCase()}</p>
      <p>This deployment has no configured transaction index. The hash has not been verified against a chain.</p>
      <Link href="/transactions">Return to transaction explorer</Link>
    </section>
  </WorkspacePage>;
}
