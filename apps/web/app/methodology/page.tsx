import { WorkspacePage } from "../workspace-page";
import { FeeExample } from "./fee-example";

const topics = [
  {
    title: "Inclusion and execution",
    text: "Inclusion means a transaction appears in a block. Execution can still revert. The archive's inclusion metadata alone does not establish receipt status or finality.",
    source: "https://ethereum.org/en/developers/docs/transactions/",
    link: "Ethereum transactions",
  },
  {
    title: "Observation and latency",
    text: "The observation timestamp records when a collection source first saw a transaction. It may follow broadcast. Different observers can see the same transaction at different times, and private transactions may never appear in public feeds. Latency is relative to the recorded observer.",
    source: "https://github.com/flashbots/mempool-dumpster",
    link: "Flashbots Mempool Dumpster",
  },
  {
    title: "Slot timestamp ambiguity",
    text: "The published delay subtracts the observation time from the block slot timestamp. A block may become visible after its slot starts. A negative difference can therefore be timing-ambiguous. The original value is retained and excluded from nonnegative timing quantiles.",
    source: "https://ethereum.org/en/developers/docs/consensus-mechanisms/pos/",
    link: "Proof of stake",
  },
  {
    title: "Right censoring and competing risks",
    text: "A right-censored observation needs a known follow-up cutoff at which the transaction has not yet experienced the event. Missing inclusion metadata is unknown without that evidence. A confirmed replacement or nonce invalidation can be a competing event. A shared sender and nonce alone cannot establish that outcome.",
    source: "https://scikit-survival.readthedocs.io/en/stable/user_guide/competing-risks.html",
    link: "Competing risks guide",
  },
  {
    title: "Survival analysis",
    text: "A survival curve S(t) describes the probability of remaining event-free through time t in a defined at-risk cohort. The complement 1 − S(t) estimates event probability only under the applicable event and censoring assumptions. With competing events, use cumulative incidence for the event of interest.",
    source: "https://scikit-survival.readthedocs.io/en/stable/user_guide/00-introduction.html",
    link: "Survival analysis guide",
  },
  {
    title: "Calibration and model evaluation",
    text: "A calibrated forecast of 0.7 should correspond to an event frequency near 0.7 on comparable, adequately followed observations. Evaluate each horizon on chronological holdouts with ascertainable outcomes. Report sample sizes, uncertainty, Brier score and calibration alongside discrimination. No validated model is currently registered.",
    source: "https://scikit-learn.org/stable/modules/calibration.html",
    link: "Probability calibration",
  },
  {
    title: "Feature leakage",
    text: "Submission-time features must use information available at the observation time. Final gas consumption, future blocks and later replacements cannot be used as inputs. A base fee snapshot is usable only when its availability timestamp is no later than the observation.",
    source: "https://scikit-learn.org/stable/common_pitfalls.html#data-leakage",
    link: "Data leakage guidance",
  },
  {
    title: "Historical reconstruction",
    text: "Historical summaries describe recorded observations and their available metadata. They cannot reconstruct a complete global mempool or prove that an unseen transaction was absent. Preserve source timestamps, schema fingerprints and missing days when comparing periods.",
    source: "https://mempool-dumpster.flashbots.net/ethereum/mainnet/",
    link: "Mainnet archive index",
  },
  {
    title: "Fee-response limitations",
    text: "A fee scenario changes a proposed bid while holding other assumptions fixed. Eligibility is necessary for inclusion under the execution base fee rule, but it does not guarantee inclusion. Ordering also depends on competing transactions, nonce constraints and builder decisions. A causal effect cannot be inferred from a descriptive fee comparison.",
    source: "https://eips.ethereum.org/EIPS/eip-1559",
    link: "EIP-1559",
  },
  {
    title: "Dataset provenance",
    text: "The source archives provide observed transaction metadata. The acquisition manifest records source URLs, checksums and validation results. A valid checksum verifies the downloaded file against the recorded digest; it does not establish global coverage, canonical execution enrichment or a censored comparison cohort.",
    source: "https://github.com/flashbots/mempool-dumpster",
    link: "Source project",
  },
];

export default function Methodology() {
  return (
    <WorkspacePage title="Methodology">
      <p className="reference-lead">How BlockSignal interprets observed Ethereum transactions and the limits of its evidence.</p>
      <div className="reference-stack">
        <section className="reference-card">
          <h2>Execution fee mechanics</h2>
          <p>EIP-1559 separates the block base fee from the priority fee. A transaction must cover the base fee and its tip is bounded by the remaining fee cap. Blob fees use a separate market.</p>
          <FeeExample />
          <p><a href="https://eips.ethereum.org/EIPS/eip-1559">EIP-1559 specification</a> · <a href="https://eips.ethereum.org/EIPS/eip-4844">EIP-4844 specification</a></p>
        </section>
        <section className="reference-card">
          <h2>Observation timeline</h2>
          <div className="method-timeline" role="img" aria-label="A conceptual timeline from broadcast to first observation to block visibility. The broadcast time may be unknown.">
            <span>Broadcast<br /><small>Often unknown</small></span><i>→</i>
            <span>First observation<br /><small>Source timestamp</small></span><i>→</i>
            <span>Block visibility<br /><small>May be unmeasured</small></span>
          </div>
          <p>The slot timestamp can precede block visibility and even first observation. These points illustrate the distinction and do not represent a measured transaction.</p>
        </section>
        {topics.map((topic) => <details className="reference-card method-topic" key={topic.title}>
          <summary>{topic.title}</summary><p>{topic.text}</p><a href={topic.source} target="_blank" rel="noreferrer">{topic.link} ↗</a>
        </details>)}
      </div>
    </WorkspacePage>
  );
}
