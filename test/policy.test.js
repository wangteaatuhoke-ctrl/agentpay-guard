import { test } from "node:test";
import assert from "node:assert/strict";
import { createPolicy, evaluate, isValidPublicKey, xlmToStroops, stroopsToXlm } from "../src/policy.js";

const SUPPLIER = "GDLN5KTGYCLEPZUGR7ICZTFAAP7BHYCMCWTS3227J2RTKLZWY5FEO4TI";
const STRANGER = "GBDB2YFVOHOOS5L54EXXQJLFUMT3WBQMMMXZD4ZU25IQ6B2OK2OI6DWS";
const NOW = Date.parse("2026-12-17T12:00:00Z");

function policy() {
  return createPolicy({
    perTxLimitXlm: "5",
    dailyLimitXlm: "12",
    allowlist: [SUPPLIER],
    validFrom: "2026-12-17T00:00:00Z",
    validUntil: "2026-12-24T00:00:00Z",
  });
}

test("approves payment within limits to allowlisted destination", () => {
  assert.deepEqual(
    evaluate(policy(), { destination: SUPPLIER, amountXlm: "2.5" }, { now: NOW }),
    { approved: true },
  );
});

test("rejects payment above per-transaction limit", () => {
  const r = evaluate(policy(), { destination: SUPPLIER, amountXlm: "5.0000001" }, { now: NOW });
  assert.equal(r.approved, false);
  assert.match(r.reason, /per-transaction/);
});

test("rejects payment that would exceed daily limit", () => {
  const r = evaluate(
    policy(),
    { destination: SUPPLIER, amountXlm: "3" },
    { now: NOW, spentTodayStroops: xlmToStroops("10") },
  );
  assert.equal(r.approved, false);
  assert.match(r.reason, /daily limit/);
});

test("rejects destination outside allowlist", () => {
  const r = evaluate(policy(), { destination: STRANGER, amountXlm: "1" }, { now: NOW });
  assert.equal(r.approved, false);
  assert.match(r.reason, /allowlist/);
});

test("rejects before validFrom and after validUntil", () => {
  const p = policy();
  assert.equal(evaluate(p, { destination: SUPPLIER, amountXlm: "1" }, { now: NOW - 86_400_000 }).approved, false);
  assert.equal(evaluate(p, { destination: SUPPLIER, amountXlm: "1" }, { now: NOW + 8 * 86_400_000 }).approved, false);
});

test("rejects zero, negative and malformed amounts", () => {
  const p = policy();
  for (const amountXlm of ["0", "-1", "abc", "1.12345678"]) {
    assert.equal(evaluate(p, { destination: SUPPLIER, amountXlm }, { now: NOW }).approved, false, amountXlm);
  }
});

test("stroop conversion is exact", () => {
  assert.equal(xlmToStroops("0.0000001"), 1n);
  assert.equal(stroopsToXlm(xlmToStroops("12.3400000")), "12.34");
});

test("createPolicy rejects garbage allowlist, junk dates, non-positive limits, inverted window", () => {
  const base = {
    perTxLimitXlm: "5", dailyLimitXlm: "12", allowlist: [SUPPLIER],
    validFrom: "2026-12-17T00:00:00Z", validUntil: "2026-12-24T00:00:00Z",
  };
  assert.throws(() => createPolicy({ ...base, allowlist: ["GARBAGE-NOT-A-KEY"] }), /not a valid Stellar public key/);
  assert.throws(() => createPolicy({ ...base, allowlist: ["G" + "A".repeat(55)] }), /not a valid Stellar public key/);
  assert.throws(() => createPolicy({ ...base, validUntil: "junk" }), /not a valid date/);
  assert.throws(() => createPolicy({ ...base, validFrom: "junk" }), /not a valid date/);
  assert.throws(() => createPolicy({ ...base, perTxLimitXlm: "0" }), /must be positive/);
  assert.throws(() => createPolicy({ ...base, dailyLimitXlm: "0" }), /must be positive/);
  assert.throws(() => createPolicy({ ...base, validFrom: base.validUntil, validUntil: base.validFrom }), /must be before/);
});

test("evaluate refuses an invalid destination address, never approves it", () => {
  const r = evaluate(policy(), { destination: "GARBAGE-NOT-A-KEY", amountXlm: "1" }, { now: NOW });
  assert.equal(r.approved, false);
  assert.match(r.reason, /invalid destination/);
  assert.equal(isValidPublicKey(SUPPLIER), true);
  assert.equal(isValidPublicKey(STRANGER), true);
  assert.equal(isValidPublicKey("G" + "A".repeat(55)), false);
});
