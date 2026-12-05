// 실행: node --test test/dooray.test.js
// Dooray 프록시를 가짜 fetch 로 검증한다 (실제 두레이/구글 서버 호출 없음).
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");

// 테스트용 서명 키와 인증서 (Google 인증서 자리를 대신한다)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dooray-test-"));
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", path.join(dir, "k.pem"), "-out", path.join(dir, "c.pem"), "-days", "1", "-subj", "/CN=test"], { stdio: "ignore" });
const KEY = fs.readFileSync(path.join(dir, "k.pem"), "utf8"), CERT = fs.readFileSync(path.join(dir, "c.pem"), "utf8");
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function idToken(over = {}) {
  const now = Math.floor(Date.now() / 1000);
  const body = b64({ alg: "RS256", kid: "k1" }) + "." + b64({ aud: "bizplanner-2592b", iss: "https://securetoken.google.com/bizplanner-2592b", sub: "u1", exp: now + 600, email: "me@example.com", email_verified: true, ...over });
  return body + "." + crypto.createSign("RSA-SHA256").update(body).sign(KEY, "base64url");
}

const calls = [];
let doorayStatus = 200;
global.fetch = async (url, opts = {}) => {
  const json = (status, data) => ({ ok: status < 400, status, headers: { get: () => "max-age=60" }, json: async () => data });
  if (String(url).includes("securetoken@system")) return json(200, { k1: CERT });
  calls.push({ url: String(url), method: opts.method || "GET", body: opts.body ? JSON.parse(opts.body) : null, auth: opts.headers.Authorization });
  if (doorayStatus !== 200) return json(doorayStatus, { header: { isSuccessful: false, resultMessage: "x" } });
  if (/\/calendars$/.test(url)) return json(200, { result: [{ id: "10", name: "내 캘린더", type: "private", me: { default: "true", role: "owner" } }] });
  if (String(url).includes("/events?")) return json(200, { result: [
    { id: "1", subject: "회의", startedAt: "2026-12-07T10:30:00+09:00", endedAt: "2026-12-07T11:30:00+09:00", wholeDayFlag: false, calendar: { id: "10", name: "내 캘린더" }, category: "general", recurrenceType: "none", location: "4층" },
    { id: "2", subject: "출장", startedAt: "2026-12-08+09:00", endedAt: "2026-12-11+09:00", wholeDayFlag: true, calendar: { id: "10" }, recurrenceType: "none" },
    { id: "3-20261209T010000Z", subject: "주간회의", startedAt: "2026-12-09T01:00:00Z", endedAt: "2026-12-09T02:00:00Z", recurrenceType: "unmodified", calendar: { id: "10" } },
  ] });
  return json(200, { header: { isSuccessful: true }, result: { id: "999" } });
};

process.env.DOORAY_API_KEY = "test-key";
process.env.DOORAY_ALLOWED_EMAILS = "me@example.com";
delete process.env.DOORAY_CALENDAR_ID; delete process.env.DOORAY_MEMBER_ID;
const handler = require("../api/dooray.js");

async function call({ method = "GET", query = {}, body, token = idToken() } = {}) {
  const res = { code: 0, data: null, setHeader() {}, status(c) { this.code = c; return this; }, json(d) { this.data = d; return this; }, send(d) { this.data = d; return this; } };
  await handler({ method, query, body, headers: token ? { authorization: "Bearer " + token } : {} }, res);
  return res;
}

test("로그인 토큰이 없거나 위조면 거부한다", async () => {
  assert.equal((await call({ token: null, query: { action: "list" } })).code, 401);
  assert.equal((await call({ token: idToken().slice(0, -4) + "AAAA", query: { action: "list" } })).code, 401);
  assert.equal((await call({ token: idToken({ aud: "other-project" }), query: { action: "list" } })).code, 401);
  assert.equal((await call({ token: idToken({ exp: 1 }), query: { action: "list" } })).code, 401);
  assert.equal((await call({ token: idToken({ email: "someone@else.com" }), query: { action: "list" } })).code, 403);
});

