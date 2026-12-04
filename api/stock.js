// 삼성전자(005930) 현재가 프록시 (Vercel Function, Node.js)
// 출처: 네이버 금융 시세(비공식 경로, CORS 헤더가 없어 서버를 거친다). 주소가 고정이라 입력값을 받지 않는다.
// 응답: { ok:true, price, change, rate, open, at } 또는 { ok:false, error }
const SRC = "https://polling.finance.naver.com/api/realtime/domestic/stock/005930";
const num = (v) => Number(String(v == null ? "" : v).replace(/,/g, ""));

// 네이버 응답 → 화면에 필요한 값만
function mapQuote(d) {
  const q = d && d.datas && d.datas[0];
  if (!q) return null;
  const price = num(q.closePrice), change = num(q.compareToPreviousClosePrice), rate = num(q.fluctuationsRatio);
  if (!(price > 0) || isNaN(change) || isNaN(rate)) return null;
  return { price, change, rate, open: q.marketStatus === "OPEN", at: q.localTradedAt || "" };
}

async function handler(req, res) {
  // ponytail: 종목 고정. 종목을 늘릴 때는 코드 6자리 숫자만 허용하는 검증을 붙인다.
  res.setHeader("Cache-Control", "public, s-maxage=30, stale-while-revalidate=30");
  try {
    const r = await fetch(SRC, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(8000) });
    const q = r.ok ? mapQuote(await r.json()) : null;
    if (!q) return res.status(502).json({ ok: false, error: "시세를 불러오지 못했습니다" });
    return res.status(200).json({ ok: true, ...q });
  } catch (e) {
    console.error("stock proxy:", e);
    return res.status(502).json({ ok: false, error: "시세를 불러오지 못했습니다" });
  }
}

module.exports = handler;
module.exports._internal = { mapQuote };
