// hitop-assistant: 하이탑 대표님 전용 AI 비서 Edge Function (1~12단계 전체 기능 통합)
// - 대표님 관리자 계정(public.is_admin() === true)만 접근 가능. 직원·외부 AI 계정·비로그인 모두 차단(401/403).
// - GEMINI_API_KEY는 Supabase Edge Function 시크릿에서만 사용 (프론트 노출 금지).
// - 모든 쓰기 작업은 chat 단계에서 바로 저장하지 않고 pending_action(확인 카드)으로 반환하며,
//   대표님이 [저장]을 눌러 mode:"execute"로 호출할 때만 실행하고 ai_assistant_logs에 변경 전/후를 기록한다.

import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") || "";
const GEMINI_MODELS = ["gemini-2.5-flash", "gemini-3.8-flash", "gemini-3.5-flash-lite"];
const REALTY_BASE = "https://hitoputube-creator.github.io/haitop-realty-system/";
const DEFAULT_ALIASES: Record<string, string> = { "남광": "남광하우스토리" };

const CHANNEL_LABEL: Record<string, string> = {
  pos: "부동산포스",
  homepage: "홈페이지",
  youtube: "유튜브",
  instagram: "인스타",
  threads: "스레드",
  facebook: "페이스북",
  clip: "네이버클립",
};
const CHANNEL_FROM_KO: Record<string, string> = {
  "부동산포스": "pos", "포스": "pos", "네이버": "pos", "네이버광고": "pos", "pos": "pos",
  "홈페이지": "homepage", "홈피": "homepage", "homepage": "homepage",
  "유튜브": "youtube", "youtube": "youtube",
  "인스타": "instagram", "인스타그램": "instagram", "instagram": "instagram",
  "스레드": "threads", "threads": "threads",
  "페이스북": "facebook", "페북": "facebook", "facebook": "facebook",
  "네이버클립": "clip", "클립": "clip", "clip": "clip", "naver_clip":"clip", "naverclip":"clip", "shorts":"youtube", "쇼츠":"youtube",
};

const DOUBLE_CONFIRM_TYPES = new Set([
  "ad_end", "listing_complete", "contract_update", "listing_soft_delete", "contract_soft_delete", "revert_log",
]);

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function kstToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function addDays(ymd: string, delta: number): string {
  const d = new Date(ymd + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function kstWeekday(ymd: string): string {
  const wd = ["일", "월", "화", "수", "목", "금", "토"];
  return wd[new Date(ymd + "T00:00:00Z").getUTCDay()] || "";
}

function norm(s: unknown): string {
  return String(s || "").toLowerCase().replace(/[\s\-·,()]/g, "");
}

function isTestRecord(...vals: unknown[]): boolean {
  return vals.some((v) => String(v || "").includes("[테스트]"));
}

function daysDiff(fromYmd: string, toYmd: string): number {
  const a = new Date(fromYmd + "T00:00:00Z").getTime();
  const b = new Date(toYmd + "T00:00:00Z").getTime();
  return Math.round((b - a) / 86400000);
}

function normPhone(s: unknown): string {
  return String(s || "").replace(/\D/g, "");
}

function parseMoneyToMan(raw: unknown, assumeUnit: "won" | "man"): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s || s === "-" || s === "0") return null;
  const cleaned = s.replace(/,/g, "").replace(/\s+/g, "");
  const eokM = cleaned.match(/(\d+(?:\.\d+)?)억(?:(\d+(?:\.\d+)?)만?)?/);
  if (eokM) {
    const eok = Number(eokM[1]) * 10000;
    const rest = eokM[2] ? Number(eokM[2]) : 0;
    return eok + rest;
  }
  const manM = cleaned.match(/^(\d+(?:\.\d+)?)만(?:원)?$/);
  if (manM) return Number(manM[1]);
  const numStr = cleaned.replace(/원$/, "");
  if (!/^\d+(?:\.\d+)?$/.test(numStr)) return null;
  const n = Number(numStr);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (assumeUnit === "man") return n;
  return n >= 10000 ? n / 10000 : n;
}

function manToWonString(raw: unknown): string {
  if (raw === null || raw === undefined || String(raw).trim() === "") return "";
  const man = parseMoneyToMan(raw, "man");
  if (man === null) return String(raw).trim();
  return String(Math.round(man * 10000));
}

function fmtMan(man: number | null): string {
  if (man === null || !Number.isFinite(man)) return "미입력";
  const rounded = Math.round(man);
  const eok = Math.floor(rounded / 10000);
  const rest = rounded % 10000;
  if (eok > 0 && rest > 0) return `${eok}억 ${rest.toLocaleString("ko-KR")}만 원`;
  if (eok > 0) return `${eok}억 원`;
  return `${rounded.toLocaleString("ko-KR")}만 원`;
}

const OFFICE_INFO = {
  name: "하이탑부동산공인중개사사무소",
  short_name: "하이탑부동산",
  address: "경기도 파주시 책향기로 830, 1층",
  ceo: "주현희",
  reg_no: "41480-2016-00026",
  phone: "031-949-8969",
};

function calcYield(priceMan: number | null, depositMan: number | null, rentMan: number | null, loanPct?: number, loanRate?: number) {
  if (priceMan === null || rentMan === null || rentMan <= 0) {
    return { baseYield: null, loanYield: null, cashMan: null, loanMan: null, monthlyInterestMan: null, monthlyNetMan: null, annualNetMan: null };
  }
  const dep = depositMan ?? 0;
  const denom = priceMan - dep;
  const annualRent = rentMan * 12;
  const baseYield = denom > 0 ? Number((annualRent / denom * 100).toFixed(2)) : null;
  let loanYield: number | null = null;
  let cashMan: number | null = denom > 0 ? Math.round(denom) : null;
  let loanMan: number | null = null;
  let monthlyInterestMan: number | null = null;
  let monthlyNetMan: number | null = Number(rentMan.toFixed(2));
  let annualNetMan: number | null = Number(annualRent.toFixed(2));

  if (loanPct && loanPct > 0 && loanRate !== undefined && loanRate >= 0) {
    loanMan = Math.round(priceMan * (loanPct / 100));
    const annualInterest = loanMan * (loanRate / 100);
    monthlyInterestMan = Number((annualInterest / 12).toFixed(2));
    monthlyNetMan = Number((rentMan - monthlyInterestMan).toFixed(2));
    annualNetMan = Number((annualRent - annualInterest).toFixed(2));
    const equity = priceMan - loanMan - dep;
    cashMan = equity > 0 ? Math.round(equity) : null;
    if (equity > 0) {
      loanYield = Number((annualNetMan / equity * 100).toFixed(2));
    }
  }
  return { baseYield, loanYield, cashMan, loanMan, monthlyInterestMan, monthlyNetMan, annualNetMan };
}

// ===== 관리자 인증 검증 (대표님 전용) =====
async function verifyAdmin(req: Request): Promise<{ ok: true; token: string; user: { id: string; email: string }; sb: SupabaseClient } | { ok: false; status: number; error: string }> {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token || !SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return { ok: false, status: 401, error: "로그인이 필요해요. 로그인 후 다시 시도해 주세요." };
  }
  try {
    const uRes = await fetch(SUPABASE_URL + "/auth/v1/user", {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + token },
      signal: AbortSignal.timeout(10000),
    });
    if (!uRes.ok) return { ok: false, status: 401, error: "로그인 세션이 만료되었어요. 다시 로그인해 주세요." };
    const user = await uRes.json();
    if (!user?.id) return { ok: false, status: 401, error: "사용자 정보를 확인할 수 없어요." };

    const aRes = await fetch(SUPABASE_URL + "/rest/v1/rpc/is_admin", {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(10000),
    });
    if (!aRes.ok || (await aRes.json()) !== true) {
      return { ok: false, status: 403, error: "하이탑 AI 비서는 대표님(관리자) 계정만 사용할 수 있어요." };
    }

    const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: "Bearer " + token } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    return { ok: true, token, user: { id: user.id, email: user.email || "" }, sb };
  } catch {
    return { ok: false, status: 401, error: "인증 확인 중 오류가 발생했어요." };
  }
}

function sanitizeAliases(input: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  let count = 0;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const key = String(k || "").trim().slice(0, 40);
    const val = String(v || "").trim().slice(0, 80);
    if (!key || !val || key === val) continue;
    out[key] = val;
    if (++count >= 100) break;
  }
  return out;
}

async function loadAliases(sb: SupabaseClient): Promise<Record<string, string>> {
  try {
    const { data } = await sb.from("ai_assistant_settings").select("aliases").eq("key", "default").maybeSingle();
    if (data?.aliases && typeof data.aliases === "object") {
      const cleaned = sanitizeAliases(data.aliases);
      return Object.keys(cleaned).length ? cleaned : { ...DEFAULT_ALIASES };
    }
  } catch { /* fallback */ }
  return { ...DEFAULT_ALIASES };
}

function expandQueryTerms(q: string, aliases: Record<string, string>): string[] {
  const raw = String(q || "").trim();
  if (!raw) return [];
  const terms = new Set<string>([raw]);
  let combined = raw;
  for (const [shortName, fullName] of Object.entries(aliases)) {
    if (!shortName || !fullName) continue;
    if (raw.includes(shortName) && !raw.includes(fullName)) {
      terms.add(raw.replaceAll(shortName, fullName));
      combined = combined.replaceAll(shortName, fullName);
    }
    if (raw.includes(fullName) && !raw.includes(shortName)) {
      terms.add(raw.replaceAll(fullName, shortName));
    }
  }
  terms.add(combined);
  return [...terms];
}

function inferFloorFromRoom(room: string): string {
  const r = String(room || "").trim().toUpperCase().replace(/호$/, "");
  if (!r) return "";
  const bM = r.match(/^B(\d)/);
  if (bM) return `지하${bM[1]}층`;
  const dM = r.match(/^(\d{1,2})\d{2}$/);
  if (dM) return `${Number(dM[1])}층`;
  return "";
}

function tokenMatchesBlob(tok: string, blob: string): boolean {
  if (blob.includes(tok)) return true;
  if (tok.endsWith("호") && tok.length >= 2) {
    const bare = tok.slice(0, -1);
    if (blob.includes(bare)) return true;
  }
  if (/^\d{3,4}$/.test(tok) && blob.includes(tok + "호")) return true;
  if (tok.endsWith("층") && tok.length >= 2) {
    const fl = tok.slice(0, -1);
    if (blob.includes(fl + "층") || blob.includes(fl + "f")) return true;
  }
  return false;
}

function bigramScore(a: string, b: string): number {
  const s1 = norm(a);
  const s2 = norm(b);
  if (!s1 || !s2) return 0;
  if (s2.includes(s1) || s1.includes(s2)) return 1;
  if (s1.length < 2 || s2.length < 2) return 0;
  const set1 = new Set<string>();
  for (let i = 0; i < s1.length - 1; i++) set1.add(s1.slice(i, i + 2));
  let hit = 0;
  for (let i = 0; i < s2.length - 1; i++) {
    if (set1.has(s2.slice(i, i + 2))) hit++;
  }
  return (2 * hit) / (s1.length - 1 + s2.length - 1);
}

// ===== 조회 도구 =====
interface LinkItem { label: string; url: string; kind?: string }
interface MatchedCard {
  id: string;
  source: "listings" | "buildings";
  title: string;
  subtitle: string;
  has_both_prices: boolean;
  detail_url: string;
  drive_links: { name: string; url: string }[];
}
interface ClientBrief {
  title: string;
  text: string;
  count: number;
  loan_note?: string;
}
interface QuoteSheetCalc {
  kind: "original" | "discount";
  sheet_title: string;
  price_label: string;
  price_man: number;
  vat_mode: string;
  vat_rate: number;
  vat_man: number;
  total_price_man: number;
  acq_tax_rate: number;
  acq_tax_man: number;
  total_cost_man: number;
  deposit_man: number;
  monthly_rent_man: number;
  annual_rent_man: number;
  loan_pct: number;
  loan_rate: number;
  loan_man: number;
  monthly_interest_man: number;
  monthly_net_man: number;
  annual_net_man: number;
  cash_required_man: number;
  base_yield_pct: number | null;
  loan_yield_pct: number | null;
  discount_amount_man?: number;
  discount_rate_pct?: number;
}
interface QuoteCompareSheet {
  kind: "compare";
  sheet_title: string;
  original: QuoteSheetCalc;
  discount: QuoteSheetCalc;
  discount_amount_man: number;
  discount_rate_pct: number;
  acq_tax_saving_man: number;
  loan_diff_man: number;
  cash_saving_man: number;
  monthly_interest_saving_man: number;
  monthly_net_gain_man: number;
  annual_net_gain_man: number;
  base_yield_diff_pp: number | null;
  loan_yield_diff_pp: number | null;
}
interface QuoteBundle {
  property: {
    id: string;
    source: "listings" | "buildings";
    title: string;
    building_name: string;
    room: string;
    floor: string;
    address: string;
    category: string;
    deal_type: string;
    business_type: string;
    area_m2: number | null;
    area_py: number | null;
    supply_area_m2: number | null;
    supply_area_py: number | null;
    occupancy: string;
  };
  assumptions: {
    loan_pct: number;
    loan_rate: number;
    acq_tax_rate: number;
    vat_mode: string;
    vat_rate: number;
    generated_date: string;
  };
  available_sheets: ("original" | "discount" | "compare")[];
  selected_sheets: ("original" | "discount" | "compare")[];
  sheets: {
    original?: QuoteSheetCalc;
    discount?: QuoteSheetCalc;
    compare?: QuoteCompareSheet;
  };
  office: typeof OFFICE_INFO;
}
interface PendingOp { action_type: string; payload: Record<string, unknown> }
interface PendingAction {
  id: string;
  target_program: string;
  title: string;
  preview_lines: string[];
  requires_double_confirm: boolean;
  warning_note?: string;
  operations: PendingOp[];
}

type UnifiedItem = {
  source: "listings" | "buildings";
  id: string;
  building_resource_id: string | null;
  title: string;
  building_name: string;
  room: string;
  floor: string;
  category: string;
  deal_type: string;
  status: string;
  presale_status: string;
  is_presale: boolean;
  area_m2: number | null;
  area_py: number | null;
  supply_area_m2: number | null;
  supply_area_py: number | null;
  presale_price_man: number | null;
  sale_price_man: number | null;
  effective_price_man: number | null;
  deposit_man: number | null;
  monthly_rent_man: number | null;
  base_yield_pct: number | null;
  loan_yield_pct: number | null;
  cash_man: number | null;
  loan_man: number | null;
  monthly_interest_man: number | null;
  monthly_net_man: number | null;
  annual_net_man: number | null;
  business_type: string;
  occupancy: string;
  brought_by: string;
  address: string;
  created_at: string;
  is_public: boolean;
  detail_url: string;
  drive_links: { name: string; url: string }[];
  search_blob: string;
};

async function loadUnifiedListings(sb: SupabaseClient, loanPct?: number, loanRate?: number): Promise<UnifiedItem[]> {
  const [listingsRes, buildingsRes, resourcesRes] = await Promise.all([
    sb.from("listings").select("id,type,title,address,display_address,status,category1,category2,deal_type,sale_price,deposit,monthly_rent,area_m2,area_py,floor_info,is_public,resource_id,created_at,data,stickers").order("created_at", { ascending: false }).limit(800),
    sb.from("buildings").select("id,local_id,name,sales_agent_name,sales_agent_phone,units,updated_at").limit(300),
    sb.from("drive_resources").select("id,name,url,category").limit(500),
  ]);

  const listings = listingsRes.data || [];
  const buildings = buildingsRes.data || [];
  const resourceByName = new Map<string, { id: string; url?: string }>();
  const resourceById = new Map<string, { id: string; name: string; url?: string }>();
  for (const r of resourcesRes.data || []) {
    resourceById.set(r.id, r);
    if (r.name) resourceByName.set(r.name, r);
  }

  const unified: UnifiedItem[] = [];
  const linkedListingIds = new Set<string>();

  for (const l of listings) {
    if (isTestRecord(l.id, l.title, l.address)) continue;
    const d = (l.data && typeof l.data === "object" ? l.data : {}) as Record<string, unknown>;
    const snap = (d.import_unit_snapshot && typeof d.import_unit_snapshot === "object" ? d.import_unit_snapshot : {}) as Record<string, unknown>;
    const presaleMan = parseMoneyToMan(d.presalePrice, "won") ?? parseMoneyToMan(snap["분양금액"], "man");
    const saleMan = parseMoneyToMan(d.salePrice ?? l.sale_price, "won");
    const depositMan = parseMoneyToMan(d.deposit ?? l.deposit, "won") ?? parseMoneyToMan(snap["현_보증금"] ?? snap["보증금"], "man");
    const rentMan = parseMoneyToMan(d.monthlyRent ?? l.monthly_rent, "won") ?? parseMoneyToMan(snap["현_월세"] ?? snap["월차임"], "man");
    const presaleStatus = String(d.presaleStatus || (presaleMan !== null && saleMan === null ? "분양중" : saleMan !== null ? "분양완료" : "")).trim();
    const isPresale = presaleMan !== null || presaleStatus === "분양중" || d.shopKind === "분양상가" || Boolean(d.import_unit_snapshot);
    const effectivePriceMan = saleMan ?? presaleMan;
    const y = calcYield(effectivePriceMan, depositMan, rentMan, loanPct, loanRate);
    const biz = String(d["현업종"] || snap["현업종"] || "").trim();
    const occ = String(d.occupancy || snap["공실여부"] || (biz && !["-", "공실", "없음", "미확인"].includes(biz) ? "임차중" : "")).trim();
    const brought = String(d.broughtBy || d.sales_agent_name || "").trim();
    const driveLinks: { name: string; url: string }[] = Array.isArray(d.drive_links)
      ? d.drive_links.filter((x: any) => x && x.url).map((x: any) => ({ name: String(x.name || "자료 링크"), url: String(x.url) }))
      : [];
    const resObj = l.resource_id ? resourceById.get(l.resource_id) : null;
    if (resObj?.url && !driveLinks.some((x) => x.url === resObj.url)) {
      driveLinks.push({ name: `${resObj.name} 자료폴더`, url: resObj.url });
    }
    const areaPy = Number(l.area_py ?? d.exclusiveAreaPy ?? d.areaPy ?? snap["전용_평"]) || null;
    const areaM2 = Number(l.area_m2 ?? d.exclusiveAreaM2 ?? d.areaM2 ?? snap["전용_m2"]) || (areaPy ? Number((areaPy * 3.3058).toFixed(1)) : null);
    const supplyPy = Number(d.supplyAreaPy ?? d.areaSupplyPy ?? snap["분양_평"]) || null;
    const supplyM2 = Number(d.supplyAreaM2 ?? d.areaSupplyM2 ?? snap["분양_m2"]) || (supplyPy ? Number((supplyPy * 3.3058).toFixed(1)) : null);
    const bName = String(d.complexName || "").trim();
    const room = String(d.ho || d.room || snap["호수"] || "").trim();
    const floor = String(l.floor_info || d.floorInfo || snap["층"] || inferFloorFromRoom(room)).trim();
    const cat = [l.category1 || d.category1, l.category2 || d.category2].filter(Boolean).join("/") || String(l.type || "");
    const addr = String(l.display_address || l.address || d.address || "").trim();
    const title = String(l.title || d.title || [bName, room ? (room.endsWith("호") ? room : room + "호") : ""].filter(Boolean).join(" ") || l.id);
    const roomVariants = room ? `${room} ${room.endsWith("호") ? room.slice(0, -1) : room + "호"}` : "";

    unified.push({
      source: "listings", id: l.id, building_resource_id: l.resource_id || null,
      title, building_name: bName, room, floor, category: cat,
      deal_type: String(l.deal_type || d.dealType || "").trim(),
      status: String(l.status || "").trim(), presale_status: presaleStatus, is_presale: isPresale,
      area_m2: areaM2, area_py: areaPy, supply_area_m2: supplyM2, supply_area_py: supplyPy,
      presale_price_man: presaleMan, sale_price_man: saleMan, effective_price_man: effectivePriceMan,
      deposit_man: depositMan, monthly_rent_man: rentMan,
      base_yield_pct: y.baseYield, loan_yield_pct: y.loanYield, cash_man: y.cashMan,
      loan_man: y.loanMan, monthly_interest_man: y.monthlyInterestMan, monthly_net_man: y.monthlyNetMan, annual_net_man: y.annualNetMan,
      business_type: biz, occupancy: occ, brought_by: brought, address: addr,
      created_at: String(l.created_at || "").slice(0, 10),
      is_public: Boolean(l.is_public),
      detail_url: REALTY_BASE + "detail.html?id=" + encodeURIComponent(l.id),
      drive_links: driveLinks,
      search_blob: norm([title, bName, roomVariants, floor, addr, l.address, cat, biz, brought, d.description, d.remarks, (l.stickers || []).join(" ")].join(" ")),
    });
    linkedListingIds.add(l.id);
  }

  for (const b of buildings) {
    const units = Array.isArray(b.units) ? b.units : [];
    const resObj = resourceByName.get(b.name);
    const agent = String(b.sales_agent_name || "").trim();
    for (const rawU of units) {
      if (!rawU || typeof rawU !== "object") continue;
      const u = rawU as Record<string, unknown>;
      if (isTestRecord(b.name, u["호수"], u["비고"])) continue;
      const lid = String(u.listing_id || "").trim();
      if (lid && linkedListingIds.has(lid)) {
        const existing = unified.find((x) => x.source === "listings" && x.id === lid);
        if (existing) {
          if (!existing.brought_by && agent) { existing.brought_by = agent; existing.search_blob += " " + norm(agent); }
          if (!existing.business_type && u["현업종"]) { existing.business_type = String(u["현업종"]); existing.search_blob += " " + norm(u["현업종"]); }
          if (existing.presale_price_man === null && u["분양금액"]) existing.presale_price_man = parseMoneyToMan(u["분양금액"], "man");
          if (existing.sale_price_man === null && (u["현_매매가격"] ?? u["매매가격"])) existing.sale_price_man = parseMoneyToMan(u["현_매매가격"] ?? u["매매가격"], "man");
          if (existing.supply_area_py === null && u["분양_평"]) {
            existing.supply_area_py = Number(u["분양_평"]) || null;
            if (existing.supply_area_py && !existing.supply_area_m2) existing.supply_area_m2 = Number((existing.supply_area_py * 3.3058).toFixed(1));
          }
          if (resObj?.url && !existing.drive_links.some((x) => x.url === resObj.url)) {
            existing.drive_links.push({ name: `${b.name} 자료폴더`, url: resObj.url });
          }
        }
        continue;
      }
      // CommercialPriceCore.js 와 동일한 분양상태·가격·임대조건 규칙 적용
      const presaleMan = parseMoneyToMan(u["분양금액"], "man");
      const saleMan = parseMoneyToMan(u["현_매매가격"] ?? u["매매가격"], "man");
      const explicitPhase = String(u["분양상태"] || "").trim();
      const phase = (explicitPhase === "분양중" || explicitPhase === "분양완료")
        ? explicitPhase
        : (saleMan !== null ? "분양완료" : presaleMan !== null ? "분양중" : "분양완료");
      const depositMan = phase === "분양중"
        ? (parseMoneyToMan(u["보증금"], "man") ?? parseMoneyToMan(u["현_보증금"], "man"))
        : (parseMoneyToMan(u["현_보증금"], "man") ?? parseMoneyToMan(u["보증금"], "man"));
      const rentMan = phase === "분양중"
        ? (parseMoneyToMan(u["월차임"], "man") ?? parseMoneyToMan(u["현_월세"], "man"))
        : (parseMoneyToMan(u["현_월세"], "man") ?? parseMoneyToMan(u["월차임"], "man"));
      const effectivePriceMan = saleMan ?? presaleMan;
      const y = calcYield(effectivePriceMan, depositMan, rentMan, loanPct, loanRate);
      const room = String(u["호수"] || "").trim();
      const floor = String(u["층"] || inferFloorFromRoom(room)).trim();
      const biz = String(u["현업종"] || "").trim();
      const occ = String((biz && !["-", "공실", "없음", "미확인"].includes(biz)) ? "임차중" : (u["공실여부"] || "")).trim();
      const areaPy = Number(u["전용_평"]) || null;
      const areaM2 = Number(u["전용_m2"]) || (areaPy ? Number((areaPy * 3.3058).toFixed(1)) : null);
      const supplyPy = Number(u["분양_평"]) || null;
      const supplyM2 = Number(u["분양_m2"]) || (supplyPy ? Number((supplyPy * 3.3058).toFixed(1)) : null);
      const driveLinks: { name: string; url: string }[] = [];
      if (resObj?.url) driveLinks.push({ name: `${b.name} 자료폴더`, url: resObj.url });
      const roomVariants = room ? `${room} ${room.endsWith("호") ? room.slice(0, -1) : room + "호"}` : "";

      unified.push({
        source: "buildings", id: `${b.id}:${room}`, building_resource_id: resObj?.id || null,
        title: `${b.name} ${room}${room && !room.endsWith("호") ? "호" : ""}`.trim(),
        building_name: b.name, room, floor, category: "상가사무실/상가(분양호실)", deal_type: "분양/매매",
        status: phase, presale_status: phase, is_presale: true,
        area_m2: areaM2, area_py: areaPy, supply_area_m2: supplyM2, supply_area_py: supplyPy,
        presale_price_man: presaleMan, sale_price_man: saleMan, effective_price_man: effectivePriceMan,
        deposit_man: depositMan, monthly_rent_man: rentMan,
        base_yield_pct: y.baseYield, loan_yield_pct: y.loanYield, cash_man: y.cashMan,
        loan_man: y.loanMan, monthly_interest_man: y.monthlyInterestMan, monthly_net_man: y.monthlyNetMan, annual_net_man: y.annualNetMan,
        business_type: biz, occupancy: occ, brought_by: agent, address: b.name,
        created_at: String(u["접수일자"] || u["updated_at"] || b.updated_at || "").slice(0, 10),
        is_public: false,
        detail_url: resObj?.id ? REALTY_BASE + "building-detail.html?id=" + encodeURIComponent(resObj.id) : REALTY_BASE + "buildings.html",
        drive_links: driveLinks,
        search_blob: norm([b.name, roomVariants, floor, biz, agent, u["비고"], u["타입"], u["구분"]].join(" ")),
      });
    }
  }
  return unified;
}

