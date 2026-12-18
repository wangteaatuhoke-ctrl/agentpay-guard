// Small guard HTTP API: policy evaluation + audit log. No keys, no signing.
//
//   AGENTPAY_ALLOWLIST="G...,G..." npm run guard
//   curl localhost:4174/health
//   curl localhost:4174/policy
//   curl -X POST localhost:4174/evaluate \
//     -H 'content-type: application/json' \
//     -d '{"destination":"G...","amountXlm":"2.5"}'
//   curl localhost:4174/audit
//
// Configuration (environment):
//   AGENTPAY_ALLOWLIST   comma-separated destination public keys (required,
//                        each must be a valid Stellar public key)
//   AGENTPAY_PER_TX_XLM  default 5
//   AGENTPAY_DAILY_XLM   default 12 (per UTC calendar day)
//   AGENTPAY_VALID_FROM / AGENTPAY_VALID_UNTIL
//                        fixed ISO validity window; use these for a real
//                        expiry. Without them the window starts at process
//                        start and lasts AGENTPAY_VALID_DAYS (default 7),
//                        so restarting the API would restart the window.
//   AGENTPAY_STATE       state file path, default ./.agentpay-state.json
//   PORT                 default 4174
//
// Honest scope: evaluation only. /evaluate records its decision in the
// audit log but records NO spend and co-signs nothing; the daily cap here
// reflects payments recorded by the co-signing path, not evaluations.
// The verdict covers destination + native XLM amount only and is not
// bound to a transaction XDR. Binds to 127.0.0.1; /policy shows the
// allowlist, so keep it on localhost. Body limit 16 KB, no rate limit.

import { createServer } from "node:http";
import { createPolicy, stroopsToXlm } from "./policy.js";
import { createStateStore } from "./state.js";
import { createGuard } from "./guard.js";

const MAX_BODY_BYTES = 16 * 1024;

export function createGuardApi({ guard, policySummary }) {
  function send(res, status, body) {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body, null, 2) + "\n");
  }

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if (req.method === "GET" && url.pathname === "/health") {
        return send(res, 200, { ok: true, service: "agentpay-guard" });
      }
      if (req.method === "GET" && url.pathname === "/policy") {
        return send(res, 200, {
          ...policySummary,
          spentTodayXlm: stroopsToXlm(guard.spentTodayStroops()),
          dailyCapBasis: "UTC calendar day; spend recorded by the co-signing path, evaluations do not add spend",
        });
      }
      if (req.method === "GET" && url.pathname === "/audit") {
        return send(res, 200, { audit: guard.auditLog() });
      }
      if (req.method === "POST" && url.pathname === "/evaluate") {
        let raw = "", size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > MAX_BODY_BYTES) return send(res, 413, { error: "request body too large (16 KB limit)" });
          raw += chunk;
        }
        let body;
        try { body = JSON.parse(raw || "{}"); }
        catch { return send(res, 400, { error: "invalid JSON body" }); }
        if (!body.destination || body.amountXlm === undefined) {
          return send(res, 400, { error: "destination and amountXlm are required" });
        }
        const verdict = guard.evaluatePayment(
          { destination: String(body.destination), amountXlm: String(body.amountXlm) },
          Date.now(),
          { audit: true, scene: "api /evaluate" },
        );
        return send(res, 200, verdict);
      }
      return send(res, 404, { error: "not found", routes: ["/health", "/policy", "/evaluate", "/audit"] });
    } catch (err) {
      return send(res, 500, { error: String(err.message ?? err) });
    }
  });
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const allowlist = (process.env.AGENTPAY_ALLOWLIST ?? "")
    .split(",").map((s) => s.trim()).filter(Boolean);
  if (allowlist.length === 0) {
    console.error("Set AGENTPAY_ALLOWLIST to comma-separated destination public keys.");
    process.exit(1);
  }
  const now = Date.now();
  const validDays = Number(process.env.AGENTPAY_VALID_DAYS ?? 7);
  if (!Number.isFinite(validDays) || validDays <= 0) {
    console.error("AGENTPAY_VALID_DAYS must be a positive number.");
    process.exit(1);
  }
  const fixedWindow = Boolean(process.env.AGENTPAY_VALID_FROM || process.env.AGENTPAY_VALID_UNTIL);
  const validFrom = process.env.AGENTPAY_VALID_FROM ?? new Date(now - 60_000).toISOString();
  const validUntil = process.env.AGENTPAY_VALID_UNTIL ?? new Date(now + validDays * 86_400_000).toISOString();
  const perTxLimitXlm = process.env.AGENTPAY_PER_TX_XLM ?? "5";
  const dailyLimitXlm = process.env.AGENTPAY_DAILY_XLM ?? "12";
  let policy;
  try {
    policy = createPolicy({ perTxLimitXlm, dailyLimitXlm, allowlist, validFrom, validUntil });
  } catch (err) {
    console.error(`Invalid guard policy: ${err.message}`);
    process.exit(1);
  }
  if (!fixedWindow) {
    console.warn("Warning: no AGENTPAY_VALID_FROM/AGENTPAY_VALID_UNTIL set; the validity window starts now and restarts with the process. Set a fixed window for a real expiry.");
  }
  const store = createStateStore(process.env.AGENTPAY_STATE ?? ".agentpay-state.json");
  const guard = createGuard({ policy, store });
  const port = Number(process.env.PORT ?? 4174);
  createGuardApi({
    guard,
    policySummary: { perTxLimitXlm, dailyLimitXlm, allowlist, validFrom, validUntil },
  }).listen(port, "127.0.0.1", () =>
    console.log(`AgentPay Guard API: http://127.0.0.1:${port} (evaluation only, no co-signing)`));
}
