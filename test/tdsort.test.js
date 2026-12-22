// 실행: node --test test/tdsort.test.js
// index.html 의 tdsort:start tdsort:end 구간(할일 정렬)을 꺼내 검증한다.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs"), path = require("node:path");
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const src = html.slice(html.indexOf("// tdsort:start"), html.indexOf("// tdsort:end"));
const { sortTodos } = new Function(src + "\nreturn{sortTodos};")();
const RANK = { high: 0, medium: 1, low: 2 };
// 저장 순서는 등록 순서(오래된 것이 앞)
const L = [
  { id: "a", createdDate: "2026-12-01", priority: "high", dueDate: "2026-12-30" },
  { id: "b", createdDate: "2026-12-20", priority: "low", dueDate: "" },
  { id: "c", createdDate: "2026-12-22", priority: "medium", dueDate: "2026-12-25" },
  { id: "d", createdDate: "2026-12-22", priority: "high", dueDate: "2026-12-25" },
];
const ids = (m) => sortTodos(L, m, RANK).map((t) => t.id).join("");
test("최근 등록: 최근 날짜가 위, 같은 날은 늦게 넣은 것이 위", () => assert.equal(ids("recent"), "dcba"));
test("중요도: 같은 중요도 안에서는 최근 등록이 위", () => assert.equal(ids("priority"), "dacb"));
test("마감일: 빠른 마감이 위, 같은 마감은 최근 등록이 위, 마감 없음은 맨 아래", () => assert.equal(ids("due"), "dcab"));
test("원본 배열을 바꾸지 않는다", () => { sortTodos(L, "recent", RANK); assert.equal(L[0].id, "a"); });