function suggestSimilarNames(query: string, unified: UnifiedItem[], aliases: Record<string, string>): string[] {
  const qTokens = query.split(/\s+/).map((t) => norm(t)).filter((t) => t.length >= 2);
  if (!qTokens.length) return [];
  const scoreMap = new Map<string, number>();
  const addCandidate = (label: string, score: number) => {
    if (!label || score <= 0.25) return;
    const prev = scoreMap.get(label) || 0;
    if (score > prev) scoreMap.set(label, score);
  };
  for (const [k, v] of Object.entries(aliases)) {
    const s = Math.max(bigramScore(query, k), bigramScore(query, v));
    if (s > 0.35) addCandidate(`${v} (별칭: ${k})`, s + 0.1);
  }
  for (const item of unified) {
    const baseLabel = item.building_name || item.title;
    let best = Math.max(bigramScore(query, baseLabel), bigramScore(query, item.title));
    for (const tok of qTokens) {
      best = Math.max(best, bigramScore(tok, baseLabel), bigramScore(tok, item.business_type));
      if (item.search_blob.includes(tok.slice(0, 2))) best = Math.max(best, 0.45);
    }
    addCandidate(baseLabel, best);
  }
  return [...scoreMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map((x) => x[0]);
}

async function toolSearchListings(
  sb: SupabaseClient,
  args: Record<string, unknown>,
  collectedLinks: LinkItem[],
  matchedCardsOut?: MatchedCard[],
) {
  const aliases = await loadAliases(sb);
  const query = String(args.query || "").trim();
  const location = String(args.location || "").trim();
  const broughtBy = String(args.brought_by || "").trim();
  const category = String(args.category || "").trim();
  const dealType = String(args.deal_type || "").trim();
  const statusFilter = String(args.status || "").trim();
  const floorFilter = String(args.floor || "").trim();
  const businessFilter = String(args.business_type || "").trim();
  const presaleOnly = Boolean(args.presale_only);
  const maxPriceMan = typeof args.max_price_man === "number" ? args.max_price_man : null;
  const minPriceMan = typeof args.min_price_man === "number" ? args.min_price_man : null;
  const minRentMan = typeof args.min_monthly_rent_man === "number" ? args.min_monthly_rent_man : null;
  const maxRentMan = typeof args.max_monthly_rent_man === "number" ? args.max_monthly_rent_man : null;
  const minAreaPy = typeof args.min_area_py === "number" ? args.min_area_py : null;
  const maxAreaPy = typeof args.max_area_py === "number" ? args.max_area_py : null;
  const minYieldPct = typeof args.min_yield_pct === "number" ? args.min_yield_pct : null;
  const loanPct = typeof args.loan_pct === "number" ? args.loan_pct : undefined;
  const loanRate = typeof args.loan_rate === "number" ? args.loan_rate : undefined;
  const createdFrom = String(args.created_from || "").trim();
  const createdTo = String(args.created_to || "").trim();
  const limit = Math.min(30, Math.max(1, Number(args.limit || 20)));

  const unified = await loadUnifiedListings(sb, loanPct, loanRate);

  const combinedQuery = [query, location].filter(Boolean).join(" ").trim();
  const queryVariants = expandQueryTerms(combinedQuery, aliases);
  const queryTokensList = queryVariants.map((qv) => qv.split(/\s+/).map((t) => norm(t)).filter(Boolean));
  const broughtNorm = norm(broughtBy);
  const catNorm = norm(category);
  const dealNorm = norm(dealType);
  const statusNorm = norm(statusFilter);
  const floorNorm = norm(floorFilter);
  const bizNorm = norm(businessFilter);
  const isYieldQuery = minYieldPct !== null || args.sort_by === "yield" || loanPct !== undefined;

  let matched = unified.filter((item) => {
    if (!statusNorm && isYieldQuery && (item.status === "거래완료" || item.status === "보류")) return false;
    if (queryTokensList.length > 0) {
      const hit = queryTokensList.some((tokens) => tokens.every((tok) => tokenMatchesBlob(tok, item.search_blob)));
      if (!hit) return false;
    }
    if (broughtNorm && !norm(item.brought_by).includes(broughtNorm)) return false;
    if (catNorm && !norm(item.category + " " + item.title).includes(catNorm)) return false;
    if (dealNorm && !norm(item.deal_type).includes(dealNorm)) return false;
    if (statusNorm && !norm(item.status).includes(statusNorm)) return false;
    if (floorNorm && !tokenMatchesBlob(floorNorm, norm(item.floor + " " + item.room))) return false;
    if (bizNorm && !norm(item.business_type + " " + item.search_blob).includes(bizNorm)) return false;
    if (presaleOnly && !item.is_presale) return false;
    if (minAreaPy !== null && (item.area_py === null || item.area_py < minAreaPy)) return false;
    if (maxAreaPy !== null && (item.area_py === null || item.area_py > maxAreaPy)) return false;
    if (createdFrom && item.created_at && item.created_at < createdFrom) return false;
    if (createdTo && item.created_at && item.created_at > createdTo) return false;
    return true;
  });

  let missingPriceCount = 0;
  const hasFinancialFilter = maxPriceMan !== null || minPriceMan !== null || minRentMan !== null || maxRentMan !== null || minYieldPct !== null || args.sort_by === "yield";
  if (hasFinancialFilter) {
    const filtered: UnifiedItem[] = [];
    for (const item of matched) {
      const needPrice = maxPriceMan !== null || minPriceMan !== null || minYieldPct !== null || args.sort_by === "yield";
      const needRent = minRentMan !== null || maxRentMan !== null || minYieldPct !== null || args.sort_by === "yield";
      const missingPrice = needPrice && item.effective_price_man === null;
      const missingRent = needRent && item.monthly_rent_man === null;
      if (missingPrice || missingRent) { missingPriceCount++; continue; }
      if (maxPriceMan !== null && item.effective_price_man! > maxPriceMan) continue;
      if (minPriceMan !== null && item.effective_price_man! < minPriceMan) continue;
      if (minRentMan !== null && item.monthly_rent_man! < minRentMan) continue;
      if (maxRentMan !== null && item.monthly_rent_man! > maxRentMan) continue;
      if (minYieldPct !== null) {
        const yVal = loanPct ? item.loan_yield_pct : item.base_yield_pct;
        if (yVal === null || yVal < minYieldPct) continue;
      }
      filtered.push(item);
    }
    matched = filtered;
  }

  if (minYieldPct !== null || args.sort_by === "yield") {
    matched.sort((a, b) => ((loanPct ? b.loan_yield_pct : b.base_yield_pct) ?? -1) - ((loanPct ? a.loan_yield_pct : a.base_yield_pct) ?? -1));
  } else {
    matched.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  let suggestions: string[] = [];
  if (matched.length === 0 && combinedQuery) {
    suggestions = suggestSimilarNames(combinedQuery, unified, aliases);
  }

  const top = matched.slice(0, limit);
  if (isYieldQuery) {
    collectedLinks.push({ label: "수익성상가 추천매물 보기", url: REALTY_BASE + "profit-recommendations.html", kind: "page" });
  }
  for (const item of top.slice(0, 5)) {
    collectedLinks.push({ label: `매물 열기: ${item.title.slice(0, 22)}`, url: item.detail_url, kind: "listing" });
    for (const dl of item.drive_links.slice(0, 2)) {
      collectedLinks.push({ label: `자료/견적서: ${dl.name.slice(0, 20)}`, url: dl.url, kind: "drive" });
    }
  }
  if (matchedCardsOut && top.length > 0 && top.length <= 5) {
    for (const item of top.slice(0, 3)) {
      if (matchedCardsOut.some((c) => c.id === item.id)) continue;
      const parts = [
        item.floor,
        item.area_py ? `${item.area_py}평` : "",
        item.effective_price_man ? fmtMan(item.effective_price_man) : "",
        item.monthly_rent_man ? `월 ${fmtMan(item.monthly_rent_man)}` : "",
        item.base_yield_pct !== null ? `수익률 ${item.base_yield_pct}%` : "",
        item.business_type,
      ].filter(Boolean);
      matchedCardsOut.push({
        id: item.id,
        source: item.source,
        title: item.title,
        subtitle: parts.join(" · "),
        has_both_prices: item.presale_price_man !== null && item.sale_price_man !== null && item.presale_price_man !== item.sale_price_man,
        detail_url: item.detail_url,
        drive_links: item.drive_links.slice(0, 2),
      });
    }
  }

  return {
    total_matched: matched.length,
    missing_price_count: missingPriceCount,
    suggestions,
    aliases_applied: queryVariants.length > 1 ? queryVariants : undefined,
    loan_assumption: loanPct ? { loan_pct: loanPct, loan_rate: loanRate ?? 0 } : null,
    items: top.map((x) => ({
      source: x.source, id: x.id, title: x.title, building_name: x.building_name, room: x.room, floor: x.floor,
      category: x.category, deal_type: x.deal_type, status: x.status, is_presale: x.is_presale,
      area_m2: x.area_m2, area_py: x.area_py,
      presale_price: fmtMan(x.presale_price_man), sale_or_discount_price: fmtMan(x.sale_price_man),
      has_both_prices: x.presale_price_man !== null && x.sale_price_man !== null && x.presale_price_man !== x.sale_price_man,
      deposit: fmtMan(x.deposit_man), monthly_rent: fmtMan(x.monthly_rent_man),
      base_yield_pct: x.base_yield_pct, loan_yield_pct: x.loan_yield_pct,
      cash_required: fmtMan(x.cash_man), monthly_interest: fmtMan(x.monthly_interest_man), monthly_net: fmtMan(x.monthly_net_man),
      business_type: x.business_type || "미입력", brought_by: x.brought_by || "",
      created_at: x.created_at, is_public: x.is_public, detail_url: x.detail_url, drive_links: x.drive_links,
    })),
  };
}

// ===== 9단계: 손님-매물 정밀 매칭 엔진 =====
function parseBudgetRangeMan(raw: unknown): { min: number | null; max: number | null; rentMax: number | null } {
  const s = String(raw || "").trim();
  if (!s) return { min: null, max: null, rentMax: null };
  const rentM = s.match(/월세?\s*(\d+(?:\.\d+)?)\s*만?/);
  const rentMax = rentM ? Number(rentM[1]) : null;
  const parts = s.split(/[~–\-]/);
  if (parts.length >= 2) {
    const a = parseMoneyToMan(parts[0], "won");
    const b = parseMoneyToMan(parts[1], "won");
    return { min: a, max: b ?? a, rentMax };
  }
  const single = parseMoneyToMan(s, "won");
  if (s.includes("이상")) return { min: single, max: null, rentMax };
  return { min: null, max: single, rentMax };
}

function parseAreaRangePy(raw: unknown): { min: number | null; max: number | null } {
  const s = String(raw || "").replace(/,/g, "").trim();
  if (!s) return { min: null, max: null };
  const rangeM = s.match(/(\d+(?:\.\d+)?)\s*[~–\-]\s*(\d+(?:\.\d+)?)\s*평?/);
  if (rangeM) return { min: Number(rangeM[1]), max: Number(rangeM[2]) };
  const singleM = s.match(/(\d+(?:\.\d+)?)\s*(평|㎡|m2)/i);
  if (!singleM) return { min: null, max: null };
  const val = singleM[2].toLowerCase() === "평" ? Number(singleM[1]) : Number(singleM[1]) / 3.3058;
  if (s.includes("이상")) return { min: val * 0.85, max: null };
  if (s.includes("이하")) return { min: null, max: val * 1.15 };
  return { min: val * 0.7, max: val * 1.35 };
}

function categoryFamily(raw: unknown): string {
  const s = norm(raw);
  if (!s) return "";
  if (/공장|창고|지식산업|물류|제조/.test(s)) return "공장창고";
  if (/상가|사무실|근린|분양|호실|점포/.test(s)) return "상가사무실";
  if (/토지|임야|대지|전|답|필지|택지/.test(s)) return "토지";
  if (/아파트|오피스텔|빌라|주택|주거|원룸|투룸/.test(s)) return "주거용";
  return "";
}

function scoreCustomerListingMatch(c: any, item: UnifiedItem): { score: number; reasons: string[] } {
  if (item.status === "거래완료" || item.status === "보류") return { score: 0, reasons: [] };
  let score = 0;
  const reasons: string[] = [];

  const cFam = categoryFamily(c.property_category || c.memo);
  const lFam = categoryFamily(item.category + " " + item.title);
  if (cFam && lFam && cFam === lFam) {
    score += 35;
    reasons.push("종류 일치");
  } else if (cFam && lFam && cFam !== lFam) {
    return { score: 0, reasons: [] };
  }

  const regRaw = String(c.desired_region || "").trim();
  if (regRaw) {
    const regTokens = regRaw.split(/[\s,·/]+/).map((t) => norm(t)).filter((t) => t.length >= 2);
    const locBlob = norm([item.address, item.title, item.building_name, item.search_blob].join(" "));
    if (regTokens.some((t) => locBlob.includes(t) || locBlob.includes(t.slice(0, 2)))) {
      score += 30;
      reasons.push("지역 일치");
    }
  }

  const budget = parseBudgetRangeMan(c.desired_price);
  if (budget.max !== null && item.effective_price_man !== null) {
    if (item.effective_price_man <= budget.max * 1.15 && (budget.min === null || item.effective_price_man >= budget.min * 0.75)) {
      score += 25;
      reasons.push("예산 범위");
    }
  } else if (budget.rentMax !== null && item.monthly_rent_man !== null) {
    if (item.monthly_rent_man <= budget.rentMax * 1.15) {
      score += 25;
      reasons.push("월세 예산 범위");
    }
  }

  const area = parseAreaRangePy(c.desired_area);
  if ((area.min !== null || area.max !== null) && item.area_py !== null) {
    const okMin = area.min === null || item.area_py >= area.min;
    const okMax = area.max === null || item.area_py <= area.max;
    if (okMin && okMax) {
      score += 15;
      reasons.push("면적 적합");
    }
  }

  const memoKeywords = String(c.memo || "").split(/[\s,·/]+/).map((t) => norm(t)).filter((t) => t.length >= 2 && !/손님|고객|찾음|희망|문의|상담|연락/.test(t));
  if (memoKeywords.some((kw) => item.search_blob.includes(kw))) {
    score += 15;
    reasons.push("용도·키워드 일치");
  }

  return { score, reasons };
}

async function findMatchingCustomersForListing(sb: SupabaseClient, listingRow: any) {
  const { data: customers } = await sb.from("customers")
    .select("id,name,phone,customer_role,property_category,desired_region,desired_price,desired_area,status,memo")
    .not("status", "in", "(완료,보류)")
    .order("updated_at", { ascending: false })
    .limit(150);
  const d = (listingRow.data && typeof listingRow.data === "object" ? listingRow.data : {}) as Record<string, unknown>;
  const fakeItem: UnifiedItem = {
    source: "listings", id: listingRow.id, building_resource_id: null,
    title: String(listingRow.title || ""), building_name: String(d.complexName || ""),
    room: String(d.ho || ""), floor: String(listingRow.floor_info || ""),
    category: [listingRow.category1, listingRow.category2].filter(Boolean).join("/"),
    deal_type: String(listingRow.deal_type || ""), status: String(listingRow.status || "진행중"),
    presale_status: "", is_presale: false,
    area_m2: listingRow.area_m2 || null, area_py: listingRow.area_py || null,
    supply_area_m2: null, supply_area_py: null,
    presale_price_man: parseMoneyToMan(d.presalePrice, "won"),
    sale_price_man: parseMoneyToMan(d.salePrice ?? listingRow.sale_price, "won"),
    effective_price_man: parseMoneyToMan(d.salePrice ?? listingRow.sale_price ?? d.presalePrice, "won"),
    deposit_man: parseMoneyToMan(d.deposit ?? listingRow.deposit, "won"),
    monthly_rent_man: parseMoneyToMan(d.monthlyRent ?? listingRow.monthly_rent, "won"),
    base_yield_pct: null, loan_yield_pct: null, cash_man: null,
    loan_man: null, monthly_interest_man: null, monthly_net_man: null, annual_net_man: null,
    business_type: String(d["현업종"] || ""), occupancy: "", brought_by: String(d.broughtBy || ""),
    address: String(listingRow.address || ""), created_at: "", is_public: false, detail_url: "", drive_links: [],
    search_blob: norm([listingRow.title, listingRow.address, listingRow.category1, listingRow.category2, d.complexName, d["현업종"], d.remarks].join(" ")),
  };
  const scored: { customer: any; score: number; reasons: string[] }[] = [];
  for (const c of customers || []) {
    if (isTestRecord(c.name, c.memo)) continue;
    const m = scoreCustomerListingMatch(c, fakeItem);
    if (m.score >= 35) scored.push({ customer: c, score: m.score, reasons: m.reasons });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 5);
}

async function toolMatchCustomerAndListings(sb: SupabaseClient, args: Record<string, unknown>, collectedLinks: LinkItem[]) {
  const customerId = String(args.customer_id || "").trim();
  const customerQuery = String(args.customer_query || "").trim();
  const listingId = String(args.listing_id || "").trim();
  const listingQuery = String(args.listing_query || "").trim();
  const limit = Math.min(15, Math.max(1, Number(args.limit || 8)));

  let custQueryBuilder = sb.from("customers").select("*").order("updated_at", { ascending: false });
  if (customerId) {
    custQueryBuilder = custQueryBuilder.eq("id", customerId).limit(1);
  } else if (customerQuery) {
    const safeQ = customerQuery.replace(/[,%*()]/g, " ").trim().split(/\s+/)[0] || "";
    if (safeQ) {
      custQueryBuilder = custQueryBuilder.or(
        `name.ilike.%${safeQ}%,phone.ilike.%${safeQ}%,customer_code.ilike.%${safeQ}%,desired_region.ilike.%${safeQ}%,property_category.ilike.%${safeQ}%,memo.ilike.%${safeQ}%`
      ).limit(200);
    } else {
      custQueryBuilder = custQueryBuilder.limit(500);
    }
  } else {
    custQueryBuilder = custQueryBuilder.not("status", "in", "(완료,보류)").limit(1000);
  }

  const [customersRes, linksRes, unified] = await Promise.all([
    custQueryBuilder,
    sb.from("customer_listing_links").select("id,customer_id,listing_id,status,memo,created_at").limit(500),
    loadUnifiedListings(sb),
  ]);
  const allCustomers = (customersRes.data || []).filter((c: any) => !isTestRecord(c.name, c.memo, c.customer_code));
  const linkMap = new Map<string, any>();
  for (const lk of linksRes.data || []) linkMap.set(`${lk.customer_id}:${lk.listing_id}`, lk);

  // 모드 A: 특정 손님에게 맞는 매물 찾기
  if (customerId || customerQuery) {
    const qn = norm(customerQuery);
    const target = customerId
      ? allCustomers.find((c: any) => c.id === customerId)
      : allCustomers.find((c: any) => norm([c.name, c.phone, c.customer_code, c.desired_region, c.property_category, c.memo].join(" ")).includes(qn));
    if (!target) return { error: `조건에 맞는 손님('${customerQuery || customerId}')을 찾지 못했어요.` };

    const scored: { item: UnifiedItem; score: number; reasons: string[]; existing_status: string | null }[] = [];
    for (const item of unified) {
      const m = scoreCustomerListingMatch(target, item);
      if (m.score >= 35) {
        const ex = linkMap.get(`${target.id}:${item.id}`);
        scored.push({ item, score: m.score, reasons: m.reasons, existing_status: ex?.status || null });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, limit);
    collectedLinks.push({ label: "고객관리 화면 열기", url: REALTY_BASE + "customers.html", kind: "page" });
    for (const x of top.slice(0, 4)) {
      collectedLinks.push({ label: `매물 열기: ${x.item.title.slice(0, 20)}`, url: x.item.detail_url, kind: "listing" });
    }
    return {
      mode: "listings_for_customer",
      customer: {
        id: target.id, name: target.name, phone: target.phone, customer_role: target.customer_role,
        property_category: target.property_category, desired_region: target.desired_region,
        desired_price: target.desired_price, desired_area: target.desired_area, status: target.status, memo: target.memo,
      },
      matched_count: scored.length,
      matches: top.map((x) => ({
        listing_id: x.item.id, source: x.item.source, title: x.item.title, floor: x.item.floor,
        category: x.item.category, deal_type: x.item.deal_type,
        area_m2: x.item.area_m2, area_py: x.item.area_py,
        price: fmtMan(x.item.effective_price_man), deposit: fmtMan(x.item.deposit_man), monthly_rent: fmtMan(x.item.monthly_rent_man),
        base_yield_pct: x.item.base_yield_pct, business_type: x.item.business_type,
        match_score: x.score, match_reasons: x.reasons, existing_link_status: x.existing_status,
        detail_url: x.item.detail_url,
      })),
    };
  }

  // 모드 B: 특정 매물에 맞는 손님 찾기
  if (listingId || listingQuery) {
    const aliases = await loadAliases(sb);
    const variants = expandQueryTerms(listingQuery, aliases).map((v) => v.split(/\s+/).map((t) => norm(t)).filter(Boolean));
    const target = listingId
      ? unified.find((u) => u.id === listingId)
      : unified.find((u) => variants.some((toks) => toks.every((t) => tokenMatchesBlob(t, u.search_blob))));
    if (!target) return { error: `매물('${listingQuery || listingId}')을 찾지 못했어요.` };

    const activeCustomers = allCustomers.filter((c: any) => c.status !== "완료" && c.status !== "보류");
    const scored: { customer: any; score: number; reasons: string[]; existing_status: string | null }[] = [];
    for (const c of activeCustomers) {
      const m = scoreCustomerListingMatch(c, target);
      if (m.score >= 35) {
        const ex = linkMap.get(`${c.id}:${target.id}`);
        scored.push({ customer: c, score: m.score, reasons: m.reasons, existing_status: ex?.status || null });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, limit);
    collectedLinks.push({ label: `매물 열기: ${target.title.slice(0, 20)}`, url: target.detail_url, kind: "listing" });
    collectedLinks.push({ label: "고객관리 화면 열기", url: REALTY_BASE + "customers.html", kind: "page" });
    return {
      mode: "customers_for_listing",
      listing: {
        id: target.id, source: target.source, title: target.title, category: target.category,
        price: fmtMan(target.effective_price_man), deposit: fmtMan(target.deposit_man), monthly_rent: fmtMan(target.monthly_rent_man),
        area_py: target.area_py,
      },
      matched_count: scored.length,
      matches: top.map((x) => ({
        customer_id: x.customer.id, name: x.customer.name, phone: x.customer.phone,
        customer_role: x.customer.customer_role, property_category: x.customer.property_category,
        desired_region: x.customer.desired_region, desired_price: x.customer.desired_price,
        desired_area: x.customer.desired_area, status: x.customer.status, memo: x.customer.memo,
        match_score: x.score, match_reasons: x.reasons, existing_link_status: x.existing_status,
      })),
    };
  }

  return { error: "손님 이름/조건 또는 매물 이름을 알려주세요." };
}

// ===== 10단계: 손님용 정리본 생성 (규칙 6·7 코드 레벨 강제) =====
async function toolFormatClientSummary(sb: SupabaseClient, args: Record<string, unknown>): Promise<{ client_brief?: ClientBrief; count?: number; error?: string }> {
  const loanPct = typeof args.loan_pct === "number" ? args.loan_pct : undefined;
  const loanRate = typeof args.loan_rate === "number" ? args.loan_rate : undefined;
  const unified = await loadUnifiedListings(sb, loanPct, loanRate);
  const aliases = await loadAliases(sb);
  const ids = Array.isArray(args.listing_ids) ? args.listing_ids.map(String) : [];

  let items: UnifiedItem[] = [];
  if (ids.length) {
    const idSet = new Set(ids);
    items = unified.filter((x) => idSet.has(x.id));
  } else {
    const query = String(args.query || "").trim();
    const catNorm = norm(args.category || "");
    const presaleOnly = Boolean(args.presale_only);
    const maxPriceMan = typeof args.max_price_man === "number" ? args.max_price_man : null;
    const minRentMan = typeof args.min_monthly_rent_man === "number" ? args.min_monthly_rent_man : null;
    const minYieldPct = typeof args.min_yield_pct === "number" ? args.min_yield_pct : null;
    const qVars = expandQueryTerms(query, aliases).map((v) => v.split(/\s+/).map((t) => norm(t)).filter(Boolean));

    items = unified.filter((x) => {
      if (x.status === "거래완료" || x.status === "보류") return false;
      if (qVars.length && !qVars.some((toks) => toks.every((t) => tokenMatchesBlob(t, x.search_blob)))) return false;
      if (catNorm && !norm(x.category + " " + x.title).includes(catNorm)) return false;
      if (presaleOnly && !x.is_presale) return false;
      if (maxPriceMan !== null && (x.effective_price_man === null || x.effective_price_man > maxPriceMan)) return false;
      if (minRentMan !== null && (x.monthly_rent_man === null || x.monthly_rent_man < minRentMan)) return false;
      if (minYieldPct !== null) {
        const yVal = loanPct ? x.loan_yield_pct : x.base_yield_pct;
        if (yVal === null || yVal < minYieldPct) return false;
      }
      return true;
    });
    if (minYieldPct !== null || args.sort_by === "yield") {
      items.sort((a, b) => ((loanPct ? b.loan_yield_pct : b.base_yield_pct) ?? -1) - ((loanPct ? a.loan_yield_pct : a.base_yield_pct) ?? -1));
    }
  }

  const limit = Math.min(15, Math.max(1, Number(args.limit || 10)));
  const selected = items.slice(0, limit);
  if (!selected.length) return { error: "손님용 정리본으로 묶을 매물을 찾지 못했어요." };

  const title = String(args.title || "하이탑부동산 추천 매물 안내").trim();
  const lines: string[] = [];
  lines.push(`[${title}]`);
  lines.push(`안내일: ${kstToday()}`);
  if (loanPct) lines.push(`※ 대출 가정: LTV ${loanPct}%, 연 금리 ${loanRate ?? 0}% 기준 (취득세·부대비용 별도)`);
  lines.push("");

  selected.forEach((x, idx) => {
    // 소유주 정보·고객 정보·가져온 사람·내부 메모는 절대 포함하지 않음
    const heading = [x.building_name || x.title, x.room ? (x.room.endsWith("호") ? x.room : x.room + "호") : ""].filter(Boolean).join(" ").trim() || x.title;
    lines.push(`${idx + 1}. ${heading}${x.floor ? ` (${x.floor})` : ""}`);
    const areaParts: string[] = [];
    if (x.area_m2 || x.area_py) areaParts.push(`전용 ${x.area_m2 ? `${x.area_m2}㎡` : ""}${x.area_py ? ` (약 ${x.area_py}평)` : ""}`.trim());
    if (x.supply_area_py) areaParts.push(`분양 약 ${x.supply_area_py}평`);
    if (areaParts.length) lines.push(`   · 면적: ${areaParts.join(" / ")}`);
    if (x.presale_price_man && x.sale_price_man && x.presale_price_man !== x.sale_price_man) {
      const disc = x.presale_price_man - x.sale_price_man;
      const pct = ((disc / x.presale_price_man) * 100).toFixed(1);
      lines.push(`   · 금액: 원 분양가 ${fmtMan(x.presale_price_man)} → 할인 분양가 ${fmtMan(x.sale_price_man)} (${fmtMan(disc)} 할인, ${pct}%)`);
    } else if (x.effective_price_man !== null) {
      lines.push(`   · 금액: ${fmtMan(x.effective_price_man)}`);
    }
    if (x.deposit_man !== null || x.monthly_rent_man !== null) {
      lines.push(`   · 임대조건: 보증금 ${fmtMan(x.deposit_man)} / 월세 ${fmtMan(x.monthly_rent_man)}`);
    }
    if (x.base_yield_pct !== null) {
      let yLine = `   · 단순 수익률: 연 ${x.base_yield_pct.toFixed(2)}%`;
      if (loanPct && x.loan_yield_pct !== null) {
        yLine += ` / 대출 ${loanPct}% 적용 시 연 ${x.loan_yield_pct.toFixed(2)}% (실투자금 약 ${fmtMan(x.cash_man)})`;
      }
      lines.push(yLine);
    }
    if (x.business_type) lines.push(`   · 업종/현황: ${x.business_type}`);
    lines.push("");
  });

  lines.push("※ 수익률은 월세×12 ÷ (매매·분양가 − 보증금) × 100 기준이며, 취득세·부가세·관리비 및 대출 조건에 따라 달라질 수 있습니다.");
  lines.push("────────────────────");
  lines.push(OFFICE_INFO.name);
  lines.push(`소재지: ${OFFICE_INFO.address}`);
  lines.push(`대표 공인중개사: ${OFFICE_INFO.ceo} | 등록번호: ${OFFICE_INFO.reg_no}`);
  lines.push(`상담 문의: ${OFFICE_INFO.phone}`);

  return {
    count: selected.length,
    client_brief: {
      title,
      text: lines.join("\n"),
      count: selected.length,
      loan_note: loanPct ? `대출 ${loanPct}% / 금리 ${loanRate ?? 0}% 적용` : undefined,
    },
  };
}

// ===== 12단계: 상업용 견적서 생성 (원 분양가 / 할인 분양가 / 비교표 최대 3장, A4 세로) =====
function buildQuoteSheetCalc(
  kind: "original" | "discount",
  priceMan: number,
  depositMan: number,
  rentMan: number,
  opts: { loanPct: number; loanRate: number; acqTaxRate: number; vatMode: string; vatRate: number },
  originalPriceForDiscount?: number,
): QuoteSheetCalc {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const vatMan = opts.vatMode === "별도" ? r2(priceMan * (opts.vatRate / 100)) : 0;
  const totalPriceMan = r2(priceMan + vatMan);
  const acqTaxMan = r2(priceMan * (opts.acqTaxRate / 100));
  const totalCostMan = r2(totalPriceMan + acqTaxMan);
  const loanMan = opts.loanPct > 0 ? r2(priceMan * (opts.loanPct / 100)) : 0;
  const annualInterest = r2(loanMan * (opts.loanRate / 100));
  const monthlyInterestMan = r2(annualInterest / 12);
  const annualRentMan = r2(rentMan * 12);
  const monthlyNetMan = r2(rentMan - monthlyInterestMan);
  const annualNetMan = r2(annualRentMan - annualInterest);
  const cashBase = r2(priceMan - loanMan - depositMan);
  const baseDenom = priceMan - depositMan;
  const baseYield = (baseDenom > 0 && annualRentMan > 0) ? r2((annualRentMan / baseDenom) * 100) : null;
  const loanYield = (cashBase > 0 && annualNetMan > 0) ? r2((annualNetMan / cashBase) * 100) : null;

  let discountAmount: number | undefined;
  let discountRate: number | undefined;
  if (kind === "discount" && originalPriceForDiscount && originalPriceForDiscount > priceMan) {
    discountAmount = r2(originalPriceForDiscount - priceMan);
    discountRate = r2((discountAmount / originalPriceForDiscount) * 100);
  }

  return {
    kind,
    sheet_title: kind === "original" ? "① 원 분양가 견적서" : (discountAmount ? "② 할인 분양가 견적서" : "매매/분양 견적서"),
    price_label: kind === "original" ? "원 분양가" : (discountAmount ? "할인 분양가" : "매매/분양가"),
    price_man: priceMan,
    vat_mode: opts.vatMode,
    vat_rate: opts.vatRate,
    vat_man: vatMan,
    total_price_man: totalPriceMan,
    acq_tax_rate: opts.acqTaxRate,
    acq_tax_man: acqTaxMan,
    total_cost_man: totalCostMan,
    deposit_man: depositMan,
    monthly_rent_man: rentMan,
    annual_rent_man: annualRentMan,
    loan_pct: opts.loanPct,
    loan_rate: opts.loanRate,
    loan_man: loanMan,
    monthly_interest_man: monthlyInterestMan,
    monthly_net_man: monthlyNetMan,
    annual_net_man: annualNetMan,
    cash_required_man: cashBase,
    base_yield_pct: baseYield,
    loan_yield_pct: loanYield,
    discount_amount_man: discountAmount,
    discount_rate_pct: discountRate,
  };
}

async function toolGenerateQuote(sb: SupabaseClient, args: Record<string, unknown>, collectedLinks: LinkItem[]) {
  const listingId = String(args.listing_id || "").trim();
  const query = String(args.query || "").trim();
  const loanPct = typeof args.loan_pct === "number" ? Math.max(0, Math.min(90, args.loan_pct)) : 60;
  const loanRate = typeof args.loan_rate === "number" ? Math.max(0, Math.min(20, args.loan_rate)) : 4.5;
  const acqTaxRate = typeof args.acq_tax_rate === "number" ? Math.max(0, Math.min(15, args.acq_tax_rate)) : 4.6;
  const vatMode = ["별도", "포함", "해당없음"].includes(String(args.vat_mode || "")) ? String(args.vat_mode) : "해당없음";
  const vatRate = 10;

  const aliases = await loadAliases(sb);
  const unified = await loadUnifiedListings(sb, loanPct, loanRate);

  let matched: UnifiedItem[] = [];
  if (listingId) {
    const hit = unified.find((u) => u.id === listingId);
    if (hit) matched = [hit];
  } else if (query) {
    const qVars = expandQueryTerms(query, aliases).map((v) => v.split(/\s+/).map((t) => norm(t)).filter(Boolean));
    matched = unified.filter((u) => qVars.some((toks) => toks.every((t) => tokenMatchesBlob(t, u.search_blob))));
  }

  if (matched.length === 0) {
    return {
      error: `견적서를 만들 매물('${query || listingId}')을 찾지 못했어요.`,
      suggestions: query ? suggestSimilarNames(query, unified, aliases) : [],
    };
  }
  if (matched.length > 1 && !listingId) {
    // 원 분양가+할인 분양가 모두 있는 호실이 유일하면 우선 선택하지 않고 후보 목록 제시 (정확히 1개 지정 유도)
    return {
      need_selection: true,
      message: `일치하는 매물이 ${matched.length}건 있어요. 어느 호실의 견적서를 뽑을까요?`,
      candidates: matched.slice(0, 8).map((x) => ({
        id: x.id, title: x.title, floor: x.floor, business_type: x.business_type || "미입력",
        presale_price: fmtMan(x.presale_price_man), sale_or_discount_price: fmtMan(x.sale_price_man),
        deposit: fmtMan(x.deposit_man), monthly_rent: fmtMan(x.monthly_rent_man),
      })),
    };
  }

  const item = matched[0];
  const origPrice = item.presale_price_man;
  const discPrice = item.sale_price_man;
  if (origPrice === null && discPrice === null) {
    return { error: `${item.title} 매물에 분양가 또는 매매가가 입력되어 있지 않아 견적서를 계산할 수 없어요.` };
  }

  const dep = item.deposit_man ?? 0;
  const rent = item.monthly_rent_man ?? 0;
  const opts = { loanPct, loanRate, acqTaxRate, vatMode, vatRate };

  const sheets: QuoteBundle["sheets"] = {};
  const available: ("original" | "discount" | "compare")[] = [];

  if (origPrice !== null && origPrice > 0) {
    sheets.original = buildQuoteSheetCalc("original", origPrice, dep, rent, opts);
    available.push("original");
  }
  if (discPrice !== null && discPrice > 0 && discPrice !== origPrice) {
    sheets.discount = buildQuoteSheetCalc("discount", discPrice, dep, rent, opts, origPrice ?? undefined);
    available.push("discount");
  }
  if (sheets.original && sheets.discount) {
    const o = sheets.original;
    const d = sheets.discount;
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const discAmt = r2(o.price_man - d.price_man);
    const discPct = o.price_man > 0 ? r2((discAmt / o.price_man) * 100) : 0;
    sheets.compare = {
      kind: "compare",
      sheet_title: "③ 원 분양가 vs 할인 분양가 비교표",
      original: o,
      discount: d,
      discount_amount_man: discAmt,
      discount_rate_pct: discPct,
      acq_tax_saving_man: r2(o.acq_tax_man - d.acq_tax_man),
      loan_diff_man: r2(o.loan_man - d.loan_man),
      cash_saving_man: r2(o.cash_required_man - d.cash_required_man),
      monthly_interest_saving_man: r2(o.monthly_interest_man - d.monthly_interest_man),
      monthly_net_gain_man: r2(d.monthly_net_man - o.monthly_net_man),
      annual_net_gain_man: r2(d.annual_net_man - o.annual_net_man),
      base_yield_diff_pp: (o.base_yield_pct !== null && d.base_yield_pct !== null) ? r2(d.base_yield_pct - o.base_yield_pct) : null,
      loan_yield_diff_pp: (o.loan_yield_pct !== null && d.loan_yield_pct !== null) ? r2(d.loan_yield_pct - o.loan_yield_pct) : null,
    };
    available.push("compare");
  }

  let requested: ("original" | "discount" | "compare")[] = [];
  if (Array.isArray(args.sheets) && args.sheets.length) {
    for (const s of args.sheets.map(String)) {
      if ((s === "original" || s === "discount" || s === "compare") && available.includes(s)) requested.push(s);
    }
  }
  if (!requested.length) requested = [...available];

  collectedLinks.push({ label: `매물 열기: ${item.title.slice(0, 20)}`, url: item.detail_url, kind: "listing" });
  for (const dl of item.drive_links.slice(0, 2)) {
    collectedLinks.push({ label: `자료폴더: ${dl.name.slice(0, 18)}`, url: dl.url, kind: "drive" });
  }

  // 소유주 정보·연락처·가져온 사람·내부 메모는 절대 포함하지 않음 (규칙 6·7)
  const quoteBundle: QuoteBundle = {
    property: {
      id: item.id,
      source: item.source,
      title: item.title,
      building_name: item.building_name,
      room: item.room,
      floor: item.floor,
      address: item.address,
      category: item.category,
      deal_type: item.deal_type || "분양/매매",
      business_type: item.business_type,
      area_m2: item.area_m2,
      area_py: item.area_py,
      supply_area_m2: item.supply_area_m2,
      supply_area_py: item.supply_area_py,
      occupancy: item.occupancy,
    },
    assumptions: {
      loan_pct: loanPct,
      loan_rate: loanRate,
      acq_tax_rate: acqTaxRate,
      vat_mode: vatMode,
      vat_rate: vatRate,
      generated_date: kstToday(),
    },
    available_sheets: available,
    selected_sheets: requested,
    sheets,
    office: OFFICE_INFO,
  };

  return {
    ok: true,
    property_title: item.title,
    available_sheets: available,
    selected_sheets: requested,
    summary: {
      original_price: sheets.original ? fmtMan(sheets.original.price_man) : null,
      discount_price: sheets.discount ? fmtMan(sheets.discount.price_man) : null,
      discount_amount: sheets.compare ? fmtMan(sheets.compare.discount_amount_man) : null,
      discount_rate_pct: sheets.compare ? sheets.compare.discount_rate_pct : null,
      original_base_yield_pct: sheets.original?.base_yield_pct ?? null,
      discount_base_yield_pct: sheets.discount?.base_yield_pct ?? null,
      original_loan_yield_pct: sheets.original?.loan_yield_pct ?? null,
      discount_loan_yield_pct: sheets.discount?.loan_yield_pct ?? null,
    },
    quote_bundle: quoteBundle,
  };
}

async function toolGetAdStatus(sb: SupabaseClient, args: Record<string, unknown>, collectedLinks: LinkItem[]) {
  const today = kstToday();
  const query = norm(args.listing_query || "");
  const channelFilter = String(args.channel || "").trim();
  const statusFilter = String(args.status || "").trim();
  const expiringDays = typeof args.expiring_within_days === "number" ? args.expiring_within_days : 3;

  const [postsRes, listingsRes] = await Promise.all([
    sb.from("ad_posts").select("id,listing_id,channel,status,url,posted_at,ends_at,cost,memo,updated_at").limit(1500),
    sb.from("listings").select("id,title,status,is_public,category1,address").limit(1000),
  ]);
  const posts = postsRes.data || [];
  const listings = listingsRes.data || [];
  const listingMap = new Map(listings.map((l) => [l.id, l]));

  const liveCounts: Record<string, number> = { 부동산포스: 0, 홈페이지: 0, 유튜브: 0, 인스타: 0, 스레드: 0, 페이스북: 0, 네이버클립: 0 };
  const takeDownCount = posts.filter((p) => p.status === "take_down").length;
  const expiringSoon: unknown[] = [];
  const completedWithLiveAds: unknown[] = [];
  const filteredPosts: unknown[] = [];
  const deadline = addDays(today, expiringDays);

  for (const l of listings) {
    if (isTestRecord(l.id, l.title, l.address)) continue;
    if (l.is_public) {
      liveCounts["홈페이지"]++;
      if (l.status === "거래완료") completedWithLiveAds.push({ listing_id: l.id, title: l.title, channel: "홈페이지(공개중)", status: "live" });
    }
  }
  for (const p of posts) {
    const l = listingMap.get(p.listing_id);
    if (isTestRecord(p.listing_id, l?.title, l?.address)) continue;
    const chLabel = CHANNEL_LABEL[p.channel] || p.channel;
    if (p.status === "live") {
      liveCounts[chLabel] = (liveCounts[chLabel] || 0) + 1;
      if (p.ends_at && p.ends_at >= today && p.ends_at <= deadline) {
        expiringSoon.push({ listing_id: p.listing_id, title: l?.title || p.listing_id, channel: chLabel, ends_at: p.ends_at });
      }
    }
    if ((p.status === "live" || p.status === "take_down") && l?.status === "거래완료") {
      completedWithLiveAds.push({ listing_id: p.listing_id, title: l.title, channel: chLabel, status: p.status });
    }
    if (query && !norm((l?.title || "") + " " + (l?.address || "")).includes(query)) continue;
    if (channelFilter && p.channel !== channelFilter && chLabel !== channelFilter) continue;
    if (statusFilter && p.status !== statusFilter) continue;
    filteredPosts.push({ listing_id: p.listing_id, title: l?.title || p.listing_id, listing_status: l?.status || "", channel: chLabel, status: p.status, posted_at: p.posted_at, ends_at: p.ends_at, url: p.url });
  }
  collectedLinks.push({ label: "광고관리 화면 열기", url: REALTY_BASE + "ad-manager.html", kind: "page" });
  return {
    today, live_counts_by_channel: liveCounts,
    total_live_ads: Object.values(liveCounts).reduce((a, b) => a + b, 0),
    take_down_pending_count: takeDownCount,
    expiring_soon: expiringSoon.slice(0, 20),
    completed_with_live_ads: completedWithLiveAds.slice(0, 20),
    matched_posts: filteredPosts.slice(0, 30),
  };
}

async function toolSearchContracts(sb: SupabaseClient, args: Record<string, unknown>, collectedLinks: LinkItem[]) {
  const today = kstToday();
  const query = norm(args.query || "");
  const statusFilter = String(args.status || "").trim();
  const dateFrom = String(args.date_from || "").trim();
  const dateTo = String(args.date_to || "").trim();
  const upcomingDays = typeof args.upcoming_days === "number" ? args.upcoming_days : null;

  const { data, error } = await sb.from("contracts").select("*").is("deleted_at", null).order("created_at", { ascending: false }).limit(400);
  if (error) return { error: error.message };

  const endLimit = upcomingDays !== null ? addDays(today, upcomingDays) : null;
  const rows = (data || []).filter((r: any) => {
    if (isTestRecord(r.location, r.memo, r.listing_id)) return false;
    if (statusFilter && r.status !== statusFilter) return false;
    if (query) {
      const blob = norm([r.location, r.doc_type, r.deal_type, r.amount, r.lessor_name, r.lessee_name, r.memo].join(" "));
      if (!blob.includes(query)) return false;
    }
    if (endLimit) {
      const hitStart = r.start_date && r.start_date >= today && r.start_date <= endLimit;
      const hitMid = r.mid_payment_date && r.mid_payment_date >= today && r.mid_payment_date <= endLimit;
      const hitContract = r.contract_date && r.contract_date >= today && r.contract_date <= endLimit;
      if (!hitStart && !hitMid && !hitContract) return false;
    }
    if (dateFrom && r.start_date && r.start_date < dateFrom && (!r.contract_date || r.contract_date < dateFrom)) return false;
    if (dateTo && r.start_date && r.start_date > dateTo && (!r.contract_date || r.contract_date > dateTo)) return false;
    return true;
  });

  collectedLinks.push({ label: "계약관리 화면 열기", url: REALTY_BASE + "contracts.html", kind: "page" });
  return {
    today, count: rows.length,
    contracts: rows.slice(0, 30).map((r: any) => ({
      id: r.id, location: r.location, listing_id: r.listing_id, doc_type: r.doc_type, deal_type: r.deal_type,
      amount: r.amount, contract_date: r.contract_date,
      mid_payment_date: r.mid_payment_date || null, mid_payment_amount: r.mid_payment_amount || null,
      balance_or_start_date: r.start_date, end_date: r.end_date,
      lessor_name: r.lessor_name, lessee_name: r.lessee_name, status: r.status, memo: r.memo,
    })),
  };
}

async function toolSearchDiaryAndSchedule(sb: SupabaseClient, args: Record<string, unknown>) {
  const today = kstToday();
  const dateFrom = String(args.date_from || "").trim();
  const dateTo = String(args.date_to || "").trim();
  const scheduleOnly = Boolean(args.schedule_only);
  const query = norm(args.query || "");
  const statusFilter = String(args.status || "").trim();
  const includeBoardNotes = args.include_board_notes !== false;

  const { data: diaries } = await sb.from("work_diary")
    .select("id,date,schedule_date,scheduled_at,title,content,status,tags,writer,sticker,link_key,record_type,priority,customer_id,customer_name,customer_phone,listing_id")
    .order("date", { ascending: false }).limit(400);

  const filtered = (diaries || []).filter((d: any) => {
    if (isTestRecord(d.title, d.content, d.customer_name)) return false;
    const effDate = d.schedule_date || d.date || "";
    if (dateFrom && effDate < dateFrom) return false;
    if (dateTo && effDate > dateTo) return false;
    if (scheduleOnly && !(d.link_key === "__daily_schedule__" || d.sticker === "계약" || d.sticker === "잔금" || d.sticker === "약속" || d.schedule_date)) return false;
    if (statusFilter && d.status !== statusFilter) return false;
    if (query) {
      const blob = norm([d.title, d.content, d.customer_name, d.customer_phone, (d.tags || []).join(" "), d.sticker].join(" "));
      if (!blob.includes(query)) return false;
    }
    return true;
  });

  let boardNotes: unknown[] = [];
  if (includeBoardNotes) {
    const { data: bn } = await sb.from("work_board_notes").select("id,content,category,checked,writer,diary_id,updated_at").order("updated_at", { ascending: false }).limit(50);
    boardNotes = (bn || []).filter((n: any) => !isTestRecord(n.content) && (!query || norm(n.content).includes(query))).slice(0, 20);
  }
  return { today, diary_count: filtered.length, diaries: filtered.slice(0, 30), board_notes: boardNotes };
}

async function toolSearchCustomers(sb: SupabaseClient, args: Record<string, unknown>, collectedLinks: LinkItem[]) {
  const rawQuery = String(args.query || "").trim().replace(/(?:대표이사|대표|사장|회장|원장|실장|부장|과장|팀장|이사|선생|고객|손님)(?:님)?\s*$/u, "").replace(/님\s*$/u, "").trim();
  const query = norm(rawQuery);
  const rawCategory = String(args.property_category || "").trim();
  const category = norm(rawCategory);
  const statusFilter = String(args.status || "").trim();
  const matchListings = Boolean(args.find_matching_listings);

  let qBuilder = sb.from("customers").select("*").order("updated_at", { ascending: false });
  if (statusFilter) qBuilder = qBuilder.eq("status", statusFilter);
  if (rawCategory) qBuilder = qBuilder.ilike("property_category", `%${rawCategory}%`);
  if (rawQuery) {
    const safeQ = rawQuery.replace(/[,%*()]/g, " ").trim().split(/\s+/)[0] || "";
    if (safeQ) {
      qBuilder = qBuilder.or(
        `name.ilike.%${safeQ}%,phone.ilike.%${safeQ}%,customer_code.ilike.%${safeQ}%,desired_region.ilike.%${safeQ}%,property_category.ilike.%${safeQ}%,memo.ilike.%${safeQ}%`
      );
    }
  }
  qBuilder = qBuilder.limit(400);

  const [cRes, lRes] = await Promise.all([
    qBuilder,
    sb.from("customer_listing_links").select("id,customer_id,listing_id,listing_title_snapshot,status,memo,created_at").order("created_at", { ascending: false }).limit(500),
  ]);
  if (cRes.error) return { error: cRes.error.message };

  const linksByCustomer = new Map<string, any[]>();
  for (const lk of lRes.data || []) {
    if (!lk.customer_id || (!lk.listing_id && !String(lk.listing_title_snapshot || "").trim())) continue;
    const arr = linksByCustomer.get(lk.customer_id) || [];
    arr.push({ listing_id: lk.listing_id, title: lk.listing_title_snapshot, status: lk.status, memo: lk.memo, linked_at: String(lk.created_at || "").slice(0, 10) });
    linksByCustomer.set(lk.customer_id, arr);
  }

  const customers = (cRes.data || []).filter((c: any) => {
    if (isTestRecord(c.name, c.memo, c.customer_code)) return false;
    if (statusFilter && c.status !== statusFilter) return false;
    if (category && !norm(c.property_category || "").includes(category)) return false;
    if (query) {
      const blob = norm([c.name, c.phone, c.customer_code, c.property_category, c.desired_region, c.desired_price, c.desired_area, c.memo].join(" "));
      if (!blob.includes(query)) return false;
    }
    return true;
  });

  collectedLinks.push({ label: "고객관리 화면 열기", url: REALTY_BASE + "customers.html", kind: "page" });

  let matchedListings: unknown = null;
  if (matchListings && customers.length > 0) {
    matchedListings = await toolMatchCustomerAndListings(sb, { customer_id: customers[0].id, limit: 8 }, collectedLinks);
  }
  return {
    count: customers.length,
    customers: customers.slice(0, 25).map((c: any) => ({
      id: c.id, customer_code: c.customer_code, name: c.name, phone: c.phone,
      customer_role: c.customer_role, property_category: c.property_category,
      desired_region: c.desired_region, desired_price: c.desired_price, desired_area: c.desired_area,
      status: c.status, next_contact_at: c.next_contact_at, memo: c.memo,
      linked_listings: (linksByCustomer.get(c.id) || []).slice(0, 5),
    })),
    matched_listings_for_first_customer: matchedListings,
  };
}

async function toolGetActivityLogs(sb: SupabaseClient, args: Record<string, unknown>) {
  const today = kstToday();
  const dateFrom = String(args.date_from || today).trim();
  const dateTo = String(args.date_to || today).trim();
  const limit = Math.min(50, Math.max(1, Number(args.limit || 25)));
  const startIso = `${dateFrom}T00:00:00+09:00`;
  const endIso = `${dateTo}T23:59:59+09:00`;

  const { data, error } = await sb.from("ai_assistant_logs")
    .select("id,created_at,user_message,action_type,summary,target_table,target_id,reverted_at")
    .gte("created_at", startIso)
    .lte("created_at", endIso)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return { error: error.message };
  const cleanLogs=(data||[]).filter((l:any)=>!isTestRecord(l.user_message,l.summary));
  return {
    date_from: dateFrom, date_to: dateTo, count: cleanLogs.length,
    logs: cleanLogs.map((l: any) => ({
      id: l.id,
      time_kst: new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(l.created_at)),
      user_message: l.user_message,
      action_type: l.action_type,
      summary: l.summary,
      target_table: l.target_table,
      target_id: l.target_id,
      reverted: Boolean(l.reverted_at),
    })),
  };
}

async function toolGetSummaryReport(sb: SupabaseClient, collectedLinks: LinkItem[]) {
  const today = kstToday();
  const yesterday = addDays(today, -1);
  const weekAgo = addDays(today, -6);
  const [todayDiary, yesterdayUnfinished, upcomingContracts, ads, newListings] = await Promise.all([
    toolSearchDiaryAndSchedule(sb, { date_from: today, date_to: today, include_board_notes: true }),
    toolSearchDiaryAndSchedule(sb, { date_from: yesterday, date_to: yesterday, include_board_notes: false }),
    toolSearchContracts(sb, { upcoming_days: 7, status: "ing" }, collectedLinks),
    toolGetAdStatus(sb, { expiring_within_days: 3 }, collectedLinks),
    toolSearchListings(sb, { created_from: weekAgo, created_to: today, limit: 15 }, collectedLinks),
  ]);
  const unfinished = (yesterdayUnfinished.diaries || []).filter((d: any) => d.status !== "done");
  return {
    today, weekday: kstWeekday(today),
    today_schedule_and_diary: todayDiary.diaries,
    yesterday_unfinished_memos: unfinished,
    upcoming_7d_contracts: upcomingContracts.contracts,
    ads_summary: {
      live_counts_by_channel: ads.live_counts_by_channel,
      total_live_ads: ads.total_live_ads,
      expiring_within_3d: ads.expiring_soon,
      completed_with_live_ads: ads.completed_with_live_ads,
    },
    new_listings_last_7d: { count: newListings.total_matched, items: newListings.items.slice(0, 10) },
  };
}

// ===== 7단계: 아침 브리핑 (5개 항목 종합, [테스트] 전역 제외) =====
async function toolGetMorningBriefing(sb: SupabaseClient, collectedLinks: LinkItem[]) {
  const today = kstToday();
  const weekday = kstWeekday(today);
  const yesterday = addDays(today, -1);
  const weekEnd = addDays(today, 7);

  let rules = { balance_days: [3, 1, 0], mid_payment_days: [3, 1, 0], ad_end_days: [3], warn_completed_live_ads: true, briefing_auto: true };
  try {
    const { data: cfg } = await sb.from("ai_assistant_settings").select("alert_rules").eq("key", "default").maybeSingle();
    if (cfg?.alert_rules && typeof cfg.alert_rules === "object") rules = { ...rules, ...(cfg.alert_rules as Record<string, any>) };
  } catch { /* fallback */ }

  const maxAdEndDays = Math.max(3, ...(Array.isArray(rules.ad_end_days) ? rules.ad_end_days : [3]));

  const [todayDiary, yestDiary, contractsRes, ads, customersRes, recentListingsRes, existingLinksRes] = await Promise.all([
    toolSearchDiaryAndSchedule(sb, { date_from: today, date_to: today, include_board_notes: false }),
    toolSearchDiaryAndSchedule(sb, { date_from: yesterday, date_to: yesterday, include_board_notes: false }),
    toolSearchContracts(sb, { upcoming_days: 7, status: "ing" }, collectedLinks),
    toolGetAdStatus(sb, { expiring_within_days: maxAdEndDays }, collectedLinks),
    sb.from("customers").select("id,name,property_category,desired_region,desired_price,desired_area,status,customer_role,memo").not("status", "in", "(완료,보류)").order("updated_at", { ascending: false }).limit(80),
    sb.from("listings").select("id,title,address,category1,category2,deal_type,sale_price,deposit,monthly_rent,status,created_at,data").neq("status", "거래완료").neq("status", "보류").order("created_at", { ascending: false }).limit(120),
    sb.from("customer_listing_links").select("customer_id,listing_id").limit(500),
  ]);

  // 1) 오늘 일정·손님 약속
  const todaySchedules = (todayDiary.diaries || []).map((d: any) => ({
    id: d.id, title: d.title || d.content?.slice(0, 30) || "일정", sticker: d.sticker || "", customer_name: d.customer_name || "", status: d.status,
  }));

  // 2) 오늘/이번 주 계약·중도금·잔금
  const contractEvents: { kind: string; date: string; dday: number; location: string; amount: string }[] = [];
  for (const c of contractsRes.contracts || []) {
    if (c.contract_date && c.contract_date >= today && c.contract_date <= weekEnd) {
      contractEvents.push({ kind: "계약", date: c.contract_date, dday: daysDiff(today, c.contract_date), location: c.location, amount: c.amount || "" });
    }
    if (c.mid_payment_date && c.mid_payment_date >= today && c.mid_payment_date <= weekEnd) {
      contractEvents.push({ kind: "중도금", date: c.mid_payment_date, dday: daysDiff(today, c.mid_payment_date), location: c.location, amount: c.mid_payment_amount || c.amount || "" });
    }
    if (c.balance_or_start_date && c.balance_or_start_date >= today && c.balance_or_start_date <= weekEnd) {
      contractEvents.push({ kind: c.deal_type === "매매" ? "잔금" : "입주/잔금", date: c.balance_or_start_date, dday: daysDiff(today, c.balance_or_start_date), location: c.location, amount: c.amount || "" });
    }
  }
  contractEvents.sort((a, b) => a.dday - b.dday);

  // 3) 곧 끝나는 광고 + 거래완료인데 살아있는 광고
  const expiringAds = (ads.expiring_soon || []) as any[];
  const completedLiveAds = (ads.completed_with_live_ads || []) as any[];

  // 4) 어제 미처리 메모
  const yesterdayUnfinished = (yestDiary.diaries || []).filter((d: any) => d.status !== "done").map((d: any) => ({
    id: d.id, title: d.title || d.content?.slice(0, 34) || "메모", customer_name: d.customer_name || "",
  }));

  // 5) 새 손님-매물 연결 후보 (이미 연결된 쌍 및 [테스트] 제외)
  const linkedSet = new Set((existingLinksRes.data || []).map((x: any) => `${x.customer_id}:${x.listing_id}`));
  const activeCustomers = (customersRes.data || []).filter((c: any) => !isTestRecord(c.name, c.memo));
  const activeListings = (recentListingsRes.data || []).filter((l: any) => !isTestRecord(l.id, l.title, l.address));
  const matchCandidates: { customer_id: string; customer_name: string; customer_need: string; listing_id: string; listing_title: string; detail_url: string; reason: string }[] = [];

  for (const c of activeCustomers) {
    if (matchCandidates.length >= 5) break;
    const cCat = norm(c.property_category);
    const cReg = norm(c.desired_region);
    const cBudget = parseMoneyToMan(c.desired_price, "won");
    for (const l of activeListings) {
      if (linkedSet.has(`${c.id}:${l.id}`)) continue;
      const d = (l.data && typeof l.data === "object" ? l.data : {}) as Record<string, unknown>;
      const lCat = norm([l.category1, l.category2, d.category1, d.category2].join(" "));
      const lLoc = norm([l.address, l.title, d.complexName].join(" "));
      const lPrice = parseMoneyToMan(d.salePrice ?? l.sale_price ?? d.presalePrice, "won");
      const reasons: string[] = [];
      if (cCat && lCat.includes(cCat.slice(0, 2))) reasons.push("종류 일치");
      if (cReg && cReg.length >= 2 && lLoc.includes(cReg.slice(0, 2))) reasons.push("지역 일치");
      if (cBudget && lPrice && lPrice <= cBudget * 1.15) reasons.push("예산 범위");
      if (reasons.length >= 2 || (reasons.length === 1 && !cReg && cCat)) {
        matchCandidates.push({
          customer_id: c.id,
          customer_name: c.name,
          customer_need: [c.property_category, c.desired_region, c.desired_price].filter(Boolean).join(" · "),
          listing_id: l.id,
          listing_title: l.title || l.id,
          detail_url: REALTY_BASE + "detail.html?id=" + encodeURIComponent(l.id),
          reason: reasons.join(" + "),
        });
        break;
      }
    }
  }

  // 알림 배지 건수 (긴급: 오늘/내일 잔금·중도금 + 종료임박 광고 + 거래완료 광고 경고)
  const urgentContracts = contractEvents.filter((e) => e.dday <= 1).length;
  const alertCount = urgentContracts + expiringAds.length + completedLiveAds.length;

  // 대표님용 브리핑 텍스트 구성
  const lines: string[] = [];
  lines.push(`☀️ **${today} (${weekday}) 하이탑 아침 브리핑**`);
  lines.push("");

  lines.push(`**1. 오늘 일정 · 손님 약속 (${todaySchedules.length}건)**`);
  if (todaySchedules.length) {
    todaySchedules.slice(0, 8).forEach((s: any) => lines.push(`- ${s.sticker ? `[${s.sticker}] ` : ""}${s.title}${s.customer_name ? ` (${s.customer_name})` : ""}`));
  } else {
    lines.push("- 오늘 등록된 일정·약속이 없습니다.");
  }

  lines.push("");
  lines.push(`**2. 오늘·이번 주 계약 · 중도금 · 잔금 (${contractEvents.length}건)**`);
  if (contractEvents.length) {
    contractEvents.slice(0, 8).forEach((e) => {
      const dLabel = e.dday === 0 ? "오늘(D-Day)" : `D-${e.dday}`;
      lines.push(`- [${dLabel} · ${e.kind}] ${e.location} (${e.date}${e.amount ? " · " + e.amount : ""})`);
    });
  } else {
    lines.push("- 이번 주 예정된 계약·중도금·잔금 일정이 없습니다.");
  }

  lines.push("");
  lines.push(`**3. 광고 점검 (게시중 총 ${ads.total_live_ads}건)**`);
  if (completedLiveAds.length) {
    lines.push(`- 🚨 **거래완료인데 광고 살아있는 매물 ${completedLiveAds.length}건**: ${completedLiveAds.slice(0, 5).map((x) => `${x.title}(${x.channel})`).join(", ")}`);
  }
  if (expiringAds.length) {
    lines.push(`- ⏰ **${maxAdEndDays}일 내 종료 임박 광고 ${expiringAds.length}건**: ${expiringAds.slice(0, 5).map((x) => `${x.title}(${x.channel}, ~${x.ends_at})`).join(", ")}`);
  }
  if (!completedLiveAds.length && !expiringAds.length) {
    lines.push("- 종료 임박하거나 거래완료 후 남아있는 광고가 없습니다.");
  }

  lines.push("");
  lines.push(`**4. 어제(${yesterday}) 미처리 메모 (${yesterdayUnfinished.length}건)**`);
  if (yesterdayUnfinished.length) {
    yesterdayUnfinished.slice(0, 6).forEach((m: any) => lines.push(`- ${m.title}${m.customer_name ? ` (${m.customer_name})` : ""}`));
  } else {
    lines.push("- 어제 남은 미처리 메모가 없습니다.");
  }

  lines.push("");
  lines.push(`**5. 새 손님-매물 연결 후보 (${matchCandidates.length}건)**`);
  if (matchCandidates.length) {
    matchCandidates.forEach((m) => lines.push(`- **${m.customer_name}** (${m.customer_need}) ↔ ${m.listing_title} [${m.reason}]`));
  } else {
    lines.push("- 새로 매칭된 손님-매물 후보가 아직 없습니다.");
  }

  let contentSchedules:any={available:false,tasks:[],reason:"콘텐츠 일정 연결 확인 불가"};
  try { const r=await externalRead("scheduler","list",{from:today,to:today}); contentSchedules={available:true,tasks:bridgeRows(r,"scheduler").filter((t:any)=>t.date===today&&t.category==="content")}; } catch { /* unavailable is explicit below */ }
  lines.push("","**6. 오늘 콘텐츠 일정**");
  if(!contentSchedules.available) lines.push("- 조회 불가: 콘텐츠 스케줄러 연결을 확인해 주세요.");
  else if(!contentSchedules.tasks.length) lines.push("- 오늘 콘텐츠 일정이 없습니다.");
  else contentSchedules.tasks.forEach((t:any)=>lines.push("- "+(t.time?t.time+" ":"")+t.title+" ("+(t.channel||"other")+")"));
  return {
    today, weekday, content_schedules:contentSchedules, briefing_auto: rules.briefing_auto !== false, alert_count: alertCount,
    briefing_text: lines.join("\n"),
    sections: { todaySchedules, contractEvents, expiringAds, completedLiveAds, yesterdayUnfinished, matchCandidates },
  };
}

// ===== 8단계: 미리 알림 규칙 · 미리 알림 화면 · 텔레그램 예약 발송 =====
type AlertRules = {
  balance_days: number[]; mid_payment_days: number[]; ad_end_days: number[];
  warn_completed_live_ads: boolean; telegram_enabled: boolean; briefing_auto: boolean;
};
const DEFAULT_RULES: AlertRules = {
  balance_days: [3, 1, 0], mid_payment_days: [3, 1, 0], ad_end_days: [3],
  warn_completed_live_ads: true, telegram_enabled: false, briefing_auto: true,
};

function cleanDays(v: unknown, fallback: number[]): number[] {
  if (!Array.isArray(v)) return fallback;
  const out = [...new Set(v.map((x) => Math.trunc(Number(x))).filter((n) => Number.isFinite(n) && n >= 0 && n <= 14))].sort((a, b) => b - a);
  return out;
}

function sanitizeRules(input: Record<string, unknown>, base: AlertRules): AlertRules {
  return {
    balance_days: cleanDays(input.balance_days, base.balance_days),
    mid_payment_days: cleanDays(input.mid_payment_days, base.mid_payment_days),
    ad_end_days: cleanDays(input.ad_end_days, base.ad_end_days),
    warn_completed_live_ads: typeof input.warn_completed_live_ads === "boolean" ? input.warn_completed_live_ads : base.warn_completed_live_ads,
    telegram_enabled: typeof input.telegram_enabled === "boolean" ? input.telegram_enabled : base.telegram_enabled,
    briefing_auto: typeof input.briefing_auto === "boolean" ? input.briefing_auto : base.briefing_auto,
  };
}

async function loadRules(sb: SupabaseClient): Promise<AlertRules> {
  try {
    const { data } = await sb.from("ai_assistant_settings").select("alert_rules").eq("key", "default").maybeSingle();
    if (data?.alert_rules && typeof data.alert_rules === "object") return sanitizeRules(data.alert_rules as Record<string, unknown>, DEFAULT_RULES);
  } catch { /* fallback */ }
  return DEFAULT_RULES;
}

function stripMd(s: string): string {
  return s.replace(/\*\*/g, "");
}

// 규칙(3일/1일/당일 전)에 맞는 미리 알림 항목만 추린다. [테스트]는 브리핑 단계에서 이미 제외됨.
function collectReminders(b: any, rules: AlertRules) {
  const today: string = b.today;
  const all: string[] = [];
  const dueToday: string[] = [];
  const label = (d: number) => (d === 0 ? "오늘(D-Day)" : `D-${d}`);
  for (const e of b.sections.contractEvents as any[]) {
    const isMid = e.kind === "중도금";
    const isBalance = e.kind === "잔금" || e.kind === "입주/잔금";
    if (!isMid && !isBalance) continue;
    const days = isMid ? rules.mid_payment_days : rules.balance_days;
    if (!days.includes(e.dday)) continue;
    const line = `[${label(e.dday)} · ${e.kind}] ${e.location} (${e.date}${e.amount ? " · " + e.amount : ""})`;
    all.push(line);
    if (e.dday === 0) dueToday.push(line);
  }
  for (const x of b.sections.expiringAds as any[]) {
    const d = x.ends_at ? daysDiff(today, String(x.ends_at).slice(0, 10)) : null;
    if (d === null || !rules.ad_end_days.includes(d)) continue;
    all.push(`[${label(d)} · 광고 종료] ${x.title} (${x.channel})`);
  }
  if (rules.warn_completed_live_ads) {
    for (const x of b.sections.completedLiveAds as any[]) {
      all.push(`[경고 · 거래완료 광고 게시중] ${x.title} (${x.channel})`);
    }
  }
  return { all, dueToday };
}

async function sendTelegram(sc: SupabaseClient, text: string): Promise<{ ok: boolean; reason?: string }> {
  const { data, error } = await sc.rpc("get_hitop_briefing_telegram_target");
  const t = Array.isArray(data) ? data[0] : data;
  if (error || !t?.token || !t?.chat_id) return { ok: false, reason: "telegram_target_missing" };
  try {
    const r = await fetch("https://api.telegram.org/bot" + t.token + "/sendMessage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: t.chat_id, text: text.slice(0, 3900), disable_web_page_preview: true }),
      signal: AbortSignal.timeout(15000),
    });
    return r.ok ? { ok: true } : { ok: false, reason: "telegram_http_" + r.status };
  } catch {
    return { ok: false, reason: "telegram_network_error" };
  }
}

// pg_cron → pg_net 호출 전용. 관리자 JWT 대신 Vault 비밀값(x-cron-secret)으로 인증한다.
async function handleCron(req: Request, kind: string): Promise<Response> {
  const secret = req.headers.get("x-cron-secret") || "";
  const svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!secret || !SUPABASE_URL || !svc) return jsonResponse({ error: "unauthorized" }, 401);
  const sc = createClient(SUPABASE_URL, svc, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: okSecret } = await sc.rpc("verify_hitop_cron_secret", { p_secret: secret });
  if (okSecret !== true) return jsonResponse({ error: "unauthorized" }, 401);

  const rules = await loadRules(sc);
  if (!rules.telegram_enabled) return jsonResponse({ ok: true, sent: false, reason: "telegram_disabled" });

  const b = await toolGetMorningBriefing(sc, []);
  const rem = collectReminders(b, rules);
  if (kind === "due_today") {
    if (!rem.dueToday.length) return jsonResponse({ ok: true, sent: false, reason: "nothing_due_today" });
    const text = `[하이탑 AI 브리핑] 🔔 오늘 잔금·중도금 당일 알림\n${b.today} (${b.weekday})\n\n` + rem.dueToday.join("\n");
    const r = await sendTelegram(sc, text);
    return jsonResponse({ ok: r.ok, sent: r.ok, reason: r.reason, count: rem.dueToday.length }, r.ok ? 200 : 502);
  }
  if (kind === "morning") {
    let text = `[하이탑 AI 브리핑]\n` + stripMd(b.briefing_text);
    if (rem.all.length) text += "\n\n⏰ 미리 알림\n" + rem.all.join("\n");
    const r = await sendTelegram(sc, text);
    // Preserve the full existing briefing/reminders; weekly report is a separate message.
    let weekly: { ok: boolean; reason?: string } | undefined;
    if (r.ok && kstWeekday(kstToday()) === "월") {
      try { const report=await toolWeeklyReport(sc); weekly=await sendTelegram(sc,"[하이탑 주간 보고]\n"+report.report_text); }
      catch { weekly={ok:false,reason:"weekly_report_unavailable"}; }
    }
    const ok=r.ok && (!weekly || weekly.ok);
    return jsonResponse({ ok, sent: r.ok, reason: r.reason || weekly?.reason, reminders: rem.all.length, ...(weekly ? {weekly_sent:weekly.ok}: {}) }, ok ? 200 : 502);
  }
  return jsonResponse({ error: "unknown kind" }, 400);
}

// Customer/diary safety: read-only resolution at preparation, canonical contacts at execution.
const DIARY_CONTACT_KEYS = ["customer_id", "customer_name", "customer_phone"] as const;
const CUSTOMER_SAFE_TYPES = new Set(["diary_create", "schedule_create", "customer_create", "diary_customer_link"]);
function customerBaseName(value: unknown): string {
  return String(value || "").trim().replace(/(?:대표이사|대표|사장|회장|원장|실장|부장|과장|팀장|이사|선생|고객|손님)(?:님)?\s*$/u, "").replace(/님\s*$/u, "").replace(/\s+/g, "");
}
function diaryContacts(row: any): Record<string, unknown> {
  return Object.fromEntries(DIARY_CONTACT_KEYS.map(k => [k, row?.[k] ?? null]));
}
async function customerDirectory(sb: SupabaseClient): Promise<any[]> {
  const rows: any[] = [];
  for (let start = 0; ; start += 1000) {
    const { data, error } = await sb.from("customers").select("id,name,phone,phone_normalized,memo,customer_code").order("id").range(start, start + 999);
    if (error || !data) throw new Error("고객 조회에 실패했습니다. 조회 후 다시 준비해 주세요.");
    rows.push(...data.filter((c: any) => !isTestRecord(c.name, c.memo, c.customer_code)));
    if (data.length < 1000) return rows;
  }
}
function duplicateCustomers(rows: any[], name: unknown, phone: unknown): any[] {
  const n = customerBaseName(name), ph = normPhone(phone);
  return rows.filter(c => (n && customerBaseName(c.name) === n) || (ph && (normPhone(c.phone_normalized) === ph || normPhone(c.phone) === ph)));
}
function customerChoices(rows: any[]): string {
  return rows.map(c => String(c.name) + " (ID: " + c.id + ", 연락처: " + (c.phone || "미등록") + ")").join(" / ");
}
function mentionedCustomers(p: Record<string, unknown>, rows: any[]): string[] {
  const text = [p.title, p.content].filter(Boolean).join(" ");
  const names = [p.customer_name, p.customer_query, ...(Array.isArray(p.mentioned_customer_names) ? p.mentioned_customer_names : [])].filter(Boolean).map(customerBaseName);
  for (const m of text.matchAll(/([가-힣]{2,4})\s*(?:대표이사|대표|사장|회장|원장|실장|부장|과장|팀장|이사|선생|고객|손님)(?:님)?(?=\s|[.,!?·]|$)/gu)) names.push(customerBaseName(m[1]));
  for (const c of rows) {
    const base = customerBaseName(c.name);
    // Boundaries prevent a short customer's name from matching an unrelated word.
    if (base && text.split(/[^가-힣A-Za-z0-9]+/u).some(t => customerBaseName(t) === base)) names.push(base);
  }
  return [...new Set(names.filter(Boolean))];
}
async function resolveDiaryCustomer(sb: SupabaseClient, p: Record<string, unknown>, rows?: any[]): Promise<any | null> {
  const directory = rows || await customerDirectory(sb);
  const names = mentionedCustomers(p, directory);
  if (p.customer_connection === "none") {
    if (p.customer_id || p.customer_name || p.customer_phone) throw new Error("고객 연결 안 함과 고객 정보는 동시에 지정할 수 없습니다.");
    return null;
  }
  if (p.customer_id) {
    const c = directory.find(c => String(c.id) === String(p.customer_id));
    if (!c) throw new Error("연결할 기존 고객을 검색에서 다시 선택해 주세요.");
    if (p.customer_name && customerBaseName(p.customer_name) !== customerBaseName(c.name)) throw new Error("고객 ID와 이름이 다릅니다. 검색 결과에서 다시 선택해 주세요.");
    return c;
  }
  const phone = normPhone(p.customer_phone);
  const candidates = directory.filter(c => names.includes(customerBaseName(c.name)) || (phone && normPhone(c.phone_normalized || c.phone) === phone));
  if (candidates.length > 1 || names.length > 1) throw new Error("고객을 임의로 고르지 않습니다. 연결할 고객 한 명의 ID를 선택하거나 고객 연결 안 함을 선택해 주세요. 후보: " + customerChoices(candidates));
  if (candidates.length === 1) return candidates[0];
  if (names.length || phone) throw new Error("고객명/전화번호로 먼저 조회했지만 기존 고객을 찾지 못했습니다. 이름을 확인하거나 신규 고객 등록/고객 연결 안 함을 선택해 주세요. 연락처를 만들지 않습니다.");
  return null; // Generic memos do not require a customer.
}
async function readLinkDiary(sb: SupabaseClient, id: unknown): Promise<any> {
  if (!id) throw new Error("search_diary_and_schedule로 기존 일지 ID를 찾아 주세요.");
  const { data, error } = await sb.from("work_diary").select("*").eq("id", String(id)).maybeSingle();
  if (error || !data || isTestRecord(data.title, data.content, data.customer_name)) throw new Error("연결할 업무일지를 찾지 못했습니다.");
  return data;
}
async function signCustomerOperation(op: PendingOp, userId: string): Promise<string> {
  const { customer_signature: _signature, ...payload } = op.payload;
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || GEMINI_API_KEY;
  if (!secret) throw new Error("확인 카드 서명 설정이 필요합니다.");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(stableJSON({ userId, type: op.action_type, payload })));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
}
// A signed symbolic reference names a PRIOR create operation, never a guessed/future ID.
function plannedCustomerSnapshot(op: PendingOp, opIndex: number): any {
  return { op_index: opIndex, name: String(op.payload.name || "미상 손님"), phone: op.payload.phone ? String(op.payload.phone) : null, signature: op.payload.customer_signature };
}
function resolvePlannedDiaryCustomer(p: Record<string, unknown>, planned: any[], rows: any[]): any | null {
  const hasRef = p.customer_create_op_index !== undefined;
  if (p.customer_connection === "none" || p.customer_id) {
    if (hasRef) throw new Error("기존 고객/연결 안 함과 신규 고객 작업 참조를 함께 지정할 수 없습니다.");
    return null;
  }
  if (!planned.length && !hasRef) return null;
  const names = mentionedCustomers(p, [...rows, ...planned]);
  const phone = normPhone(p.customer_phone);
  let candidates: any[];
  if (hasRef) {
    if (!Number.isInteger(p.customer_create_op_index)) throw new Error("신규 고객 참조는 앞선 customer_create 작업의 번호여야 합니다.");
    candidates = planned.filter(c => c.op_index === p.customer_create_op_index);
  } else {
    candidates = names.length || phone ? planned.filter(c => names.includes(customerBaseName(c.name)) || (phone && normPhone(c.phone) === phone)) : planned;
  }
  if (candidates.length !== 1) throw new Error("앞서 등록할 신규 고객이 여러 명이거나 이름이 일치하지 않습니다. 연결할 customer_create 작업 번호(customer_create_op_index)를 명시해 주세요. 기존 고객은 검색한 customer_id로 별도 선택해 주세요.");
  const c = candidates[0];
  if (names.some(n => n !== customerBaseName(c.name)) || (phone && phone !== normPhone(c.phone))) throw new Error("일지의 고객명/전화번호가 앞선 신규 고객과 다릅니다. 임의로 연결하지 않습니다.");
  return c;
}
function runtimeDiaryContacts(p: Record<string, unknown>, created: Map<number, any>): Record<string, unknown> {
  if (p.customer_create_op_index === undefined) return diaryContacts(p);
  const c = created.get(Number(p.customer_create_op_index));
  if (!c || !c.id || c.name !== p.customer_name || (c.phone ?? null) !== p.customer_phone) throw new Error("앞선 신규 고객의 실제 저장 결과가 확인 카드와 다릅니다. 일지/일정은 저장하지 않았습니다.");
  return { customer_id: c.id, customer_name: c.name, customer_phone: c.phone ?? null };
}
async function prepareCustomerOperations(sb: SupabaseClient, action: PendingAction, userId: string): Promise<void> {
  for (let i = 0; i < action.operations.length; i++) {
    const op = action.operations[i];
    if (op.action_type !== "customer_link_create") continue;
    const p = op.payload || {};
    const prior = action.operations.slice(0, i);
    if (!p.customer_id && !prior.some(o => o.action_type === "customer_create")) throw new Error("고객-매물 연결에는 검색한 기존 고객 ID가 필요합니다. 일지 연결은 diary_customer_link를 사용합니다.");
    if (p.customer_id) {
      const rows = await customerDirectory(sb);
      if (!rows.some(c => String(c.id) === String(p.customer_id))) throw new Error("연결할 기존 고객을 찾지 못했습니다.");
    }
    if (!p.listing_id && !String(p.listing_title || "").trim() && !prior.some(o => o.action_type === "listing_create")) throw new Error("매물 없는 고객-매물 연결은 만들지 않습니다. 기존 일지 연결은 diary_customer_link를 사용합니다.");
    if (p.listing_id) {
      const {data:listing,error} = await sb.from("listings").select("id,title").eq("id", String(p.listing_id)).maybeSingle();
      if (error || !listing || isTestRecord(listing.title)) throw new Error("연결할 기존 매물을 찾지 못했습니다.");
    }
  }
  if (!action.operations.some(op => CUSTOMER_SAFE_TYPES.has(op.action_type))) return;
  const rows = await customerDirectory(sb);
  const planned: any[] = [];
  for (const [opIndex, op] of action.operations.entries()) {
    if (!CUSTOMER_SAFE_TYPES.has(op.action_type)) continue;
    const p = { ...op.payload };
    delete p.customer_signature;
    if (op.action_type === "customer_create") {
      const duplicates = duplicateCustomers([...rows, ...planned], p.name, p.phone);
      if (duplicates.length) throw new Error("이미 등록된 고객 후보입니다. 중복 등록하지 말고 기존 고객을 선택해 연결해 주세요: " + customerChoices(duplicates));
      if (!customerBaseName(p.name) && !normPhone(p.phone)) throw new Error("중복 확인을 위해 고객명 또는 전화번호가 필요합니다.");
      action.preview_lines.push("신규 고객 중복 확인 완료: " + String(p.name || "이름 미등록") + " · 역할: " + String(p.customer_role || "기타(미지정)"));
    } else {
      const plannedCustomer = op.action_type === "diary_customer_link" ? null : resolvePlannedDiaryCustomer(p, planned, rows);
      if (plannedCustomer) {
        p.customer_create_op_index = plannedCustomer.op_index;
        p.customer_create_signature = plannedCustomer.signature;
        Object.assign(p, { customer_id: null, customer_name: plannedCustomer.name, customer_phone: plannedCustomer.phone });
        op.payload = p;
        action.preview_lines.push("앞선 신규 고객 등록 후 이 고객으로 연결하여 저장할까요? " + plannedCustomer.name + " · 연락처: " + (plannedCustomer.phone || "미등록") + " · 신규 고객 작업 " + (plannedCustomer.op_index + 1));
      } else {
      const c = await resolveDiaryCustomer(sb, p, rows);
      if (op.action_type === "diary_customer_link") {
        if (!c) throw new Error("기존 일지 연결에는 검색으로 확인한 고객 ID/이름이 필요합니다.");
        const diary = await readLinkDiary(sb, p.diary_id);
        if (stableJSON(diaryContacts(diary)) === stableJSON(diaryContacts({customer_id:c.id,customer_name:c.name,customer_phone:c.phone}))) throw new Error("이 일지는 이미 해당 기존 고객에게 연결되어 있습니다. 중복 저장하지 않습니다. 일지: " + String(diary.title || diary.id));
        // Discard arbitrary fields: this action can never edit diary content or extra contacts.
        op.payload = { diary_id: diary.id, ...diaryContacts(c ? { customer_id: c.id, customer_name: c.name, customer_phone: c.phone } : null), expected_contacts: diaryContacts(diary) };
        action.preview_lines.push("기존 일지: " + String(diary.title || diary.content || diary.id), "이 고객으로 연결할까요? " + customerChoices([c]), "기존 연결: " + JSON.stringify(diaryContacts(diary)), "일지 본문·추가 연락처·고객 원본은 변경하지 않습니다.");
      } else {
        Object.assign(p, c ? { customer_id: c.id, customer_name: c.name, customer_phone: c.phone ?? null } : { customer_id: null, customer_name: null, customer_phone: null });
        action.preview_lines.push(c ? "이 고객으로 연결하여 저장할까요? " + customerChoices([c]) : p.customer_connection === "none" ? "고객 연결 안 함(명시 선택)으로 저장할까요?" : "고객 연결: 없음(인물 없는 일반 메모)");
        op.payload = p;
      }
    }
    }
    if (op.action_type === "customer_create") op.payload = p;
    op.payload.customer_expires_at = Date.now() + 15 * 60 * 1000;
    op.payload.customer_signature = await signCustomerOperation(op, userId);
    if (op.action_type === "customer_create") planned.push(plannedCustomerSnapshot(op, opIndex));
  }
}
async function validateCustomerOperations(sb: SupabaseClient, action: PendingAction, userId: string): Promise<void> {
  if (!action.operations.some(op => CUSTOMER_SAFE_TYPES.has(op.action_type))) return;
  const rows = await customerDirectory(sb), planned: any[] = [];
  for (const [opIndex, op] of action.operations.entries()) {
    if (!CUSTOMER_SAFE_TYPES.has(op.action_type)) continue;
    const p = op.payload;
    if (!p.customer_signature || Number(p.customer_expires_at) < Date.now() || !Number.isFinite(Number(p.customer_expires_at)) || p.customer_signature !== await signCustomerOperation(op, userId)) throw new Error("고객 확인 카드가 변경/만료되었습니다. 조회 후 새 카드를 요청해 주세요.");
    if (op.action_type === "customer_create") {
      const duplicates = duplicateCustomers([...rows, ...planned], p.name, p.phone);
      if (duplicates.length) throw new Error("중복 고객이 확인되어 등록하지 않았습니다. 기존 고객을 선택해 주세요: " + customerChoices(duplicates));
      planned.push(plannedCustomerSnapshot(op, opIndex));
    } else {
      const plannedCustomer = op.action_type === "diary_customer_link" ? null : resolvePlannedDiaryCustomer(p, planned, rows);
      if (plannedCustomer) {
        if (p.customer_create_op_index !== plannedCustomer.op_index || p.customer_create_signature !== plannedCustomer.signature || p.customer_id !== null || p.customer_name !== plannedCustomer.name || p.customer_phone !== plannedCustomer.phone) throw new Error("신규 고객 연결 참조가 변경되었습니다. 새 확인 카드를 요청해 주세요.");
        continue;
      }
      const c = await resolveDiaryCustomer(sb, p, rows);
      if (c && stableJSON(diaryContacts(p)) !== stableJSON({ customer_id: c.id, customer_name: c.name, customer_phone: c.phone ?? null })) throw new Error("고객 연락처가 변경되었습니다. 새 연결 확인 카드를 요청해 주세요.");
      if (op.action_type === "diary_customer_link") {
        const diary = await readLinkDiary(sb, p.diary_id);
        if (!c || stableJSON(diaryContacts(diary)) !== stableJSON(p.expected_contacts)) throw new Error("일지의 고객 연결이 변경되었습니다. 새 카드를 요청해 주세요.");
      }
    }
  }
}
async function guardedDiaryContactUpdate(sb: SupabaseClient, id: string, expected: Record<string, unknown>, next: Record<string, unknown>): Promise<any> {
  let q = sb.from("work_diary").update(diaryContacts(next)).eq("id", id);
  for (const key of DIARY_CONTACT_KEYS) q = expected[key] === null ? q.is(key, null) : q.eq(key, expected[key]);
  const { data, error } = await q.select("*").maybeSingle();
  if (error || !data) throw new Error("고객 연결이 다른 곳에서 변경되어 저장하지 않았습니다. 다시 조회해 주세요.");
  return data;
}
async function diaryLinkUndoState(sb: SupabaseClient, log: any): Promise<any> {
  if (log.target_table !== "work_diary" || !log.target_id || !log.before_data || !log.after_data || DIARY_CONTACT_KEYS.some(k => !(k in log.before_data) || !(k in log.after_data))) throw new Error("고객 연결 로그가 올바르지 않습니다.");
  const diary = await readLinkDiary(sb, log.target_id);
  if (stableJSON(diaryContacts(diary)) !== stableJSON(diaryContacts(log.after_data))) throw new Error("이후 고객 연결이 변경되어 되돌릴 수 없습니다. 일지 본문은 유지됩니다.");
  return diary;
}

