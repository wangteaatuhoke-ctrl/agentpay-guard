# AgentPay Guard

**A spending guard for AI agents on Stellar, built on native multisig. No contract to deploy.**

Proof it runs (Stellar testnet, 17 Dec 2026):

- Multisig setup tx: [602790edcae732da9d0c9cfe636037a4cdf395bef5ce638641a0952dca6cb8d0](https://stellar.expert/explorer/testnet/tx/602790edcae732da9d0c9cfe636037a4cdf395bef5ce638641a0952dca6cb8d0)
- Guard co-signed payment, 2.5 XLM: [f280f4b0ec8534350ab9f4dafeac0be3a2cee685252534ad4574e15b9bece561](https://stellar.expert/explorer/testnet/tx/f280f4b0ec8534350ab9f4dafeac0be3a2cee685252534ad4574e15b9bece561)
- After a guard restart (state reloaded from disk), 5 XLM paid: [1bcc29ca6cd9dd85c1f5f482ba796907c66aa46d7a29bc965b6c2b5f2e12d41e](https://stellar.expert/explorer/testnet/tx/1bcc29ca6cd9dd85c1f5f482ba796907c66aa46d7a29bc965b6c2b5f2e12d41e)
- Agent account: `GCSZMMHEXVUF4LCAEZT26VM6WCNCEA4DADC4L66JZWGXJCWAHUIEOBIR`
- The agent signing alone is rejected by the network itself with
  `tx_bad_auth`: one signature of weight 1 against a threshold of 2.
  Scene 0 of the demo reproduces this on every run, decodes the network
  result, and only counts the scene as proven when the decoded code is
  exactly `tx_bad_auth` — any other error fails the demo. Protocol-level
  rejection, not an application log line.

## What is actually built (read this before the claims below)

Three pieces run today: a tested policy engine (`src/policy.js`), an
end-to-end testnet demo (`src/demo.js`), and a 127.0.0.1-only guard API
(`src/api.js`) plus explainer page (`public/index.html`). In the demo,
**both keys — agent and guard co-signer — live in the one demo process**,
and the API holds no key and does not co-sign; it evaluates payments and
logs each decision. The separated deployment — agent process holding only
the agent key, guard service holding only the guard key and co-signing
after the same policy check — is the design this proves out, but it is
**not built yet**. Claims below about what the agent "cannot" do describe
the multisig threshold (enforced by Stellar today) and, where policy is
concerned, that separated deployment.

## How to run

One command, from a clean clone (Node ≥ 20):

```bash
npm ci && npm run demo   # full testnet demo, fresh accounts every run
```

More:

```bash
npm test       # 19 unit tests: policy, persistent state, guard API, tx result decoding
npm run web    # explainer page at http://127.0.0.1:4173
AGENTPAY_ALLOWLIST="GABC...XYZ,GDEF...UVW" npm run guard  # required: comma-separated valid Stellar public keys (no fallback; empty = exit with error); API at http://127.0.0.1:4174
```

No `.env`, no manual setup: the demo creates fresh testnet keypairs,
funds them with Friendbot, and never prints a secret. The guard API is
evaluation-only: it holds no key, does not co-sign, answers whether a
payment fits the policy, and logs that decision to the audit log. An
evaluation records no spend, so the API's daily cap reflects payments
recorded by the co-signing path, not evaluations.

## The problem, concretely

A small online-shop owner lets an AI agent pay suppliers and paid APIs on
Stellar. Today that means handing the agent a wallet key. A confused or
hijacked agent can drain it in one transaction, pay the wrong address, or
loop a purchase all night. The owner wants: *at most 5 XLM per payment,
12 XLM per UTC calendar day, only these payees, only this week* — enforced
by a co-signer the agent does not control.

| | Wallet with a small balance | With AgentPay Guard |
|---|---|---|
| Agent goes rogue | Loses the whole balance | Guard refuses; no transaction is submitted |
| Payee control | None | Allowlist; strangers refused |
| Daily cap | Top up by hand and hope | 12 XLM per UTC calendar day, enforced per co-signature, survives guard restarts |
| Expiry | None | Policy validity window |
| Record of refusals | None | Audit log naming the rule that refused |
| Custody | Agent holds the only key | Agent key alone is weight 1 of threshold 2; the guard holds the second signature |

Why now: autonomous payment agents and machine-to-machine payment
patterns such as x402 are arriving, and builders face an awkward choice
today — hand the agent full custody of a wallet and accept that a
confused or hijacked agent can drain it, or write a custom Soroban smart
account before any payment can be fenced. AgentPay Guard bridges
that gap with primitives Stellar already has: one `setOptions`
transaction adds the guard signer and raises the threshold to 2, so an
existing classic account can be fenced in place, with no migration and
no contract to deploy. The trade-off is stated below: the guard is a
centralized co-signer and the policy runs off-chain.

## How it works

1. The agent's classic Stellar account gets a second signer — the guard —
   and its thresholds are raised to 2 (`setOptions`: agent weight 1,
   guard weight 1, low/med/high threshold 2). One transaction, no contract.
2. The owner sets a policy: per-transaction cap, daily cap (UTC calendar
   day), payee allowlist, validity window (`src/policy.js`, pure and
   unit-tested, amounts in stroops via BigInt — no float rounding on
   limits; allowlist entries, limits and dates are validated, invalid
   policies are rejected at construction).
3. For each payment the agent asks the guard to co-sign. The guard
   evaluates the policy and either co-signs or refuses and logs why.
   (In this build that co-signing happens inside the demo process; the
   API exposes the same evaluation + audit log without the key.)
4. The agent alone cannot pay: weight 1 < threshold 2, so Stellar itself
   rejects a single-signature payment with `tx_bad_auth`. The demo proves
   this in scene 0, then shows a payment inside policy settling on
   testnet, then refusals where no transaction is submitted.

Demo policy: max 5 XLM/tx, max 12 XLM per UTC calendar day, supplier-only
allowlist, valid 7 days. Scenes: agent alone 1 XLM → rejected by the
network (`tx_bad_auth`); pay 2.5 XLM → paid; pay 10 XLM → refused
(per-transaction cap); pay a stranger 1 XLM → refused (allowlist); guard
restarts and reloads its state file (2.5 XLM spent, remembered); pay
5 XLM → paid (7.5 total); pay 5 XLM again → refused (daily cap 12).
Splitting payments, including across guard restarts, does not reset the cap.

Daily spend and the audit log persist in a JSON state file
(`src/state.js`, atomic writes, stroop-exact; a settled payment and its
audit entry are written in one save). A corrupt state file does not reset
the cap: reads throw, so decisions fail closed per request. One guard
process must own the state file — there is no inter-process lock, and two
guard processes sharing one file can overwrite each other. The demo
creates one fresh temp state file when `npm run demo` starts; inside
that single run, the guard restart re-instantiates the guard pointing at
the same temp state file, which is how the daily cap survives the
restart. The temp file is deleted when the demo ends. The guard API
(`src/api.js`) uses `./.agentpay-state.json` by default
(`AGENTPAY_STATE` to override, gitignored).

Guard API (127.0.0.1 only, no keys, evaluation + audit only):
`GET /health`, `GET /policy`, `POST /evaluate {destination, amountXlm}`,
`GET /audit`. `/evaluate` logs its decision but records no spend and
co-signs nothing. Set `AGENTPAY_VALID_FROM`/`AGENTPAY_VALID_UNTIL` for a
fixed expiry window; without them the window starts at process start
(7 days by default) and restarts with the process.

## Honest limits and prior art

Spending limits, allowlists, and policy co-signers for agents already
exist — including on Stellar, where Soroban smart-account approaches
enforce caps on-chain. This build does not claim a new primitive.

The twist here is simplicity and transparency: native multisig on a
classic account, so an existing Stellar account can be fenced in today
with one `setOptions` transaction and no contract to deploy or audit,
plus a human-readable audit log of every guard decision.

Trade-offs, stated plainly:

- The guard is a single centralized co-signer in this version. The
  two-signature threshold is enforced by Stellar; the policy itself is
  enforced by the guard, off-chain. This is **not** trustless and **not**
  on-chain policy enforcement.
- Deployment gap: both keys live in the demo process and the API does
  not co-sign. Until the guard runs as its own service holding only the
  guard key, "the agent cannot edit the policy" is a property of the
  intended deployment, not of the demo process.
- An evaluation verdict covers destination + native XLM amount only. It
  is not bound to a specific transaction XDR, asset, memo, or operation
  set, so a deployed guard must check the exact transaction it signs.
- Native XLM payments only, to payees that are existing funded accounts.
  Other assets and operations are not fenced by this policy. The cap
  counts the payment amount; the transaction fee sits outside the cap.
- If the guard is down, the agent cannot pay at all. That is deliberate:
  it fails closed. **If the guard key is lost permanently, the funds stay
  locked** — threshold 2 with agent 1 + guard 1 has no built-in recovery.
  Before real funds: keep an offline backup of the guard key, or add an
  owner-held recovery signer (for example weight 2, kept offline) so the
  owner can un-fence the account. Neither is built into this demo.
- Splitting payments does not help an agent: the per-transaction cap and
  the daily cap both apply, and daily spend persists across guard
  restarts in a local state file. That file is only as trustworthy as the
  machine the guard runs on — whoever can edit it can rewrite the
  ledger. It is not a substitute for on-chain policy.
- Testnet only, not audited, not production-ready for mainnet funds.
- Roadmap: separated guard service that co-signs, a Soroban smart-account
  version where the policy itself lives on-chain, and x402/MPP endpoint
  payments behind the same policy.

## Layout

```
src/policy.js   policy engine (pure, tested, validates its inputs)
src/state.js    persistent daily-spend ledger + audit log (JSON file, single-process)
src/guard.js    guard decision path: policy + state, restart-safe daily cap
src/api.js      guard HTTP API: /health, /policy, /evaluate, /audit (evaluation only)
src/txresult.js decodes Stellar result codes (e.g. tx_bad_auth) from XDR
src/demo.js     end-to-end testnet demo, scenes 0/A/B/C/D/E + audit log
src/web.js      zero-dependency static server for the explainer page
public/         explainer page with an interactive policy simulator (simulation only)
test/           node:test unit tests (policy, state, API, tx result) — 19 tests
docs/           demo video script (the video itself is linked from the submission, not stored here)
```

Built during the Stellar Hacks: Full Orbit submission period.
MIT licensed.
