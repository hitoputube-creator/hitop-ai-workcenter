// 예전 AI 비서 서버(hitop-assistant)의 3장 견적서 계산 부분 — 참고용 보관본 (실행되지 않음)
// 원본: supabase/functions/hitop-assistant/index.ts (커밋 기록에 전체 보관)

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

