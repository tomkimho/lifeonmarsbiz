// Dooray 캘린더 프록시 (Vercel Function, Node.js)
// 규격: Dooray 서비스 API 문서 "Calendar" 절
//   https://helpdesk.dooray.com/share/pages/9wWo-xwiR66BO5LGshgVTg/2939987647631384419
//
// 환경변수
//   DOORAY_API_KEY         필수. 두레이 개인설정 > API 에서 발급한 토큰
//   DOORAY_ALLOWED_EMAILS  필수. 이 프록시를 쓸 수 있는 Google 계정 이메일(쉼표 구분)
//   DOORAY_CALENDAR_ID     선택. 새 일정을 넣을 캘린더 id (없으면 기본 캘린더)
//   DOORAY_MEMBER_ID       선택. 새 일정의 참석자로 넣을 내 organizationMemberId
//   DOORAY_BASE            선택. 기본 https://api.dooray.com (공공: api.gov-dooray.com)
//
// 호출: /api/dooray?action=list|detail|create|update|delete|icsKey
//   모든 요청은 Firebase 로그인 ID 토큰이 필요하다 (Authorization: Bearer <idToken>).
//   예외: action=ics&key=<icsKey> 는 아이폰 달력 구독용이다. 달력 앱은 로그인을 못 하므로
//   주소에 든 비밀 키로만 확인한다. 키는 DOORAY_API_KEY 에서 파생되어, 두레이 토큰을 바꾸면 주소도 무효가 된다.
const crypto = require("node:crypto");

const FIREBASE_PROJECT = "bizplanner-2592b"; // index.html 의 FIREBASE_CONFIG.projectId 와 같아야 한다
const CERTS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;
const ID_RE = /^[\w-]{1,80}$/;

class Fail extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

// ── Firebase ID 토큰 검증 (RS256 서명 + aud/iss/exp) ──
let certCache = { exp: 0, keys: {} };
async function googleCerts() {
  if (certCache.exp > Date.now()) return certCache.keys;
  const r = await fetch(CERTS_URL);
  if (!r.ok) throw new Fail(503, "auth", "로그인 확인 서버에 연결하지 못했습니다");
  const keys = await r.json();
  const maxAge = /max-age=(\d+)/.exec(r.headers.get("cache-control") || "");
  certCache = { exp: Date.now() + (maxAge ? Number(maxAge[1]) : 3600) * 1000, keys };
  return keys;
}

async function verifyIdToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  let header, payload;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch { return null; }
  if (header.alg !== "RS256" || !header.kid) return null;
  const pem = (await googleCerts())[header.kid];
  if (!pem) return null;
  let ok = false;
  try {
    const key = new crypto.X509Certificate(pem).publicKey;
    ok = crypto.createVerify("RSA-SHA256").update(parts[0] + "." + parts[1]).verify(key, parts[2], "base64url");
  } catch { return null; }
  const now = Date.now() / 1000;
  if (!ok || payload.aud !== FIREBASE_PROJECT || payload.iss !== "https://securetoken.google.com/" + FIREBASE_PROJECT) return null;
  if (!payload.sub || !(payload.exp > now)) return null;
  return payload;
}

async function requireUser(req) {
  const allowed = (process.env.DOORAY_ALLOWED_EMAILS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!allowed.length) throw new Fail(503, "config", "서버 설정이 필요합니다: Vercel 환경변수 DOORAY_ALLOWED_EMAILS에 사용할 Google 계정 이메일을 넣어 주세요");
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || "");
  const user = m ? await verifyIdToken(m[1]) : null;
  if (!user) throw new Fail(401, "login", "로그인이 필요합니다. 다시 로그인해 주세요");
  const email = String(user.email || "").toLowerCase();
  if (!user.email_verified || !allowed.includes(email)) throw new Fail(403, "forbidden", "이 계정은 두레이 연동을 쓸 수 없습니다");
  return email;
}

