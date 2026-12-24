// lookup-real-deals: 파주시 상가·업무용 / 공장·창고 매매 실거래가 (국토교통부, 공공데이터포털)
// - 대표님(admin_users) 또는 하이탑 승인 직원(hitop_approved_staff)만
// - 키는 건축물대장과 같은 공공데이터포털 계정 키(BUILDING_REGISTER_API_KEY)를 이 함수 안에서만 씁니다.
// POST {kind:"shop"|"factory", months:["202612", ...최대 12개]}
//  → {ok, kind, months:{"202612":[거래...]}, failed:["202611"...]}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const ANON = Deno.env.get("SUPABASE_ANON_KEY");
const RAW_KEY = Deno.env.get("BUILDING_REGISTER_API_KEY") || "";
const KEY = RAW_KEY.includes("%") ? RAW_KEY : encodeURIComponent(RAW_KEY);
const PAJU = "41480";
const API: Record<string, string> = {
  shop: "RTMSDataSvcNrgTrade/getRTMSDataSvcNrgTrade",
  factory: "RTMSDataSvcInduTrade/getRTMSDataSvcInduTrade",
};
const FIELDS = ["umdNm", "jibun", "landUse", "buildingUse", "buildingType", "buildingAr", "plottageAr", "dealAmount", "dealYear", "dealMonth", "dealDay", "floor", "buildYear", "shareDealingType", "cdealDay", "cdealType", "dealingGbn"];

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

async function rpcTrue(name: string, token: string) {
  try {
    const r = await fetch(SUPABASE_URL + "/rest/v1/rpc/" + name, {
      method: "POST",
      headers: { apikey: ANON!, Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: "{}",
    });
    return r.ok && (await r.json()) === true;
  } catch { return false; }
}

const unesc = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").trim();
function tag(xml: string, name: string) {
  const m = xml.match(new RegExp("<" + name + ">([\\s\\S]*?)</" + name + ">"));
  return m ? unesc(m[1]) : "";
}

async function readMonth(kind: string, ym: string) {
  const out: Record<string, string>[] = [];
  for (let page = 1; page <= 10; page++) {
    const url = "https://apis.data.go.kr/1613000/" + API[kind] + "?serviceKey=" + KEY + "&LAWD_CD=" + PAJU + "&DEAL_YMD=" + ym + "&numOfRows=500&pageNo=" + page;
    let xml = "", status = 0;
    for (let a = 0; a < 3; a++) {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { "User-Agent": "Mozilla/5.0 (compatible; hitop/1.0)" } });
      status = r.status; xml = await r.text();
      if (status < 500) break;
      await new Promise((ok) => setTimeout(ok, 400));
    }
    if (status === 401 || status === 403) throw new Error("NOT_APPROVED");
    if (status !== 200) throw new Error("HTTP_" + status);
    const code = tag(xml, "resultCode") || tag(xml, "returnReasonCode");
    if (/SERVICE_KEY|SERVICE KEY|ACCESS_DENIED|ACCESS DENIED/i.test(xml) || code === "20" || code === "30") throw new Error("NOT_APPROVED");
    if (code === "22") throw new Error("LIMIT");
    if (!/^0+$/.test(code)) throw new Error("CODE_" + code);
    const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
    for (const it of items) {
      const o: Record<string, string> = {};
      for (const f of FIELDS) { const v = tag(it, f); if (v) o[f] = v; }
      out.push(o);
    }
    if (!items.length || page * 500 >= Number(tag(xml, "totalCount") || 0)) break;
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "POST만 돼요." }, 405);
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token || !(await rpcTrue("is_admin", token) || await rpcTrue("is_hitop_approved_staff", token))) return json({ error: "하이탑 계정으로 로그인한 뒤 볼 수 있어요." }, 403);
  if (!RAW_KEY) return json({ error: "공공데이터포털 키가 등록돼 있지 않아요." }, 500);
  const body = await req.json().catch(() => ({}));
  const kind = String(body.kind || "");
  const months = [...new Set((Array.isArray(body.months) ? body.months : []).map(String))] as string[];
  if (!API[kind] || !months.length || months.length > 12 || months.some((m) => !/^20\d{2}(0[1-9]|1[0-2])$/.test(m))) return json({ error: "조회할 달을 확인해 주세요." }, 400);
  const result: Record<string, unknown> = {}, failed: string[] = [];
  let reason = "";
  for (let i = 0; i < months.length; i += 4) {
    await Promise.all(months.slice(i, i + 4).map(async (m) => {
      try { result[m] = await readMonth(kind, m); }
      catch (e) { failed.push(m); reason = String((e as Error).message || e).slice(0, 60); console.error("[lookup-real-deals] " + kind + " " + m + " " + ((e as Error).name === "TimeoutError" ? "TIMEOUT" : reason.replace(/https?:\S+/g, ""))); }
    }));
  }
  if (failed.length === months.length) {
    const msg = reason === "NOT_APPROVED" ? "공공데이터포털 활용신청이 아직 반영되지 않았어요. 승인 뒤 1~2시간 걸릴 수 있어요." : reason === "LIMIT" ? "오늘 조회 한도를 다 썼어요. 내일 다시 열어 주세요." : "국토교통부 서버가 응답하지 않아요. 잠시 뒤 다시 눌러 주세요.";
    return json({ error: msg, reason: /^[A-Z_0-9]+$/.test(reason) ? reason : "NETWORK" }, 502);
  }
  return json({ ok: true, kind, months: result, failed });
});
