// 실행: node --test test/brief.test.js
// index.html 의 brief:start ~ brief:end 구간(오늘 브리핑이 뜨는 시각)을 꺼내 검증한다.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs"), path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const src = html.slice(html.indexOf("// brief:start"), html.indexOf("// brief:end"));
const fmt = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const { briefSlot, briefDue } = new Function("fmt", src + "\nreturn{briefSlot,briefDue};")(fmt);
const at = (h, m = 0, day = 15) => new Date(2026, 11, day, h, m);

test("7시 전에는 없고, 그 뒤로는 지난 칸 중 가장 늦은 것", () => {
  assert.equal(briefSlot(at(6, 59)), null);
  assert.deepEqual([7, 8, 9, 10, 11, 12, 15, 16, 17, 18, 23].map(h => briefSlot(at(h, 30)).slice(-2)),
    ["07", "08", "09", "09", "09", "12", "12", "16", "16", "18", "18"]);
});

test("닫은 칸은 다시 안 뜨고 다음 칸은 뜬다", () => {
  assert.equal(briefDue(at(7, 0), null), "2026-12-15-07");
  assert.equal(briefDue(at(7, 59), "2026-12-15-07"), null);
  assert.equal(briefDue(at(8, 0), "2026-12-15-07"), "2026-12-15-08");
});

test("늦게 열면 놓친 칸 중 가장 늦은 하나만, 다음 날은 다시 7시부터", () => {
  assert.equal(briefDue(at(13, 0), ""), "2026-12-15-12");
  assert.equal(briefDue(at(6, 0, 16), "2026-12-15-18"), null);
  assert.equal(briefDue(at(7, 0, 16), "2026-12-15-18"), "2026-12-16-07");
});
