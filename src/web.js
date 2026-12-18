// Minimal static server for the explainer page. No dependencies.
// Run: npm run web  ->  http://127.0.0.1:4173 (localhost only)
// Port: AGENTPAY_WEB_PORT (default 4173), deliberately separate from the
// guard API port so one environment cannot collide the two servers.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const page = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "index.html");
const port = Number(process.env.AGENTPAY_WEB_PORT ?? 4173);

createServer(async (_req, res) => {
  try {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(await readFile(page));
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(port, "127.0.0.1", () => console.log(`AgentPay Guard page: http://127.0.0.1:${port}`));
