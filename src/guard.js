// Guard service: policy + persistent state, no keys.
//
// Honest architecture: this module is the decision path only. In the demo
// BOTH keys (agent + guard co-signer) live in the one demo process; the
// HTTP API (src/api.js) holds no key and does not co-sign. A deployed
// guard would run this same decision path in its own process holding only
// the guard key — that separated deployment is NOT built in this version.
// Daily spend is read from disk on every decision, so a restart cannot
// reset the cap. One guard process owns the state file (see state.js).

import { evaluate, stroopsToXlm } from "./policy.js";

export function createGuard({ policy, store }) {
  if (!policy || !store) throw new Error("createGuard needs { policy, store }");

  return {
    policy, store,

    spentTodayStroops(now = Date.now()) { return store.spentTodayStroops(now); },

    /**
     * Ask the guard about a payment. Never records spend: an evaluation is
     * not a payment, so the daily cap only moves when recordPaid is called
     * after on-chain success. With { audit: true } the decision itself is
     * appended to the audit log (used by the HTTP API). The verdict covers
     * destination + native XLM amount only; it is not bound to a specific
     * transaction XDR, asset, memo, or operation set.
     */
    evaluatePayment({ destination, amountXlm }, now = Date.now(), { audit = false, scene = "evaluate" } = {}) {
      const spentTodayStroops = store.spentTodayStroops(now);
      const verdict = evaluate(policy, { destination, amountXlm }, { spentTodayStroops, now });
      if (audit) {
        store.recordAudit({
          scene, destination, amountXlm,
          decision: verdict.approved ? "EVALUATE_APPROVED" : "EVALUATE_REFUSED",
          detail: verdict.approved
            ? "fits policy (evaluation only; no payment recorded, nothing co-signed)"
            : verdict.reason,
          now,
        });
      }
      return { ...verdict, spentTodayXlm: stroopsToXlm(spentTodayStroops) };
    },

    /** Record a settled payment + audit entry atomically. Call only after on-chain success. */
    recordPaid({ scene, destination, amountXlm, txHash, now = Date.now() }) {
      return store.recordPaidWithAudit({ scene, destination, amountXlm, txHash, now });
    },

    recordRefused({ scene, destination, amountXlm, reason, now = Date.now() }) {
      return store.recordAudit({ scene, destination, amountXlm, decision: "REFUSED", detail: reason, now });
    },

    recordAudit(entry) { return store.recordAudit(entry); },
    auditLog() { return store.auditLog(); },
  };
}
