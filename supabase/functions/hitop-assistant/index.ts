// hitop-assistant: 하이탑 대표님 전용 AI 비서 Edge Function (7단계: 아침 브리핑 + [테스트] 전역 제외 + 조회/저장/되돌리기)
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
  "네이버클립": "clip", "클립": "clip", "clip": "clip",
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

function calcYield(priceMan: number | null, depositMan: number | null, rentMan: number | null, loanPct?: number, loanRate?: number) {
  if (priceMan === null || rentMan === null || rentMan <= 0) return { baseYield: null, loanYield: null, cashMan: null };
  const dep = depositMan ?? 0;
  const denom = priceMan - dep;
  const baseYield = denom > 0 ? Number(((rentMan * 12) / denom * 100).toFixed(2)) : null;
  let loanYield: number | null = null;
  let cashMan: number | null = denom > 0 ? denom : null;
  if (loanPct && loanPct > 0 && loanRate !== undefined && loanRate >= 0) {
    const loanMan = priceMan * (loanPct / 100);
    const annualInterest = loanMan * (loanRate / 100);
    const equity = priceMan - loanMan - dep;
    cashMan = equity > 0 ? Math.round(equity) : null;
    if (equity > 0) {
      loanYield = Number((((rentMan * 12) - annualInterest) / equity * 100).toFixed(2));
    }
  }
  return { baseYield, loanYield, cashMan };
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

async function loadAliases(sb: SupabaseClient): Promise<Record<string, string>> {
  try {
    const { data } = await sb.from("ai_assistant_settings").select("aliases").eq("key", "default").maybeSingle();
    if (data?.aliases && typeof data.aliases === "object") {
      return { ...DEFAULT_ALIASES, ...(data.aliases as Record<string, string>) };
    }
  } catch { /* fallback */ }
  return DEFAULT_ALIASES;
}

function expandQueryTerms(q: string, aliases: Record<string, string>): string[] {
  const raw = String(q || "").trim();
  if (!raw) return [];
  const terms = [raw];
  for (const [shortName, fullName] of Object.entries(aliases)) {
    if (raw.includes(shortName) && !raw.includes(fullName)) {
      terms.push(raw.replaceAll(shortName, fullName));
    }
  }
  return [...new Set(terms)];
}

// ===== 조회 도구 =====
interface LinkItem { label: string; url: string; kind?: string }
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

async function toolSearchListings(sb: SupabaseClient, args: Record<string, unknown>, collectedLinks: LinkItem[]) {
  const aliases = await loadAliases(sb);
  const query = String(args.query || "").trim();
  const broughtBy = String(args.brought_by || "").trim();
  const category = String(args.category || "").trim();
  const dealType = String(args.deal_type || "").trim();
  const statusFilter = String(args.status || "").trim();
  const presaleOnly = Boolean(args.presale_only);
  const maxPriceMan = typeof args.max_price_man === "number" ? args.max_price_man : null;
  const minPriceMan = typeof args.min_price_man === "number" ? args.min_price_man : null;
  const minRentMan = typeof args.min_monthly_rent_man === "number" ? args.min_monthly_rent_man : null;
  const minYieldPct = typeof args.min_yield_pct === "number" ? args.min_yield_pct : null;
  const loanPct = typeof args.loan_pct === "number" ? args.loan_pct : undefined;
  const loanRate = typeof args.loan_rate === "number" ? args.loan_rate : undefined;
  const createdFrom = String(args.created_from || "").trim();
  const createdTo = String(args.created_to || "").trim();
  const limit = Math.min(30, Math.max(1, Number(args.limit || 20)));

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
    is_presale: boolean;
    area_m2: number | null;
    area_py: number | null;
    presale_price_man: number | null;
    sale_price_man: number | null;
    effective_price_man: number | null;
    deposit_man: number | null;
    monthly_rent_man: number | null;
    base_yield_pct: number | null;
    loan_yield_pct: number | null;
    cash_man: number | null;
    business_type: string;
    brought_by: string;
    address: string;
    created_at: string;
    is_public: boolean;
    detail_url: string;
    drive_links: { name: string; url: string }[];
    search_blob: string;
  };

  const unified: UnifiedItem[] = [];
  const linkedListingIds = new Set<string>();

  for (const l of listings) {
    if (isTestRecord(l.id, l.title, l.address)) continue;
    const d = (l.data && typeof l.data === "object" ? l.data : {}) as Record<string, unknown>;
    const presaleMan = parseMoneyToMan(d.presalePrice, "won");
    const saleMan = parseMoneyToMan(d.salePrice ?? l.sale_price, "won");
    const depositMan = parseMoneyToMan(d.deposit ?? l.deposit, "won");
    const rentMan = parseMoneyToMan(d.monthlyRent ?? l.monthly_rent, "won");
    const isPresale = presaleMan !== null || d.presaleStatus === "분양중" || d.shopKind === "분양상가" || Boolean(d.import_unit_snapshot);
    const effectivePriceMan = saleMan ?? presaleMan;
    const y = calcYield(effectivePriceMan, depositMan, rentMan, loanPct, loanRate);
    const snap = (d.import_unit_snapshot && typeof d.import_unit_snapshot === "object" ? d.import_unit_snapshot : {}) as Record<string, unknown>;
    const biz = String(d["현업종"] || snap["현업종"] || "").trim();
    const brought = String(d.broughtBy || d.sales_agent_name || "").trim();
    const driveLinks: { name: string; url: string }[] = Array.isArray(d.drive_links)
      ? d.drive_links.filter((x: any) => x && x.url).map((x: any) => ({ name: String(x.name || "자료 링크"), url: String(x.url) }))
      : [];
    const resObj = l.resource_id ? resourceById.get(l.resource_id) : null;
    if (resObj?.url && !driveLinks.some((x) => x.url === resObj.url)) {
      driveLinks.push({ name: `${resObj.name} 자료폴더`, url: resObj.url });
    }
    const areaPy = Number(l.area_py ?? d.exclusiveAreaPy ?? d.areaPy) || null;
    const areaM2 = Number(l.area_m2 ?? d.exclusiveAreaM2 ?? d.areaM2) || (areaPy ? Number((areaPy * 3.3058).toFixed(1)) : null);
    const bName = String(d.complexName || "").trim();
    const room = String(d.ho || d.room || snap["호수"] || "").trim();
    const floor = String(l.floor_info || d.floorInfo || snap["층"] || "").trim();
    const cat = [l.category1 || d.category1, l.category2 || d.category2].filter(Boolean).join("/") || String(l.type || "");
    const addr = String(l.address || l.display_address || d.address || "").trim();
    const title = String(l.title || d.title || [bName, room ? room + "호" : ""].filter(Boolean).join(" ") || l.id);

    unified.push({
      source: "listings", id: l.id, building_resource_id: l.resource_id || null,
      title, building_name: bName, room, floor, category: cat,
      deal_type: String(l.deal_type || d.dealType || "").trim(),
      status: String(l.status || "").trim(), is_presale: isPresale,
      area_m2: areaM2, area_py: areaPy,
      presale_price_man: presaleMan, sale_price_man: saleMan, effective_price_man: effectivePriceMan,
      deposit_man: depositMan, monthly_rent_man: rentMan,
      base_yield_pct: y.baseYield, loan_yield_pct: y.loanYield, cash_man: y.cashMan,
      business_type: biz, brought_by: brought, address: addr,
      created_at: String(l.created_at || "").slice(0, 10),
      is_public: Boolean(l.is_public),
      detail_url: REALTY_BASE + "detail.html?id=" + encodeURIComponent(l.id),
      drive_links: driveLinks,
      search_blob: norm([title, bName, room, floor, addr, cat, biz, brought, d.description, d.remarks, (l.stickers || []).join(" ")].join(" ")),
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
        }
        continue;
      }
      const presaleMan = parseMoneyToMan(u["분양금액"], "man");
      const saleMan = parseMoneyToMan(u["현_매매가격"] ?? u["매매가격"], "man");
      const depositMan = parseMoneyToMan(u["현_보증금"] ?? u["보증금"], "man");
      const rentMan = parseMoneyToMan(u["현_월세"] ?? u["월차임"], "man");
      const effectivePriceMan = saleMan ?? presaleMan;
      const y = calcYield(effectivePriceMan, depositMan, rentMan, loanPct, loanRate);
      const room = String(u["호수"] || "").trim();
      const floor = String(u["층"] || "").trim();
      const biz = String(u["현업종"] || "").trim();
      const areaPy = Number(u["전용_평"]) || null;
      const areaM2 = Number(u["전용_m2"]) || (areaPy ? Number((areaPy * 3.3058).toFixed(1)) : null);
      const driveLinks: { name: string; url: string }[] = [];
      if (resObj?.url) driveLinks.push({ name: `${b.name} 자료폴더`, url: resObj.url });

      unified.push({
        source: "buildings", id: `${b.id}:${room}`, building_resource_id: resObj?.id || null,
        title: `${b.name} ${room}${room && !room.endsWith("호") ? "호" : ""}`.trim(),
        building_name: b.name, room, floor, category: "상가사무실/상가(분양호실)", deal_type: "분양/매매",
        status: String(u["분양상태"] || u["공실여부"] || "분양중"), is_presale: true,
        area_m2: areaM2, area_py: areaPy,
        presale_price_man: presaleMan, sale_price_man: saleMan, effective_price_man: effectivePriceMan,
        deposit_man: depositMan, monthly_rent_man: rentMan,
        base_yield_pct: y.baseYield, loan_yield_pct: y.loanYield, cash_man: y.cashMan,
        business_type: biz, brought_by: agent, address: b.name,
        created_at: String(u["접수일자"] || b.updated_at || "").slice(0, 10),
        is_public: false,
        detail_url: resObj?.id ? REALTY_BASE + "building-detail.html?id=" + encodeURIComponent(resObj.id) : REALTY_BASE + "buildings.html",
        drive_links: driveLinks,
        search_blob: norm([b.name, room, floor, biz, agent, u["비고"], u["타입"]].join(" ")),
      });
    }
  }

  const queryVariants = expandQueryTerms(query, aliases);
  const queryTokensList = queryVariants.map((qv) => qv.split(/\s+/).map((t) => norm(t)).filter(Boolean));
  const broughtNorm = norm(broughtBy);
  const catNorm = norm(category);
  const dealNorm = norm(dealType);
  const statusNorm = norm(statusFilter);

  let matched = unified.filter((item) => {
    if (queryTokensList.length > 0) {
      const hit = queryTokensList.some((tokens) => tokens.every((tok) => item.search_blob.includes(tok)));
      if (!hit) return false;
    }
    if (broughtNorm && !norm(item.brought_by).includes(broughtNorm)) return false;
    if (catNorm && !norm(item.category + " " + item.title).includes(catNorm)) return false;
    if (dealNorm && !norm(item.deal_type).includes(dealNorm)) return false;
    if (statusNorm && !norm(item.status).includes(statusNorm)) return false;
    if (presaleOnly && !item.is_presale) return false;
    if (createdFrom && item.created_at && item.created_at < createdFrom) return false;
    if (createdTo && item.created_at && item.created_at > createdTo) return false;
    return true;
  });

  let missingPriceCount = 0;
  const hasFinancialFilter = maxPriceMan !== null || minPriceMan !== null || minRentMan !== null || minYieldPct !== null;
  if (hasFinancialFilter) {
    const filtered: UnifiedItem[] = [];
    for (const item of matched) {
      const missingPrice = (maxPriceMan !== null || minPriceMan !== null || minYieldPct !== null) && item.effective_price_man === null;
      const missingRent = (minRentMan !== null || minYieldPct !== null) && item.monthly_rent_man === null;
      if (missingPrice || missingRent) { missingPriceCount++; continue; }
      if (maxPriceMan !== null && item.effective_price_man! > maxPriceMan) continue;
      if (minPriceMan !== null && item.effective_price_man! < minPriceMan) continue;
      if (minRentMan !== null && item.monthly_rent_man! < minRentMan) continue;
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
  if (matched.length === 0 && query) {
    const tokens = query.split(/\s+/).map((t) => norm(t)).filter((t) => t.length >= 2);
    if (tokens.length > 0) {
      const cand = new Set<string>();
      for (const item of unified) {
        if (tokens.some((tok) => item.search_blob.includes(tok.slice(0, 2)))) {
          cand.add(item.building_name || item.title);
          if (cand.size >= 5) break;
        }
      }
      suggestions = [...cand];
    }
  }

  const top = matched.slice(0, limit);
  for (const item of top.slice(0, 5)) {
    collectedLinks.push({ label: `매물 열기: ${item.title.slice(0, 22)}`, url: item.detail_url, kind: "listing" });
    for (const dl of item.drive_links.slice(0, 2)) {
      collectedLinks.push({ label: `자료/견적서: ${dl.name.slice(0, 20)}`, url: dl.url, kind: "drive" });
    }
  }

  return {
    total_matched: matched.length, missing_price_count: missingPriceCount, suggestions,
    loan_assumption: loanPct ? { loan_pct: loanPct, loan_rate: loanRate ?? 0 } : null,
    items: top.map((x) => ({
      source: x.source, id: x.id, title: x.title, building_name: x.building_name, room: x.room, floor: x.floor,
      category: x.category, deal_type: x.deal_type, status: x.status, is_presale: x.is_presale,
      area_m2: x.area_m2, area_py: x.area_py,
      presale_price: fmtMan(x.presale_price_man), sale_or_discount_price: fmtMan(x.sale_price_man),
      deposit: fmtMan(x.deposit_man), monthly_rent: fmtMan(x.monthly_rent_man),
      base_yield_pct: x.base_yield_pct, loan_yield_pct: x.loan_yield_pct, cash_required: fmtMan(x.cash_man),
      business_type: x.business_type || "미입력", brought_by: x.brought_by || "",
      created_at: x.created_at, is_public: x.is_public, detail_url: x.detail_url, drive_links: x.drive_links,
    })),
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
  const query = norm(args.query || "");
  const category = norm(args.property_category || "");
  const statusFilter = String(args.status || "").trim();
  const matchListings = Boolean(args.find_matching_listings);

  const { data, error } = await sb.from("customers").select("*").order("updated_at", { ascending: false }).limit(400);
  if (error) return { error: error.message };

  const customers = (data || []).filter((c: any) => {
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
    const target = customers[0];
    const searchArgs: Record<string, unknown> = { limit: 10 };
    if (target.desired_region) searchArgs.query = target.desired_region;
    if (target.property_category) searchArgs.category = target.property_category;
    const maxBudget = parseMoneyToMan(target.desired_price, "won");
    if (maxBudget && maxBudget > 500) searchArgs.max_price_man = maxBudget * 1.15;
    matchedListings = await toolSearchListings(sb, searchArgs, collectedLinks);
  }
  return {
    count: customers.length,
    customers: customers.slice(0, 25).map((c: any) => ({
      id: c.id, customer_code: c.customer_code, name: c.name, phone: c.phone,
      customer_role: c.customer_role, property_category: c.property_category,
      desired_region: c.desired_region, desired_price: c.desired_price, desired_area: c.desired_area,
      status: c.status, next_contact_at: c.next_contact_at, memo: c.memo,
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
  return {
    date_from: dateFrom, date_to: dateTo, count: (data || []).length,
    logs: (data || []).map((l: any) => ({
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

  return {
    today, weekday, briefing_auto: rules.briefing_auto !== false, alert_count: alertCount,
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
    return jsonResponse({ ok: r.ok, sent: r.ok, reason: r.reason, reminders: rem.all.length }, r.ok ? 200 : 502);
  }
  return jsonResponse({ error: "unknown kind" }, 400);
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
  const today = kstToday();
  const results: string[] = [];
  const logIds: string[] = [];
  const links: LinkItem[] = [];
  const followUps: string[] = [];
  let createdListingId: string | null = null;
  let createdCustomerId: string | null = null;

  for (const op of action.operations || []) {
    const p = (op.payload || {}) as Record<string, unknown>;
    const type = op.action_type;

    if (type === "diary_create") {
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
        customer_id: p.customer_id ? String(p.customer_id) : createdCustomerId,
        customer_name: p.customer_name ? String(p.customer_name) : null,
        customer_phone: p.customer_phone ? String(p.customer_phone) : null,
        listing_id: p.listing_id ? String(p.listing_id) : createdListingId,
      };
      const { data, error } = await sb.from("work_diary").insert(row).select("*").single();
      if (error) throw new Error("업무일지 저장 실패: " + error.message);
      const lid = await insertLog(sb, user, userMessage, type, `업무일지 기록: ${data.title || data.content.slice(0, 30)}`, "work_diary", data.id, null, data);
      if (lid) logIds.push(lid);
      results.push(`✅ 업무일지 저장 완료 (${data.date}${data.title ? " · " + data.title : ""})`);
    } else if (type === "schedule_create") {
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
        customer_id: p.customer_id ? String(p.customer_id) : createdCustomerId,
        customer_name: p.customer_name ? String(p.customer_name) : null,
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
      const lid = await insertLog(sb, user, userMessage, type, `매물 신규 등록: ${title}`, "listings", data.id, null, data);
      if (lid) logIds.push(lid);
      results.push(`🏠 매물 등록 완료 (${title})`);
      links.push({ label: `등록된 매물 열기`, url: REALTY_BASE + "detail.html?id=" + encodeURIComponent(data.id), kind: "listing" });
      followUps.push("어디에 광고 올릴까요? (부동산포스, 홈페이지, 유튜브, 인스타, 스레드, 페이스북, 네이버클립)");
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
    } else if (type === "customer_create") {
      const code = "C" + today.replace(/-/g, "").slice(2) + "-" + String(Math.floor(1000 + Math.random() * 9000));
      const phone = p.phone ? String(p.phone) : null;
      const row = {
        customer_code: code,
        name: String(p.name || "미상 손님"),
        phone,
        phone_normalized: phone ? normPhone(phone) : null,
        customer_role: ["매수", "임차", "매도", "임대", "기타"].includes(String(p.customer_role)) ? String(p.customer_role) : "임차",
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
      const lid = await insertLog(sb, user, userMessage, type, `고객 등록: ${data.name} (${data.property_category || ""})`, "customers", data.id, null, data);
      if (lid) logIds.push(lid);
      results.push(`👤 고객 등록 완료 (${data.name})`);
      links.push({ label: "고객관리 열기", url: REALTY_BASE + "customers.html", kind: "page" });
    } else if (type === "customer_link_create") {
      const cid = String(p.customer_id || createdCustomerId || "");
      const lId = String(p.listing_id || createdListingId || "");
      const statusVal = ["후보", "안내함", "관심", "거절"].includes(String(p.status)) ? String(p.status) : "후보";
      const [cRes, lRes] = await Promise.all([
        cid ? sb.from("customers").select("id,name").eq("id", cid).maybeSingle() : Promise.resolve({ data: null }),
        lId ? sb.from("listings").select("id,title").eq("id", lId).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      let diaryId: string | null = null;
      if (statusVal === "안내함") {
        const { data: wd } = await sb.from("work_diary").insert({
          date: today,
          title: `매물 안내: ${cRes.data?.name || "고객"} → ${lRes.data?.title || lId}`,
          content: String(p.memo || "고객에게 매물 안내함"),
          status: "normal", tags: ["매물안내"], writer: "주현희", record_type: "상담",
          customer_id: cid || null, customer_name: cRes.data?.name || null, listing_id: lId || null,
        }).select("id").single();
        diaryId = wd?.id || null;
      }
      const { data: existing } = await sb.from("customer_listing_links").select("*").eq("customer_id", cid).eq("listing_id", lId).maybeSingle();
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
      results.push(`🔗 고객-매물 연결 완료 (${row.customer_name_snapshot} ↔ ${row.listing_title_snapshot} · ${statusVal})`);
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

      if (orig.before_data && typeof orig.before_data === "object") {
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

      const revLogId = await insertLog(sb, user, userMessage, "revert", `되돌리기: ${orig.summary}`, tbl, tid, beforeNow, afterRestored);
      await sb.from("ai_assistant_logs").update({ reverted_at: new Date().toISOString(), reverted_by_log_id: revLogId }).eq("id", orig.id);
      if (revLogId) logIds.push(revLogId);
      results.push(msg);
    } else {
      throw new Error("지원하지 않는 저장 작업입니다: " + type);
    }
  }

  return { ok: true, results, log_ids: logIds, links, follow_ups: followUps };
}

// ===== Gemini Function Declarations (조회 7종 + 저장 제안 1종) =====
const FUNCTION_DECLARATIONS = [
  {
    name: "search_listings",
    description: "매물(listings)과 분양 호실(buildings.units)을 통합 검색하고 수익률을 계산합니다.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "검색어 (건물명, 호실, 업종, 지역, 키워드)" },
        brought_by: { type: "STRING", description: "가져온 사람 또는 분양 담당자 이름" },
        category: { type: "STRING", description: "매물 종류 (상가, 공장, 창고, 토지, 오피스텔, 아파트 등)" },
        deal_type: { type: "STRING", description: "거래 형태 (매매, 월세, 전세, 분양 등)" },
        status: { type: "STRING", description: "매물 상태 (광고중, 진행중, 거래완료 등)" },
        presale_only: { type: "BOOLEAN", description: "분양 매물만 조회할지 여부" },
        max_price_man: { type: "NUMBER", description: "최대 매매가/분양가 (만원 단위, 5억=50000)" },
        min_price_man: { type: "NUMBER", description: "최소 매매가/분양가 (만원 단위)" },
        min_monthly_rent_man: { type: "NUMBER", description: "최소 월세 (만원 단위)" },
        min_yield_pct: { type: "NUMBER", description: "최소 수익률 %" },
        loan_pct: { type: "NUMBER", description: "대출 비율 %" },
        loan_rate: { type: "NUMBER", description: "대출 연 금리 %" },
        created_from: { type: "STRING", description: "등록 시작일 YYYY-MM-DD" },
        created_to: { type: "STRING", description: "등록 종료일 YYYY-MM-DD" },
        sort_by: { type: "STRING", description: "'yield' 또는 'recent'" },
        limit: { type: "NUMBER", description: "최대 반환 건수" },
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
    description: "업무일지, 스케줄 일정, 보드 메모를 조회합니다.",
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
    description: "고객관리에서 손님 정보와 조건을 검색하고 필요 시 맞는 매물 후보를 함께 찾습니다.",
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
                description: "diary_create | schedule_create | memo_create | listing_create | listing_update | listing_complete | ad_upsert | ad_end | contract_create | contract_update | customer_create | customer_link_create",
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
  const preview = rows.map((r) => {
    const tm = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(r.created_at));
    const modeLabel = r.before_data ? "이전 값으로 복원" : "신규 등록 취소(상태변경/휴지통)";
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

  let body: { settings?: Record<string, unknown>; mode?: string; message?: string; history?: { role: string; text: string }[]; pending_action?: PendingAction; user_message?: string; log_ids?: string[] };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "요청 형식이 올바르지 않아요." }, 400);
  }

  if (body.mode === "ping") {
    return jsonResponse({ ok: true, admin: true, email: auth.user.email, today: kstToday(), stage: 8 });
  }

  // ===== 8단계: 미리 알림 화면 / 알림 설정 =====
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
    return jsonResponse({ ok: true, rules: await loadRules(auth.sb) });
  }
  if (body.mode === "settings_save") {
    try {
      const cur = await loadRules(auth.sb);
      const next = sanitizeRules(body.settings || {}, cur);
      const { error } = await auth.sb.from("ai_assistant_settings")
        .update({ alert_rules: next, updated_by: auth.user.email }).eq("key", "default");
      if (error) return jsonResponse({ error: "설정 저장에 실패했어요: " + error.message }, 400);
      return jsonResponse({ ok: true, rules: next });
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

  if (!GEMINI_API_KEY) return jsonResponse({ error: "GEMINI_API_KEY 시크릿이 설정되지 않았어요." }, 500);
  const message = String(body.message || "").trim();
  if (!message) return jsonResponse({ error: "메시지를 입력해 주세요." }, 400);

  const today = kstToday();
  const systemText = [
    "당신은 하이탑부동산(파주 운정신도시, 대표 공인중개사 주현희, 전화 031-949-8969) 대표님 전용 AI 비서입니다.",
    `오늘 날짜(한국시간): ${today} (${kstWeekday(today)}요일).`,
    "반드시 아래 규칙을 지키세요:",
    "1. 모든 조회 답변은 반드시 조회 도구를 호출해 실제 DB 결과만 근거로 답하세요. 절대 지어내지 마세요.",
    "2. 저장·수정·거래완료·광고등록/종료·계약등록·일정추가·고객등록/연결은 반드시 `propose_action` 도구로 확인 카드를 만들어야 합니다.",
    "3. 상세정보 질문 규칙: 새 매물 등록(종류, 위치/호실, 면적 ㎡·평, 금액, 보증금/월세, 소유주 연락 메모), 새 계약 등록(계약일, 중도금일/잔금일, 금액), 새 손님 등록(종류, 지역, 면적, 금액대, 용도, 연락 메모) 시 핵심 항목이 비어 있으면 바로 `propose_action`을 호출하지 말고 빠진 항목을 친절하게 먼저 질문하세요. 단, 대표님이 '나중에 입력', '그냥 저장', '일단 등록해줘'라고 하면 비어있는 채로 바로 `propose_action` 확인 카드를 만드세요.",
    "4. 기존 매물 수정/거래완료/광고등록·종료/계약수정 전에는 반드시 먼저 `search_listings` 또는 `search_contracts`로 정확한 ID를 조회한 뒤 `propose_action`에 그 ID를 넣으세요.",
    "5. 되돌리기 어려운 작업(거래완료, 광고 종료, 계약 수정, 삭제)은 `requires_double_confirm: true`로 설정하세요. 삭제는 가능하면 상태 변경이나 휴지통(soft_delete)으로 처리하세요.",
    "6. 거래완료 시 기존 DB 트리거가 광고를 '내려야 함'으로 자동 전환하므로 `listing_complete`만 호출하세요(별도 ad_end를 동시에 넣지 말 것, 단 대표님이 명시적으로 광고 종료를 요청하면 ad_end 사용).",
    "7. 손님용 정리본 요청 시 소유주·고객 개인정보와 내부 메모를 절대 빼고 연락처는 '하이탑부동산 031-949-8969'만 표기하세요.",
    "8. 사진·도면·견적서는 구글 드라이브 링크만 `drive_links`에 붙입니다.",
    "9. 수익률 검색 시 정보 부족 매물 건수(missing_price_count)가 있으면 '정보 부족 매물 N건'을 반드시 함께 알리세요.",
    "10. 대표님이 '방금 거 취소해줘', '오늘 10시에 한 거 되돌려줘' 등 되돌리기를 요청하면 `get_activity_logs`로 대상 로그 ID를 확인한 뒤 반드시 `propose_revert`로 되돌리기 확인 카드를 만드세요.",
  ].join("\n");

  const contents: Array<{ role: string; parts: unknown[] }> = [];
  const history = Array.isArray(body.history) ? body.history.slice(-12) : [];
  for (const h of history) {
    if (!h?.text) continue;
    contents.push({ role: h.role === "model" ? "model" : "user", parts: [{ text: String(h.text).slice(0, 3000) }] });
  }
  contents.push({ role: "user", parts: [{ text: message }] });

  const collectedLinks: LinkItem[] = [];
  const toolsUsed: string[] = [];
  let pendingAction: PendingAction | null = null;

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
          pendingAction = await enrichProposedAction(auth.sb, fnArgs);
          result = { status: "confirmation_card_ready", card_title: pendingAction.title, preview_lines: pendingAction.preview_lines, requires_double_confirm: pendingAction.requires_double_confirm };
        } else if (fnName === "propose_revert") {
          try {
            pendingAction = await buildRevertPendingAction(auth.sb, Array.isArray(fnArgs.log_ids) ? fnArgs.log_ids.map(String) : undefined, fnArgs.reason ? String(fnArgs.reason) : undefined);
            result = { status: "revert_confirmation_ready", card_title: pendingAction.title, preview_lines: pendingAction.preview_lines };
          } catch (err) {
            result = { error: err instanceof Error ? err.message : String(err) };
          }
        } else if (fnName === "search_listings") result = await toolSearchListings(auth.sb, fnArgs, collectedLinks);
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
      finalText = pendingAction ? "아래 확인 카드 내용을 보시고 [저장], [수정], [취소] 중 선택해 주세요." : "응답을 정리하지 못했어요. 다시 말씀해 주시겠어요?";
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
      pending_action: pendingAction,
      tools_used: [...new Set(toolsUsed)],
      model: usedModel,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return jsonResponse({ error: "AI 비서가 잠시 응답하지 못했어요. 다시 시도해 주세요.", detail: msg.slice(0, 600) }, 502);
  }
});
