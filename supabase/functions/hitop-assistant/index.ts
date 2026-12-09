// hitop-assistant: 하이탑 대표님 전용 AI 비서 Edge Function (2단계: 인증 + Gemini 함수호출 조회 기능)
// - 대표님 관리자 계정(public.is_admin() === true)만 접근 가능. 직원·외부 AI 계정·비로그인 모두 차단(401/403).
// - GEMINI_API_KEY는 Supabase Edge Function 시크릿에서만 사용 (프론트 노출 금지).
// - 사용자 JWT로 Supabase에 조회하여 RLS를 그대로 준수한다.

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

// 금액 문자열/숫자를 만원 단위로 변환 (listings.data는 보통 원 단위, buildings.units는 만원 단위)
function parseMoneyToMan(raw: unknown, assumeUnit: "won" | "man"): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s || s === "-" || s === "0") return null;
  const cleaned = s.replace(/,/g, "").replace(/\s+/g, "");
  // "3억5000만" 등 한글 금액 파싱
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
  // won 기준이지만 이미 만원 단위처럼 작은 숫자가 들어있는 경우 방어
  return n >= 10000 ? n / 10000 : n;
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
  } catch {
    // 마이그레이션 적용 전에도 기본 별칭으로 정상 동작
  }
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

// ===== 조회 도구 구현 =====
interface LinkItem { label: string; url: string; kind?: string }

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
      source: "listings",
      id: l.id,
      building_resource_id: l.resource_id || null,
      title,
      building_name: bName,
      room,
      floor,
      category: cat,
      deal_type: String(l.deal_type || d.dealType || "").trim(),
      status: String(l.status || "").trim(),
      is_presale: isPresale,
      area_m2: areaM2,
      area_py: areaPy,
      presale_price_man: presaleMan,
      sale_price_man: saleMan,
      effective_price_man: effectivePriceMan,
      deposit_man: depositMan,
      monthly_rent_man: rentMan,
      base_yield_pct: y.baseYield,
      loan_yield_pct: y.loanYield,
      cash_man: y.cashMan,
      business_type: biz,
      brought_by: brought,
      address: addr,
      created_at: String(l.created_at || "").slice(0, 10),
      is_public: Boolean(l.is_public),
      detail_url: REALTY_BASE + "detail.html?id=" + encodeURIComponent(l.id),
      drive_links: driveLinks,
      search_blob: norm([title, bName, room, floor, addr, cat, biz, brought, l.description, d.remarks, (l.stickers || []).join(" ")].join(" ")),
    });
    linkedListingIds.add(l.id);
  }

  // buildings.units[] 함께 검색 (listings와 연결 안 된 분양 호실도 누락 없이 포함!)
  for (const b of buildings) {
    const units = Array.isArray(b.units) ? b.units : [];
    const resObj = resourceByName.get(b.name);
    const agent = String(b.sales_agent_name || "").trim();
    for (const rawU of units) {
      if (!rawU || typeof rawU !== "object") continue;
      const u = rawU as Record<string, unknown>;
      const lid = String(u.listing_id || "").trim();
      // 이미 listings에 있는 호실이면 listings 항목에 sales_agent_name 보강
      if (lid && linkedListingIds.has(lid)) {
        const existing = unified.find((x) => x.source === "listings" && x.id === lid);
        if (existing) {
          if (!existing.brought_by && agent) {
            existing.brought_by = agent;
            existing.search_blob += " " + norm(agent);
          }
          if (!existing.business_type && u["현업종"]) {
            existing.business_type = String(u["현업종"]);
            existing.search_blob += " " + norm(u["현업종"]);
          }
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
        source: "buildings",
        id: `${b.id}:${room}`,
        building_resource_id: resObj?.id || null,
        title: `${b.name} ${room}${room && !room.endsWith("호") ? "호" : ""}`.trim(),
        building_name: b.name,
        room,
        floor,
        category: "상가사무실/상가(분양호실)",
        deal_type: "분양/매매",
        status: String(u["분양상태"] || u["공실여부"] || "분양중"),
        is_presale: true,
        area_m2: areaM2,
        area_py: areaPy,
        presale_price_man: presaleMan,
        sale_price_man: saleMan,
        effective_price_man: effectivePriceMan,
        deposit_man: depositMan,
        monthly_rent_man: rentMan,
        base_yield_pct: y.baseYield,
        loan_yield_pct: y.loanYield,
        cash_man: y.cashMan,
        business_type: biz,
        brought_by: agent,
        address: b.name,
        created_at: String(u["접수일자"] || b.updated_at || "").slice(0, 10),
        is_public: false,
        detail_url: resObj?.id ? REALTY_BASE + "building-detail.html?id=" + encodeURIComponent(resObj.id) : REALTY_BASE + "buildings.html",
        drive_links: driveLinks,
        search_blob: norm([b.name, room, floor, biz, agent, u["비고"], u["타입"]].join(" ")),
      });
    }
  }

  // 필터링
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

  // 금액/수익률 조건 적용 + 정보 부족 매물 별도 집계
  let missingPriceCount = 0;
  const hasFinancialFilter = maxPriceMan !== null || minPriceMan !== null || minRentMan !== null || minYieldPct !== null;
  if (hasFinancialFilter) {
    const filtered: UnifiedItem[] = [];
    for (const item of matched) {
      const missingPrice = (maxPriceMan !== null || minPriceMan !== null || minYieldPct !== null) && item.effective_price_man === null;
      const missingRent = (minRentMan !== null || minYieldPct !== null) && item.monthly_rent_man === null;
      if (missingPrice || missingRent) {
        missingPriceCount++;
        continue;
      }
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

  // 정렬: 수익률 조건이 있으면 수익률 높은 순, 아니면 최신순
  if (minYieldPct !== null || args.sort_by === "yield") {
    matched.sort((a, b) => {
      const ya = (loanPct ? a.loan_yield_pct : a.base_yield_pct) ?? -1;
      const yb = (loanPct ? b.loan_yield_pct : b.base_yield_pct) ?? -1;
      return yb - ya;
    });
  } else {
    matched.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  // 비슷한 이름 제안 (결과 0건일 때)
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
    total_matched: matched.length,
    missing_price_count: missingPriceCount,
    suggestions,
    loan_assumption: loanPct ? { loan_pct: loanPct, loan_rate: loanRate ?? 0 } : null,
    items: top.map((x) => ({
      source: x.source,
      id: x.id,
      title: x.title,
      building_name: x.building_name,
      room: x.room,
      floor: x.floor,
      category: x.category,
      deal_type: x.deal_type,
      status: x.status,
      is_presale: x.is_presale,
      area_m2: x.area_m2,
      area_py: x.area_py,
      presale_price: fmtMan(x.presale_price_man),
      sale_or_discount_price: fmtMan(x.sale_price_man),
      deposit: fmtMan(x.deposit_man),
      monthly_rent: fmtMan(x.monthly_rent_man),
      base_yield_pct: x.base_yield_pct,
      loan_yield_pct: x.loan_yield_pct,
      cash_required: fmtMan(x.cash_man),
      business_type: x.business_type || "미입력",
      brought_by: x.brought_by || "",
      created_at: x.created_at,
      is_public: x.is_public,
      detail_url: x.detail_url,
      drive_links: x.drive_links,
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

  const liveCounts: Record<string, number> = {
    부동산포스: 0, 홈페이지: 0, 유튜브: 0, 인스타: 0, 스레드: 0, 페이스북: 0, 네이버클립: 0,
  };
  const takeDownCount = posts.filter((p) => p.status === "take_down").length;
  const expiringSoon: unknown[] = [];
  const completedWithLiveAds: unknown[] = [];
  const filteredPosts: unknown[] = [];

  const deadline = addDays(today, expiringDays);

  for (const l of listings) {
    if (l.is_public) {
      liveCounts["홈페이지"]++;
      if (l.status === "거래완료") {
        completedWithLiveAds.push({ listing_id: l.id, title: l.title, channel: "홈페이지(공개중)", status: "live" });
      }
    }
  }

  for (const p of posts) {
    const l = listingMap.get(p.listing_id);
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
    filteredPosts.push({
      listing_id: p.listing_id,
      title: l?.title || p.listing_id,
      listing_status: l?.status || "",
      channel: chLabel,
      status: p.status,
      posted_at: p.posted_at,
      ends_at: p.ends_at,
      url: p.url,
    });
  }

  collectedLinks.push({ label: "광고관리 화면 열기", url: REALTY_BASE + "ad-manager.html", kind: "page" });

  return {
    today,
    live_counts_by_channel: liveCounts,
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
    today,
    count: rows.length,
    contracts: rows.slice(0, 30).map((r: any) => ({
      id: r.id,
      location: r.location,
      listing_id: r.listing_id,
      doc_type: r.doc_type,
      deal_type: r.deal_type,
      amount: r.amount,
      contract_date: r.contract_date,
      mid_payment_date: r.mid_payment_date || null,
      mid_payment_amount: r.mid_payment_amount || null,
      balance_or_start_date: r.start_date,
      end_date: r.end_date,
      lessor_name: r.lessor_name,
      lessee_name: r.lessee_name,
      status: r.status,
      memo: r.memo,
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
    .order("date", { ascending: false })
    .limit(400);

  const filtered = (diaries || []).filter((d: any) => {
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
    boardNotes = (bn || []).filter((n: any) => !query || norm(n.content).includes(query)).slice(0, 20);
  }

  return {
    today,
    diary_count: filtered.length,
    diaries: filtered.slice(0, 30),
    board_notes: boardNotes,
  };
}

async function toolSearchCustomers(sb: SupabaseClient, args: Record<string, unknown>, collectedLinks: LinkItem[]) {
  const query = norm(args.query || "");
  const category = norm(args.property_category || "");
  const statusFilter = String(args.status || "").trim();
  const matchListings = Boolean(args.find_matching_listings);

  const { data, error } = await sb.from("customers").select("*").order("updated_at", { ascending: false }).limit(400);
  if (error) return { error: error.message };

  const customers = (data || []).filter((c: any) => {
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
      id: c.id,
      customer_code: c.customer_code,
      name: c.name,
      phone: c.phone,
      customer_role: c.customer_role,
      property_category: c.property_category,
      desired_region: c.desired_region,
      desired_price: c.desired_price,
      desired_area: c.desired_area,
      status: c.status,
      next_contact_at: c.next_contact_at,
      memo: c.memo,
    })),
    matched_listings_for_first_customer: matchedListings,
  };
}

async function toolGetSummaryReport(sb: SupabaseClient, collectedLinks: LinkItem[]) {
  const today = kstToday();
  const yesterday = addDays(today, -1);
  const weekAgo = addDays(today, -6);
  const weekAhead = addDays(today, 7);

  const [todayDiary, yesterdayUnfinished, upcomingContracts, ads, newListings] = await Promise.all([
    toolSearchDiaryAndSchedule(sb, { date_from: today, date_to: today, include_board_notes: true }),
    toolSearchDiaryAndSchedule(sb, { date_from: yesterday, date_to: yesterday, include_board_notes: false }),
    toolSearchContracts(sb, { upcoming_days: 7, status: "ing" }, collectedLinks),
    toolGetAdStatus(sb, { expiring_within_days: 3 }, collectedLinks),
    toolSearchListings(sb, { created_from: weekAgo, created_to: today, limit: 15 }, collectedLinks),
  ]);

  const unfinished = (yesterdayUnfinished.diaries || []).filter((d: any) => d.status !== "done");

  return {
    today,
    weekday: kstWeekday(today),
    today_schedule_and_diary: todayDiary.diaries,
    yesterday_unfinished_memos: unfinished,
    upcoming_7d_contracts: upcomingContracts.contracts,
    ads_summary: {
      live_counts_by_channel: ads.live_counts_by_channel,
      total_live_ads: ads.total_live_ads,
      expiring_within_3d: ads.expiring_soon,
      completed_with_live_ads: ads.completed_with_live_ads,
    },
    new_listings_last_7d: {
      count: newListings.total_matched,
      items: newListings.items.slice(0, 10),
    },
  };
}

// ===== Gemini Function Declarations (Step 2: Read Tools) =====
const FUNCTION_DECLARATIONS = [
  {
    name: "search_listings",
    description: "매물(listings)과 분양 호실(buildings.units)을 통합 검색하고 수익률을 계산합니다. 건물명·호실·층·업종·매물종류·금액대·수익률·가져온 사람·등록일·줄임말(예: 남광)로 검색할 수 있습니다.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "검색어 (건물명, 호실, 업종, 지역, 키워드 등)" },
        brought_by: { type: "STRING", description: "매물을 가져온 사람 또는 분양 담당자 이름 (예: 최연석)" },
        category: { type: "STRING", description: "매물 종류 (상가, 공장, 창고, 토지, 오피스텔, 아파트 등)" },
        deal_type: { type: "STRING", description: "거래 형태 (매매, 월세, 전세, 분양 등)" },
        status: { type: "STRING", description: "매물 상태 (광고중, 진행중, 거래완료 등)" },
        presale_only: { type: "BOOLEAN", description: "분양 매물만 조회할지 여부" },
        max_price_man: { type: "NUMBER", description: "최대 매매가/분양가 (만원 단위, 예: 5억 = 50000)" },
        min_price_man: { type: "NUMBER", description: "최소 매매가/분양가 (만원 단위)" },
        min_monthly_rent_man: { type: "NUMBER", description: "최소 월세 (만원 단위, 예: 200)" },
        min_yield_pct: { type: "NUMBER", description: "최소 수익률 % (예: 7)" },
        loan_pct: { type: "NUMBER", description: "대출 비율 % (예: 60)" },
        loan_rate: { type: "NUMBER", description: "대출 연 금리 % (예: 4.5)" },
        created_from: { type: "STRING", description: "등록 시작일 YYYY-MM-DD" },
        created_to: { type: "STRING", description: "등록 종료일 YYYY-MM-DD" },
        sort_by: { type: "STRING", description: "정렬 기준 ('yield' 또는 'recent')" },
        limit: { type: "NUMBER", description: "최대 반환 건수 (기본 20)" },
      },
    },
  },
  {
    name: "get_ad_status",
    description: "플랫폼별(부동산포스, 홈페이지, 유튜브, 인스타, 스레드, 페이스북, 네이버클립) 광고 게재 현황, 종료 임박 광고, 거래완료인데 광고가 살아있는 매물을 조회합니다.",
    parameters: {
      type: "OBJECT",
      properties: {
        listing_query: { type: "STRING", description: "특정 매물명/주소 필터" },
        channel: { type: "STRING", description: "플랫폼 코드(pos,homepage,youtube,instagram,threads,facebook,clip) 또는 한글명" },
        status: { type: "STRING", description: "광고 상태 (todo, live, take_down, ended)" },
        expiring_within_days: { type: "NUMBER", description: "종료 임박 기준 일수 (기본 3)" },
      },
    },
  },
  {
    name: "search_contracts",
    description: "계약관리(contracts)에서 계약일·중도금일·잔금일·임대차 만료일·금액·거래당사자를 조회합니다.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "호실, 건물명, 위치, 당사자명 등 검색어 (예: 820호)" },
        status: { type: "STRING", description: "계약 상태 ('ing' 진행중 또는 'done' 종료)" },
        upcoming_days: { type: "NUMBER", description: "오늘부터 N일 이내 다가오는 계약·중도금·잔금 일정만 조회" },
        date_from: { type: "STRING", description: "조회 시작일 YYYY-MM-DD" },
        date_to: { type: "STRING", description: "조회 종료일 YYYY-MM-DD" },
      },
    },
  },
  {
    name: "search_diary_and_schedule",
    description: "업무일지(work_diary), 스케줄 일정, 보드 메모(work_board_notes)를 날짜·키워드·상태로 조회합니다.",
    parameters: {
      type: "OBJECT",
      properties: {
        date_from: { type: "STRING", description: "조회 시작일 YYYY-MM-DD" },
        date_to: { type: "STRING", description: "조회 종료일 YYYY-MM-DD" },
        schedule_only: { type: "BOOLEAN", description: "스케줄 일정만 필터링할지 여부" },
        query: { type: "STRING", description: "검색 키워드" },
        status: { type: "STRING", description: "상태 (normal, important, later, done)" },
        include_board_notes: { type: "BOOLEAN", description: "보드 포스트잇 메모 포함 여부" },
      },
    },
  },
  {
    name: "search_customers",
    description: "고객관리(customers)에서 손님 정보와 희망 조건을 검색하고, 필요 시 해당 손님에게 맞는 매물 후보를 함께 찾습니다.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "고객명, 전화번호, 희망지역, 메모 키워드" },
        property_category: { type: "STRING", description: "희망 매물 종류 (공장창고, 상가사무실, 토지, 주거용, 기타)" },
        status: { type: "STRING", description: "진행 상태 (신규, 상담중, 매물추천, 방문예정, 협의중, 계약진행, 완료, 보류)" },
        find_matching_listings: { type: "BOOLEAN", description: "찾은 손님 조건에 맞는 매물도 함께 검색할지 여부" },
      },
    },
  },
  {
    name: "get_summary_report",
    description: "오늘 일정·업무일지, 어제 미처리 메모, 이번 주 계약/중도금/잔금, 플랫폼별 광고 건수 및 종료 임박/거래완료 광고 경고, 이번 주 새 매물 전체 요약 보고를 조회합니다.",
    parameters: { type: "OBJECT", properties: {} },
  },
];

async function executeTool(sb: SupabaseClient, name: string, args: Record<string, unknown>, links: LinkItem[]) {
  switch (name) {
    case "search_listings": return await toolSearchListings(sb, args, links);
    case "get_ad_status": return await toolGetAdStatus(sb, args, links);
    case "search_contracts": return await toolSearchContracts(sb, args, links);
    case "search_diary_and_schedule": return await toolSearchDiaryAndSchedule(sb, args);
    case "search_customers": return await toolSearchCustomers(sb, args, links);
    case "get_summary_report": return await toolGetSummaryReport(sb, links);
    default: return { error: "지원하지 않는 도구입니다: " + name };
  }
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
      if (!res.ok || data.error) {
        errs.push(`${model}(${res.status}): ${data?.error?.message || "오류"}`);
        continue;
      }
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

  const auth = await verifyAdmin(req);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
  if (!GEMINI_API_KEY) return jsonResponse({ error: "GEMINI_API_KEY 시크릿이 설정되지 않았어요." }, 500);

  let body: { message?: string; history?: { role: string; text: string }[]; mode?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "요청 형식이 올바르지 않아요." }, 400);
  }

  // 헬스체크 / 권한확인용 ping
  if (body.mode === "ping") {
    return jsonResponse({ ok: true, admin: true, email: auth.user.email, today: kstToday(), stage: 2 });
  }

  const message = String(body.message || "").trim();
  if (!message) return jsonResponse({ error: "메시지를 입력해 주세요." }, 400);

  const today = kstToday();
  const systemText = [
    "당신은 하이탑부동산(파주 운정신도시, 대표 공인중개사 주현희, 전화 031-949-8969) 대표님 전용 AI 비서입니다.",
    `오늘 날짜(한국시간): ${today} (${kstWeekday(today)}요일).`,
    "반드시 아래 규칙을 지키세요:",
    "1. 모든 숫자와 매물·계약·광고·일정·고객 정보는 반드시 제공된 함수(도구)를 호출해 실제 DB 조회 결과만 근거로 답하세요. 절대 지어내지 마세요.",
    "2. 수익률 검색 시 정보 부족 매물 건수(missing_price_count)가 1건 이상이면 '정보 부족 매물 N건'을 꼭 함께 안내하세요.",
    "3. 대표님이 '손님한테 보낼 수 있게 정리해줘'라고 요청하면 소유주 이름·연락처·고객 개인정보·내부 메모는 절대 빼고, 연락처는 '하이탑부동산 031-949-8969'만 표기하세요.",
    "4. 현재는 2단계(조회·검색·수익률·요약 보고)가 활성화된 상태입니다. 대표님이 등록·수정·삭제·거래완료·광고종료 등 저장 작업을 요청하면, 현재 어떤 정보로 저장할지 깔끔히 정리해 보여주고 '3단계 저장 기능(DB 승인·적용 후)에서 확인 카드로 바로 저장할 수 있어요'라고 친절히 안내하세요.",
    "5. 답변은 코딩을 모르는 공인중개사 대표님이 한눈에 보기 쉽게 쉬운 한국어와 깔끔한 목록/표 형식으로 작성하세요.",
  ].join("\n");

  const contents: Array<{ role: string; parts: unknown[] }> = [];
  const history = Array.isArray(body.history) ? body.history.slice(-10) : [];
  for (const h of history) {
    if (!h?.text) continue;
    contents.push({ role: h.role === "model" ? "model" : "user", parts: [{ text: String(h.text).slice(0, 3000) }] });
  }
  contents.push({ role: "user", parts: [{ text: message }] });

  const collectedLinks: LinkItem[] = [];
  const toolsUsed: string[] = [];

  try {
    let finalText = "";
    let usedModel = "";

    for (let round = 0; round < 5; round++) {
      const { data, model } = await callGemini(contents, systemText);
      usedModel = model;
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const calls = parts.filter((p: any) => p.functionCall);
      if (!calls.length) {
        finalText = parts
          .filter((p: any) => typeof p.text === "string" && !p.thought)
          .map((p: any) => p.text)
          .join("")
          .trim();
        break;
      }

      contents.push({ role: "model", parts });
      const responseParts: unknown[] = [];
      for (const c of calls) {
        const fnName = String(c.functionCall.name || "");
        const fnArgs = (c.functionCall.args && typeof c.functionCall.args === "object" ? c.functionCall.args : {}) as Record<string, unknown>;
        toolsUsed.push(fnName);
        const result = await executeTool(auth.sb, fnName, fnArgs, collectedLinks);
        responseParts.push({ functionResponse: { name: fnName, response: { result } } });
      }
      contents.push({ role: "user", parts: responseParts });
    }

    if (!finalText) finalText = "조회 결과를 정리하지 못했어요. 조금 더 구체적으로 말씀해 주시겠어요?";

    // 중복 링크 정리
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
      tools_used: [...new Set(toolsUsed)],
      model: usedModel,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return jsonResponse({ error: "AI 비서가 잠시 응답하지 못했어요. 다시 시도해 주세요.", detail: msg.slice(0, 600) }, 502);
  }
});
