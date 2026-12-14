// 실행: node --test test/keywords.test.js
// index.html 의 kw:start ~ kw:end 구간(제목에서 키워드 뽑기)을 꺼내 검증한다.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs"), path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const src = html.slice(html.indexOf("// kw:start"), html.indexOf("// kw:end"));
const { kwHit, todoKeywords } = new Function(src + "\nreturn{kwHit,todoKeywords};")();
const T = (...titles) => titles.map((title, i) => ({ id: i, title }));

test("두 건 이상에 나오는 낱말만, 건수 많은 순", () => {
  const k = todoKeywords(T("논문 수정", "논문을 투고", "IR 자료 수정", "논문심사 답변", "점심"));
  assert.deepEqual(k.map(x => [x.l, x.n]), [["논문", 3], ["수정", 2]]);
});

test("영문은 낱말 전체가 같아야 하고 대소문자는 가리지 않는다", () => {
  const k = todoKeywords(T("IR 자료", "ir 덱 first draft", "first"));
  assert.deepEqual(k.map(x => [x.l, x.n]), [["first", 2], ["IR", 2]]);
  assert.equal(kwHit("first draft", "ir"), false);
});

test("숫자만인 낱말, 한 글자, 빈 제목은 키워드가 아니다", () => {
  assert.deepEqual(todoKeywords(T("12-05 일", "12-05 일", "", undefined)), []);
});

test("IL-1α 와 IL-1β 는 다른 키워드", () => {
  assert.equal(kwHit("IL-1β 실험", "il-1α"), false);
  assert.equal(kwHit("IL-1α 실험", "il-1α"), true);
});
