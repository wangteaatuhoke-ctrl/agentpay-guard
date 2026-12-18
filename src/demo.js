// AgentPay Guard — end-to-end testnet demo.
//
// Every run creates FRESH testnet keypairs, funds them with Friendbot,
// locks the agent account behind native multisig (agent weight 1 +
// guard weight 1, threshold 2), then runs six scenes (0/A/B/C/D/E):
//   0. agent signs alone      -> network rejects (threshold 2)
//   A. payment within policy  -> guard co-signs -> succeeds on-chain
//   B. payment over the limit -> guard refuses  -> no transaction
//   C. payment to a stranger  -> guard refuses  -> no transaction
//   D. after a guard restart (state reloaded from disk), pay 5 -> paid
//   E. pay 5 again            -> guard refuses: daily cap, no transaction
// Daily spend lives in a state file, so restarting the guard cannot
// reset the cap. The demo uses a fresh temp state file per run and
// deletes it at the end. Secrets live only in this process's memory and
// are never printed. Honest scope: BOTH keys (agent + guard) live in
// this one demo process; the separated co-signer deployment is not
// built yet (see README). Scene 0 only counts as proven when the
// decoded network result is exactly tx_bad_auth; any other error fails
// the demo with a nonzero exit code.

import { Keypair, Networks, TransactionBuilder, Operation, Asset, Horizon } from "@stellar/stellar-sdk";
import { createPolicy, stroopsToXlm } from "./policy.js";
import { createStateStore } from "./state.js";
import { createGuard } from "./guard.js";
import { decodeTxResultCode } from "./txresult.js";
import https from "node:https";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HORIZON = "https://horizon-testnet.stellar.org";
const FRIENDBOT = "https://friendbot.stellar.org";
const server = new Horizon.Server(HORIZON);
const explorer = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

// Submit via Soroban RPC sendTransaction, which answers immediately with
// PENDING, then poll getTransaction. (Horizon's submit endpoint holds the
// connection until the ledger closes; some proxies drop that socket.)
const RPC = "https://soroban-testnet.stellar.org";
function rpc(method, params) {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  return new Promise((resolve, reject) => {
    const req = https.request(RPC, {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
    }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.error) reject(new Error(`RPC ${method}: ${JSON.stringify(parsed.error)}`));
          else resolve(parsed.result);
        } catch (e) { reject(e); }
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}

async function submit(tx) {
  const hash = Buffer.from(tx.hash()).toString("hex");
  let resent = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const sent = await rpc("sendTransaction", { transaction: tx.toXDR() });
      if (sent.status === "ERROR") {
        const code = decodeTxResultCode(sent.errorResultXdr);
        const err = new Error(`network rejected tx at submission: ${code ?? "undecodable result"}`);
        err.resultCodes = { status: sent.status, resultCode: code, errorResultXdr: sent.errorResultXdr };
        throw err;
      }
      break;
    } catch (err) {
      if (err.resultCodes || resent) throw err;
      // A dropped socket does not tell us whether the tx landed. The hash
      // is known locally, so check the ledger before resending anything.
      resent = true;
      const landed = await pollTx(hash, 8);
      if (landed) return landed;
    }
  }
  const done = await pollTx(hash, 30);
  if (done) return done;
  throw new Error(`tx ${hash} not confirmed within 60s`);
}