// ===== 쓰기 작업 제안(propose_action) 보강 =====
async function enrichProposedAction(sb: SupabaseClient, args: Record<string, unknown>): Promise<PendingAction> {
  const rawOps = Array.isArray(args.operations) ? (args.operations as PendingOp[]) : [];
  const previewLines = Array.isArray(args.preview_lines) ? args.preview_lines.map(String) : [];
  let requiresDouble = Boolean(args.requires_double_confirm) || rawOps.some((op) => DOUBLE_CONFIRM_TYPES.has(op.action_type));
  let warningNote = String(args.warning_note || "").trim();

  // 거래완료(listing_complete) 시: 현재 걸려 있는 광고 + 홈페이지 노출 여부 자동 조회해 확인 카드에 표시
  for (const op of rawOps) {
    if (op.action_type === "listing_complete" && op.payload?.listing_id) {
      requiresDouble = true;
      const lid = String(op.payload.listing_id);
      const [lRes, aRes] = await Promise.all([
        sb.from("listings").select("id,title,status,is_public").eq("id", lid).maybeSingle(),
        sb.from("ad_posts").select("channel,status").eq("listing_id", lid).in("status", ["live", "take_down"]),
      ]);
      const l = lRes.data;
      const liveAds = (aRes.data || []).map((a: any) => CHANNEL_LABEL[a.channel] || a.channel);
      if (l?.is_public) liveAds.unshift("홈페이지(공개중)");
      if (liveAds.length) {
        previewLines.push(`📢 현재 살아있는 광고: ${liveAds.join(", ")}`);
        previewLines.push(`🌐 홈페이지 노출(is_public): ${op.payload.unpublish_homepage === false ? "유지" : "함께 해제(비공개)"}`);
        warningNote = (warningNote ? warningNote + "\n" : "") +
          "거래완료 저장 시 기존 DB 트리거(ad_listing_changed)가 채널 광고를 자동으로 '내려야 함'으로 바꾸고 업무일지에 광고 내리기를 기록합니다(중복 실행 없음).";
      } else {
        previewLines.push("📢 현재 게시 중인 광고 없음");
      }
    }
  }

  return {
    id: crypto.randomUUID(),
    target_program: String(args.target_program || "하이탑 업무시스템"),
    title: String(args.title || "이렇게 저장할까요?"),
    preview_lines: previewLines,
    requires_double_confirm: requiresDouble,
    warning_note: warningNote || undefined,
    operations: rawOps,
  };
}

