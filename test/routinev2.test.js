// 실행: node --test test/routinev2.test.js
// index.html 의 routinev2:start routinev2:end 구간(루틴 기본값과 개편 적용)을 꺼내 검증한다.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs"), path = require("node:path");
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const src = html.slice(html.indexOf("// routinev2:start"), html.indexOf("// routinev2:end"));
const { routineV2, withWeekly, DEFAULT_ROUTINES } = new Function(src + "\nreturn{routineV2,withWeekly,DEFAULT_ROUTINES};")();
// 개편 전 목록: 예전 기본 6개, 직접 넣은 매일 루틴 하나, 요일 루틴 셋(직접 넣은 금요일 포함)
const OLD = [
  { id: "exercise", label: "운동 30분 이상", short: "운동" },
  { id: "english1", label: "영어공부 1", short: "영어1" },
  { id: "english2", label: "영어공부 2", short: "영어2" },
  { id: "reading", label: "독서 30분", short: "독서" },
  { id: "writing", label: "글쓰기 1건", short: "글쓰기" },
  { id: "networking", label: "네트워킹 메시지 3건+", short: "네트워킹" },
  { id: "r_1", label: "직접 넣은 매일 루틴", short: "직접" },
  { id: "weekly_report", label: "장일태 이사장님 주간보고", short: "주간보고", days: [1], time: "15:30" },
  { id: "wonkwang_lecture", label: "원광대 강의 준비", short: "원광대", days: [3], time: "09:00" },
  { id: "r_2", label: "금요일 회의", short: "회의", days: [5] },
];
const DAILY = ["유산소 30분", "푸쉬업 50개", "턱걸이 10개", "영어공부 20분(전화)", "영어공부(복습)", "독서 30분", "손글씨 쓰기 30분", "네트워킹 메시지 3건", "영상만들기 1건"];
test("매일 루틴은 요청한 9개, 그 순서", () => {
  const out = routineV2(OLD, "2027-01-01").filter((r) => !r.days);
  assert.deepEqual(out.map((r) => r.label), DAILY);
});
test("월요일 보고는 이름만 바뀌고 요일과 고쳐 둔 시각은 그대로, 다른 요일 루틴도 남는다", () => {
  const wk = routineV2(OLD, "2027-01-01").filter((r) => r.days);
  assert.deepEqual(wk.map((r) => [r.id, r.label, r.days.join(), r.time]), [
    ["weekly_report", "이사장님 보고", "1", "15:30"],
    ["wonkwang_lecture", "원광대 강의 준비", "3", "09:00"],
    ["r_2", "금요일 회의", "5", undefined],
  ]);
});
test("새 항목에만 시작일이 붙고, 이어지는 항목은 id 가 같다", () => {
  const out = routineV2(OLD, "2027-01-01");
  assert.deepEqual(out.filter((r) => r.from).map((r) => r.id), ["pushup", "pullup", "video"]);
  assert.ok(["exercise", "english1", "english2", "reading", "writing", "networking"].every((id) => out.some((r) => r.id === id)));
});
test("한 번 적용한 목록은 다시 바꾸지 않는다 (그 뒤 고치거나 지운 것이 남는다)", () => {
  const once = routineV2(OLD, "2027-01-01").filter((r) => r.id !== "pushup");
  assert.equal(routineV2(once, "2027-02-01"), once);
  assert.equal(routineV2(DEFAULT_ROUTINES, "2027-01-01"), DEFAULT_ROUTINES);
});
test("기본값: 매일 9개와 월요일 이사장님 보고", () => {
  assert.deepEqual(DEFAULT_ROUTINES.filter((r) => !r.days).map((r) => r.label), DAILY);
  assert.deepEqual(DEFAULT_ROUTINES.find((r) => r.label === "이사장님 보고").days, [1]);
  assert.equal(withWeekly(DEFAULT_ROUTINES), DEFAULT_ROUTINES);
});
