// Persistent guard state: daily spend ledger + audit log in one JSON file.
//
// Why a file: the daily cap must survive a guard restart. Amounts are
// stored as stroop strings (BigInt-safe). Each save is atomic (tmp file +
// rename), and a settled payment plus its audit entry are written in one
// save. A corrupt state file throws on the next read instead of silently
// resetting to zero: the guard fails closed per request.
//
// Assumption, stated plainly: ONE guard process owns this file. There is
// no inter-process lock; two guard processes sharing one state file can
// overwrite each other and leak the daily cap. Run a single guard process.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { xlmToStroops } from "./policy.js";

/** UTC calendar day key, e.g. "2026-12-17". The daily cap resets at
 *  00:00 UTC, not after a rolling 24 hours. */
export function utcDayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

export function createStateStore(path) {
  if (!path) throw new Error("state store path is required");

  function load() {
    if (!existsSync(path)) return { version: 1, payments: [], audit: [] };
    let parsed;
    try { parsed = JSON.parse(readFileSync(path, "utf8")); }
    catch (err) {
      throw new Error(`guard state file is corrupt, refusing to reset the daily cap: ${path} (${err.message})`);
    }
    if (!Array.isArray(parsed.payments) || !Array.isArray(parsed.audit)) {
      throw new Error(`guard state file has unexpected shape, refusing to use it: ${path}`);
    }
    return parsed;
  }

  function save(state) {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n");
    renameSync(tmp, path);
  }

  function paymentEntry({ destination, amountXlm, txHash = null, now }) {
    return {
      time: new Date(now).toISOString(), day: utcDayKey(now), destination,
      amountXlm: String(amountXlm),
      amountStroops: xlmToStroops(amountXlm).toString(), txHash,
    };
  }
  function auditEntry({ scene, destination, amountXlm, decision, detail, now }) {
    return {
      time: new Date(now).toISOString(), scene, destination,
      amountXlm: String(amountXlm), decision, detail,
    };
  }

  return {
    path,

    /** Stroops paid on the UTC calendar day containing `now`, read fresh. */
    spentTodayStroops(now = Date.now()) {
      const day = utcDayKey(now);
      let total = 0n;
      for (const p of load().payments) if (p.day === day) total += BigInt(p.amountStroops);
      return total;
    },

    /** Record a payment that actually settled on-chain. */
    recordPayment({ destination, amountXlm, txHash = null, now = Date.now() }) {
      const state = load();
      const entry = paymentEntry({ destination, amountXlm, txHash, now });
      state.payments.push(entry);
      save(state);
      return entry;
    },

    /** Append one guard decision to the audit log. */
    recordAudit({ scene, destination, amountXlm, decision, detail, now = Date.now() }) {
      const state = load();
      const entry = auditEntry({ scene, destination, amountXlm, decision, detail, now });
      state.audit.push(entry);
      save(state);
      return entry;
    },

    /** Settled payment + its audit entry in ONE atomic save. */
    recordPaidWithAudit({ scene, destination, amountXlm, txHash, now = Date.now() }) {
      const state = load();
      state.payments.push(paymentEntry({ destination, amountXlm, txHash, now }));
      const entry = auditEntry({ scene, destination, amountXlm, decision: "PAID", detail: txHash, now });
      state.audit.push(entry);
      save(state);
      return entry;
    },

    auditLog() { return load().audit; },
    payments() { return load().payments; },
  };
}