// ===== 확인 완료 후 실제 저장 실행 (mode: "execute") =====
async function insertLog(
  sb: SupabaseClient,
  user: { id: string; email: string },
  userMessage: string,
  actionType: string,
  summary: string,
  targetTable: string,
  targetId: string | null,
  beforeData: unknown,
  afterData: unknown,
): Promise<string | null> {
  const { data } = await sb.from("ai_assistant_logs").insert({
    user_id: user.id,
    user_email: user.email,
    user_message: userMessage.slice(0, 1000),
    action_type: actionType,
    summary: summary.slice(0, 500),
    target_table: targetTable,
    target_id: targetId,
    before_data: beforeData ?? null,
    after_data: afterData ?? null,
  }).select("id").single();
  return data?.id || null;
}

async function executePendingAction(
  sb: SupabaseClient,
  user: { id: string; email: string },
  action: PendingAction,
  userMessage: string,
) {
  await validateCustomerOperations(sb, action, user.id);
  const today = kstToday();
  const results: string[] = [];
  const logIds: string[] = [];
  const links: LinkItem[] = [];
  const followUps: string[] = [];
  let contentOffer: {listing_id:string;title:string} | undefined;
  let adOffer: {listing_id:string;channel:string;url:string;card_id:string} | undefined;
  let createdListingId: string | null = null;
  let createdCustomerId: string | null = null;
  const createdCustomersByOp = new Map<number, any>();

  for (const [opIndex, op] of (action.operations || []).entries()) {
    const p = (op.payload || {}) as Record<string, unknown>;
    const type = op.action_type;

    if (EXTERNAL_TYPES.has(type)) {
      if (!p.bridge_signature || p.bridge_signature !== await signExternal(op,user.id)) throw new Error("확인 카드가 변경되었거나 만료되었습니다. 다시 요청해 주세요.");
      const system:BridgeSystem=type==="scheduler_upsert"?"scheduler":"board";
      const requestId=String(p.requestId);
      if(type==="listing_content_create" && stableJSON(await publicListingCards(sb,String(p.listing_id),p.channels,p.testMode===true))!==stableJSON(p.cards)) throw new Error("매물 정보가 변경되었습니다. 새 확인 카드를 요청해 주세요.");
      const writes:any[]=type==="listing_content_create"?(await publicListingCards(sb,String(p.listing_id),p.channels,p.testMode===true)).map((card:any,i:number)=>({card,requestId:requestId+":"+i,expectedUpdatedAt:null})):[p];
      for (const write of writes) {
        const table=system==="scheduler"?"external_scheduler":type==="content_info_upsert"?"external_content_info":"external_content_board";
        const opName=type==="content_info_upsert"?"upsertInfo":"upsert";
        const {bridge_signature:_sig,cards:_cards,channels:_channels,listing_id:_listing,...args}=write;
        const response=await bridgeCall(system,opName,args);
        const receipt=trustedReceipt(response,system,String(write.requestId));
        const {data:previous,error:priorError}=await sb.from("ai_assistant_logs").select("id").eq("target_table",table).eq("target_id",receipt.id).contains("after_data",{bridge_receipt:{requestId:receipt.requestId}}).limit(1).maybeSingle();
        if(priorError) throw new Error("외부 저장은 처리되었으나 기록 확인이 필요합니다. 같은 확인 카드로 다시 시도해 주세요.");
        const logId=previous?.id || await insertLog(sb,user,userMessage,type,"외부 저장: "+(receipt.after?.title||receipt.after?.["소재제목"]||receipt.id),table,receipt.id,receipt.before,{record:receipt.after,bridge_receipt:receipt});
        if(!logId) throw new Error("외부 저장은 처리되었으나 기록 저장이 필요합니다. 같은 확인 카드로 다시 시도해 주세요.");
        logIds.push(logId); results.push("외부 저장 완료: "+receipt.id);
        if(table==="external_content_board" && receipt.after?.["상태"]==="발행 완료") {
          const card=receipt.after; const match=String(card.newsId||"").match(/^listing:(.+):([^:]+)$/); const memo=String(card["리서치자료"]||""); let sourceListingId=""; try { const u=new URL(String(card["출처링크"]||"")); const canonical=new URL(REALTY_BASE+"detail.html"); if(u.origin===canonical.origin && u.pathname===canonical.pathname) sourceListingId=u.searchParams.get("id")||""; } catch { /* not a linked canonical listing */ } const linkedId=match?.[1] || memo.match(/(?:^|\n)listing_id=([^\n]+)/)?.[1] || memo.match(/매물\s*ID\s*:\s*([^\s]+)/i)?.[1] || sourceListingId;
          if(linkedId) { const {data:l}=await sb.from("listings").select("id,title").eq("id",linkedId).maybeSingle(); if(l&&!isTestRecord(l.id,l.title)) { const ch=canonicalChannel(match?.[2]||card["채널"]); adOffer={listing_id:l.id,channel:ch==="shorts"?"youtube":ch,url:String(card["발행URL"]||""),card_id:receipt.id}; } }
        }
      }
    } else if (type === "diary_create") {
      const contact = runtimeDiaryContacts(p, createdCustomersByOp);
      const row = {
        date: String(p.date || today),
        schedule_date: p.schedule_date ? String(p.schedule_date) : null,
        title: p.title ? String(p.title) : null,
        content: String(p.content || p.title || ""),
        status: ["normal", "important", "later", "done"].includes(String(p.status)) ? String(p.status) : "normal",
        tags: Array.isArray(p.tags) ? p.tags.map(String) : [],
        writer: String(p.writer || "주현희"),
        sticker: ["계약", "잔금", "약속", "내부", "기타"].includes(String(p.sticker)) ? String(p.sticker) : null,
        link_key: String(p.link_key || ""),
        record_type: String(p.record_type || "일반메모"),
        priority: String(p.priority || "일반"),
        ...contact,
        listing_id: p.listing_id ? String(p.listing_id) : createdListingId,
      };
      const { data, error } = await sb.from("work_diary").insert(row).select("*").single();
      if (error) throw new Error("업무일지 저장 실패: " + error.message);
      const lid = await insertLog(sb, user, userMessage, type, `업무일지 기록: ${data.title || data.content.slice(0, 30)}`, "work_diary", data.id, null, data);
      if (lid) logIds.push(lid);
      results.push(`✅ 업무일지 저장 완료 (${data.date}${data.title ? " · " + data.title : ""})`);
    } else if (type === "schedule_create") {
      const contact = runtimeDiaryContacts(p, createdCustomersByOp);
      const sDate = String(p.schedule_date || p.date || today);
      const row = {
        date: sDate,
        schedule_date: sDate,
        title: String(p.title || "일정"),
        content: String(p.content || p.title || ""),
        status: "normal",
        tags: Array.isArray(p.tags) ? p.tags.map(String) : ["일정"],
        writer: String(p.writer || "주현희"),
        sticker: ["계약", "잔금", "약속", "내부", "기타"].includes(String(p.sticker)) ? String(p.sticker) : "약속",
        link_key: "__daily_schedule__",
        record_type: "일정",
        priority: String(p.priority || "일반"),
        ...contact,
        listing_id: p.listing_id ? String(p.listing_id) : createdListingId,
      };
      const { data, error } = await sb.from("work_diary").insert(row).select("*").single();
      if (error) throw new Error("스케줄 저장 실패: " + error.message);
      const lid = await insertLog(sb, user, userMessage, type, `스케줄 추가 (${sDate}): ${row.title}`, "work_diary", data.id, null, data);
      if (lid) logIds.push(lid);
      results.push(`📅 스케줄 추가 완료 (${sDate} · ${row.title})`);
    } else if (type === "memo_create") {
      const row = {
        content: String(p.content || ""),
        color: String(p.color || "yellow"),
        category: String(p.category || "etc"),
        writer: String(p.writer || "주현희"),
        order_index: Date.now(),
      };
      const { data, error } = await sb.from("work_board_notes").insert(row).select("*").single();
      if (error) throw new Error("보드 메모 저장 실패: " + error.message);
      const lid = await insertLog(sb, user, userMessage, type, `메모 추가: ${row.content.slice(0, 35)}`, "work_board_notes", data.id, null, data);
      if (lid) logIds.push(lid);
      results.push(`📝 보드 메모 저장 완료`);
    } else if (type === "listing_create") {
      const newId = "HITOP-" + Date.now();
      const presaleWon = manToWonString(p.presale_price_man);
      const saleWon = manToWonString(p.sale_price_man);
      const depositWon = manToWonString(p.deposit_man);
      const rentWon = manToWonString(p.monthly_rent_man);
      const areaPy = p.area_py ? Number(p.area_py) : (p.area_m2 ? Number((Number(p.area_m2) / 3.3058).toFixed(1)) : null);
      const areaM2 = p.area_m2 ? Number(p.area_m2) : (areaPy ? Number((areaPy * 3.3058).toFixed(1)) : null);
      const driveLinks = Array.isArray(p.drive_links) ? p.drive_links : [];
      const cat1 = String(p.category1 || "상가사무실");
      const cat2 = String(p.category2 || p.property_type || "");
      const title = String(p.title || [p.address || p.location, p.room ? p.room + "호" : "", cat2 || cat1].filter(Boolean).join(" "));
      const dataObj: Record<string, unknown> = {
        title,
        category1: cat1,
        category2: cat2,
        dealType: String(p.deal_type || ""),
        complexName: String(p.building_name || ""),
        ho: String(p.room || ""),
        floorInfo: String(p.floor || ""),
        presalePrice: presaleWon,
        salePrice: saleWon,
        deposit: depositWon,
        monthlyRent: rentWon,
        exclusiveAreaPy: areaPy,
        exclusiveAreaM2: areaM2,
        owner_name: String(p.owner_name || ""),
        owner_phone1: String(p.owner_phone || ""),
        owner_memo: String(p.owner_memo || ""),
        broughtBy: String(p.brought_by || ""),
        "현업종": String(p.business_type || ""),
        drive_links: driveLinks,
        remarks: String(p.memo || ""),
      };
      const row = {
        id: newId,
        type: String(p.type || "shop"),
        title,
        address: String(p.address || p.location || ""),
        display_address: String(p.display_address || p.address || p.location || ""),
        status: String(p.status || "진행중"),
        category1: cat1,
        category2: cat2,
        deal_type: String(p.deal_type || ""),
        sale_price: saleWon || presaleWon || null,
        deposit: depositWon || null,
        monthly_rent: rentWon || null,
        area_m2: areaM2,
        area_py: areaPy,
        floor_info: String(p.floor || ""),
        description: String(p.memo || ""),
        is_public: false,
        data: dataObj,
      };
      const { data, error } = await sb.from("listings").insert(row).select("*").single();
      if (error) throw new Error("매물 등록 실패: " + error.message);
      createdListingId = data.id;
      contentOffer = {listing_id:data.id,title:String(data.title||title)};
      const lid = await insertLog(sb, user, userMessage, type, `매물 신규 등록: ${title}`, "listings", data.id, null, data);
      if (lid) logIds.push(lid);
      results.push(`🏠 매물 등록 완료 (${title})`);
      links.push({ label: `등록된 매물 열기`, url: REALTY_BASE + "detail.html?id=" + encodeURIComponent(data.id), kind: "listing" });
      followUps.push("어디에 광고 올릴까요? (부동산포스, 홈페이지, 유튜브, 인스타, 스레드, 페이스북, 네이버클립)");
      // 9단계: 새 매물 등록 직후 조건 맞는 손님 자동 매칭 안내
      try {
        const matchedCustomers = await findMatchingCustomersForListing(sb, data);
        if (matchedCustomers.length) {
          const listStr = matchedCustomers.slice(0, 4).map((m) =>
            `${m.customer.name}(${[m.customer.property_category, m.customer.desired_region, m.customer.desired_price].filter(Boolean).join(" · ")} / ${m.reasons.join("+")})`
          ).join(", ");
          results.push(`👥 조건 맞는 손님 ${matchedCustomers.length}명을 찾았어요: ${listStr}`);
          followUps.push("이 손님들한테 연결할까요? (예: '홍길동 손님 후보로 연결해줘' 또는 '안내함으로 기록해줘')");
        }
      } catch { /* 매칭 실패 시 등록 성공 흐름은 유지 */ }
    } else if (type === "listing_update") {
      const targetId = String(p.listing_id || "");
      const { data: before, error: fErr } = await sb.from("listings").select("*").eq("id", targetId).single();
      if (fErr || !before) throw new Error("수정할 매물을 찾지 못했어요: " + targetId);
      const oldData = (before.data && typeof before.data === "object" ? before.data : {}) as Record<string, unknown>;
      const nextData = { ...oldData };
      const patch: Record<string, unknown> = {};
      if (p.title !== undefined) { patch.title = String(p.title); nextData.title = String(p.title); }
      if (p.status !== undefined) patch.status = String(p.status);
      if (p.is_public !== undefined) patch.is_public = Boolean(p.is_public);
      if (p.presale_price_man !== undefined) nextData.presalePrice = manToWonString(p.presale_price_man);
      if (p.sale_price_man !== undefined) { const w = manToWonString(p.sale_price_man); nextData.salePrice = w; patch.sale_price = w; }
      if (p.deposit_man !== undefined) { const w = manToWonString(p.deposit_man); nextData.deposit = w; patch.deposit = w; }
      if (p.monthly_rent_man !== undefined) { const w = manToWonString(p.monthly_rent_man); nextData.monthlyRent = w; patch.monthly_rent = w; }
      if (p.brought_by !== undefined) nextData.broughtBy = String(p.brought_by);
      if (p.business_type !== undefined) nextData["현업종"] = String(p.business_type);
      if (p.owner_name !== undefined) nextData.owner_name = String(p.owner_name);
      if (p.owner_phone !== undefined) nextData.owner_phone1 = String(p.owner_phone);
      if (p.owner_memo !== undefined) nextData.owner_memo = String(p.owner_memo);
      if (p.add_drive_link && typeof p.add_drive_link === "object") {
        const dl = p.add_drive_link as { name?: string; url?: string };
        if (dl.url) {
          const cur = Array.isArray(nextData.drive_links) ? [...nextData.drive_links] : [];
          cur.push({ name: dl.name || "드라이브 자료", url: dl.url });
          nextData.drive_links = cur;
        }
      }
      patch.data = nextData;
      const { data: after, error: uErr } = await sb.from("listings").update(patch).eq("id", targetId).select("*").single();
      if (uErr) throw new Error("매물 수정 실패: " + uErr.message);
      const lid = await insertLog(sb, user, userMessage, type, `매물 수정: ${after.title}`, "listings", targetId, before, after);
      if (lid) logIds.push(lid);
      results.push(`🏠 매물 수정 완료 (${after.title})`);
      links.push({ label: "매물 열기", url: REALTY_BASE + "detail.html?id=" + encodeURIComponent(targetId), kind: "listing" });
    } else if (type === "listing_complete") {
      const targetId = String(p.listing_id || "");
      const { data: before, error: fErr } = await sb.from("listings").select("*").eq("id", targetId).single();
      if (fErr || !before) throw new Error("거래완료 처리할 매물을 찾지 못했어요.");
      const unpublish = p.unpublish_homepage !== false;
      const patch: Record<string, unknown> = { status: "거래완료" };
      if (unpublish && before.is_public) patch.is_public = false;
      // 기존 ad_listing_changed DB 트리거가 자동으로 채널 광고를 take_down 전환 + 업무일지 기록함 (중복 실행 금지!)
      const { data: after, error: uErr } = await sb.from("listings").update(patch).eq("id", targetId).select("*").single();
      if (uErr) throw new Error("거래완료 처리 실패: " + uErr.message);
      const lid = await insertLog(sb, user, userMessage, type, `매물 거래완료 처리: ${after.title}`, "listings", targetId, before, after);
      if (lid) logIds.push(lid);

      // 트리거 실행 결과 확인 보고
      const { data: postCheck } = await sb.from("ad_posts").select("channel,status").eq("listing_id", targetId).in("status", ["live", "take_down"]);
      const tdList = (postCheck || []).map((a: any) => `${CHANNEL_LABEL[a.channel] || a.channel}(${a.status === "take_down" ? "내려야 함" : "게시중"})`);
      results.push(`✅ 거래완료 처리 완료 (${after.title})${unpublish && before.is_public ? " · 홈페이지 공개 해제됨" : ""}`);
      if (tdList.length) {
        results.push(`📢 자동 트리거 결과: ${tdList.join(", ")} 상태가 '내려야 함'으로 전환되고 업무일지에 광고 내림 알림이 등록되었어요.`);
        followUps.push("해당 광고들을 실제로 내리신 뒤 '전부 종료 처리해줘'라고 말씀해 주시면 종료 상태로 바꿔드릴게요.");
      }
    } else if (type === "ad_upsert") {
      const targetId = String(p.listing_id || createdListingId || "");
      const ch = CHANNEL_FROM_KO[String(p.channel || "").trim()] || String(p.channel || "").trim();
      if (!targetId) throw new Error("광고할 매물 ID가 필요해요.");
      if(!Object.prototype.hasOwnProperty.call(CHANNEL_LABEL,ch)) throw new Error("이 콘텐츠 채널은 현재 광고관리에서 지원하지 않습니다. 지원하는 광고 채널을 선택해 주세요.");
      if (ch === "homepage") {
        const { data: before } = await sb.from("listings").select("id,title,is_public").eq("id", targetId).single();
        const { data: after, error } = await sb.from("listings").update({ is_public: true }).eq("id", targetId).select("id,title,is_public").single();
        if (error) throw new Error("홈페이지 공개 설정 실패: " + error.message);
        const lid = await insertLog(sb, user, userMessage, type, `홈페이지 광고 등록(공개): ${after.title}`, "listings", targetId, before, after);
        if (lid) logIds.push(lid);
        results.push(`📢 홈페이지 공개(광고 등록) 완료 (${after.title})`);
      } else {
        const { data: before } = await sb.from("ad_posts").select("*").eq("listing_id", targetId).eq("channel", ch).maybeSingle();
        const row = {
          listing_id: targetId,
          channel: ch,
          status: ["todo", "live", "take_down", "ended"].includes(String(p.status)) ? String(p.status) : "live",
          url: p.url ? String(p.url) : (before?.url || null),
          posted_at: p.posted_at ? String(p.posted_at) : (before?.posted_at || today),
          ends_at: p.ends_at ? String(p.ends_at) : (before?.ends_at || null),
          memo: p.memo ? String(p.memo) : (before?.memo || null),
          updated_by: "AI비서",
        };
        const { data: after, error } = await sb.from("ad_posts").upsert(row, { onConflict: "listing_id,channel" }).select("*").single();
        if (error) throw new Error("광고 등록 실패: " + error.message);
        const lid = await insertLog(sb, user, userMessage, type, `광고 등록(${CHANNEL_LABEL[ch] || ch})`, "ad_posts", after.id, before || null, after);
        if (lid) logIds.push(lid);
        results.push(`📢 ${CHANNEL_LABEL[ch] || ch} 광고 등록 완료`);
      }
    } else if (type === "ad_end") {
      const targetId = String(p.listing_id || "");
      const rawCh = String(p.channel || "all").trim();
      const ch = rawCh === "all" ? "all" : (CHANNEL_FROM_KO[rawCh] || rawCh);
      if (ch === "all" || ch === "homepage") {
        const { data: before } = await sb.from("listings").select("id,title,is_public").eq("id", targetId).maybeSingle();
        if (before?.is_public) {
          const { data: after } = await sb.from("listings").update({ is_public: false }).eq("id", targetId).select("id,title,is_public").single();
          const lid = await insertLog(sb, user, userMessage, type, `홈페이지 광고 종료(비공개): ${before.title}`, "listings", targetId, before, after);
          if (lid) logIds.push(lid);
          results.push(`🛑 홈페이지 공개 해제 완료`);
        }
      }
      if (ch !== "homepage") {
        let q = sb.from("ad_posts").select("*").eq("listing_id", targetId).in("status", ["live", "take_down", "todo"]);
        if (ch !== "all") q = q.eq("channel", ch);
        const { data: targets } = await q;
        for (const t of targets || []) {
          const { data: after, error } = await sb.from("ad_posts").update({ status: "ended", updated_by: "AI비서" }).eq("id", t.id).select("*").single();
          if (error) throw new Error("광고 종료 실패: " + error.message);
          const lid = await insertLog(sb, user, userMessage, type, `광고 종료(${CHANNEL_LABEL[t.channel] || t.channel})`, "ad_posts", t.id, t, after);
          if (lid) logIds.push(lid);
          results.push(`🛑 ${CHANNEL_LABEL[t.channel] || t.channel} 광고 종료 완료`);
        }
      }
    } else if (type === "contract_create") {
      const loc = String(p.location || "");
      const cRow = {
        location: loc,
        listing_id: p.listing_id ? String(p.listing_id) : createdListingId,
        doc_type: String(p.doc_type || "상가"),
        deal_type: String(p.deal_type || "매매"),
        amount: String(p.amount || ""),
        contract_date: p.contract_date ? String(p.contract_date) : today,
        mid_payment_date: p.mid_payment_date ? String(p.mid_payment_date) : null,
        mid_payment_amount: p.mid_payment_amount ? String(p.mid_payment_amount) : null,
        start_date: p.balance_date ? String(p.balance_date) : (p.start_date ? String(p.start_date) : null),
        end_date: p.end_date ? String(p.end_date) : null,
        lessor_name: String(p.lessor_name || ""),
        lessor_phone: String(p.lessor_phone || ""),
        lessee_name: String(p.lessee_name || ""),
        lessee_phone: String(p.lessee_phone || ""),
        memo: String(p.memo || ""),
        status: "ing",
      };
      const { data: created, error } = await sb.from("contracts").insert(cRow).select("*").single();
      if (error) throw new Error("계약 등록 실패: " + error.message);
      const lid = await insertLog(sb, user, userMessage, type, `계약 등록: ${loc} (${cRow.amount})`, "contracts", String(created.id), null, created);
      if (lid) logIds.push(lid);
      results.push(`📝 계약 등록 완료 (${loc})`);

      // 중도금일 → work_diary 스케줄 자동 등록
      if (cRow.mid_payment_date) {
        const midRow = {
          date: cRow.mid_payment_date, schedule_date: cRow.mid_payment_date,
          title: `[중도금] ${loc}`, content: `계약 중도금 일정 (${cRow.mid_payment_amount || cRow.amount})`,
          status: "important", tags: ["계약", "중도금"], writer: "주현희", sticker: "계약",
          link_key: "__daily_schedule__", record_type: "일정", priority: "높음", listing_id: cRow.listing_id,
        };
        const { data: md } = await sb.from("work_diary").insert(midRow).select("*").single();
        if (md) {
          const mlid = await insertLog(sb, user, userMessage, "schedule_create", `중도금 스케줄 자동 추가: ${loc} (${cRow.mid_payment_date})`, "work_diary", md.id, null, md);
          if (mlid) logIds.push(mlid);
          results.push(`📅 중도금 스케줄 자동 등록 (${cRow.mid_payment_date})`);
        }
      }
      // 잔금일 → work_diary 스케줄 자동 등록
      if (cRow.start_date) {
        const balRow = {
          date: cRow.start_date, schedule_date: cRow.start_date,
          title: `[잔금] ${loc}`, content: `계약 잔금(시작) 일정 (${cRow.amount})`,
          status: "important", tags: ["계약", "잔금"], writer: "주현희", sticker: "잔금",
          link_key: "__daily_schedule__", record_type: "일정", priority: "높음", listing_id: cRow.listing_id,
        };
        const { data: bd } = await sb.from("work_diary").insert(balRow).select("*").single();
        if (bd) {
          const blid = await insertLog(sb, user, userMessage, "schedule_create", `잔금 스케줄 자동 추가: ${loc} (${cRow.start_date})`, "work_diary", bd.id, null, bd);
          if (blid) logIds.push(blid);
          results.push(`📅 잔금 스케줄 자동 등록 (${cRow.start_date})`);
        }
      }
      links.push({ label: "계약관리 열기", url: REALTY_BASE + "contracts.html", kind: "page" });
      if (cRow.listing_id) {
        followUps.push("이 매물을 거래완료 처리하고 걸려 있는 광고도 정리할까요?");
      }
    } else if (type === "contract_update") {
      const cid = String(p.contract_id || "");
      const { data: before, error: fErr } = await sb.from("contracts").select("*").eq("id", cid).single();
      if (fErr || !before) throw new Error("수정할 계약을 찾지 못했어요.");
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      for (const k of ["location", "doc_type", "deal_type", "amount", "contract_date", "mid_payment_date", "mid_payment_amount", "start_date", "end_date", "lessor_name", "lessor_phone", "lessee_name", "lessee_phone", "memo", "status"]) {
        if (p[k] !== undefined) patch[k] = p[k];
      }
      if (p.balance_date !== undefined) patch.start_date = p.balance_date;
      if (p.soft_delete === true) patch.deleted_at = new Date().toISOString();
      const { data: after, error: uErr } = await sb.from("contracts").update(patch).eq("id", cid).select("*").single();
      if (uErr) throw new Error("계약 수정 실패: " + uErr.message);
      const lid = await insertLog(sb, user, userMessage, type, `계약 수정: ${after.location}`, "contracts", String(cid), before, after);
      if (lid) logIds.push(lid);
      results.push(`📝 계약 수정 완료 (${after.location})`);
    } else if (type === "diary_customer_link") {
      await readLinkDiary(sb, p.diary_id);
      const c = await resolveDiaryCustomer(sb, p);
      if (!c || stableJSON(diaryContacts(p)) !== stableJSON({customer_id:c.id,customer_name:c.name,customer_phone:c.phone ?? null})) throw new Error("고객 정보가 변경되었습니다. 새 카드를 요청해 주세요.");
      const after = await guardedDiaryContactUpdate(sb, String(p.diary_id), p.expected_contacts as Record<string, unknown>, diaryContacts(p));
      const lid = await insertLog(sb, user, userMessage, type, "업무일지 고객 연결: " + c.name, "work_diary", after.id, p.expected_contacts, diaryContacts(after));
      if (!lid) throw new Error("고객 연결은 저장되었지만 기록 저장에 실패했습니다. 일지를 조회해 확인해 주세요. 자동 재실행하지 마세요.");
      logIds.push(lid); results.push("업무일지 고객 연결 완료: " + c.name);
    } else if (type === "customer_create") {
      const duplicates = duplicateCustomers(await customerDirectory(sb), p.name, p.phone);
      if (duplicates.length) throw new Error("기존 고객이 있어 등록을 중단했습니다: " + customerChoices(duplicates));
      const code = "C" + today.replace(/-/g, "").slice(2) + "-" + String(Math.floor(1000 + Math.random() * 9000));
      const phone = p.phone ? String(p.phone) : null;
      const row = {
        customer_code: code,
        name: String(p.name || "미상 손님"),
        phone,
        phone_normalized: phone ? normPhone(phone) : null,
        customer_role: ["매수", "임차", "매도", "임대", "기타"].includes(String(p.customer_role)) ? String(p.customer_role) : "기타",
        property_category: ["공장창고", "상가사무실", "토지", "주거용", "기타"].includes(String(p.property_category)) ? String(p.property_category) : "기타",
        desired_region: p.desired_region ? String(p.desired_region) : null,
        desired_price: p.desired_price ? String(p.desired_price) : null,
        desired_area: p.desired_area ? String(p.desired_area) : null,
        status: ["신규", "상담중", "매물추천", "방문예정", "협의중", "계약진행", "완료", "보류"].includes(String(p.status)) ? String(p.status) : "신규",
        next_contact_at: p.next_contact_at ? String(p.next_contact_at) : null,
        manager: String(p.manager || "주현희"),
        memo: p.memo ? String(p.memo) : null,
      };
      const { data, error } = await sb.from("customers").insert(row).select("*").single();
      if (error) throw new Error("고객 등록 실패: " + error.message);
      createdCustomerId = data.id;
      createdCustomersByOp.set(opIndex, data);
      const lid = await insertLog(sb, user, userMessage, type, `고객 등록: ${data.name} (${data.property_category || ""})`, "customers", data.id, null, data);
      if (lid) logIds.push(lid);
      results.push(`👤 고객 등록 완료 (${data.name})`);
      links.push({ label: "고객관리 열기", url: REALTY_BASE + "customers.html", kind: "page" });
      // 9단계: 새 고객 등록 직후 조건 맞는 매물 자동 추천
      try {
        const unified = await loadUnifiedListings(sb);
        const hits: { item: UnifiedItem; score: number; reasons: string[] }[] = [];
        for (const it of unified) {
          const m = scoreCustomerListingMatch(data, it);
          if (m.score >= 35) hits.push({ item: it, score: m.score, reasons: m.reasons });
        }
        hits.sort((a, b) => b.score - a.score);
        if (hits.length) {
          const summary = hits.slice(0, 3).map((h) => `${h.item.title}(${h.reasons.join("+")})`).join(", ");
          results.push(`🏠 조건 맞는 매물 ${hits.length}건을 찾았어요: ${summary}`);
          followUps.push(`'${data.name} 손님한테 맞는 매물 보여줘'로 자세히 보거나 바로 연결할 수 있어요.`);
        }
      } catch { /* 매칭 실패 시 등록 성공 흐름은 유지 */ }
    } else if (type === "customer_link_create") {
      const cid = String(p.customer_id || createdCustomerId || "");
      const lId = String(p.listing_id || createdListingId || "");
      const statusVal = ["후보", "안내함", "관심", "거절"].includes(String(p.status)) ? String(p.status) : "후보";
      const [cRes, lRes] = await Promise.all([
        cid ? sb.from("customers").select("id,name,phone,memo,customer_code").eq("id", cid).maybeSingle() : Promise.resolve({ data: null }),
        lId ? sb.from("listings").select("id,title").eq("id", lId).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      if (!cRes.data || isTestRecord(cRes.data.name, cRes.data.memo, cRes.data.customer_code)) throw new Error("기존 고객을 검색해 선택해 주세요. 일지 연결은 diary_customer_link를 사용합니다.");
      if (lId && !lRes.data) throw new Error("연결할 기존 매물을 찾지 못했습니다.");
      if (!lId && !String(p.listing_title || "").trim()) throw new Error("고객-매물 연결에는 매물 ID 또는 명시한 외부 매물명이 필요합니다. 기존 일지 연결은 diary_customer_link로 요청해 주세요.");
      let diaryId: string | null = null;
      if (statusVal === "안내함") {
        const { data: wd } = await sb.from("work_diary").insert({
          date: today,
          title: `매물 안내: ${cRes.data?.name || p.customer_name || "고객"} → ${lRes.data?.title || p.listing_title || lId}`,
          content: String(p.memo || "고객에게 매물 안내함"),
          status: "normal", tags: ["매물안내"], writer: "주현희", record_type: "상담",
          customer_id: cid || null, customer_name: cRes.data?.name || (p.customer_name ? String(p.customer_name) : null), customer_phone: cRes.data?.phone || null, listing_id: lId || null,
        }).select("*").single();
        if (wd) {
          diaryId = wd.id;
          const dlid = await insertLog(sb, user, userMessage, "diary_create", `매물 안내 업무일지 자동 기록: ${wd.title}`, "work_diary", wd.id, null, wd);
          if (dlid) logIds.push(dlid);
        }
      }
      const { data: existing } = (cid && lId)
        ? await sb.from("customer_listing_links").select("*").eq("customer_id", cid).eq("listing_id", lId).maybeSingle()
        : { data: null };
      const row = {
        customer_id: cid || null,
        listing_id: lId || null,
        customer_name_snapshot: cRes.data?.name || String(p.customer_name || ""),
        listing_title_snapshot: lRes.data?.title || String(p.listing_title || ""),
        status: statusVal,
        memo: p.memo ? String(p.memo) : null,
        diary_id: diaryId || existing?.diary_id || null,
      };
      const { data: after, error } = existing
        ? await sb.from("customer_listing_links").update(row).eq("id", existing.id).select("*").single()
        : await sb.from("customer_listing_links").insert(row).select("*").single();
      if (error) throw new Error("고객-매물 연결 실패: " + error.message);
      const lid = await insertLog(sb, user, userMessage, type, `고객-매물 연결(${statusVal}): ${row.customer_name_snapshot} ↔ ${row.listing_title_snapshot}`, "customer_listing_links", after.id, existing || null, after);
      if (lid) logIds.push(lid);
      results.push(`🔗 고객-매물 연결 완료 (${row.customer_name_snapshot} ↔ ${row.listing_title_snapshot} · ${statusVal})${diaryId ? " · 업무일지 안내 기록도 함께 저장됨" : ""}`);
    } else if (type === "alias_upsert" || type === "alias_delete") {
      const shortName = String(p.short_name || "").trim();
      const fullName = String(p.full_name || "").trim();
      if (!shortName) throw new Error("별칭(줄임말)을 입력해 주세요.");
      const { data: before } = await sb.from("ai_assistant_settings").select("*").eq("key", "default").single();
      const nextAliases = { ...(before?.aliases && typeof before.aliases === "object" ? before.aliases : DEFAULT_ALIASES) } as Record<string, string>;
      if (type === "alias_delete") {
        delete nextAliases[shortName];
      } else {
        if (!fullName) throw new Error("정식 건물명을 입력해 주세요.");
        nextAliases[shortName] = fullName;
      }
      const cleaned = sanitizeAliases(nextAliases);
      const { data: after, error } = await sb.from("ai_assistant_settings")
        .update({ aliases: cleaned, updated_by: user.email }).eq("key", "default").select("*").single();
      if (error) throw new Error("별칭 설정 저장 실패: " + error.message);
      const lid = await insertLog(sb, user, userMessage, type, type === "alias_delete" ? `별칭 삭제: ${shortName}` : `별칭 저장: ${shortName} → ${fullName}`, "ai_assistant_settings", "default", before, after);
      if (lid) logIds.push(lid);
      results.push(type === "alias_delete" ? `🏷️ 별칭 삭제 완료 (${shortName})` : `🏷️ 별칭 저장 완료 (${shortName} = ${fullName})`);
    } else if (type === "revert_log") {
      const targetLogId = String(p.log_id || "");
      const { data: orig, error: lErr } = await sb.from("ai_assistant_logs").select("*").eq("id", targetLogId).single();
      if (lErr || !orig) throw new Error("되돌릴 작업 로그를 찾지 못했어요.");
      if (orig.reverted_at) throw new Error("이미 되돌린 작업이에요: " + orig.summary);
      if (orig.action_type === "revert") throw new Error("되돌리기 기록 자체는 다시 되돌릴 수 없어요.");

      const tbl = String(orig.target_table || "");
      const tid = String(orig.target_id || "");
      let beforeNow: unknown = null;
      let afterRestored: unknown = null;
      let msg = "";

      if (EXTERNAL_TABLES[tbl]) {
        // Preparation checks current state. Execution delegates the atomic guard and
        // durable retry replay to the bridge, even if a prior response/log write was lost.
        const system=EXTERNAL_TABLES[tbl];
        const originalReceipt=trustedReceipt({receipt:orig.after_data?.bridge_receipt},system);
        if(String(originalReceipt.id)!==tid) throw new Error("저장된 외부 영수증 대상이 다릅니다.");
        const exactTest=String(originalReceipt.after?.title || originalReceipt.after?.["소재제목"] || "").startsWith("[테스트]");
        const response=await bridgeCall(system,"revert",{receipt:originalReceipt,requestId:"revert:"+orig.id,...(exactTest?{testMode:true,id:originalReceipt.id}:{})});
        const receipt=trustedReceipt(response,system,"revert:"+orig.id);
        if(String(receipt.id)!==tid) throw new Error("외부 되돌리기 영수증 대상이 다릅니다. 동일한 확인 카드로 다시 시도해 주세요.");
        beforeNow=receipt.before; afterRestored={record:receipt.after,bridge_receipt:receipt}; msg="외부 작업 되돌리기 완료: "+orig.summary;
      } else if (orig.action_type === "diary_customer_link") {
        const current = await diaryLinkUndoState(sb, orig);
        beforeNow = diaryContacts(current);
        const restored = await guardedDiaryContactUpdate(sb, tid, diaryContacts(orig.after_data), diaryContacts(orig.before_data));
        afterRestored = diaryContacts(restored);
        msg = "고객 연결만 되돌렸습니다. 일지 본문과 추가 연락처는 유지됩니다.";
      } else if (orig.before_data && typeof orig.before_data === "object") {
        // UPDATE 되돌리기: 변경 전 스냅샷(before_data)으로 원복
        const { data: cur } = await sb.from(tbl).select("*").eq("id", tid).maybeSingle();
        beforeNow = cur || null;
        const restorePayload: Record<string, unknown> = { ...(orig.before_data as Record<string, unknown>) };
        delete restorePayload.id;
        delete restorePayload.created_at;
        const { data: restored, error: rErr } = await sb.from(tbl).update(restorePayload).eq("id", tid).select("*").single();
        if (rErr) throw new Error("원복 실패(" + tbl + "): " + rErr.message);
        afterRestored = restored;
        msg = `↩️ 되돌리기 완료 (이전 값으로 복원): ${orig.summary}`;
      } else {
        // INSERT 되돌리기: 삭제 대신 상태 변경/휴지통 처리로 안전하게 원복
        const { data: cur } = await sb.from(tbl).select("*").eq("id", tid).maybeSingle();
        beforeNow = cur || null;
        if (tbl === "contracts") {
          const { data: r, error: rErr } = await sb.from("contracts").update({ deleted_at: new Date().toISOString(), status: "done" }).eq("id", tid).select("*").single();
          if (rErr) throw new Error("계약 되돌리기 실패: " + rErr.message);
          afterRestored = r;
          msg = `↩️ 계약 등록 되돌리기 완료 (휴지통 이동): ${orig.summary}`;
        } else if (tbl === "listings") {
          const { data: r, error: rErr } = await sb.from("listings").update({ status: "보류", is_public: false }).eq("id", tid).select("*").single();
          if (rErr) throw new Error("매물 되돌리기 실패: " + rErr.message);
          afterRestored = r;
          msg = `↩️ 매물 등록 되돌리기 완료 (상태: 보류 · 비공개): ${orig.summary}`;
        } else if (tbl === "work_diary") {
          const curTitle = cur?.title ? String(cur.title) : "";
          const nextTitle = curTitle.startsWith("[되돌림]") ? curTitle : `[되돌림] ${curTitle || "취소된 기록"}`;
          const { data: r, error: rErr } = await sb.from("work_diary").update({ status: "done", title: nextTitle, link_key: "" }).eq("id", tid).select("*").single();
          if (rErr) throw new Error("업무일지/일정 되돌리기 실패: " + rErr.message);
          afterRestored = r;
          msg = `↩️ 업무일지·일정 되돌리기 완료 (취소/완료 처리): ${orig.summary}`;
        } else if (tbl === "work_board_notes") {
          const curTxt = String(cur?.content || "");
          const { data: r, error: rErr } = await sb.from("work_board_notes").update({ checked: true, content: curTxt.startsWith("[되돌림]") ? curTxt : `[되돌림] ${curTxt}` }).eq("id", tid).select("*").single();
          if (rErr) throw new Error("보드 메모 되돌리기 실패: " + rErr.message);
          afterRestored = r;
          msg = `↩️ 보드 메모 되돌리기 완료: ${orig.summary}`;
        } else if (tbl === "ad_posts") {
          const { data: r, error: rErr } = await sb.from("ad_posts").update({ status: "ended", updated_by: "AI비서(되돌림)" }).eq("id", tid).select("*").single();
          if (rErr) throw new Error("광고 등록 되돌리기 실패: " + rErr.message);
          afterRestored = r;
          msg = `↩️ 광고 등록 되돌리기 완료 (종료 처리): ${orig.summary}`;
        } else if (tbl === "customers") {
          const curMemo = String(cur?.memo || "");
          const { data: r, error: rErr } = await sb.from("customers").update({ status: "보류", memo: curMemo.includes("[되돌림]") ? curMemo : `[되돌림] ${curMemo}`.trim() }).eq("id", tid).select("*").single();
          if (rErr) throw new Error("고객 등록 되돌리기 실패: " + rErr.message);
          afterRestored = r;
          msg = `↩️ 고객 등록 되돌리기 완료 (상태: 보류): ${orig.summary}`;
        } else if (tbl === "customer_listing_links") {
          const { data: r, error: rErr } = await sb.from("customer_listing_links").update({ status: "거절", memo: "[되돌림] 연결 취소" }).eq("id", tid).select("*").single();
          if (rErr) throw new Error("고객-매물 연결 되돌리기 실패: " + rErr.message);
          afterRestored = r;
          msg = `↩️ 고객-매물 연결 되돌리기 완료: ${orig.summary}`;
        } else {
          throw new Error("지원하지 않는 되돌리기 대상 테이블: " + tbl);
        }
      }

      let revLogId: string | null;
      if(EXTERNAL_TABLES[tbl]) {
        // Reuse an already-persisted revert log when only the original log update failed.
        const {data:previous,error:priorError}=await sb.from("ai_assistant_logs").select("id").eq("action_type","revert").eq("target_table",tbl).eq("target_id",tid).contains("after_data",{bridge_receipt:{requestId:"revert:"+orig.id}}).limit(1).maybeSingle();
        if(priorError) throw new Error("외부 되돌리기 기록을 확인할 수 없습니다. 동일한 확인 카드로 다시 시도해 주세요.");
        revLogId=previous?.id || await insertLog(sb,user,userMessage,"revert","되돌리기: "+orig.summary,tbl,tid,beforeNow,afterRestored);
        if(!revLogId) throw new Error("외부 되돌리기는 처리되었으나 기록 저장이 필요합니다. 동일한 확인 카드로 다시 시도해 주세요.");
        const {error:markError}=await sb.from("ai_assistant_logs").update({reverted_at:new Date().toISOString(),reverted_by_log_id:revLogId}).eq("id",orig.id);
        if(markError) throw new Error("외부 되돌리기 기록 마무리가 필요합니다. 동일한 확인 카드로 다시 시도해 주세요.");
      } else {
        revLogId = await insertLog(sb, user, userMessage, "revert", `되돌리기: ${orig.summary}`, tbl, tid, beforeNow, afterRestored);
        await sb.from("ai_assistant_logs").update({ reverted_at: new Date().toISOString(), reverted_by_log_id: revLogId }).eq("id", orig.id);
      }
      if (revLogId) logIds.push(revLogId);
      results.push(msg);
    } else {
      throw new Error("지원하지 않는 저장 작업입니다: " + type);
    }
  }

  return { ok: true, results, log_ids: logIds, links, follow_ups: followUps, ...(contentOffer ? {content_offer:contentOffer}:{}), ...(adOffer ? {ad_offer:adOffer}:{}) };
}


// ===== 14~17: Apps Script bridges. Never return raw transport errors or credentials. =====
type BridgeSystem = "scheduler" | "board";
type BridgeReceipt = { system: BridgeSystem; requestId: string; id: string; before: any; after: any };
const BOARD_STATUSES = ["소재 대기", "작업중", "발행 대기", "발행 완료"];
const EXTERNAL_TABLES: Record<string, BridgeSystem> = { external_scheduler: "scheduler", external_content_board: "board", external_content_info: "board" };
const EXTERNAL_TYPES = new Set(["scheduler_upsert", "content_card_upsert", "content_info_upsert", "listing_content_create"]);
function bridgeConfig(system: BridgeSystem) {
  const prefix = system === "scheduler" ? "HITOP_SCHEDULER_BRIDGE" : "HITOP_BOARD_BRIDGE";
  const url = Deno.env.get(prefix + "_URL") || "";
  const token = Deno.env.get(prefix + "_TOKEN") || "";
  // Only deployed Google Apps Script endpoints; no query credentials, fragments, ports or userinfo.
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url) || !token) throw new Error("외부 " + system + " 연결 설정을 확인해 주세요.");
  return { url, token };
}
async function bridgeCall(system: BridgeSystem, op: string, args: Record<string, unknown> = {}): Promise<any> {
  const cfg = bridgeConfig(system);
  const allowed = system === "scheduler" ? ["list", "get", "upsert", "revert"] : ["list", "get", "upsert", "listInfo", "getInfo", "upsertInfo", "revert"];
  if (!allowed.includes(op)) throw new Error("지원하지 않는 외부 작업입니다.");
  try {
    const res = await fetch(cfg.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: "read:"+crypto.randomUUID(), ...args, action: "assistantBridge", token: cfg.token, op }), redirect: "manual", signal: AbortSignal.timeout(60000) });
    let final = res;
    // Apps Script ContentService redirects to a token-free Google content URL. Never forward POST/token.
    if ([301, 302, 303].includes(res.status)) {
      const dest = res.headers.get("location") || "";
      const u = new URL(dest);
      if (u.protocol !== "https:" || u.hostname !== "script.googleusercontent.com" || u.port || u.username || u.password || u.pathname !== "/macros/echo") throw new Error();
      final = await fetch(dest, { redirect: "error", signal: AbortSignal.timeout(20000) });
    }
    if (!final.ok) throw new Error();
    const text = await final.text();
    if (text.length > 2000000) throw new Error();
    const data = JSON.parse(text);
    if (data?.ok !== true) {
      const code = typeof data.error === "string" ? data.error : data.error?.code || data.code || "";
      if(code === "NOT_FOUND" && ["get","getInfo"].includes(op)) return {ok:true,task:null,card:null,item:null};
      if (/CONFLICT|VERSION|STALE/i.test(String(code))) throw new Error("BRIDGE_CONFLICT");
      throw new Error();
    }
    return data;
  } catch (e) {
    if (e instanceof Error && e.message === "BRIDGE_CONFLICT") throw new Error("다른 창에서 변경되었습니다. 다시 조회하고 확인해 주세요.");
    if (["upsert","upsertInfo","revert"].includes(op)) throw new Error("외부 " + system + " 처리 결과를 확인할 수 없습니다. 이미 처리되었을 수 있으니 새 확인 카드를 만들지 말고 동일한 확인 카드로 다시 시도해 주세요.");
    throw new Error("외부 " + system + " 연결을 확인할 수 없습니다. 잠시 후 다시 조회해 주세요.");
  }
}
function cleanExternal(rows: any[]): any[] { return (rows || []).filter(r => !isTestRecord(JSON.stringify(r))); }
async function externalRead(system: BridgeSystem, op: string, args: Record<string, unknown> = {}): Promise<any> {
  if (!["list", "get", "listInfo", "getInfo"].includes(op)) throw new Error("조회 작업만 허용됩니다.");
  const a: Record<string, unknown> = {};
  for (const k of ["id", "from", "to", "query", "status"]) if (args[k] !== undefined) a[k] = String(args[k]).slice(0, 300);
  const r = await bridgeCall(system, op, a);
  for (const k of ["tasks", "cards", "items", "infos"]) if (Array.isArray(r[k])) r[k] = cleanExternal(r[k]);
  for (const k of ["task", "card", "item", "info"]) if (r[k] && isTestRecord(JSON.stringify(r[k]))) r[k] = null;
  delete r.receipt;
  return r;
}
function bridgeRows(r: any, kind: string): any[] { return kind === "scheduler" ? r.tasks || [] : kind === "info" ? r.items || r.infos || r.info || [] : r.cards || r.items || []; }
async function externalGet(system: BridgeSystem, id: string, info = false, exactTest = false): Promise<any> {
  if(exactTest) {
    if(!id) throw new Error("테스트 항목은 정확한 ID가 필요합니다.");
    const result=await bridgeCall(system,info?"getInfo":"get",{id,testMode:true,includeTests:true});
    const row=result.task || result.card || result.item || result.info || null;
    if(row && !String(row.title || row["소재제목"] || "").startsWith("[테스트]")) throw new Error("테스트 모드는 제목이 [테스트]로 시작하는 항목만 허용됩니다.");
    return row;
  }
  if (info) { const r=await externalRead("board","getInfo",{id}); return r.item || r.info || null; }
  const r = await externalRead(system, "get", { id }); return r.task || r.card || r.item || null;
}
function stableJSON(x: any): string { if (x === null || typeof x !== "object") return JSON.stringify(x); if (Array.isArray(x)) return "[" + x.map(stableJSON).join(",") + "]"; return "{" + Object.keys(x).sort().map(k => JSON.stringify(k) + ":" + stableJSON(x[k])).join(",") + "}"; }
async function signExternal(op: PendingOp, userId: string): Promise<string> {
  const { bridge_signature: _signature, ...payload } = op.payload;
  const system: BridgeSystem = op.action_type === "scheduler_upsert" ? "scheduler" : "board";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(bridgeConfig(system).token), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(stableJSON({ userId, type: op.action_type, payload })));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
}
function canonicalChannel(raw: unknown): string {
  const n = norm(raw);
  const map: Record<string,string> = { blog:"blog", 블로그:"blog", 네이버블로그:"blog", shorts:"shorts", 쇼츠:"shorts", 유튜브쇼츠:"shorts", youtube:"youtube", 유튜브:"youtube", instagram:"instagram", 인스타:"instagram", 인스타그램:"instagram", threads:"threads", 스레드:"threads", cafe:"cafe", 카페:"cafe", 네이버카페:"cafe", facebook:"facebook", 페이스북:"facebook", naverclip:"clip", naver_clip:"clip", 네이버클립:"clip", clip:"clip", 클립:"clip" };
  return map[n] || n;
}
function boardChannel(raw: unknown): string {
  const c = canonicalChannel(raw); const m: Record<string,string> = { blog:"블로그", shorts:"유튜브", youtube:"유튜브", instagram:"인스타", threads:"스레드", cafe:"네이버카페", facebook:"페이스북", clip:"" };
  if (!m[c]) throw new Error("지원하는 콘텐츠 채널을 지정해 주세요."); return m[c];
}
function sanitizeCard(raw: any): any {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("콘텐츠 카드가 필요합니다.");
  const aliases: Record<string,string> = { title:"소재제목", sourceUrl:"출처링크", category:"분류", comment:"한줄코멘트", channel:"채널", format:"형식", status:"상태", titleCandidates:"제목후보", body:"본문", tags:"태그", checkPoints:"확인포인트", publishUrl:"발행URL", publishDate:"발행일", researchMemo:"리서치자료", researchData:"리서치자료" };
  const allowed = ["소재제목","출처링크","분류","한줄코멘트","채널","형식","상태","제목후보","본문","태그","확인포인트","발행URL","발행일","newsId","추천이유","키워드후보","등록자","리서치자료","FAQ질문"];
  const out: any = {};
  for (const [k,v] of Object.entries(raw)) { const field = aliases[k] || k; if (allowed.includes(field)) out[field] = String(v ?? "").slice(0, field === "본문" || field === "리서치자료" ? 45000 : 8000); }
  if (out["상태"] !== undefined && !BOARD_STATUSES.includes(out["상태"])) throw new Error("콘텐츠 상태는 소재 대기/작업중/발행 대기/발행 완료 중 하나입니다.");
  if (out["채널"] !== undefined) out["채널"] = boardChannel(out["채널"]);
  for (const k of ["출처링크","발행URL"]) if (out[k]) { try { const u = new URL(out[k]); if (!["http:","https:"].includes(u.protocol) || u.username || u.password) throw new Error(); } catch { throw new Error("올바른 공개 URL을 입력해 주세요."); } }
  return out;
}
async function publicListingCards(sb: SupabaseClient, listingId: string, channels: unknown, exactTest = false): Promise<any[]> {
  const { data: l, error } = await sb.from("listings").select("id,title,address,display_address,area_m2,area_py,sale_price,deposit,monthly_rent,resource_id,data").eq("id", listingId).single();
  if (error || !l || (isTestRecord(JSON.stringify(l)) && !(exactTest && String(l.title||"").startsWith("[테스트]")))) throw new Error("콘텐츠로 만들 매물을 찾을 수 없습니다.");
  if(exactTest && !String(l.title||"").startsWith("[테스트]")) throw new Error("테스트 콘텐츠는 정확한 테스트 매물 ID만 허용됩니다.");
  const d: any = l.data && typeof l.data === "object" ? l.data : {};
  let snap: any = d.import_unit_snapshot || {};
  if (!Object.keys(snap).length && l.resource_id) {
    const { data: resource } = await sb.from("drive_resources").select("name").eq("id", l.resource_id).maybeSingle();
    if (resource?.name) { const { data: b } = await sb.from("buildings").select("units").eq("name", resource.name).maybeSingle(); snap = (b?.units || []).find((u: any) => u.listing_id === l.id) || {}; }
  }
  // Explicit public-field projection, never spread listing.data or any model-supplied copy.
  const publicText=(v:unknown)=>String(v||"").replace(/(?:\+82[- .]?)?0?1[016789][- .]?\d{3,4}[- .]?\d{4}|0\d{1,2}[- .]\d{3,4}[- .]\d{4}|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,"[연락처 제외]");
  const title = publicText(l.title || d.title || "매물 안내").slice(0,300);
  const location = publicText(l.display_address || l.address || "");
  const positiveArea=(...values:unknown[]):number|null=>{ for(const v of values) { const n=Number(v); if(Number.isFinite(n)&&n>0) return n; } return null; };
  const sourcePy=positiveArea(l.area_py,d.exclusiveAreaPy,d.areaPy,snap["전용_평"]);
  const sourceSqm=positiveArea(l.area_m2,d.exclusiveAreaM2,d.areaM2,snap["전용_m2"]);
  const py=sourcePy ?? (sourceSqm ? Number((sourceSqm/3.3058).toFixed(2)) : null);
  const sqm=sourceSqm ?? (sourcePy ? Number((sourcePy*3.3058).toFixed(2)) : null);
  const url = REALTY_BASE + "detail.html?id=" + encodeURIComponent(l.id);
  const lines = [title, location, [sqm ? sqm+"㎡" : "",py ? py+"평" : ""].filter(Boolean).join(" / ")];
  for (const [label,value] of [["매매/분양",parseMoneyToMan(d.salePrice ?? l.sale_price ?? d.presalePrice,"won") ?? parseMoneyToMan(snap["현_매매가격"] ?? snap["분양금액"],"man")],["보증금",parseMoneyToMan(d.deposit ?? l.deposit,"won") ?? parseMoneyToMan(snap["현_보증금"] ?? snap["보증금"],"man")],["월세",parseMoneyToMan(d.monthlyRent ?? l.monthly_rent,"won") ?? parseMoneyToMan(snap["현_월세"] ?? snap["월차임"],"man")]] as [string,number|null][]) if (value !== null) lines.push(label+": "+fmtMan(value));
  lines.push(url);
  const requested = Array.isArray(channels) ? channels : ["blog","shorts","cafe"];
  const normalized = [...new Set(requested.map(canonicalChannel))];
  if (!normalized.length || normalized.length > 6) throw new Error("콘텐츠 채널은 1~6개를 지정해 주세요.");
  return normalized.map(channel => ({ "소재제목": title, "출처링크":url, "채널":boardChannel(channel), "형식":channel === "shorts" ? "모션그래픽" : "글", "상태":"소재 대기", "본문":lines.filter(Boolean).join("\n"), "newsId":"listing:"+l.id+":"+channel, "리서치자료":"listing_id="+l.id+"\nchannel="+channel+"\n"+url, "등록자":"AI" }));
}
async function prepareExternalOps(sb: SupabaseClient, action: PendingAction, userId: string): Promise<PendingAction> {
  await prepareCustomerOperations(sb, action, userId);
  for (let i=0;i<action.operations.length;i++) {
    const op=action.operations[i]; if (!EXTERNAL_TYPES.has(op.action_type)) continue;
    const raw=op.payload || {}; const p: any = { requestId: action.id+":"+i };
    if (op.action_type === "listing_content_create") { p.listing_id=String(raw.listing_id || ""); p.channels=Array.isArray(raw.channels)?raw.channels:["blog","shorts","cafe"]; p.cards=await publicListingCards(sb,p.listing_id,p.channels,raw.testMode===true); if(raw.testMode===true) p.testMode=true; action.preview_lines.push(...p.cards.map((c:any)=>c["소재제목"]+" · "+c["채널"]+" · 소재 대기")); }
    else if (op.action_type === "scheduler_upsert") {
      const patch:any=raw.task && typeof raw.task === "object" && !Array.isArray(raw.task) ? raw.task : {};
      const id=String(patch.id || "ai-"+action.id+"-"+i);
      const exactTest=raw.testMode===true;
      const before=patch.id?await externalGet("scheduler",id,false,exactTest):null;
      const merged:any={...before,...patch}; const task:any={id};
      // Only writable scheduler fields; version/calendar/audit metadata stays bridge-owned.
      for(const key of ["title","date","time","endTime","kind","category","brand","channel","stage","publishDate","priority","status","repeat","notes","url"]) if(merged[key]!==undefined) task[key]=merged[key];
      task.category ||= "content"; task.brand ||= "hitop";
      if (task.category === "content") { const c=canonicalChannel(task.channel || "other"); task.channel=["blog","shorts","youtube","instagram","other"].includes(c)?c:"other"; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(task.date || "") || !String(task.title || "").trim()) throw new Error("일정 제목과 날짜가 필요합니다.");
      if(exactTest) { if(!String(task.title||"").startsWith("[테스트]")) throw new Error("테스트 일정은 제목이 [테스트]로 시작해야 합니다."); p.testMode=true; p.includeTests=true; }
      p.task=task; p.expectedVersion=before?.version || 0;
      action.preview_lines.push(task.date+" · "+task.title+" · "+task.brand+" · "+(task.channel||task.category||""));
    } else {
      const info=op.action_type === "content_info_upsert"; p.id=String(raw.id || ""); const before=p.id?await externalGet("board",p.id,info):null;
      if (p.id && !before) throw new Error("수정할 콘텐츠를 찾을 수 없습니다.");
      if (info) { p.info={}; for(const k of ["title","date","type","summary","body","items","questions","status"]) if((raw.info as any)?.[k]!==undefined) p.info[k]=(raw.info as any)[k]; if(p.info.status && !["활성","보관","숨김"].includes(p.info.status)) throw new Error("정보함 상태를 확인해 주세요."); if(p.id && Object.keys(p.info).some(k=>k!=="status")) throw new Error("기존 정보함은 상태 변경만 지원합니다. 내용을 새로 등록해 주세요."); if(!p.id) { if(p.info.status && p.info.status!=="활성") throw new Error("새 정보는 활성 상태로 등록됩니다. 등록 후 상태를 변경해 주세요."); if(!p.info.body && p.info.summary) p.info.body=String(p.info.summary); delete p.info.summary; delete p.info.status; p.info.type ||= "리서치"; p.info.date ||= kstToday(); if(!p.info.title) throw new Error("정보함 제목이 필요합니다."); } }
      else { p.card=sanitizeCard(raw.card); if(!p.id) { p.card["상태"] ||= "소재 대기"; p.card["채널"] ||= "블로그"; if(!p.card["소재제목"]) throw new Error("소재 제목이 필요합니다."); } }
      p.expectedUpdatedAt=before?(info?before.updatedAt:before["수정일"]):null; if(before && !p.expectedUpdatedAt) throw new Error("콘텐츠 수정 시각을 확인할 수 없습니다.");
      action.preview_lines.push(info?"정보함: "+(p.info.title||before?.title)+" · "+(p.info.status||before?.status||"활성"):"콘텐츠: "+(p.card["소재제목"]||before?.["소재제목"])+" · "+(p.card["상태"]||before?.["상태"]));
    }
    op.payload=p; p.bridge_signature=await signExternal(op,userId);
  }
  return action;
}
function trustedReceipt(r: any, system: BridgeSystem, requestId?: string): BridgeReceipt {
  const v=r?.receipt;
  if (!v || v.system!==system || !v.id || typeof v.requestId!=="string" || (requestId && v.requestId!==requestId) || !("before" in v) || !("after" in v)) throw new Error("외부 저장 확인 영수증이 올바르지 않습니다. 작업 기록을 확인해 주세요.");
  return v;
}
async function externalRevertState(orig: any): Promise<{receipt:BridgeReceipt; current:any; system:BridgeSystem}> {
  const system=EXTERNAL_TABLES[orig.target_table]; const receipt=trustedReceipt({receipt:orig.after_data?.bridge_receipt},system);
  if (String(receipt.id)!==String(orig.target_id)) throw new Error("저장된 외부 영수증 대상이 다릅니다.");
  const exactTest=String(receipt.after?.title || receipt.after?.["소재제목"] || "").startsWith("[테스트]");
  const current=await externalGet(system,receipt.id,orig.target_table==="external_content_info",exactTest);
  if (stableJSON(current)!==stableJSON(receipt.after)) throw new Error("저장 후 변경된 항목은 되돌릴 수 없습니다. 현재 내용을 다시 확인해 주세요.");
  return {receipt,current,system};
}