// ── Dooray 호출 ──
async function dooray(path, opts = {}) {
  const base = process.env.DOORAY_BASE || "https://api.dooray.com";
  let r;
  try {
    r = await fetch(base + path, {
      method: opts.method || "GET",
      headers: { Authorization: "dooray-api " + process.env.DOORAY_API_KEY, "Content-Type": "application/json" },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch { throw new Fail(502, "dooray", "두레이 서버에 연결하지 못했습니다"); }
  let d = null;
  try { d = await r.json(); } catch { /* 본문 없음 */ }
  const failed = !r.ok || (d && d.header && d.header.isSuccessful === false);
  if (!failed) return d || {};
  const detail = (d && d.header && d.header.resultMessage) || "HTTP " + r.status;
  if (r.status === 401) throw new Fail(502, "dooray_auth", "두레이 API 토큰이 만료되었거나 잘못되었습니다. 두레이 개인설정 > API에서 새로 발급해 Vercel 환경변수 DOORAY_API_KEY를 바꿔 주세요");
  if (r.status === 403) throw new Fail(502, "dooray_forbidden", "두레이에서 권한이 없다고 응답했습니다 (읽기 전용 캘린더이거나 내가 만들지 않은 일정)");
  if (r.status === 429) throw new Fail(502, "dooray_busy", "두레이 요청 한도를 넘었습니다. 잠시 후 다시 시도해 주세요");
  throw new Fail(502, "dooray", "두레이 오류: " + detail);
}

// ── 날짜 도우미 (모두 한국 시간 기준) ──
function addDays(date, n) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function kst(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return null;
  const s = new Date(d.getTime() + 9 * 3600e3).toISOString();
  return { date: s.slice(0, 10), time: s.slice(11, 16) };
}
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const stripHtml = (s) => String(s || "")
  .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, "\n").replace(/<[^>]*>/g, "")
  .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
  .replace(/\n{3,}/g, "\n\n").trim();

// Dooray 일정 → 앱 일정
function mapEvent(ev) {
  const whole = !!ev.wholeDayFlag;
  const start = ev.startedAt || ev.dueDate; // 업무(post)는 dueDate 만 온다
  if (!start) return null;
  let date, time = "", endDate = "", endTime = "";
  if (whole) {
    // 종일: "2015-09-08+09:00" 형식, 종료일은 다음 날(exclusive)
    date = String(start).slice(0, 10);
    const e = String(ev.endedAt || "").slice(0, 10);
    if (DATE_RE.test(e) && e > date) endDate = addDays(e, -1);
  } else {
    const s = kst(start);
    if (!s) return null;
    date = s.date; time = s.time;
    const e = ev.endedAt ? kst(ev.endedAt) : null;
    if (e) {
      endTime = e.time; endDate = e.date;
      if (e.time === "00:00" && e.date > date) { endDate = addDays(e.date, -1); endTime = "24:00"; }
    }
  }
  if (!DATE_RE.test(date)) return null;
  if (endDate === date) endDate = "";
  const recurring = !!ev.recurrenceType && ev.recurrenceType !== "none";
  const general = !ev.category || ev.category === "general";
  return {
    id: "dooray-" + ev.id,
    doorayId: String(ev.id),
    calendarId: ev.calendar && ev.calendar.id != null ? String(ev.calendar.id) : "",
    calendarName: (ev.calendar && ev.calendar.name) || "",
    title: ev.subject || "(제목 없음)",
    date, endDate, time, endTime, allDay: whole,
    location: ev.location || "",
    category: general ? "meeting" : "task",
    priority: "medium",
    source: "dooray",
    recurring,
    readOnly: recurring || !general, // 반복 일정과 프로젝트 업무는 두레이에서만 수정
    status: (ev.me && ev.me.status) || "",
    meetUrl: (ev.conferencing && ev.conferencing.url) || "",
    updatedAt: ev.updatedAt || "",
  };
}

// 앱 일정 → Dooray 요청 본문. 넘어온 필드만 채운다 (PUT 은 빈 값이 아닌 필드만 갱신).
function toDoorayBody(b) {
  const o = {};
  if (b.title != null) {
    const t = String(b.title).trim();
    if (!t) throw new Fail(400, "input", "제목을 입력해 주세요");
    o.subject = t.slice(0, 300);
  }
  if (b.date != null) {
    const end = b.endDate || b.date;
    if (!DATE_RE.test(b.date) || !DATE_RE.test(end)) throw new Fail(400, "input", "날짜 형식이 올바르지 않습니다");
    if (end < b.date) throw new Fail(400, "input", "종료일이 시작일보다 빠릅니다");
    if (b.allDay) {
      o.wholeDayFlag = true;
      o.startedAt = b.date + "+09:00";
      o.endedAt = addDays(end, 1) + "+09:00";
    } else {
      const st = b.time || "09:00";
      let et = b.endTime || "";
      if (!TIME_RE.test(st) || st === "24:00" || (et && !TIME_RE.test(et))) throw new Fail(400, "input", "시간 형식이 올바르지 않습니다");
      let endDay = end;
      if (!et) { // 종료 시간이 없으면 1시간짜리
        const h = Number(st.slice(0, 2)) + 1;
        if (h >= 24) { endDay = addDays(end, 1); et = "00" + st.slice(2); } else et = String(h).padStart(2, "0") + st.slice(2);
      } else if (et === "24:00") { endDay = addDays(end, 1); et = "00:00"; }
      if (endDay + et <= b.date + st) throw new Fail(400, "input", "종료 시각이 시작 시각보다 빠르거나 같습니다");
      o.wholeDayFlag = false;
      o.startedAt = `${b.date}T${st}:00+09:00`;
      o.endedAt = `${endDay}T${et}:00+09:00`;
    }
  }
  if (b.location != null) o.location = String(b.location).slice(0, 300);
  if (b.memo != null) o.body = { mimeType: "text/html", content: escapeHtml(String(b.memo).slice(0, 20000)).replace(/\n/g, "<br>") };
  return o;
}

function mapCalendar(c) {
  const me = c.me || {};
  return {
    id: String(c.id), name: c.name || "캘린더", type: c.type || "",
    isDefault: me.default === true || me.default === "true",
    writable: ["owner", "delegatee", "all", "read_write"].includes(me.role),
  };
}

async function listAll(from, to) {
  // 응답 건수 상한이 문서에 없어 31일 단위로 나눠 받는다 (timeMax 는 exclusive).
  const windows = [];
  const stop = addDays(to, 1);
  for (let a = from; a < stop; a = addDays(a, 31)) {
    const b = addDays(a, 31);
    windows.push([a, b < stop ? b : stop]);
  }
  const q = (d) => encodeURIComponent(d + "T00:00:00+09:00");
  const [cals, ...chunks] = await Promise.all([
    dooray("/calendar/v1/calendars"),
    ...windows.map(([a, b]) => dooray(`/calendar/v1/calendars/*/events?timeMin=${q(a)}&timeMax=${q(b)}`)),
  ]);
  const byId = new Map();
  for (const c of chunks) for (const ev of c.result || []) {
    const m = mapEvent(ev);
    if (m) byId.set(m.id, m);
  }
  const events = [...byId.values()].sort((x, y) => (x.date + x.time).localeCompare(y.date + y.time));
  return { events, calendars: (cals.result || []).map(mapCalendar) };
}

async function defaultCalendarId() {
  const fixed = process.env.DOORAY_CALENDAR_ID;
  if (fixed && ID_RE.test(fixed) && !fixed.includes("@")) return fixed;
  const cals = ((await dooray("/calendar/v1/calendars")).result || []).map(mapCalendar);
  const pick = cals.find((c) => c.isDefault) || cals.find((c) => c.type === "private" && c.writable) || cals.find((c) => c.writable);
  if (!pick) throw new Fail(502, "dooray", "일정을 넣을 수 있는 두레이 캘린더를 찾지 못했습니다");
  return pick.id;
}

// ── 아이폰 달력 구독(ICS) ──
const icsKey = () => crypto.createHmac("sha256", process.env.DOORAY_API_KEY).update("ics-v1").digest("hex");
function icsKeyOk(k) {
  const a = Buffer.from(String(k || "")), b = Buffer.from(icsKey());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const ALARMS = ["-PT1H", "-PT30M", "-PT10M", "PT0S"]; // 1시간 전, 30분 전, 10분 전, 정각
const icsText = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/([;,])/g, "\\$1").replace(/\r?\n/g, "\\n");
const icsDay = (d) => d.replace(/-/g, "");
// 한국 시간(서머타임 없음) → UTC 표기
const icsUtc = (date, time) => new Date(`${date}T${time}:00+09:00`).toISOString().replace(/[-:]|\.\d{3}/g, "");

// 앱 일정 목록 → iCalendar 문서. 여러 캘린더에 겹쳐 든 같은 회의는 하나로 합친다(알림이 두 번 울리지 않게).
function toIcs(events, now = new Date()) {
  const seen = new Map();
  for (const e of events) {
    const k = [e.date, e.endDate, e.allDay ? "" : e.time, e.endTime, e.title.trim()].join("|"), p = seen.get(k);
    if (!p) seen.set(k, { ...e, cals: e.calendarName ? [e.calendarName] : [] });
    else if (e.calendarName && !p.cals.includes(e.calendarName)) p.cals.push(e.calendarName);
  }
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  // ponytail: 75바이트 줄 접기 생략(아이폰 달력은 긴 줄을 읽는다). 다른 달력 앱에서 깨지면 접기를 넣는다.
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//lifeonmarsbiz//dooray//KO", "CALSCALE:GREGORIAN", "X-WR-CALNAME:두레이", "X-WR-TIMEZONE:Asia/Seoul", "REFRESH-INTERVAL;VALUE=DURATION:PT15M", "X-PUBLISHED-TTL:PT15M"];
  for (const e of seen.values()) {
    const end = e.endDate || e.date;
    L.push("BEGIN:VEVENT", `UID:${e.doorayId}-${icsDay(e.date)}${e.time.replace(":", "")}@lifeonmarsbiz`, "DTSTAMP:" + stamp, "SUMMARY:" + icsText(e.title));
    if (e.allDay) L.push("DTSTART;VALUE=DATE:" + icsDay(e.date), "DTEND;VALUE=DATE:" + icsDay(addDays(end, 1)));
    else {
      L.push("DTSTART:" + icsUtc(e.date, e.time));
      if (e.endTime) L.push("DTEND:" + (e.endTime === "24:00" ? icsUtc(addDays(end, 1), "00:00") : icsUtc(end, e.endTime)));
    }
    if (e.location) L.push("LOCATION:" + icsText(e.location));
    const desc = [e.cals.join(" · "), e.meetUrl].filter(Boolean).join("\n");
    if (desc) L.push("DESCRIPTION:" + icsText(desc));
    // 종일 일정은 기준 시각이 없어 알림을 넣지 않는다
    if (!e.allDay) for (const t of ALARMS) L.push("BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + icsText(e.title), "TRIGGER:" + t, "END:VALARM");
    L.push("END:VEVENT");
  }
  L.push("END:VCALENDAR");
  return L.join("\r\n") + "\r\n";
}

const needId = (v, what) => {
  if (!ID_RE.test(String(v || ""))) throw new Fail(400, "input", what + " 값이 올바르지 않습니다");
  return String(v);
};

async function route(req) {
  const action = String((req.query && req.query.action) || "");
  const b = req.body && typeof req.body === "object" ? req.body : {};

  if (action === "list" && req.method === "GET") {
    const from = String(req.query.from || ""), to = String(req.query.to || "");
    if (!DATE_RE.test(from) || !DATE_RE.test(to) || to < from) throw new Fail(400, "input", "조회 기간이 올바르지 않습니다");
    if (addDays(from, 366) < to) throw new Fail(400, "input", "조회 기간은 1년 이내여야 합니다");
    return listAll(from, to);
  }

  if (action === "icsKey" && req.method === "GET") return { key: icsKey() };

  if (action === "detail" && req.method === "GET") {
    const cid = needId(req.query.calendarId, "calendarId"), eid = needId(req.query.doorayId, "doorayId");
    const ev = (await dooray(`/calendar/v1/calendars/${cid}/events/${eid}`)).result || {};
    const name = (u) => (u && ((u.member && u.member.name) || (u.emailUser && (u.emailUser.name || u.emailUser.emailAddress)))) || "";
    const users = ev.users || {};
    const people = [].concat(users.to || [], users.cc || []).map(name).filter(Boolean);
    return { memo: stripHtml(ev.body && ev.body.content), attendees: people.join(", "), organizer: name(users.from) };
  }

  if (req.method !== "POST") throw new Fail(400, "input", "지원하지 않는 요청입니다");

  if (action === "create") {
    if (!b.title || !b.date) throw new Fail(400, "input", "제목과 날짜가 필요합니다");
    const cid = b.calendarId ? needId(b.calendarId, "calendarId") : await defaultCalendarId();
    const body = toDoorayBody(b);
    const me = process.env.DOORAY_MEMBER_ID;
    body.users = { to: me && ID_RE.test(me) ? [{ type: "member", member: { organizationMemberId: me } }] : [] };
    const d = await dooray(`/calendar/v1/calendars/${cid}/events`, { method: "POST", body });
    return { id: d.result && d.result.id ? String(d.result.id) : "", calendarId: cid };
  }

  if (action === "update") {
    const cid = needId(b.calendarId, "calendarId"), eid = needId(b.doorayId, "doorayId");
    await dooray(`/calendar/v1/calendars/${cid}/events/${eid}`, { method: "PUT", body: toDoorayBody(b) });
    return {};
  }

  if (action === "delete") {
    const cid = needId(b.calendarId, "calendarId"), eid = needId(b.doorayId, "doorayId");
    await dooray(`/calendar/v1/calendars/${cid}/events/${eid}/delete`, { method: "POST", body: { deleteType: "this" } });
    return {};
  }

  throw new Fail(400, "input", "지원하지 않는 요청입니다");
}

async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (!process.env.DOORAY_API_KEY) throw new Fail(503, "config", "서버 설정이 필요합니다: Vercel 환경변수 DOORAY_API_KEY가 없습니다");
    if (req.query && req.query.action === "ics" && req.method === "GET") {
      if (!icsKeyOk(req.query.key)) throw new Fail(401, "login", "구독 주소가 올바르지 않습니다");
      const today = kst(new Date().toISOString()).date;
      const { events } = await listAll(addDays(today, -7), addDays(today, 60)); // 지난 1주 ~ 앞으로 60일
      res.setHeader("Content-Type", "text/calendar; charset=utf-8");
      return res.status(200).send(toIcs(events));
    }
    await requireUser(req);
    const out = await route(req);
    return res.status(200).json({ ok: true, ...out });
  } catch (e) {
    if (e instanceof Fail) return res.status(e.status).json({ ok: false, code: e.code, error: e.message });
    console.error("dooray proxy:", e);
    return res.status(500).json({ ok: false, code: "server", error: "서버 오류가 발생했습니다" });
  }
}

module.exports = handler;
module.exports._internal = { toIcs, mapEvent, toDoorayBody, verifyIdToken, addDays, stripHtml };
