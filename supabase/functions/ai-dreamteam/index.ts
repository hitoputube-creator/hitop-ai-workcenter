// ai-dreamteam: 하이탑 업무센터 "AI 드림팀" 페이지용 노션 중계 서버
// - 관리자(public.admin_users) 계정만 사용 가능 (아니면 403)
// - NOTION_TOKEN 은 Supabase 시크릿에만 보관
// - GET  : 하이탑/로망드림 진행표 + AI 일일보고 (60초 캐시)
//          ?page=<id> : 그 줄(하이탑·로망 진행표)의 본문을 글자로 (쇼츠 보내기용)
// - POST : {action:"approve", pageId}  → 발행대기로 + 발행일이 비어 있으면 자동 배정 (KST)
//          {action:"reject", pageId, toStage, reason}
//          {action:"reschedule", pageId, date:"YYYY-MM-DD"} → 발행일만 변경
//          {action:"published", pageId, channels:[{name,url}]} → 올린 채널·링크·올린 날 기록, 예정 채널을 다 올리면 상태 '완료'
//          {action:"pick", pageId, to:"선택"|"보류"} → 후보 줄만 상태 변경
//          {action:"candidate", title, summary, source, sourceUrl?, 분류?} → 하이탑 진행표에 '후보' 1줄 (리서치 붙여서)
//          {action:"draft", title, material, drafts:{블로그:"…",…}, 분류?} → 하이탑 진행표에 글이 다 된 1줄, '4 썸네일 (큐)' 대기로
import { createClient } from "npm:@supabase/supabase-js@2";

const NOTION_VERSION = "2026-03-11";
const NOTION = "https://api.notion.com/v1";
const DS = {
  haitop: "426b8a58-3f1d-81c9-ab4d-000be314690c",
  romang: "428b8a58-3f1d-8121-a6f2-000b2e63b79f",
  reports: "072a2d5c-e69d-4569-a2d5-780c56c8f0f8",
};
const STAGES: Record<"haitop" | "romang", string[]> = {
  haitop: ["1 리서치 (하크)", "2 기획 (르네)", "3 글 (클로드)", "4 썸네일 (큐)", "5 검수 (클로드)", "6 대표님 승인", "7 발행대기"],
  romang: ["1 트렌드 (피클)", "2 대본·소리 설계 (키링)", "3 자막 (부이)", "4 기준 이미지 (인스팅크트)", "5 영상 (팔리)", "6 나레이션·음악 (피클)", "7 검수 (클로드)", "8 대표님 승인", "9 발행대기"],
};
const PUBLISH = { haitop: "7 발행대기", romang: "9 발행대기" };
const CACHE_MS = 60_000;
// 올리는 요일 (0=일 … 6=토): 하이탑 월·수·금 / 로망드림 화·목·토
const SLOTS: Record<"haitop" | "romang", number[]> = { haitop: [1, 3, 5], romang: [2, 4, 6] };
// 채널 이름 = '올린 채널' 값 = 예정 체크박스 칸 이름, 링크 칸은 '○○ 링크'
const CHANNELS: Record<"haitop" | "romang", string[]> = {
  haitop: ["블로그", "카페", "쇼츠", "스레드", "인스타", "클립", "유튜브 본영상"],
  romang: ["유튜브", "인스타", "페이스북", "네이버 클립", "블로그", "스레드"],
};
const HAITOP_CATEGORIES = ["GTX교통", "상가오피스텔", "아파트주거", "공장창고토지", "세금법률팁", "나도한다AI"];
const WD = ["일", "월", "화", "수", "목", "금", "토"];

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });
const fail = (status: number, code: string, message: string) => json({ error: { code, message } }, status);

class NotionError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