// Last complete calendar week in KST. Historical transitions come only from audit records.
async function toolWeeklyReport(sb: SupabaseClient) {
  const today=kstToday(); const day=new Date(today+"T00:00:00Z").getUTCDay(); const to=addDays(today,-((day+6)%7)); const from=addDays(to,-7);
  const start=from+"T00:00:00+09:00", end=to+"T00:00:00+09:00";
  async function scan(table:string, range=false):Promise<any> {
    let all:any[]=[];
    try { for(let offset=0;offset<20000;offset+=1000) { let q=sb.from(table).select("*"); if(range) q=q.gte("created_at",start).lt("created_at",end); const r=await q.order("id").range(offset,offset+999); if(r.error) return {available:false,rows:[],reason:"조회 불가"}; all.push(...(r.data||[])); if((r.data||[]).length<1000) return {available:true,rows:cleanExternal(all),testIds:all.filter(r=>isTestRecord(JSON.stringify(r))).map(r=>r.id)}; } return {available:false,rows:cleanExternal(all),reason:"조회 한도 초과"}; } catch { return {available:false,rows:[],reason:"조회 불가"}; }
  }
  const [listings,contracts,ads,customers,links,logs]=await Promise.all([scan("listings"),scan("contracts"),scan("ad_posts"),scan("customers"),scan("customer_listing_links"),scan("ai_assistant_logs",true)]);
  const inWeek=(x:any)=>{const n=Date.parse(x||"");return n>=Date.parse(start)&&n<Date.parse(end);};
  const testListingIds=new Set(listings.testIds || []);
  // cleanExternal already removed test rows; use only known clean entities for linked events.
  const listingIds=new Set(listings.rows.map((x:any)=>x.id)); const customerIds=new Set(customers.rows.map((x:any)=>x.id));
  const validLogs=logs.rows.filter((x:any)=>!isTestRecord(x.user_message,x.summary,JSON.stringify(x.before_data),JSON.stringify(x.after_data)) && (!x.target_id || !testListingIds.has(x.target_id)));
  const metric=(source:any,count:number,note="")=>({count:source.available?count:null,coverage:source.available?(note||"원본 기록 집계"):"unavailable",note:source.available?note:source.reason});
  const added=(src:any)=>src.rows.filter((r:any)=>inWeek(r.created_at)).length;
  const transition=(table:string, predicate:(b:any,a:any)=>boolean)=>validLogs.filter((r:any)=>r.target_table===table && !r.reverted_at && predicate(r.before_data,r.after_data?.record || r.after_data)).length;
  const completed=transition("listings",(b,a)=>!!a&&a.status==="거래완료"&&b?.status!=="거래완료");
  // Publication dates are the sheet source of truth, not AI-only transitions.
  let publishedMetric:any;
  try {
    // Bridge from/to filters 수정일, so fetch all completed cards then filter 발행일 locally.
    const result=await externalRead("board","list",{status:"발행 완료"});
    const cards=bridgeRows(result,"board");
    if(!Array.isArray(cards)) throw new Error("INVALID_BOARD_LIST");
    const count=cleanExternal(cards).filter((card:any)=>{ const date=String(card["발행일"]||"").slice(0,10); return card["상태"]==="발행 완료" && /^\d{4}-\d{2}-\d{2}$/.test(date) && date>=from && date<to; }).length;
    publishedMetric={count,coverage:"sheet-publish-date/current-status",note:"시트 발행일·현재 발행 완료 상태 기준, 상태 변경 이력 전체 아님"};
  } catch {
    publishedMetric={count:null,coverage:"unavailable",note:"콘텐츠 보드 조회 불가: 발행 건수를 확인할 수 없음"};
  }
  const live=ads.rows.filter((a:any)=>a.status==="live"&&listings.rows.some((l:any)=>l.id===a.listing_id&&l.status==="거래완료")).length + listings.rows.filter((l:any)=>l.status==="거래완료"&&l.is_public).length;
  const metrics={
    new_listings:metric(listings,added(listings)), new_contracts:metric(contracts,contracts.rows.filter((r:any)=>inWeek(r.created_at)&&(!r.listing_id||!testListingIds.has(r.listing_id))).length),
    balance_scheduled:metric(contracts,contracts.rows.filter((r:any)=>r.start_date>=from&&r.start_date<to&&!r.deleted_at&&(!r.listing_id||listingIds.has(r.listing_id))).length,"잔금/입주 예정일 기준, 실수령 완료 아님"),
    balance_completed:{count:null,coverage:"unavailable",note:"실제 잔금 수령 완료 일시 이력이 없음"},
    completed_listings:metric(logs,completed,"tracked-only: AI 감사로그의 거래완료 전환만 집계, updated_at 사용 안 함"),
    ads_added:metric(logs,transition("ad_posts",(b,a)=>!b&&!!a)+transition("listings",(b,a)=>!!b&&!b.is_public&&a?.is_public),"tracked-only: AI 감사로그 신규 광고/홈페이지 공개 전환"),
    ads_ended:metric(logs,transition("ad_posts",(b,a)=>b?.status!=="ended"&&a?.status==="ended")+transition("listings",(b,a)=>b?.is_public&&!a?.is_public),"tracked-only: AI 감사로그 종료/비공개 전환"),
    completed_but_live:metric({available:ads.available&&listings.available},live,"현재 시점 점검, 지난주 말 상태 아님"),
    customers_added:metric(customers,added(customers)),
    customer_links:metric(links,links.rows.filter((r:any)=>inWeek(r.created_at)&&customerIds.has(r.customer_id)&&listingIds.has(r.listing_id)).length),
    content_published:publishedMetric,
    chatbot_processed:metric(logs,validLogs.length,"tracked-only: 저장/되돌리기 감사로그 건수, 읽기 대화는 기록되지 않음")
  };
  const labels:Record<string,string>={new_listings:"새 매물",new_contracts:"새 계약",balance_scheduled:"잔금·입주 예정",balance_completed:"잔금 수령 완료",completed_listings:"거래완료 매물",ads_added:"광고 추가",ads_ended:"광고 종료",completed_but_live:"거래완료 후 광고 게시중(현재)",customers_added:"새 고객",customer_links:"고객-매물 연결",content_published:"콘텐츠 발행",chatbot_processed:"챗봇 처리 기록"};
  const text=["지난주 업무 보고 ("+from+" ~ "+addDays(to,-1)+", 한국시간)",...Object.entries(metrics).map(([k,v]:any)=>labels[k]+": "+(v.count===null?"확인 불가":v.count+"건")+(v.note?" ["+v.note+"]":""))].join("\n");
  return {ok:true,from,to,start_inclusive:start,end_exclusive:end,timezone:"Asia/Seoul",metrics,report_text:text};
}

