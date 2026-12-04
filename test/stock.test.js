// 실행: node --test test/stock.test.js
const test = require("node:test");
const assert = require("node:assert");
const { mapQuote } = require("../api/stock.js")._internal;

test("네이버 시세 응답을 숫자로 바꾼다", () => {
  const q = mapQuote({ datas: [{ closePrice: "190,900", compareToPreviousClosePrice: "-10,100", fluctuationsRatio: "-5.02", marketStatus: "CLOSE", localTradedAt: "2026-12-04T15:30:00+09:00" }] });
  assert.deepEqual(q, { price: 190900, change: -10100, rate: -5.02, open: false, at: "2026-12-04T15:30:00+09:00" });
});
test("모양이 다르거나 값이 비면 null", () => {
  assert.equal(mapQuote({}), null);
  assert.equal(mapQuote({ datas: [{ closePrice: "", compareToPreviousClosePrice: "0", fluctuationsRatio: "0" }] }), null);
});
