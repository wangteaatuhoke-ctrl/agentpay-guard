import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeTxResultCode } from "../src/txresult.js";

test("decodes tx_bad_auth from TransactionResult XDR, null for garbage", () => {
  // TransactionResult{feeCharged:100, result:txBadAuth, ext:v0}
  assert.equal(decodeTxResultCode("AAAAAAAAAGT////6AAAAAA=="), "tx_bad_auth");
  assert.equal(decodeTxResultCode("not-xdr"), null);
  assert.equal(decodeTxResultCode(""), null);
  assert.equal(decodeTxResultCode(undefined), null);
});
