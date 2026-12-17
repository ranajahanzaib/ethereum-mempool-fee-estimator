import { notFound } from "next/navigation";
import { isTransactionHash } from "../../../lib/workspace-navigation";
import { WorkspacePage } from "../../workspace-page";
import { TransactionInspector } from "./transaction-inspector";

export default async function TransactionPage({ params, searchParams }: {
  params: Promise<{ hash: string }>;
  searchParams: Promise<{ chain?: string | string[] }>;
}) {
  const { hash } = await params;
  const { chain } = await searchParams;
  if (!isTransactionHash(hash) || Array.isArray(chain)) notFound();
  return <WorkspacePage title="Transaction details">
    <TransactionInspector hash={hash.toLowerCase()} chain={chain} />
  </WorkspacePage>;
}
