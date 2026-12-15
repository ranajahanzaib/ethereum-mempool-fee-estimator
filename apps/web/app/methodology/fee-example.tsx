"use client";

import { useState } from "react";
import { unitToWei, weiToUnit } from "../../lib/preferences";

export function FeeExample() {
  const [base, setBase] = useState("20");
  const [cap, setCap] = useState("30");
  const [tip, setTip] = useState("2");
  let result = "Enter nonnegative gwei values with up to nine decimal places.";
  try {
    const b = BigInt(unitToWei(base, "gwei")), c = BigInt(unitToWei(cap, "gwei")), t = BigInt(unitToWei(tip, "gwei"));
    if (t > c) result = "Priority fee cap cannot exceed the maximum fee cap.";
    else if (c < b) result = "Ineligible at this base fee.";
    else result = `Eligible · effective priority fee ${weiToUnit((t < c - b ? t : c - b).toString(), "gwei")} gwei.`;
  } catch { /* Keep the input guidance. */ }
  return (
    <div className="fee-example">
      <p className="reference-note">Illustrative fee calculation in gwei. These values are editable assumptions.</p>
      <div className="example-fields">
        <label>Base fee<input value={base} onChange={(e) => setBase(e.target.value)} inputMode="decimal" /></label>
        <label>Maximum fee<input value={cap} onChange={(e) => setCap(e.target.value)} inputMode="decimal" /></label>
        <label>Priority cap<input value={tip} onChange={(e) => setTip(e.target.value)} inputMode="decimal" /></label>
      </div>
      <p className="formula">min(priority cap, maximum fee − base fee)</p>
      <p role="status">{result}</p>
    </div>
  );
}