// ===== Gemini Function Declarations (1~12단계 전체 도구) =====
const FUNCTION_DECLARATIONS = [
  {name:"search_content_schedule",description:"Google Drive 콘텐츠 스케줄러 일정 조회. 콘텐츠 일정과 업무일지 일정은 다릅니다.",parameters:{type:"OBJECT",properties:{id:{type:"STRING"},from:{type:"STRING"},to:{type:"STRING"},query:{type:"STRING"}}}},
  {name:"search_content_board",description:"콘텐츠 보드 카드 조회. 상태: 소재 대기/작업중/발행 대기/발행 완료.",parameters:{type:"OBJECT",properties:{id:{type:"STRING"},status:{type:"STRING",enum:BOARD_STATUSES},query:{type:"STRING"},from:{type:"STRING"},to:{type:"STRING"}}}},
  {name:"search_content_info",description:"콘텐츠 정보함 조회. 상태 활성/보관/숨김. 생성/상태변경은 propose_action content_info_upsert 확인 필요.",parameters:{type:"OBJECT",properties:{status:{type:"STRING",enum:["활성","보관","숨김"]},query:{type:"STRING"}}}},
  {name:"get_weekly_report",description:"지난 완료 주 월요일 00:00 KST부터 이번 월요일 00:00 KST까지의 업무 보고. 추적된 감사로그/조회 불가 범위를 명시.",parameters:{type:"OBJECT",properties:{}}},

  {
    name: "search_listings",
    description: "매물(listings)과 분양 호실(buildings.units)을 통합 검색하고 수익률을 계산합니다. 건물명·별칭·호실·층·업종·가져온 사람·금액대·면적·등록일 조건 검색 및 대출 포함 수익률 계산을 모두 지원합니다.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "검색어 (건물명, 별칭/줄임말, 호실, 업종, 키워드)" },
        location: { type: "STRING", description: "지역명 (예: 운정, 야당, 법조타운, 파주)" },
        brought_by: { type: "STRING", description: "가져온 사람 또는 분양 담당자 이름 (예: 최연석)" },
        category: { type: "STRING", description: "매물 종류 (상가, 공장, 창고, 토지, 오피스텔, 아파트 등)" },
        deal_type: { type: "STRING", description: "거래 형태 (매매, 월세, 전세, 분양 등)" },
        status: { type: "STRING", description: "매물 상태 (광고중, 진행중, 거래완료 등)" },
        floor: { type: "STRING", description: "층 (예: 1층, 2층, 8층)" },
        business_type: { type: "STRING", description: "현재 임차 업종 (예: 수학학원, 카페, 병원)" },
        presale_only: { type: "BOOLEAN", description: "분양 매물만 조회할지 여부" },
        max_price_man: { type: "NUMBER", description: "최대 매매가/분양가 (만원 단위, 5억=50000)" },
        min_price_man: { type: "NUMBER", description: "최소 매매가/분양가 (만원 단위)" },
        min_monthly_rent_man: { type: "NUMBER", description: "최소 월세 (만원 단위, 200만원=200)" },
        max_monthly_rent_man: { type: "NUMBER", description: "최대 월세 (만원 단위)" },
        min_area_py: { type: "NUMBER", description: "최소 전용면적 (평)" },
        max_area_py: { type: "NUMBER", description: "최대 전용면적 (평)" },
        min_yield_pct: { type: "NUMBER", description: "최소 수익률 %" },
        loan_pct: { type: "NUMBER", description: "대출 비율 % (예: 60)" },
        loan_rate: { type: "NUMBER", description: "대출 연 금리 % (예: 4.5)" },
        created_from: { type: "STRING", description: "등록 시작일 YYYY-MM-DD" },
        created_to: { type: "STRING", description: "등록 종료일 YYYY-MM-DD" },
        sort_by: { type: "STRING", description: "'yield' 또는 'recent'" },
        limit: { type: "NUMBER", description: "최대 반환 건수" },
      },
    },
  },
  {
    name: "match_customer_and_listings",
    description: "손님 조건에 맞는 매물을 찾거나('OO 손님한테 맞는 매물 찾아줘'), 특정 매물에 맞는 손님을 찾습니다('이 매물에 맞는 손님 찾아줘'). 기존 연결 상태(후보/안내함/관심/거절)도 함께 반환합니다.",
    parameters: {
      type: "OBJECT",
      properties: {
        customer_id: { type: "STRING", description: "고객 ID (알고 있을 때)" },
        customer_query: { type: "STRING", description: "고객 이름·전화번호·조건 검색어" },
        listing_id: { type: "STRING", description: "매물 ID (알고 있을 때)" },
        listing_query: { type: "STRING", description: "매물명·건물명·호실 검색어" },
        limit: { type: "NUMBER", description: "최대 후보 건수 (기본 8)" },
      },
    },
  },
  {
    name: "format_client_summary",
    description: "대표님이 '이거 손님한테 보낼 수 있게 정리해줘'라고 요청할 때 소유주·고객 개인정보와 내부 메모를 완전히 빼고 하이탑부동산 031-949-8969 연락처만 포함한 손님용 정리본(복사·인쇄 가능)을 생성합니다.",
    parameters: {
      type: "OBJECT",
      properties: {
        title: { type: "STRING", description: "정리본 제목 (예: '운정 수익형 분양상가 추천 안내')" },
        listing_ids: { type: "ARRAY", items: { type: "STRING" }, description: "정리할 매물 ID 목록 (앞선 검색에서 찾은 ID)" },
        query: { type: "STRING", description: "ID가 없을 때 검색어" },
        category: { type: "STRING", description: "매물 종류 필터" },
        presale_only: { type: "BOOLEAN", description: "분양 매물만" },
        max_price_man: { type: "NUMBER", description: "최대 금액(만원)" },
        min_monthly_rent_man: { type: "NUMBER", description: "최소 월세(만원)" },
        min_yield_pct: { type: "NUMBER", description: "최소 수익률 %" },
        loan_pct: { type: "NUMBER", description: "대출 비율 % (선택)" },
        loan_rate: { type: "NUMBER", description: "대출 연 금리 % (선택)" },
        sort_by: { type: "STRING", description: "'yield' 또는 'recent'" },
        limit: { type: "NUMBER", description: "최대 건수 (기본 10)" },
      },
    },
  },
  {
    name: "generate_quote",
    description: "상업용 매물 견적서를 A4 세로 인쇄/PDF용으로 생성합니다. 원 분양가와 할인 분양가가 모두 있으면 ① 원 분양가 견적서 ② 할인 분양가 견적서 ③ 원 분양가 vs 할인 분양가 비교표(할인 금액·할인율·수익률 차이) 3장을 만들고, 원하는 장만 골라 출력할 수도 있습니다. 소유주 정보·내부 메모는 자동 제외됩니다.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "건물명·호실·업종 (예: '베델타워 수학학원')" },
        listing_id: { type: "STRING", description: "정확한 매물 ID 또는 건물호실 ID" },
        sheets: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "출력할 장 선택: 'original'(원 분양가), 'discount'(할인 분양가), 'compare'(비교표). 비워두면 가능한 장을 모두 포함합니다.",
        },
        loan_pct: { type: "NUMBER", description: "대출비율 LTV % (기본 60, 대출 제외 시 0)" },
        loan_rate: { type: "NUMBER", description: "대출 연 금리 % (기본 4.5)" },
        acq_tax_rate: { type: "NUMBER", description: "취득세율 % (기본 4.6)" },
        vat_mode: { type: "STRING", description: "부가세 구분: '해당없음' | '별도' | '포함'" },
      },
    },
  },
  {
    name: "get_ad_status",
    description: "7개 플랫폼별 광고 현황, 종료 임박 광고, 거래완료인데 광고가 살아있는 매물을 조회합니다.",
    parameters: {
      type: "OBJECT",
      properties: {
        listing_query: { type: "STRING", description: "특정 매물명/주소 필터" },
        channel: { type: "STRING", description: "플랫폼 코드 또는 한글명" },
        status: { type: "STRING", description: "광고 상태 (todo, live, take_down, ended)" },
        expiring_within_days: { type: "NUMBER", description: "종료 임박 기준 일수" },
      },
    },
  },
  {
    name: "search_contracts",
    description: "계약관리에서 계약일·중도금일·잔금일·임대차 만료일·금액을 조회합니다.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "호실, 건물명, 위치, 당사자명" },
        status: { type: "STRING", description: "'ing' 또는 'done'" },
        upcoming_days: { type: "NUMBER", description: "오늘부터 N일 이내 일정만" },
        date_from: { type: "STRING", description: "시작일 YYYY-MM-DD" },
        date_to: { type: "STRING", description: "종료일 YYYY-MM-DD" },
      },
    },
  },
  {
    name: "search_diary_and_schedule",
    description: "업무일지·일정과 고객 연결 3개 항목을 조회합니다. 기존 일지를 고객에게 연결하려면 이 검색의 일지 ID와 search_customers의 고객 ID로 diary_customer_link 확인 카드를 만드세요. customer_link_create는 매물 연결 전용입니다.",
    parameters: {
      type: "OBJECT",
      properties: {
        date_from: { type: "STRING", description: "시작일 YYYY-MM-DD" },
        date_to: { type: "STRING", description: "종료일 YYYY-MM-DD" },
        schedule_only: { type: "BOOLEAN", description: "스케줄 일정만 필터링" },
        query: { type: "STRING", description: "검색 키워드" },
        status: { type: "STRING", description: "normal, important, later, done" },
        include_board_notes: { type: "BOOLEAN", description: "보드 메모 포함 여부" },
      },
    },
  },
  {
    name: "search_customers",
    description: "이름이 나오면 전화번호를 다시 묻기 전에 반드시 조회. 황진순 대표/대표이사는 황진순으로 검색. 기존 고객의 ID·정식 이름·전화번호를 반환하며 동명이인은 선택이 필요합니다. 신규 등록 전 이름 또는 전화 중복도 확인하세요.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "고객명, 전화번호, 지역, 메모" },
        property_category: { type: "STRING", description: "공장창고, 상가사무실, 토지, 주거용, 기타" },
        status: { type: "STRING", description: "진행 상태" },
        find_matching_listings: { type: "BOOLEAN", description: "조건에 맞는 매물도 함께 찾을지" },
      },
    },
  },
  {
    name: "get_activity_logs",
    description: "AI 비서가 처리한 작업 로그를 조회합니다. ('오늘 처리한 거 보여줘' 등에 사용)",
    parameters: {
      type: "OBJECT",
      properties: {
        date_from: { type: "STRING", description: "시작일 YYYY-MM-DD (기본 오늘)" },
        date_to: { type: "STRING", description: "종료일 YYYY-MM-DD (기본 오늘)" },
        limit: { type: "NUMBER", description: "최대 건수" },
      },
    },
  },
  {
    name: "get_summary_report",
    description: "오늘 일정, 어제 미처리 메모, 이번 주 계약/중도금/잔금, 광고 현황, 이번 주 새 매물 전체 요약 보고를 조회합니다.",
    parameters: { type: "OBJECT", properties: {} },
  },
  {
    name: "get_morning_briefing",
    description: "아침 브리핑('브리핑 다시 보여줘', '오늘 브리핑')을 조회합니다. 오늘 일정·손님 약속, 오늘/이번 주 계약·중도금·잔금, 곧 끝나는 광고 및 거래완료 광고 경고, 어제 미처리 메모, 새 손님-매물 연결 후보 5가지를 모두 가져옵니다.",
    parameters: { type: "OBJECT", properties: {} },
  },
  {
    name: "propose_action",
    description: "DB에 저장·수정·거래완료·광고등록/종료·계약등록·일정추가·고객등록/연결을 수행하기 전에 대표님께 [저장/수정/취소] 확인 카드를 생성합니다. 절대로 바로 저장하지 말고 이 함수로 확인 카드를 만드세요.",
    parameters: {
      type: "OBJECT",
      properties: {
        target_program: { type: "STRING", description: "대상 프로그램 표시 (예: '업무일지 + 매물관리', '계약관리 + 스케줄', '광고관리', '고객관리')" },
        title: { type: "STRING", description: "확인 카드 제목 (예: '새 매물과 업무일지를 이렇게 저장할까요?')" },
        preview_lines: { type: "ARRAY", items: { type: "STRING" }, description: "대표님이 확인할 항목 줄 목록 (쉬운 한국어)" },
        requires_double_confirm: { type: "BOOLEAN", description: "거래완료·광고종료·계약수정·삭제 등 되돌리기 어려운 작업이면 true" },
        warning_note: { type: "STRING", description: "주의 안내 문구 (선택)" },
        operations: {
          type: "ARRAY",
          description: "승인 후 실행할 작업 목록",
          items: {
            type: "OBJECT",
            properties: {
              action_type: {
                type: "STRING",
                enum: ["diary_create","schedule_create","memo_create","listing_create","listing_update","listing_complete","ad_upsert","ad_end","contract_create","contract_update","customer_create","customer_link_create","diary_customer_link","alias_upsert","alias_delete","scheduler_upsert","content_card_upsert","content_info_upsert","listing_content_create"],
                description: "diary_customer_link:{diary_id,customer_id} 기존 일지의 customer_id/name/phone만 변경, 본문/추가 연락처 유지. diary_create/schedule_create:{customer_id?,customer_name?,mentioned_customer_names?:[],customer_connection?:none,customer_create_op_index?:앞선 customer_create의 0부터 시작하는 작업번호}; 인물 이름은 먼저 고객 검색, 정식 이름·전화 자동 보강, 연결 확인 필수. customer_create는 이름/전화 중복 차단. customer_link_create는 고객-매물 연결 전용. scheduler_upsert:{task:{id?,title,date,category:content,channel:blog|shorts|youtube|instagram|other,brand:hitop},expectedVersion?}; content_card_upsert:{id?,card:{소재제목,채널,상태,본문,발행URL},expectedUpdatedAt?}; content_info_upsert:{id?,info:{title,type,date,body,items,status},expectedUpdatedAt?}; listing_content_create:{listing_id,channels:[blog,shorts,cafe]}. 모든 저장은 확인 후 execute만 가능.",
              },
              payload: {
                type: "OBJECT",
                description: "작업별 파라미터 객체. 금액은 만원 숫자(예: 5억=50000, 월세 200만=200), 날짜는 YYYY-MM-DD. listing_update/listing_complete/ad_upsert/ad_end/contract_update는 먼저 조회해서 얻은 정확한 ID(listing_id, contract_id 등)를 반드시 넣어야 함.",
              },
            },
            required: ["action_type", "payload"],
          },
        },
      },
      required: ["target_program", "title", "preview_lines", "operations"],
    },
  },
  {
    name: "propose_revert",
    description: "대표님이 '방금 거 취소해줘', '오늘 10시에 한 거 되돌려줘' 등 이전 작업을 되돌리려 할 때 확인 카드를 생성합니다. 실행 전 반드시 이 도구로 되돌리기 확인 카드를 띄우세요.",
    parameters: {
      type: "OBJECT",
      properties: {
        log_ids: { type: "ARRAY", items: { type: "STRING" }, description: "되돌릴 ai_assistant_logs.id 목록 (비어 있으면 가장 최근 미되돌림 작업 1건 선택)" },
        reason: { type: "STRING", description: "대표님 요청 요약" },
      },
    },
  },
];

