// Policy engine: pure, dependency-free, fully unit-tested.
// Amounts are handled in stroops (1 XLM = 10_000_000 stroops) as BigInt
// so limit checks never suffer float rounding. "Per day" means per UTC
// calendar day (see src/state.js utcDayKey), not a rolling 24 hours.

export const STROOPS_PER_XLM = 10_000_000n;

export function xlmToStroops(xlm) {
  const s = String(xlm).trim();
  if (!/^\d+(\.\d{1,7})?$/.test(s)) throw new Error(`invalid XLM amount: ${xlm}`);
  const [whole, frac = ""] = s.split(".");
  return BigInt(whole) * STROOPS_PER_XLM + BigInt(frac.padEnd(7, "0"));
}

export function stroopsToXlm(stroops) {
  const v = BigInt(stroops);
  const whole = v / STROOPS_PER_XLM;
  const frac = String(v % STROOPS_PER_XLM).padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

// Stellar public key (StrKey) validation without dependencies: base32,
// version byte 48 (ed25519 public key), CRC16-XModem checksum.
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function isValidPublicKey(key) {
  if (typeof key !== "string" || key.length !== 56) return false;
  let bits = 0, value = 0;
  const bytes = [];
  for (const ch of key) {
    const idx = B32.indexOf(ch);
    if (idx < 0) return false;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((value >>> bits) & 0xff); }
  }
  if (bytes.length !== 35 || bytes[0] !== 48) return false;
  let crc = 0;
  for (const b of bytes.slice(0, 33)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return bytes[33] === (crc & 0xff) && bytes[34] === ((crc >> 8) & 0xff);
}

/**
 * @param {object} policy
 * @param {string} policy.perTxLimitXlm   max per single payment (must be > 0)
 * @param {string} policy.dailyLimitXlm   max per UTC calendar day (must be > 0)
 * @param {string[]} policy.allowlist     destination public keys (valid StrKeys)
 * @param {string} policy.validFrom       ISO timestamp
 * @param {string} policy.validUntil      ISO timestamp, after validFrom
 */
export function createPolicy(policy) {
  if (!Array.isArray(policy.allowlist) || policy.allowlist.length === 0) {
    throw new Error("policy.allowlist must be a non-empty array");
  }
  for (const key of policy.allowlist) {
    if (!isValidPublicKey(key)) {
      throw new Error(`policy.allowlist entry is not a valid Stellar public key: ${key}`);
    }
  }
  const perTxLimit = xlmToStroops(policy.perTxLimitXlm);
  const dailyLimit = xlmToStroops(policy.dailyLimitXlm);
  if (perTxLimit <= 0n) throw new Error("policy.perTxLimitXlm must be positive");
  if (dailyLimit <= 0n) throw new Error("policy.dailyLimitXlm must be positive");
  const validFrom = Date.parse(policy.validFrom);
  const validUntil = Date.parse(policy.validUntil);
  if (!Number.isFinite(validFrom)) throw new Error(`policy.validFrom is not a valid date: ${policy.validFrom}`);
  if (!Number.isFinite(validUntil)) throw new Error(`policy.validUntil is not a valid date: ${policy.validUntil}`);
  if (validFrom >= validUntil) throw new Error("policy.validFrom must be before policy.validUntil");
  return Object.freeze({
    perTxLimit, dailyLimit,
    allowlist: new Set(policy.allowlist),
    validFrom, validUntil,
  });
}

/**
 * Decide whether the guard may co-sign a payment. Native XLM amount and
 * destination only; asset, memo and other operations are not checked here.
 */
export function evaluate(policy, payment, state = {}) {
  const now = state.now ?? Date.now();
  const spentToday = state.spentTodayStroops ?? 0n;
  let amount;
  try { amount = xlmToStroops(payment.amountXlm); }
  catch { return { approved: false, reason: "invalid amount" }; }
  if (amount <= 0n) return { approved: false, reason: "amount must be positive" };
  if (!isValidPublicKey(payment.destination)) {
    return { approved: false, reason: "invalid destination address" };
  }
  if (now < policy.validFrom) return { approved: false, reason: "policy not yet valid" };
  if (now > policy.validUntil) return { approved: false, reason: "policy expired" };
  if (!policy.allowlist.has(payment.destination)) {
    return { approved: false, reason: "destination not in allowlist" };
  }
  if (amount > policy.perTxLimit) {
    return { approved: false, reason: `exceeds per-transaction limit ${stroopsToXlm(policy.perTxLimit)} XLM` };
  }
  if (spentToday + amount > policy.dailyLimit) {
    return { approved: false, reason: `exceeds daily limit ${stroopsToXlm(policy.dailyLimit)} XLM (already spent ${stroopsToXlm(spentToday)} XLM today, UTC calendar day)` };
  }
  return { approved: true };
}
