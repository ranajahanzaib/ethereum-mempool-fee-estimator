"use client";

import { createApiClient } from "@blocksignal/api-client";
import { resolveApiUrl } from "@blocksignal/config";
import { formatWeiAsGwei } from "@blocksignal/contracts";
import { Button } from "@blocksignal/ui";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { usePreferences } from "./preferences-provider";
import { unitToWei, weiToUnit } from "../lib/preferences";

const api = createApiClient(resolveApiUrl(process.env.NEXT_PUBLIC_API_URL));

export function FeeWorkspace({ showHeading = true }: { showHeading?: boolean }) {
  const { preferences, ready } = usePreferences();
  const { transactionType, horizon: defaultHorizon, feeUnit, baseFeeWei, maxFeeWei, priorityFeeWei, gasPriceWei } = preferences;
  const [horizon, setHorizon] = useState(preferences.horizon);
  const [mode, setMode] = useState<"dynamic" | "legacy">("dynamic");
  const [base, setBase] = useState("");
  const [feeCap, setFeeCap] = useState("");
  const [tip, setTip] = useState("");
  const [gasPrice, setGasPrice] = useState("");
  const [result, setResult] = useState("");
  useEffect(() => {
    if (!ready) return;
    setMode(transactionType);
    setHorizon(defaultHorizon);
    setBase(weiToUnit(baseFeeWei, feeUnit));
    setFeeCap(weiToUnit(maxFeeWei, feeUnit));
    setTip(weiToUnit(priorityFeeWei, feeUnit));
    setGasPrice(weiToUnit(gasPriceWei, feeUnit));
  }, [ready, transactionType, defaultHorizon, feeUnit, baseFeeWei, maxFeeWei, priorityFeeWei, gasPriceWei]);
  const feeMutation = useMutation({ mutationFn: api.calculateFees });
  const busy = feeMutation.isPending;
  async function calculate() {
    setResult("");
    try {
      const data = await feeMutation.mutateAsync(
        mode === "legacy"
          ? { tx_type: mode, base_fee_wei: unitToWei(base, preferences.feeUnit), gas_price_wei: unitToWei(gasPrice, preferences.feeUnit) }
          : { tx_type: mode, base_fee_wei: unitToWei(base, preferences.feeUnit), max_fee_wei: unitToWei(feeCap, preferences.feeUnit), max_priority_fee_wei: unitToWei(tip, preferences.feeUnit) },
      );
      const priority = data.effective_priority_fee_wei == null
        ? "Not eligible at this base fee"
        : `${formatWeiAsGwei(data.effective_priority_fee_wei)} gwei effective priority fee`;
      setResult(`${data.eligible ? "Fee eligible" : "Below base fee cap"} · ${priority}`);
    } catch (error) {
      setResult(error instanceof Error ? error.message : "API unavailable");
    }
  }

  return (
    <>
      {showHeading && <>
          <div className="section-heading" id="predictor">
            <div>
              <span className="section-index">01</span>
              <h2>Inclusion predictor</h2>
            </div>
            <span className="section-note">
              OBSERVER-RELATIVE · MODEL REQUIRED
            </span>
          </div>
      </>}
          <section className="predict-card" id="fees">
            <div className="predict-intro">
              <div className="mini-label">TRANSACTION PROFILE</div>
              <h3>
                Model the wait.
                <br />
                <em>When the data is ready.</em>
              </h3>
              <p>
                Submit a hypothetical fee profile to evaluate inclusion timing.
                The prediction service reports unavailable until a model with
                adequate censoring follow-up is registered.
              </p>
              <div className="horizons" aria-label="Prediction horizon">
                {([12, 30, 60, 120] as const).map((seconds) => (
                  <button key={seconds} aria-pressed={horizon === seconds} onClick={() => setHorizon(seconds)}>{seconds} SEC</button>
                ))}
              </div>
            </div>
            <div className="form-panel">
              <div className="form-head">
                <div>
                  <b>Fee parameters</b>
                  <small>Exact {preferences.feeUnit} inputs · no floating point</small>
                </div>
                <div className="segmented">
                  <button
                    className={mode === "dynamic" ? "selected" : ""}
                    onClick={() => setMode("dynamic")}
                  >
                    EIP-1559
                  </button>
                  <button
                    className={mode === "legacy" ? "selected" : ""}
                    onClick={() => setMode("legacy")}
                  >
                    Legacy
                  </button>
                </div>
              </div>
              <label>
                Base fee scenario <span>{preferences.feeUnit.toUpperCase()}</span>
                <input
                  value={base}
                  onChange={(e) => setBase(e.target.value)}
                  inputMode="numeric"
                  placeholder={`Enter base fee in ${preferences.feeUnit}`}
                />
              </label>
              {mode === "dynamic" ? (
                <div className="field-row">
                  <label>
                    Max fee <span>{preferences.feeUnit.toUpperCase()}</span>
                    <input
                      value={feeCap}
                      onChange={(e) => setFeeCap(e.target.value)}
                      inputMode="numeric"
                      placeholder={`Fee cap in ${preferences.feeUnit}`}
                    />
                  </label>
                  <label>
                    Priority fee <span>{preferences.feeUnit.toUpperCase()}</span>
                    <input
                      value={tip}
                      onChange={(e) => setTip(e.target.value)}
                      inputMode="numeric"
                      placeholder={`Tip cap in ${preferences.feeUnit}`}
                    />
                  </label>
                </div>
              ) : (
                <label>
                  Gas price <span>{preferences.feeUnit.toUpperCase()}</span>
                  <input
                    value={gasPrice}
                    onChange={(e) => setGasPrice(e.target.value)}
                    inputMode="numeric"
                    placeholder={`Gas price in ${preferences.feeUnit}`}
                  />
                </label>
              )}
              <Button
                className="primary-button"
                variant="ghost"
                onClick={calculate}
                disabled={busy}
              >
                {busy ? "CALCULATING…" : "CHECK FEE ELIGIBILITY"}
                <span>↗</span>
              </Button>
              {result && (
                <div className="result-line" role="status">
                  {result}
                </div>
              )}
              <div className="predict-unavailable">
                Inclusion probability unavailable{" "}
                <span>NO VALIDATED MODEL</span>
              </div>
            </div>
          </section>

    </>
  );
}