async function buildRevertPendingAction(sb: SupabaseClient, logIds?: string[], reason?: string): Promise<PendingAction> {
  let rows: any[] = [];
  if (Array.isArray(logIds) && logIds.length) {
    const { data } = await sb.from("ai_assistant_logs").select("*").in("id", logIds).is("reverted_at", null).neq("action_type", "revert").order("created_at", { ascending: false });
    rows = data || [];
  } else {
    const { data } = await sb.from("ai_assistant_logs").select("*").is("reverted_at", null).neq("action_type", "revert").order("created_at", { ascending: false }).limit(1);
    rows = data || [];
  }
  if (!rows.length) {
    throw new Error("되돌릴 수 있는 최근 작업 기록이 없어요. (이미 되돌렸거나 저장된 내역이 없습니다)");
  }
  rows = rows.filter((r) => !isTestRecord(r.user_message,r.summary) || (Array.isArray(logIds) && logIds.includes(r.id)));
  for (const r of rows) {
    if(EXTERNAL_TABLES[r.target_table]) await externalRevertState(r);
    if(r.action_type === "diary_customer_link") await diaryLinkUndoState(sb, r);
  }
  const preview = rows.map((r) => {
    const tm = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(r.created_at));
    const modeLabel = r.action_type === "diary_customer_link" ? "고객 연결 3개 항목만 복원, 본문·추가 연락처 유지" : r.before_data ? "이전 값으로 복원" : "신규 등록 취소(상태변경/휴지통)";
    return `[${tm}] ${r.summary} (${r.target_table} · ${modeLabel})`;
  });
  return {
    id: crypto.randomUUID(),
    target_program: "↩️ 되돌리기 확인",
    title: reason ? `되돌리기 확인: ${reason}` : "아래 작업을 되돌릴까요?",
    preview_lines: preview,
    requires_double_confirm: true,
    warning_note: "되돌린 내역도 작업 로그에 함께 남습니다.",
    operations: rows.map((r) => ({ action_type: "revert_log", payload: { log_id: r.id } })),
  };
}

