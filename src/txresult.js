// Decode a Stellar TransactionResult XDR (base64) into its result code
// string, e.g. "tx_bad_auth". Returns null when the XDR cannot be decoded,
// so callers never mistake an undecodable error for a specific rejection.
import { xdr } from "@stellar/stellar-sdk";

export function decodeTxResultCode(resultXdrBase64) {
  if (!resultXdrBase64 || typeof resultXdrBase64 !== "string") return null;
  try {
    const parsed = xdr.TransactionResult.fromXDR(resultXdrBase64, "base64");
    const code = JSON.parse(JSON.stringify(parsed.result));
    return typeof code === "string" ? code : null;
  } catch {
    return null;
  }
}
