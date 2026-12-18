import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGuardApi } from "../src/api.js";
import { createGuard } from "../src/guard.js";
import { createPolicy } from "../src/policy.js";
import { createStateStore } from "../src/state.js";

const SUPPLIER = "GDLN5KTGYCLEPZUGR7ICZTFAAP7BHYCMCWTS3227J2RTKLZWY5FEO4TI";
const STRANGER = "GBDB2YFVOHOOS5L54EXXQJLFUMT3WBQMMMXZD4ZU25IQ6B2OK2OI6DWS";
let server;
let base;

before(async () => {
  const now = Date.now();
  const policy = createPolicy({
    perTxLimitXlm: "5",
    dailyLimitXlm: "12",
    allowlist: [SUPPLIER],
    validFrom: new Date(now - 60_000).toISOString(),
    validUntil: new Date(now + 7 * 86_400_000).toISOString(),
  });
  const path = join(mkdtempSync(join(tmpdir(), "agentpay-api-")), "state.json");
  const guard = createGuard({ policy, store: createStateStore(path) });
  guard.recordPaid({ scene: "seed", destination: SUPPLIER, amountXlm: "7.5", txHash: "seed" });
  server = createGuardApi({
    guard,
    policySummary: { perTxLimitXlm: "5", dailyLimitXlm: "12", allowlist: [SUPPLIER] },
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

test("GET /health and /policy report persisted spend", async () => {
  const health = await (await fetch(`${base}/health`)).json();
  assert.equal(health.ok, true);
  const policy = await (await fetch(`${base}/policy`)).json();
  assert.equal(policy.spentTodayXlm, "7.5");
  assert.equal(policy.dailyLimitXlm, "12");
});

test("POST /evaluate approves inside policy, refuses over daily cap and stranger", async () => {
  const post = async (body) => (await fetch(`${base}/evaluate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })).json();

  assert.equal((await post({ destination: SUPPLIER, amountXlm: "2.5" })).approved, true);

  const overDaily = await post({ destination: SUPPLIER, amountXlm: "5" });
  assert.equal(overDaily.approved, false);
  assert.match(overDaily.reason, /daily limit/);

  const stranger = await post({ destination: STRANGER, amountXlm: "1" });
  assert.equal(stranger.approved, false);
  assert.match(stranger.reason, /allowlist/);
});

test("POST /evaluate rejects malformed requests", async () => {
  const res = await fetch(`${base}/evaluate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(res.status, 400);
});

test("POST /evaluate records its decision in the audit log but adds no spend", async () => {
  const before = (await (await fetch(`${base}/audit`)).json()).audit.length;
  const res = await fetch(`${base}/evaluate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ destination: SUPPLIER, amountXlm: "1" }),
  });
  assert.equal((await res.json()).approved, true);
  const audit = (await (await fetch(`${base}/audit`)).json()).audit;
  assert.equal(audit.length, before + 1);
  assert.equal(audit[audit.length - 1].decision, "EVALUATE_APPROVED");
  const policy = await (await fetch(`${base}/policy`)).json();
  assert.equal(policy.spentTodayXlm, "7.5"); // evaluation is not a payment
  assert.equal(policy.stateFile, undefined); // state path is not leaked
});

test("POST /evaluate rejects an oversized body", async () => {
  const res = await fetch(`${base}/evaluate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ destination: SUPPLIER, amountXlm: "1", pad: "x".repeat(20_000) }),
  });
  assert.equal(res.status, 413);
});