async function notion(path: string, method = "GET", body?: unknown) {
  const token = Deno.env.get("NOTION_TOKEN");
  if (!token) throw new NotionError(500, "missing_notion_token", "NOTION_TOKEN 시크릿이 없어요.");
  const res = await fetch(NOTION + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Notion-Version": NOTION_VERSION, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new NotionError(res.status, data.code || "notion_error", data.message || `Notion ${res.status}`);
  return data;
}

const text = (p: any) => (p?.title || p?.rich_text || []).map((t: any) => t.plain_text).join("");
const sel = (p: any) => p?.select?.name ?? null;
const pageId = (id: string) => String(id || "").replace(/-/g, "").toLowerCase();

function boardRow(r: any, board: "haitop" | "romang") {
  const p = r.properties || {};
  const links: Record<string, string> = {};
  for (const c of CHANNELS[board]) { const u = p[`${c} 링크`]?.url; if (u) links[c] = u; }
  return {
    id: r.id,
    url: r.url,
    소재: text(p["소재"]) || "제목 없음",
    상태: sel(p["상태"]),
    현재단계: sel(p["현재 단계"]),
    단계상태: sel(p["단계 상태"]),
    마지막수정: p["마지막 수정"]?.last_edited_time ?? r.last_edited_time,
    파일링크: p["파일 링크"]?.url ?? null,
    발행일: dateOnly(p["발행일"]?.date?.start),
    올린날: dateOnly(p["올린 날"]?.date?.start),
    올린채널: (p["올린 채널"]?.multi_select || []).map((o: any) => o.name),
    링크: links,
    예정채널: CHANNELS[board].filter((c) => p[c]?.checkbox === true),
  };
}

// 'YYYY-MM-DD' 만 (시간이 붙어 있으면 한국 시간 날짜로)
function dateOnly(s: unknown): string | null {
  const v = String(s || "");
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const t = Date.parse(v);
  return Number.isNaN(t) ? v.slice(0, 10) : kstDate(new Date(t));
}
function kstDate(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
function addDays(ymd: string, n: number) {
  const t = new Date(ymd + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
const weekday = (ymd: string) => new Date(ymd + "T00:00:00Z").getUTCDay();
function validYmd(s: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = new Date(s + "T00:00:00Z");
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === s;
}

// 진행표 전체 줄 (100줄씩 최대 10번)
async function queryAll(id: string, extra: Record<string, unknown> = {}) {
  const out: any[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 10; i++) {
    const j = await notion(`/data_sources/${id}/query`, "POST", { page_size: 100, ...extra, ...(cursor ? { start_cursor: cursor } : {}) });
    out.push(...(j.results || []));
    if (!j.has_more || !j.next_cursor) break;
    cursor = j.next_cursor;
  }
  return out;
}

// 내일부터, 같은 진행표의 '발행대기'·'완료' 줄 발행일과 겹치지 않는 가장 빠른 올리는 요일
async function nextFreeDate(board: "haitop" | "romang", selfId: string) {
  const rows = await queryAll(DS[board], {
    filter: { or: [{ property: "상태", select: { equals: "발행대기" } }, { property: "상태", select: { equals: "완료" } }] },
  });
  const taken = new Set<string>();
  for (const r of rows) {
    if (pageId(r.id) === pageId(selfId)) continue;
    const d = dateOnly(r.properties?.["발행일"]?.date?.start);
    if (d) taken.add(d);
  }
  let d = addDays(kstDate(), 1);
  for (let i = 0; i < 400; i++, d = addDays(d, 1)) {
    if (SLOTS[board].includes(weekday(d)) && !taken.has(d)) return d;
  }
  throw new NotionError(500, "no_free_date", "비어 있는 발행일을 찾지 못했어요.");
}
const dateLabel = (ymd: string) => `${Number(ymd.slice(5, 7))}월 ${Number(ymd.slice(8, 10))}일(${WD[weekday(ymd)]})`;

let cache: { at: number; data: unknown } | null = null;

async function loadAll(fresh = false) {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.data;
  const q = (id: string, prop: string) =>
    notion(`/data_sources/${id}/query`, "POST", { page_size: 100, sorts: [{ property: prop, direction: "descending" }] });
  const sorts = { sorts: [{ property: "마지막 수정", direction: "descending" }] };
  const [h, r, rep] = await Promise.all([
    queryAll(DS.haitop, sorts),
    queryAll(DS.romang, sorts),
    q(DS.reports, "날짜"),
  ]);
  const data = {
    haitop: h.map((x: any) => boardRow(x, "haitop")),
    romang: r.map((x: any) => boardRow(x, "romang")),
    reports: (rep.results || []).map((x: any) => ({
      AI: sel(x.properties?.["AI"]),
      날짜: x.properties?.["날짜"]?.date?.start ?? null,
    })),
    fetchedAt: new Date().toISOString(),
  };
  cache = { at: Date.now(), data };
  return data;
}

// 이 페이지가 두 진행표 중 어디에 속하는지 확인 (다른 노션 페이지는 손대지 않음)
async function boardOf(id: string) {
  const pg = await notion(`/pages/${encodeURIComponent(id)}`);
  const ds = pageId(pg.parent?.data_source_id || "");
  const board = ds === pageId(DS.haitop) ? "haitop" : ds === pageId(DS.romang) ? "romang" : null;
  if (!board) throw new NotionError(400, "not_relay_page", "AI 릴레이 진행표의 줄이 아니에요.");
  return { board: board as "haitop" | "romang", page: pg };
}

function kstStamp() {
  const f = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const g = (t: string) => f.find((x) => x.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")} ${g("hour")}:${g("minute")}`;
}

// ---------- 본문 쓰기·읽기 ----------
const rt = (s: string) => [{ type: "text", text: { content: s } }];
const h2 = (s: string) => ({ object: "block", type: "heading_2", heading_2: { rich_text: rt(s.slice(0, 1900)) } });
const h3 = (s: string) => ({ object: "block", type: "heading_3", heading_3: { rich_text: rt(s.slice(0, 1900)) } });
// 긴 글은 문단(빈 줄) 단위로, 문단이 1,900자를 넘으면 잘라서 여러 블록으로
function paras(s: string) {
  const out: any[] = [];
  for (const chunk of String(s || "").replace(/\r/g, "").split(/\n{2,}/)) {
    let c = chunk.trim();
    while (c.length) {
      out.push({ object: "block", type: "paragraph", paragraph: { rich_text: rt(c.slice(0, 1900)) } });
      c = c.slice(1900);
    }
  }
  return out;
}
async function appendBlocks(id: string, blocks: any[]) {
  for (let i = 0; i < blocks.length; i += 90) {
    await notion(`/blocks/${id}/children`, "PATCH", { children: blocks.slice(i, i + 90) });
  }
}
async function pageText(id: string) {
  const lines: string[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 10; i++) {
    const j = await notion(`/blocks/${id}/children?page_size=100${cursor ? "&start_cursor=" + cursor : ""}`);
    for (const b of j.results || []) {
      const v = b[b.type];
      const s = (v?.rich_text || []).map((t: any) => t.plain_text).join("");
      if (b.type?.startsWith("heading_")) lines.push("", "## " + s);
      else if (b.type === "bulleted_list_item" || b.type === "numbered_list_item") lines.push("- " + s);
      else if (b.type === "divider") lines.push("---");
      else lines.push(s);
    }
    if (!j.has_more || !j.next_cursor) break;
    cursor = j.next_cursor;
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
const cleanTitle = (s: unknown) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 120);
const catOf = (s: unknown) => (HAITOP_CATEGORIES.includes(String(s || "")) ? String(s) : null);

async function isAdmin(req: Request) {
  const auth = req.headers.get("Authorization") || "";
  const jwt = auth.replace(/^Bearer\s+/i, "");
  if (!jwt) return false;
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const sb = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
  const { data: u, error: ue } = await sb.auth.getUser(jwt);
  if (ue || !u?.user) return false;
  const { data, error } = await sb.rpc("is_admin");
  return !error && data === true;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    if (!(await isAdmin(req))) return fail(403, "forbidden", "대표님(관리자) 계정만 볼 수 있어요.");

    if (req.method === "GET") {
      const sp = new URL(req.url).searchParams;
      const pid = sp.get("page");
      if (pid) {
        if (!/^[0-9a-f-]{32,36}$/i.test(pid)) return fail(400, "bad_page_id", "page가 올바르지 않아요.");
        const { board, page } = await boardOf(pid);
        return json({ ok: true, board, 소재: text(page.properties?.["소재"]), text: await pageText(pid) });
      }
      // ?fresh=1 : 승인·반려 직후 화면을 바로 맞추기 위해 캐시를 건너뜀
      return json(await loadAll(sp.get("fresh") === "1"));
    }

    if (req.method === "POST") {
      const body = await req.json().catch(() => ({}));

      // ---- 새 줄 만들기 (콘텐츠 스튜디오에서) ----
      if (body.action === "candidate" || body.action === "draft") {
        const title = cleanTitle(body.title);
        if (!title) return fail(400, "missing_title", "제목(소재)이 비어 있어요.");
        const props: Record<string, unknown> = {
          "소재": { title: rt(title) },
          "제안한 AI": { select: { name: "대표님" } },
        };
        const cat = catOf(body["분류"]);
        if (cat) props["분류"] = { select: { name: cat } };
        const srcUrl = String(body.sourceUrl || "").trim();
        if (/^https:\/\/\S+$/i.test(srcUrl) && srcUrl.length < 2000) props["출처"] = { url: srcUrl };
        const stamp = kstStamp();
        let blocks: any[] = [];
        if (body.action === "candidate") {
          const summary = String(body.summary || "").trim().slice(0, 8000);
          if (!summary) return fail(400, "missing_summary", "요약이 비어 있어요.");
          props["상태"] = { select: { name: "후보" } };
          blocks = [h2(`1. 리서치 — 대표님 (콘텐츠 스튜디오, ${stamp})`), ...paras(summary)];
          const src = String(body.source || "").trim().slice(0, 1500);
          if (src) blocks.push(...paras("출처: " + src));
        } else {
          const drafts = body.drafts && typeof body.drafts === "object" ? body.drafts : {};
          const names = CHANNELS.haitop.filter((c) => typeof drafts[c] === "string" && drafts[c].trim());
          if (!names.length) return fail(400, "missing_drafts", "저장할 글이 없어요.");
          props["상태"] = { select: { name: "제작중" } };
          props["현재 단계"] = { select: { name: "4 썸네일 (큐)" } };
          props["단계 상태"] = { select: { name: "대기" } };
          for (const c of names) props[c] = { checkbox: true };
          const material = String(body.material || "").trim().slice(0, 8000);
          if (material) blocks.push(h2(`1. 자료 — 대표님 (${stamp})`), ...paras(material));
          blocks.push(h2(`3. 글 — 콘텐츠 스튜디오 (${stamp})`));
          for (const c of names) blocks.push(h3(c), ...paras(String(drafts[c]).slice(0, 20000)));
        }
        const pg = await notion("/pages", "POST", { parent: { type: "data_source_id", data_source_id: DS.haitop }, properties: props });
        await appendBlocks(pg.id, blocks);
        cache = null;
        return json({ ok: true, action: body.action, pageId: pg.id, url: pg.url, 상태: body.action === "candidate" ? "후보" : "제작중" });
      }

      const id = String(body.pageId || "");
      if (!/^[0-9a-f-]{32,36}$/i.test(id)) return fail(400, "bad_page_id", "pageId가 올바르지 않아요.");

      // 후보 → '선택'(만들기) 또는 '보류' — 후보 줄만 바꿈
      if (body.action === "pick") {
        const to = String(body.to || "");
        if (!["선택", "보류"].includes(to)) return fail(400, "bad_pick", "to는 '선택' 또는 '보류'예요.");
        const { board, page } = await boardOf(id);
        if (sel(page.properties?.["상태"]) !== "후보") return fail(409, "not_candidate", "이미 후보가 아니에요. 새로고침해 주세요.");
        await notion(`/pages/${id}`, "PATCH", { properties: { "상태": { select: { name: to } } } });
        cache = null;
        return json({ ok: true, action: "pick", board, 상태: to });
      }

      if (body.action === "approve") {
        const { board, page } = await boardOf(id);
        const had = dateOnly(page.properties?.["발행일"]?.date?.start);
        const date = had || (await nextFreeDate(board, id));
        const props: Record<string, unknown> = {
          "현재 단계": { select: { name: PUBLISH[board] } },
          "상태": { select: { name: "발행대기" } },
        };
        if (!had) props["발행일"] = { date: { start: date } };
        await notion(`/pages/${id}`, "PATCH", { properties: props });
        cache = null;
        return json({ ok: true, action: "approve", board, 현재단계: PUBLISH[board], 상태: "발행대기", 발행일: date, 자동배정: !had, 발행일표시: dateLabel(date) });
      }

      if (body.action === "reschedule") {
        const date = String(body.date || "");
        if (!validYmd(date)) return fail(400, "bad_date", "날짜는 YYYY-MM-DD 형식으로 보내 주세요.");
        const { board } = await boardOf(id);
        await notion(`/pages/${id}`, "PATCH", { properties: { "발행일": { date: { start: date } } } });
        cache = null;
        return json({ ok: true, action: "reschedule", board, 발행일: date, 발행일표시: dateLabel(date) });
      }

      if (body.action === "published") {
        const { board, page } = await boardOf(id);
        const row = boardRow(page, board);
        const list = Array.isArray(body.channels) ? body.channels : [];
        const names: string[] = [];
        const props: Record<string, unknown> = {};
        for (const c of list) {
          const name = String(c?.name || "").trim();
          if (!CHANNELS[board].includes(name)) return fail(400, "bad_channel", `'${name}'은(는) 이 진행표의 채널이 아니에요.`);
          if (!names.includes(name)) names.push(name);
          const url = String(c?.url || "").trim();
          if (url) {
            if (!/^https:\/\/\S+$/i.test(url) || url.length > 2000) return fail(400, "bad_url", `${name} 링크는 https:// 로 시작해야 해요.`);
            props[`${name} 링크`] = { url };
          }
        }
        // 기존 값은 유지하고 더함 (진행표 채널 순서대로)
        const merged = CHANNELS[board].filter((c) => row.올린채널.includes(c) || names.includes(c));
        const extra = row.올린채널.filter((c: string) => !CHANNELS[board].includes(c)); // 노션에서 직접 넣은 다른 값도 지우지 않음
        if (!merged.length && !extra.length) return fail(400, "no_channel", "올린 채널을 하나 이상 골라 주세요.");
        props["올린 채널"] = { multi_select: [...merged, ...extra].map((name) => ({ name })) };
        const postedAt = row.올린날 || kstDate();
        if (!row.올린날) props["올린 날"] = { date: { start: postedAt } };
        const planned = row.예정채널;
        const remaining = planned.filter((c) => !merged.includes(c));
        const done = remaining.length === 0;
        if (done) props["상태"] = { select: { name: "완료" } };
        await notion(`/pages/${id}`, "PATCH", { properties: props });
        cache = null;
        return json({ ok: true, action: "published", board, 올린채널: [...merged, ...extra], 예정채널: planned, 남은채널: remaining, 올린날: postedAt, 상태: done ? "완료" : row.상태 });
      }

      if (body.action === "reject") {
        const toStage = String(body.toStage || "");
        const reason = String(body.reason || "").trim().slice(0, 1800);
        if (!reason) return fail(400, "missing_reason", "반려 사유를 적어 주세요.");
        const { board } = await boardOf(id);
        if (!STAGES[board].includes(toStage)) return fail(400, "bad_stage", "되돌릴 단계가 진행표 목록에 없어요.");
        await notion(`/pages/${id}`, "PATCH", {
          properties: { "현재 단계": { select: { name: toStage } }, "단계 상태": { select: { name: "대기" } } },
        });
        await notion(`/blocks/${id}/children`, "PATCH", {
          children: [
            { object: "block", type: "heading_2", heading_2: { rich_text: [{ type: "text", text: { content: `반려 — 대표님 (${kstStamp()})` } }] } },
            { object: "block", type: "paragraph", paragraph: { rich_text: [{ type: "text", text: { content: reason } }] } },
          ],
        });
        cache = null;
        return json({ ok: true, action: "reject", board, 현재단계: toStage, 단계상태: "대기" });
      }
      return fail(400, "bad_action", "action은 approve, reject, reschedule, published, pick, candidate, draft 중 하나예요.");
    }
    return fail(405, "method_not_allowed", "GET 또는 POST만 쓸 수 있어요.");
  } catch (e) {
    if (e instanceof NotionError) return fail(e.status >= 400 && e.status < 600 ? e.status : 502, e.code, e.message);
    return fail(500, "server_error", String((e as Error)?.message || e));
  }
});