test("목록: 문서 규격 파라미터로 조회하고 한국 시간으로 변환한다", async () => {
  calls.length = 0;
  const r = await call({ query: { action: "list", from: "2026-12-01", to: "2026-12-31" } });
  assert.equal(r.code, 200);
  const ev = calls.find((c) => c.url.includes("/events?"));
  assert.match(ev.url, /\/calendar\/v1\/calendars\/\*\/events\?timeMin=2026-12-01T00%3A00%3A00%2B09%3A00&timeMax=2027-01-01T00%3A00%3A00%2B09%3A00$/);
  assert.equal(ev.auth, "dooray-api test-key");
  const [a, b, c] = r.data.events;
  assert.deepEqual([a.date, a.time, a.endTime, a.endDate, a.allDay, a.calendarId, a.readOnly], ["2026-12-07", "10:30", "11:30", "", false, "10", false]);
  assert.deepEqual([b.date, b.endDate, b.allDay, b.time], ["2026-12-08", "2026-12-10", true, ""]); // 종일 종료일은 exclusive
  assert.deepEqual([c.date, c.time, c.recurring, c.readOnly], ["2026-12-09", "10:00", true, true]); // UTC → KST
  assert.equal(r.data.calendars[0].isDefault, true);
});

test("등록·수정·삭제가 문서의 경로와 본문을 쓴다", async () => {
  calls.length = 0;
  const made = await call({ method: "POST", query: { action: "create" }, body: { title: "점심", date: "2026-12-07", time: "12:00", endTime: "13:00", memo: "a<b\n둘째 줄" } });
  assert.deepEqual([made.code, made.data.id, made.data.calendarId], [200, "999", "10"]);
  const post = calls.find((c) => c.method === "POST");
  assert.match(post.url, /\/calendar\/v1\/calendars\/10\/events$/);
  assert.deepEqual([post.body.subject, post.body.startedAt, post.body.endedAt, post.body.wholeDayFlag], ["점심", "2026-12-07T12:00:00+09:00", "2026-12-07T13:00:00+09:00", false]);
  assert.equal(post.body.body.content, "a&lt;b<br>둘째 줄");

  calls.length = 0;
  await call({ method: "POST", query: { action: "update" }, body: { calendarId: "10", doorayId: "1", title: "회의(변경)", date: "2026-12-08", endDate: "2026-12-09", allDay: true } });
  assert.deepEqual([calls[0].method, calls[0].body.startedAt, calls[0].body.endedAt, "body" in calls[0].body], ["PUT", "2026-12-08+09:00", "2026-12-10+09:00", false]); // 메모를 안 보내면 본문을 건드리지 않는다

  calls.length = 0;
  await call({ method: "POST", query: { action: "delete" }, body: { calendarId: "10", doorayId: "1" } });
  assert.match(calls[0].url, /\/calendars\/10\/events\/1\/delete$/);
  assert.deepEqual([calls[0].method, calls[0].body], ["POST", { deleteType: "this" }]);
});

test("잘못된 입력과 두레이 토큰 오류를 구분해 알려 준다", async () => {
  assert.equal((await call({ method: "POST", query: { action: "create" }, body: { title: "x", date: "2026-12-07", time: "10:00", endTime: "09:00" } })).code, 400);
  assert.equal((await call({ method: "POST", query: { action: "delete" }, body: { calendarId: "../x", doorayId: "1" } })).code, 400);
  doorayStatus = 401;
  const r = await call({ query: { action: "list", from: "2026-12-01", to: "2026-12-31" } });
  doorayStatus = 200;
  assert.deepEqual([r.code, r.data.ok, r.data.code], [502, false, "dooray_auth"]);
});

test("아이폰 달력 구독: 키가 맞아야 열리고, 시간 일정에만 알림 4개가 들어간다", async () => {
  assert.equal((await call({ query: { action: "ics", key: "wrong" }, token: "" })).code, 401);
  const k = await call({ query: { action: "icsKey" } });
  assert.match(k.data.key, /^[0-9a-f]{64}$/);
  const r = await call({ query: { action: "ics", key: k.data.key }, token: "" }); // 로그인 없이 키만으로
  assert.equal(r.code, 200);
  const blocks = r.data.split("BEGIN:VEVENT").slice(1);
  const meet = blocks.find((b) => b.includes("SUMMARY:회의")), trip = blocks.find((b) => b.includes("SUMMARY:출장"));
  assert.ok(meet.includes("DTSTART:20261207T013000Z") && meet.includes("DTEND:20261207T023000Z") && meet.includes("LOCATION:4층")); // 10:30 KST
  assert.deepEqual(meet.match(/TRIGGER:.+/g).map((x) => x.trim()), ["TRIGGER:-PT1H", "TRIGGER:-PT30M", "TRIGGER:-PT10M", "TRIGGER:PT0S"]);
  assert.ok(trip.includes("DTSTART;VALUE=DATE:20261208") && trip.includes("DTEND;VALUE=DATE:20261211") && !trip.includes("VALARM"));
});