async function pollTx(hash, tries) {
  for (let i = 0; i < tries; i++) {
    try {
      const got = await rpc("getTransaction", { hash });
      if (got.status === "SUCCESS") return { hash, ledger: got.ledger };
      if (got.status === "FAILED") {
        const code = decodeTxResultCode(got.resultXdr);
        const err = new Error(`tx failed on-chain: ${code ?? "undecodable result"}`);
        err.resultCodes = { status: got.status, resultCode: code, resultXdr: got.resultXdr };
        throw err;
      }
    } catch (err) {
      if (err.resultCodes) throw err;
      // transient socket error while polling: keep polling
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}

async function fund(keypair, label) {
  const res = await fetch(`${FRIENDBOT}/?addr=${encodeURIComponent(keypair.publicKey())}`);
  if (!res.ok) throw new Error(`Friendbot failed for ${label}: HTTP ${res.status}`);
  console.log(`  funded ${label}: ${keypair.publicKey()}`);
}

async function buildTx(sourcePublicKey, operations) {
  const account = await server.loadAccount(sourcePublicKey);
  let builder = new TransactionBuilder(account, {
    fee: "1000",
    networkPassphrase: Networks.TESTNET,
  });
  for (const op of operations) builder = builder.addOperation(op);
  return builder.setTimeout(180).build();
}

const agent = Keypair.random();    // the AI agent's key (master, weight 1)
const guard = Keypair.random();    // policy co-signer key (weight 1)
const supplier = Keypair.random(); // allowlisted payee
const stranger = Keypair.random(); // not allowlisted

console.log("AgentPay Guard — Stellar testnet demo\n");
console.log("1. Creating and funding fresh testnet accounts (Friendbot)…");
await fund(agent, "agent account");
await fund(supplier, "supplier (allowlisted)");
console.log(`  guard signer (no funds needed): ${guard.publicKey()}`);

console.log("\n2. Locking agent account behind multisig (agent 1 + guard 1, threshold 2)…");
const setupTx = await buildTx(agent.publicKey(), [
  Operation.setOptions({
    masterWeight: 1,
    lowThreshold: 2,
    medThreshold: 2,
    highThreshold: 2,
    signer: { ed25519PublicKey: guard.publicKey(), weight: 1 },
  }),
]);
setupTx.sign(agent);
const setup = await submit(setupTx);
console.log(`  multisig set: ${setup.hash}\n  ${explorer(setup.hash)}`);

const now = Date.now();
const policy = createPolicy({
  perTxLimitXlm: "5",
  dailyLimitXlm: "12",
  allowlist: [supplier.publicKey()],
  validFrom: new Date(now - 60_000).toISOString(),
  validUntil: new Date(now + 7 * 86_400_000).toISOString(),
});
const stateDir = mkdtempSync(join(tmpdir(), "agentpay-demo-"));
const statePath = join(stateDir, "state.json");
let guardService = createGuard({ policy, store: createStateStore(statePath) });
console.log(`  guard state file (daily cap survives restart): ${statePath}`);
console.log("\nPolicy: max 5 XLM/tx, max 12 XLM per UTC calendar day, allowlist = supplier only, valid 7 days.");

async function attemptPayment(label, destination, amountXlm) {
  console.log(`\n${label}: agent wants to pay ${amountXlm} XLM -> ${destination.slice(0, 8)}…`);
  const verdict = guardService.evaluatePayment({ destination, amountXlm });
  if (!verdict.approved) {
    guardService.recordRefused({ scene: label, destination, amountXlm, reason: verdict.reason });
    console.log(`  GUARD REFUSED to co-sign: ${verdict.reason}. No transaction was submitted.`);
    return null;
  }
  console.log("  guard approved, co-signing…");
  const tx = await buildTx(agent.publicKey(), [
    Operation.payment({ destination, asset: Asset.native(), amount: amountXlm }),
  ]);
  tx.sign(agent, guard);
  const result = await submit(tx);
  guardService.recordPaid({ scene: label, destination, amountXlm, txHash: result.hash });
  console.log(`  PAID on-chain: ${result.hash}\n  ${explorer(result.hash)}`);
  return result.hash;
}

// Scene 0 first: prove the network itself stops the agent alone.
// Without this, guard refusals look like a plain if-statement.
console.log("\nScene 0 (agent tries alone, bypassing the guard)…");
try {
  const tx = await buildTx(agent.publicKey(), [
    Operation.payment({ destination: supplier.publicKey(), asset: Asset.native(), amount: "1" }),
  ]);
  tx.sign(agent); // only weight 1 of the required threshold 2
  await submit(tx);
  console.log("  UNEXPECTED: solo payment succeeded — multisig is NOT enforced!");
  process.exitCode = 1;
} catch (err) {
  const code = err.resultCodes?.resultCode ?? null;
  if (code === "tx_bad_auth") {
    guardService.recordAudit({ scene: "Scene 0", destination: supplier.publicKey(), amountXlm: "1", decision: "REJECTED BY NETWORK", detail: "tx_bad_auth: single signature weight 1 < threshold 2" });
    console.log("  network rejected the solo payment: tx_bad_auth (weight 1 < threshold 2) — protocol-level rejection, decoded from the submission result.");
  } else {
    guardService.recordAudit({ scene: "Scene 0", destination: supplier.publicKey(), amountXlm: "1", decision: "DEMO ERROR", detail: `expected tx_bad_auth, got ${code ?? err.message}` });
    console.error(`  DEMO FAILED: scene 0 expected tx_bad_auth, got ${code ?? err.message}. Not counting this as proof.`);
    process.exitCode = 1;
  }
}

const hashA = await attemptPayment("Scene A (within policy)", supplier.publicKey(), "2.5");
await attemptPayment("Scene B (over per-tx limit)", supplier.publicKey(), "10");
await attemptPayment("Scene C (stranger, not allowlisted)", stranger.publicKey(), "1");

// Restart the guard: new objects, same state file. The daily cap must
// remember the 2.5 XLM already spent — splitting across restarts fails.
console.log("\nGuard restart: reloading state from disk…");
guardService = createGuard({ policy, store: createStateStore(statePath) });
console.log(`  spent today after restart: ${stroopsToXlm(guardService.spentTodayStroops())} / 12 XLM (persisted)`);
const hashD = await attemptPayment("Scene D (after restart, 5 XLM)", supplier.publicKey(), "5");
await attemptPayment("Scene E (split payment, daily cap)", supplier.publicKey(), "5");

console.log("\nGuard audit log (every decision, with the rule that caused it):");
for (const e of guardService.auditLog()) {
  console.log(`  ${e.time}  ${e.scene.padEnd(34)} ${e.amountXlm.padStart(5)} XLM -> ${e.destination.slice(0, 8)}…  ${e.decision}: ${e.detail}`);
}
console.log(`  spent today: ${stroopsToXlm(guardService.spentTodayStroops())} / 12 XLM`);

rmSync(stateDir, { recursive: true, force: true });
console.log("\nDone. The agent alone cannot move funds; every payment needs the guard,");
console.log("and the guard only co-signs inside the owner's policy.");
console.log("(Demo scope: both keys lived in this one process; see README for the deployment gap.)");
if (hashA) console.log(`Proof payment A: ${explorer(hashA)}`);
if (hashD) console.log(`Proof payment D (after restart): ${explorer(hashD)}`);