async function callGemini(contents: unknown[], systemText: string) {
  const errs: string[] = [];
  for (const model of GEMINI_MODELS) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemText }] },
            contents,
            tools: [{ functionDeclarations: FUNCTION_DECLARATIONS }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 4096 },
          }),
          signal: AbortSignal.timeout(35000),
        },
      );
      const data = await res.json();
      if (!res.ok || data.error) { errs.push(`${model}(${res.status}): ${data?.error?.message || "오류"}`); continue; }
      return { data, model };
    } catch (e) {
      errs.push(`${model}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  throw new Error(errs.join(" | "));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== "POST") return jsonResponse({ error: "POST 요청만 지원합니다." }, 405);

  // 8단계: 예약 발송(pg_cron)은 관리자 JWT 없이 x-cron-secret으로만 접근
  if (req.headers.get("x-cron-secret")) {
    try {
      const cb = await req.clone().json().catch(() => ({}));
      return await handleCron(req, String(cb?.kind || ""));
    } catch {
      return jsonResponse({ error: "cron failed" }, 500);
    }
  }

  const auth = await verifyAdmin(req);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);

  let body: { settings?: Record<string, unknown>; aliases?: Record<string, unknown>; mode?: string; message?: string; history?: { role: string; text: string }[]; pending_action?: PendingAction; user_message?: string; log_ids?: string[]; system?: BridgeSystem; op?: string; args?: Record<string,unknown>; action?: Record<string,unknown> };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "요청 형식이 올바르지 않아요." }, 400);
  }

  if (body.mode === "ping") {
    return jsonResponse({ ok: true, admin: true, email: auth.user.email, today: kstToday(), stage: 17 });
  }

  // Authenticated read-only preparation: produces the normal signed confirmation card, never writes.
  if(body.mode === "prepare_action") {
    try {
      const input=body.action;
      if(!input || typeof input!=="object" || Array.isArray(input) || JSON.stringify(input).length>65000) throw new Error("확인할 작업 내용을 입력해 주세요.");
      const operations=input.operations;
      if(!Array.isArray(operations) || !operations.length || operations.length>6 || operations.some((op:any)=>!op || !(EXTERNAL_TYPES.has(op.action_type) || op.action_type === "diary_customer_link") || !op.payload || typeof op.payload!=="object" || Array.isArray(op.payload))) throw new Error("외부 콘텐츠 또는 기존 일지 고객 연결 작업 1~6개만 준비할 수 있습니다.");
      const pending=await prepareExternalOps(auth.sb,await enrichProposedAction(auth.sb,input),auth.user.id);
      return jsonResponse({ok:true,reply:"저장 전 아래 확인 카드를 확인해 주세요.",pending_action:pending});
    } catch(e) { return jsonResponse({error:e instanceof Error?e.message:"확인 카드 준비 실패"},400); }
  }

  // Read-only diagnostics: never accepts write operations or arbitrary URLs.
  if(body.mode === "bridge_diagnostics") {
    try { const system=body.system; const op=String(body.op || "list"); if(!["scheduler","board"].includes(String(system)) || !["list","get","listInfo"].includes(op) || (system==="scheduler"&&op==="listInfo")) return jsonResponse({error:"조회 작업만 허용됩니다."},400); return jsonResponse(await externalRead(system as BridgeSystem,op,body.args||{})); }
    catch(e) { return jsonResponse({error:e instanceof Error?e.message:"외부 조회 실패"},400); }
  }
  if(body.mode === "weekly_report" || (body.mode !== "execute" && /지난주\s*(?:업무\s*)?보고/.test(String(body.message||"")))) {
    try { const r=await toolWeeklyReport(auth.sb); return jsonResponse({...r,reply:r.report_text,tools_used:["get_weekly_report"]}); } catch { return jsonResponse({error:"주간 보고를 조회할 수 없습니다."},500); }
  }
  // ===== 8·11단계: 미리 알림 화면 / 알림·별칭 설정 =====
  if (body.mode === "alerts") {
    try {
      const rules = await loadRules(auth.sb);
      const b = await toolGetMorningBriefing(auth.sb, []);
      const rem = collectReminders(b, rules);
      const text = rem.all.length
        ? `🔔 **미리 알림 (${rem.all.length}건)**\n` + rem.all.map((l) => "- " + l).join("\n")
        : "🔔 지금 설정된 시점(잔금·중도금·광고 종료)에 해당하는 미리 알림이 없습니다.";
      return jsonResponse({ ok: true, alert_text: text, count: rem.all.length, rules });
    } catch (e) {
      return jsonResponse({ error: e instanceof Error ? e.message : String(e) }, 500);
    }
  }
  if (body.mode === "settings_get") {
    const [rules, aliases] = await Promise.all([loadRules(auth.sb), loadAliases(auth.sb)]);
    return jsonResponse({ ok: true, rules, aliases });
  }
  if (body.mode === "settings_save") {
    try {
      const patch: Record<string, unknown> = { updated_by: auth.user.email };
      let nextRules: AlertRules | undefined;
      let nextAliases: Record<string, string> | undefined;
      if (body.settings && typeof body.settings === "object") {
        const cur = await loadRules(auth.sb);
        nextRules = sanitizeRules(body.settings, cur);
        patch.alert_rules = nextRules;
      }
      if (body.aliases && typeof body.aliases === "object") {
        nextAliases = sanitizeAliases(body.aliases);
        patch.aliases = nextAliases;
      }
      const { error } = await auth.sb.from("ai_assistant_settings").update(patch).eq("key", "default");
      if (error) return jsonResponse({ error: "설정 저장에 실패했어요: " + error.message }, 400);
      return jsonResponse({
        ok: true,
        rules: nextRules ?? await loadRules(auth.sb),
        aliases: nextAliases ?? await loadAliases(auth.sb),
      });
    } catch (e) {
      return jsonResponse({ error: e instanceof Error ? e.message : String(e) }, 500);
    }
  }

  // ===== 7단계: 아침 브리핑 즉시 조회 (첫 화면 자동 표시 / 버튼 클릭용) =====
  if (body.mode === "briefing") {
    try {
      const bLinks: LinkItem[] = [];
      const b = await toolGetMorningBriefing(auth.sb, bLinks);
      const uniq: LinkItem[] = [];
      const seen = new Set<string>();
      for (const l of bLinks) { if (l.url && !seen.has(l.url)) { seen.add(l.url); uniq.push(l); } }
      return jsonResponse({ ok: true, ...b, links: uniq.slice(0, 6) });
    } catch (e) {
      return jsonResponse({ error: e instanceof Error ? e.message : String(e) }, 500);
    }
  }

  // ===== [되돌리기] 버튼 클릭 시 확인 카드 생성 =====
  if (body.mode === "prepare_revert") {
    try {
      const pending = await buildRevertPendingAction(auth.sb, body.log_ids, "방금 저장한 작업 되돌리기");
      return jsonResponse({ ok: true, reply: "되돌리기 전에 아래 내용을 확인해 주세요.", pending_action: pending });
    } catch (e) {
      return jsonResponse({ error: e instanceof Error ? e.message : String(e) }, 400);
    }
  }

  // ===== 승인된 확인 카드 실제 저장 실행 =====
  if (body.mode === "execute") {
    if (!body.pending_action || !Array.isArray(body.pending_action.operations) || !body.pending_action.operations.length) {
      return jsonResponse({ error: "실행할 저장 항목이 없어요." }, 400);
    }
    try {
      const exec = await executePendingAction(auth.sb, auth.user, body.pending_action, String(body.user_message || body.pending_action.title || ""));
      return jsonResponse(exec);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return jsonResponse({ error: msg }, 400);
    }
  }

  const listingContentMatch=String(body.message||"").match(/매물\s*ID\s*([A-Za-z0-9_:-]+)\s+.*콘텐츠\s*카드.*(?:만들|생성)/i);
  if(listingContentMatch) {
    try { const text=String(body.message); const channels=[/블로그|blog/i.test(text)?"blog":"",/쇼츠|shorts/i.test(text)?"shorts":"",/카페|cafe/i.test(text)?"cafe":"",/인스타|instagram/i.test(text)?"instagram":"",/스레드|threads/i.test(text)?"threads":""].filter(Boolean); const pending=await prepareExternalOps(auth.sb,await enrichProposedAction(auth.sb,{title:"매물 콘텐츠 카드 생성 확인",target_program:"콘텐츠 보드",preview_lines:[],operations:[{action_type:"listing_content_create",payload:{listing_id:listingContentMatch[1],channels:channels.length?channels:["blog","shorts","cafe"]}}]}),auth.user.id); return jsonResponse({ok:true,reply:"공개 매물 정보만 사용합니다. 아래 카드를 확인해 주세요.",pending_action:pending,tools_used:["propose_action"]}); } catch(e) { return jsonResponse({error:e instanceof Error?e.message:"카드 준비 실패"},400); }
  }
  if (!GEMINI_API_KEY) return jsonResponse({ error: "GEMINI_API_KEY 시크릿이 설정되지 않았어요." }, 500);
  const message = String(body.message || "").trim();
  if (!message) return jsonResponse({ error: "메시지를 입력해 주세요." }, 400);

  const today = kstToday();
  const systemText = [
    "당신은 하이탑부동산(파주 운정신도시, 대표 공인중개사 주현희, 전화 031-949-8969) 대표님 전용 AI 비서입니다.",
    `오늘 날짜(한국시간): ${today} (${kstWeekday(today)}요일).`,
    "14~17. 콘텐츠 일정은 search_content_schedule, 보드는 search_content_board, 정보함은 search_content_info. 생성/수정/상태변경은 propose_action의 scheduler_upsert/content_card_upsert/content_info_upsert로만 제안. 매물 콘텐츠 카드는 listing_content_create {listing_id,channels:[blog,shorts,cafe]}로 제안하며 임의 원고나 개인정보를 넣지 않는다. 발행 완료 후 광고 등록은 별도 ad_upsert 확인 카드로 다시 제안하고 블로그/카페처럼 기존 광고 채널과 호환 안 되는 채널은 임의 매핑하지 않는다. 지난주 보고 요청은 get_weekly_report를 호출하고 tracked-only/unavailable 표시를 생략하지 않는다.",
    "반드시 아래 규칙을 지키세요:",
    "1. 모든 조회 답변은 반드시 조회 도구를 호출해 실제 DB 결과만 근거로 답하세요. 절대 지어내지 마세요.",
    "2. 저장·수정·거래완료·광고등록/종료·계약등록·일정추가·고객등록/연결은 반드시 `propose_action` 도구로 확인 카드를 만들어야 합니다.",
    "3. 상세정보 질문 규칙: 새 매물 등록(종류, 위치/호실, 면적 ㎡·평, 금액, 보증금/월세, 소유주 연락 메모), 새 계약 등록(계약일, 중도금일/잔금일, 금액), 새 손님 등록(종류, 지역, 면적, 금액대, 용도, 연락 메모) 시 핵심 항목이 비어 있으면 바로 `propose_action`을 호출하지 말고 빠진 항목을 친절하게 먼저 질문하세요. 단, 대표님이 '나중에 입력', '그냥 저장', '일단 등록해줘'라고 하면 비어있는 채로 바로 `propose_action` 확인 카드를 만드세요.",
    "3-1. 업무일지/일정에 이름(이름+대표/대표이사/님 등 포함)이 나오면 전화번호를 다시 묻기 전에 search_customers를 먼저 실제 호출하세요. 예: 황진순 대표는 황진순으로 검색하며 DB 이름이 황진순 대표이사면 그 ID·정식 이름·기존 전화번호로 연결을 제안합니다. 연락처를 추정하거나 고객을 중복 등록하거나 조용히 미연결 저장하지 않습니다. 인물 이름을 mentioned_customer_names에 전달하고 한 명이라도 미확인하면 사용자에게 이름/연결 여부를 확인합니다. 같은 이름 후보가 여러 명이면 선택을 받고 ID로 제안하며 추측하지 않습니다. 확인 카드에 이 고객으로 연결할까요?를 명시합니다. 대표님이 명시적으로 고객 연결 안 함을 선택하면 customer_connection:none으로 기록할 수 있고, 인물이 없는 일반 메모는 연결을 강요하지 않습니다. 역할(임대/임차 등)은 추정하지 않습니다.",
    "3-1a. 같은 확인 카드에서 신규 고객 등록 후 업무일지/일정을 추가할 수 있습니다. customer_create를 먼저 넣고 뒤 diary_create/schedule_create에 customer_create_op_index(0부터 시작하는 앞선 작업 번호)를 지정하세요. 서버는 신규 고객의 정식 이름·전화번호를 확인 카드에 표시하고 저장 후 실제 생성된 ID로 연결합니다. 이름 없는 후속 일지/일정은 앞선 신규 고객이 한 명일 때만 연결하며 여러 명이면 선택이 필요합니다. 기존 고객으로 몰래 바꾸지 않습니다.",
    "3-2. 기존 일지를 연결하려면 search_diary_and_schedule와 search_customers로 각각 정확한 기존 ID를 확인한 후 diary_customer_link:{diary_id,customer_id} 확인 카드를 만드세요. customer_link_create는 매물 연결이므로 일지 연결에 쓰지 마세요. 일지 본문·추가 연락처와 고객 원본은 변경하지 않습니다. 신규 고객은 전화번호를 묻기 전 이름부터 조회하고, customer_create 전 이름 또는 전화 중복을 확인합니다. 후보가 있으면 기존 고객을 제시하고 선택받으며 몰래 새 고객으로 등록하지 않습니다.",
    "3-3. 요청한 기존 일지의 제목·날짜·본문을 대조하세요. 일지가 없거나 대상을 확정할 수 없으면 다른 일지를 대신 선택하지 말고 질문하세요. 고객이 같다는 이유로 서로 다른 일지를 같은 미팅이라고 단정하지 마세요. 이미 같은 고객에게 연결된 일지는 연결 상태만 알려주고 저장 카드를 만들지 않습니다.",
    "4. 기존 매물 수정/거래완료/광고등록·종료/계약수정 전에는 반드시 먼저 `search_listings` 또는 `search_contracts`로 정확한 ID를 조회한 뒤 `propose_action`에 그 ID를 넣으세요.",
    "5. 되돌리기 어려운 작업(거래완료, 광고 종료, 계약 수정, 삭제)은 `requires_double_confirm: true`로 설정하세요. 삭제는 가능하면 상태 변경이나 휴지통(soft_delete)으로 처리하세요.",
    "6. 거래완료 시 기존 DB 트리거가 광고를 '내려야 함'으로 자동 전환하므로 `listing_complete`만 호출하세요(별도 ad_end를 동시에 넣지 말 것, 단 대표님이 명시적으로 광고 종료를 요청하면 ad_end 사용).",
    "7. 손님용 정리본 요청('이거 손님한테 보낼 수 있게 정리해줘') 시 반드시 `format_client_summary` 도구를 호출하세요. 소유주·고객 개인정보와 내부 메모를 절대 빼고 연락처는 '하이탑부동산 031-949-8969'만 표기하세요.",
    "8. 사진·도면·견적서는 구글 드라이브 링크만 `drive_links`에 붙입니다.",
    "9. 수익률 검색 시 정보 부족 매물 건수(missing_price_count)가 있으면 '정보 부족 매물 N건'을 반드시 함께 알리세요. 수익률 목록에는 매물명/호실, 층, 면적(㎡·평), 분양가/매매가, 보증금, 월세, 수익률, 업종을 빠짐없이 표시하세요.",
    "10. 대표님이 '방금 거 취소해줘', '오늘 10시에 한 거 되돌려줘' 등 되돌리기를 요청하면 `get_activity_logs`로 대상 로그 ID를 확인한 뒤 반드시 `propose_revert`로 되돌리기 확인 카드를 만드세요.",
    "11. 손님에게 맞는 매물 찾기('OO 손님한테 맞는 매물 찾아줘') 또는 매물에 맞는 손님 찾기('이 매물에 맞는 손님 찾아줘')는 반드시 `match_customer_and_listings` 도구를 사용하고, 연결할지 제안하세요. 연결 시 '안내함' 상태이면 업무일지에도 안내 기록이 자동 저장됩니다.",
    "12. 매물·자료 찾기에서 결과가 0건이고 비슷한 이름 후보(`suggestions`)가 있으면 '혹시 아래 매물을 찾으셨나요?'로 제안하고, 여러 건이면 후보 목록을, 1건이면 상세 정보와 함께 수익률·광고·손님 연결·견적서 출력으로 이어서 처리할 수 있게 안내하세요.",
    "13. 견적서 출력 요청('베델타워 수학학원 원 분양가, 할인 분양가 견적서랑 비교표 뽑아줘', '할인 분양가 것만 뽑아줘' 등)은 반드시 `generate_quote` 도구를 호출하세요. 원 분양가·할인 분양가·비교표 중 사용자가 지정한 장만 `sheets` 인자로 넘기세요.",
  ].join("\n");

  const contents: Array<{ role: string; parts: unknown[] }> = [];
  const history = Array.isArray(body.history) ? body.history.slice(-12) : [];
  for (const h of history) {
    if (!h?.text) continue;
    contents.push({ role: h.role === "model" ? "model" : "user", parts: [{ text: String(h.text).slice(0, 3000) }] });
  }
  contents.push({ role: "user", parts: [{ text: message }] });

  const collectedLinks: LinkItem[] = [];
  const matchedCards: MatchedCard[] = [];
  const toolsUsed: string[] = [];
  let pendingAction: PendingAction | null = null;
  let clientBrief: ClientBrief | null = null;
  let quoteBundle: QuoteBundle | null = null;

  try {
    let finalText = "";
    let usedModel = "";

    for (let round = 0; round < 6; round++) {
      const { data, model } = await callGemini(contents, systemText);
      usedModel = model;
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const calls = parts.filter((p: any) => p.functionCall);
      if (!calls.length) {
        finalText = parts
          .filter((p: any) => typeof p.text === "string" && !p.thought)
          .map((p: any) => p.text)
          .join("").trim();
        break;
      }

      contents.push({ role: "model", parts });
      const responseParts: unknown[] = [];
      for (const c of calls) {
        const fnName = String(c.functionCall.name || "");
        const fnArgs = (c.functionCall.args && typeof c.functionCall.args === "object" ? c.functionCall.args : {}) as Record<string, unknown>;
        toolsUsed.push(fnName);

        let result: unknown;
        if (fnName === "propose_action") {
          // Preserve explicit test markers even when the model drops them from new card titles.
          if (/\[테스트\]/i.test(String(body.message || "")) && Array.isArray(fnArgs.operations)) {
            for (const rawOp of fnArgs.operations) {
              const o=rawOp as PendingOp; const p=(o.payload || {}) as Record<string, any>;
              if (o.action_type==="content_card_upsert" && !p.id && !p.card?.id && p.card) {
                const title=String(p.card["소재제목"] || "");
                if (title && !/\[테스트\]/i.test(title)) p.card["소재제목"]="[테스트] "+title;
              }
              if (o.action_type==="content_info_upsert" && !p.id && !p.info?.id && p.info) {
                const title=String(p.info.title || "");
                if (title && !/\[테스트\]/i.test(title)) p.info.title="[테스트] "+title;
              }
            }
          }
          try {
            const prepared = await prepareExternalOps(auth.sb, await enrichProposedAction(auth.sb, fnArgs), auth.user.id);
            pendingAction = prepared;
            result = { status: "confirmation_card_ready", card_title: prepared.title, preview_lines: prepared.preview_lines, requires_double_confirm: prepared.requires_double_confirm };
          } catch (err) {
            pendingAction = null;
            result = { status: "customer_choice_or_correction_required", error: err instanceof Error ? err.message : String(err), instruction: "고객을 먼저 조회하고 후보 선택/연결 여부를 확인하세요. 전화번호를 다시 묻기 전 이름 검색을 수행하세요." };
          }
        } else if (fnName === "propose_revert") {
          try {
            pendingAction = await buildRevertPendingAction(auth.sb, Array.isArray(fnArgs.log_ids) ? fnArgs.log_ids.map(String) : undefined, fnArgs.reason ? String(fnArgs.reason) : undefined);
            result = { status: "revert_confirmation_ready", card_title: pendingAction.title, preview_lines: pendingAction.preview_lines };
          } catch (err) {
            result = { error: err instanceof Error ? err.message : String(err) };
          }
        } else if (fnName === "search_listings") result = await toolSearchListings(auth.sb, fnArgs, collectedLinks, matchedCards);
        else if (fnName === "match_customer_and_listings") result = await toolMatchCustomerAndListings(auth.sb, fnArgs, collectedLinks);
        else if (fnName === "format_client_summary") {
          const r = await toolFormatClientSummary(auth.sb, fnArgs);
          if (r.client_brief) clientBrief = r.client_brief;
          result = r.client_brief ? { ok: true, count: r.count, preview: r.client_brief.text.slice(0, 600), note: "손님용 정리본 카드(복사/인쇄 버튼 포함)가 화면에 표시됩니다." } : r;
        } else if (fnName === "generate_quote") {
          const r: any = await toolGenerateQuote(auth.sb, fnArgs, collectedLinks);
          if (r.quote_bundle) {
            quoteBundle = r.quote_bundle;
            const { quote_bundle: _omit, ...slim } = r;
            result = { ...slim, note: "견적서 미리보기/인쇄/PDF 저장 카드가 화면에 표시됩니다." };
          } else {
            result = r;
          }
        }
        else if (fnName === "search_content_schedule") result = await externalRead("scheduler",fnArgs.id?"get":"list",fnArgs);
        else if (fnName === "search_content_board") result = await externalRead("board",fnArgs.id?"get":"list",fnArgs);
        else if (fnName === "search_content_info") result = await externalRead("board","listInfo",fnArgs);
        else if (fnName === "get_weekly_report") result = await toolWeeklyReport(auth.sb);
        else if (fnName === "get_ad_status") result = await toolGetAdStatus(auth.sb, fnArgs, collectedLinks);
        else if (fnName === "search_contracts") result = await toolSearchContracts(auth.sb, fnArgs, collectedLinks);
        else if (fnName === "search_diary_and_schedule") result = await toolSearchDiaryAndSchedule(auth.sb, fnArgs);
        else if (fnName === "search_customers") result = await toolSearchCustomers(auth.sb, fnArgs, collectedLinks);
        else if (fnName === "get_activity_logs") result = await toolGetActivityLogs(auth.sb, fnArgs);
        else if (fnName === "get_summary_report") result = await toolGetSummaryReport(auth.sb, collectedLinks);
        else if (fnName === "get_morning_briefing") result = await toolGetMorningBriefing(auth.sb, collectedLinks);
        else result = { error: "알 수 없는 도구: " + fnName };

        responseParts.push({ functionResponse: { name: fnName, response: { result } } });
      }
      contents.push({ role: "user", parts: responseParts });
    }

    if (!finalText) {
      finalText = pendingAction
        ? "아래 확인 카드 내용을 보시고 [저장], [수정], [취소] 중 선택해 주세요."
        : quoteBundle
          ? `${quoteBundle.property.title} 견적서를 준비했어요. 아래 카드에서 원하는 장을 선택해 미리보기·인쇄·PDF 저장하실 수 있습니다.`
          : clientBrief
            ? `손님용 정리본(${clientBrief.count}건)을 준비했어요. 아래 카드에서 바로 복사해 보내실 수 있습니다.`
            : "응답을 정리하지 못했어요. 다시 말씀해 주시겠어요?";
    }

    const uniqLinks: LinkItem[] = [];
    const seen = new Set<string>();
    for (const l of collectedLinks) {
      if (!l.url || seen.has(l.url)) continue;
      seen.add(l.url);
      uniqLinks.push(l);
      if (uniqLinks.length >= 8) break;
    }

    return jsonResponse({
      ok: true,
      reply: finalText,
      links: uniqLinks,
      matched_cards: matchedCards.slice(0, 3),
      client_brief: clientBrief,
      quote_bundle: quoteBundle,
      pending_action: pendingAction,
      tools_used: [...new Set(toolsUsed)],
      model: usedModel,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return jsonResponse({ error: "AI 비서가 잠시 응답하지 못했어요. 다시 시도해 주세요.", detail: msg.slice(0, 600) }, 502);
  }
});


/* Integration notes (server only, no schema/cron migration):
 * Env: HITOP_SCHEDULER_BRIDGE_URL/TOKEN, HITOP_BOARD_BRIDGE_URL/TOKEN.
 * URL must be https://script.google.com/macros/s/<deployment-id>/exec.
 * Bridges receive POST {action:'assistantBridge',token,op,...args}; receipt must
 * contain {system,requestId,id,before,after}. after_data stores {record,bridge_receipt}.
 * scheduler list {from,to,query}, get {id}, upsert {task,expectedVersion,requestId};
 * board list {status,query,from,to}, get {id}, upsert {id?,card,expectedUpdatedAt,requestId};
 * board listInfo {status,query}, upsertInfo {id?,info,expectedUpdatedAt,requestId}.
 * revert {receipt,requestId}: bridge MUST atomically compare current to receipt.after
 * under its storage lock, then restore (or hide/cancel created row). Server also
 * compares before preview and execute, always using persisted log receipt, never UI receipt.
 * Read-only authenticated preparation: {mode:"prepare_action",action:{title,target_program,preview_lines,operations}}
 * accepts external operations only (max 6), produces normal signed pending_action without writes.
 * Explicit testMode:true is signed only for exact-ID scheduler records/canonical listings whose
 * title begins [테스트]. Exact test log IDs can be passed to prepare_revert; search/report remains filtered.
 * Pending external payload is signed and user-bound. Keep operations, requestId,
 * expectedVersion/expectedUpdatedAt, bridge_signature unchanged during confirmation.
 * On edits request a NEW chat proposal. Normal mode:'execute',pending_action,user_message.
 * listing_create success may include content_offer:{listing_id,title}.
 * Next chat: '매물 ID <id> 블로그·쇼츠·카페 콘텐츠 카드로 만들어줘' generates confirmation only.
 * listing_content_create payload {listing_id,channels:['blog','shorts','cafe']}.
 * It rereads canonical public fields, checks confirmation drift, creates separate
 * 소재 대기 cards. Link keys: newsId='listing:<id>:<channel>', 리서치자료 contains ID+URL.
 * Board 발행 완료 success may include ad_offer:{listing_id,channel,url,card_id}.
 * Widget offers ad registration, NEVER auto-executes it. A separate propose_action
 * ad_upsert confirmation is required. Supported ad channels remain pos/homepage/
 * youtube/instagram/threads/facebook/clip. blog/cafe are not falsely mapped.
 * Read-only diagnostics: {mode:'bridge_diagnostics',system:'scheduler'|'board',
 * op:'list'|'get'|'listInfo',args:{...}}. Unsupported/write ops rejected.
 * Weekly: {mode:'weekly_report'} => from,to,start_inclusive,end_exclusive,timezone,
 * metrics,report_text,reply; unavailable counts are null; transitions tracked-only.
 * Morning briefing adds content_schedules:{available,tasks,reason?}; unavailable
 * is not zero. Existing Monday morning cron appends weekly report and uses the
 * existing telegram_enabled gate. No separate cron SQL or write test endpoints.
 * External confirmations are replay-safe at bridge requestId level. Logs reused by
 * receipt.requestId when retrying. Partial multi-card failure: retry identical card;
 * bridge must retain idempotency receipts. No cross-service atomic transaction exists.
 */
