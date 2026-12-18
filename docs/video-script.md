# Demo video script — AgentPay Guard (60–90 seconds, animated v2)

Animated explainer (bright palette, moving agent/guard characters), not a
screen recording and not static slides. Numbers match the demo exactly
(policy: 5 XLM/tx, 12 XLM per UTC calendar day, supplier-only allowlist).
Never show a secret key. The rendered video is linked from the submission;
it is not stored in this repo.

| Sec | Visual | Narration (EN) | On-screen text |
|---|---|---|---|
| 0-8 | Hook: agent + guard characters, policy meter | "Your agent can pay. Who says no?" | AgentPay Guard — 5 XLM/tx, 12 XLM/day (UTC) |
| 8-20 | Scene 0: agent signs alone, network wall rejects | "Alone, the agent cannot pay. The account needs two signatures, and Stellar rejects one: tx_bad_auth." | tx_bad_auth — weight 1 < threshold 2 |
| 20-38 | Scene A: 2.5 XLM coin flows, guard co-signs, APPROVED stamp, explorer tx | "Inside the policy, the guard co-signs. The payment settles on Stellar testnet. Here is the transaction." | Paid 2.5 XLM — tx hash on explorer |
| 38-52 | Scene B: 10 XLM attempt hits per-tx cap, REJECTED stamp + audit log grows | "Above the limit, the guard refuses to sign. No transaction is submitted, and the refusal is logged with the rule that caused it." | Refused: per-transaction limit. No tx submitted |
| 52-63 | Scene C: stranger payee refused at allowlist gate | "A payee outside the allowlist is refused the same way." | Refused: payee not allowed |
| 63-78 | Guard restarts, state reloads showing 2.5 spent; Scene D pays 5 (7.5 total), Scene E refused | "Restart the guard and it still remembers the two point five already spent. Five more settles — seven point five total. One more split payment breaks the daily cap, so it is refused." | Restart-safe daily cap: 2.5 → 7.5 / 12 XLM |
| 78-90 | Audit log + repo | "Native Stellar multisig. No contract to deploy. The owner sets the policy; the agent works inside it." | AgentPay Guard — repo link |

Render notes: use the real tx hash from the recorded run; if the demo
changes, this script changes with it, not the other way around. Honest
scope line if time allows: demo holds both keys in one process; the
separated guard service is the next step.
