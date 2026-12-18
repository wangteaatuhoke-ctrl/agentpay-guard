import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStateStore, utcDayKey } from "../src/state.js";
import { createGuard } from "../src/guard.js";
import { createPolicy, xlmToStroops } from "../src/policy.js";

const SUPPLIER = "GDLN5KTGYCLEPZUGR7ICZTFAAP7BHYCMCWTS3227J2RTKLZWY5FEO4TI";
const NOW = Date.parse("2026-12-17T12:00:00Z");

function tmpStatePath() {
  return join(mkdtempSync(join(tmpdir(), "agentpay-")), "state.json");
}

function guardOn(path) {
  const policy = createPolicy({
    perTxLimitXlm: "5",
    dailyLimitXlm: "12",
    allowlist: [SUPPLIER],
    validFrom: "2026-12-17T00:00:00Z",
    validUntil: "2026-12-24T00:00:00Z",
  });
  return createGuard({ policy, store: createStateStore(path) });
}

test("daily spend persists across a guard restart (new store, same file)", () => {
  const path = tmpStatePath();
  const before = guardOn(path);
  before.recordPaid({ scene: "A", destination: SUPPLIER, amountXlm: "2.5", txHash: "abc", now: NOW });
  before.recordPaid({ scene: "D", destination: SUPPLIER, amountXlm: "5", txHash: "def", now: NOW });

  // Simulate a restart: brand-new guard + store objects, same file on disk.
  const after = guardOn(path);
  assert.equal(after.spentTodayStroops(NOW), xlmToStroops("7.5"));

  // 7.5 + 5 = 12.5 > 12 daily cap, even though 5 is within the per-tx cap.
  const verdict = after.evaluatePayment({ destination: SUPPLIER, amountXlm: "5" }, NOW);
  assert.equal(verdict.approved, false);
  assert.match(verdict.reason, /daily limit/);
  assert.equal(verdict.spentTodayXlm, "7.5");
});

test("spend from a previous UTC day does not count today", () => {
  const path = tmpStatePath();
  const store = createStateStore(path);
  store.recordPayment({ destination: SUPPLIER, amountXlm: "12", now: NOW - 86_400_000 });
  assert.equal(store.spentTodayStroops(NOW), 0n);
  assert.equal(utcDayKey(NOW), "2026-12-17");
});

test("audit log persists refusals with their rule", () => {
  const path = tmpStatePath();
  const guard = guardOn(path);
  guard.recordRefused({
    scene: "B", destination: SUPPLIER, amountXlm: "10",
    reason: "exceeds per-transaction limit 5 XLM", now: NOW,
  });
  const log = guardOn(path).auditLog();
  assert.equal(log.length, 1);
  assert.equal(log[0].decision, "REFUSED");
  assert.match(log[0].detail, /per-transaction/);
});

test("corrupt state file fails closed instead of resetting the cap", () => {
  const path = tmpStatePath();
  writeFileSync(path, "{not json");
  const store = createStateStore(path);
  assert.throws(() => store.spentTodayStroops(NOW), /corrupt/);
});
