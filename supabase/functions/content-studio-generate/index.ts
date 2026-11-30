// content-studio-generate
//
// 하이탑 콘텐츠 스튜디오의 생성 요청을 대신 처리하는 프록시.
// 프론트엔드는 AI 키를 갖지 않고, 이 함수만 호출한다.
// 1순위: Gemini (GEMINI_API_KEY) / 2순위: OpenAI / 3순위: Anthropic (충전금이 있을 때만)
// 키는 Supabase Edge Function 시크릿에만 저장되고 응답·로그로 나가지 않는다.
// 사용 가능: 관리자(public.admin_users) 또는 하이탑 승인 직원(public.hitop_approved_staff)만.
//   로그인만 한 다른 계정(가족·다른 사무실 등)은 403 — AI 비용이 새지 않게.

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");
const GEMINI_MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash"];
const CALL_TIMEOUT_MS = 40000; // 한 번 호출 최대 대기
const TOTAL_BUDGET_MS = 110000; // 전체 최대 대기(이후 남은 시도는 건너뜀)
let DEADLINE = 0;
function timeLeft() { return DEADLINE - Date.now(); }
const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY");
const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY");
const OPENAI_MODELS = ["gpt-6-luna"];
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY");
const ANTHROPIC_MODEL = "claude-sonnet-5";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

async function callGeminiModel(model: string, prompt: string, useSearch: boolean, maxTokens: number): Promise<string> {
  const body: Record<string, unknown> = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { maxOutputTokens: maxTokens },
  };
  if (useSearch) body.tools = [{ google_search: {} }];
  const res = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY! },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Math.max(1000, Math.min(CALL_TIMEOUT_MS, timeLeft()))),
    },
  );
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error("Gemini " + model + " 오류 (" + res.status + "): " + (data?.error?.message || "알 수 없는 오류"));
  }
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts
    .filter((p: { text?: string; thought?: boolean }) => typeof p.text === "string" && !p.thought)
    .map((p: { text: string }) => p.text)
    .join("")
    .trim();
  if (!text) throw new Error("Gemini가 빈 답변을 돌려줬습니다.");
  return text;
}

async function callGemini(prompt: string, useSearch: boolean, maxTokens: number, only?: string): Promise<string> {
  const models = only && GEMINI_MODELS.includes(only) ? [only] : GEMINI_MODELS;
  const errs: string[] = [];
  for (const m of models) {
    if (timeLeft() < 3000) break;
    try {
      return await callGeminiModel(m, prompt, useSearch, maxTokens);
    } catch (e) {
      errs.push(e instanceof Error ? e.message : String(e));
    }
  }
  throw new Error(errs.join(" | "));
}

async function callOpenAI(prompt: string, useSearch: boolean, maxTokens: number): Promise<string> {
  const errs: string[] = [];
  for (const model of OPENAI_MODELS) {
    try {
      const body: Record<string, unknown> = { model, input: prompt, max_output_tokens: maxTokens };
      if (useSearch) body.tools = [{ type: "web_search" }];
      const res = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + OPENAI_API_KEY! },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Math.max(1000, Math.min(CALL_TIMEOUT_MS, timeLeft()))),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error("OpenAI " + model + " 오류 (" + res.status + "): " + (data?.error?.message || "알 수 없는 오류"));
      }
      let text = typeof data.output_text === "string" ? data.output_text : "";
      if (!text) {
        text = (data.output || [])
          .filter((o: { type: string }) => o.type === "message")
          .flatMap((o: { content?: { type: string; text?: string }[] }) => o.content || [])
          .filter((c: { type: string }) => c.type === "output_text")
          .map((c: { text?: string }) => c.text || "")
          .join("");
      }
      text = text.trim();
      if (!text) throw new Error("OpenAI " + model + "가 빈 답변을 돌려줬습니다.");
      return text;
    } catch (e) {
      errs.push(e instanceof Error ? e.message : String(e));
    }
  }
  throw new Error(errs.join(" | "));
}

async function callAnthropic(prompt: string, useSearch: boolean, maxTokens: number): Promise<string> {
  const body: Record<string, unknown> = {
    model: ANTHROPIC_MODEL,
    max_tokens: maxTokens,
    messages: [{ role: "user", content: prompt }],
  };
  if (useSearch) body.tools = [{ type: "web_search_20250305", name: "web_search" }];
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY!,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(Math.max(1000, Math.min(CALL_TIMEOUT_MS, timeLeft()))),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error("Anthropic 오류 (" + res.status + "): " + (data?.error?.message || "알 수 없는 오류"));
  }
  return (data.content || [])
    .filter((b: { type: string }) => b.type === "text")
    .map((b: { text: string }) => b.text)
    .join("\n")
    .trim();
}

// 로그인 토큰으로 DB 함수(is_admin / is_hitop_approved_staff)를 불러 true 인지 확인
async function rpcTrue(name: string, token: string): Promise<boolean> {
  try {
    const r = await fetch(SUPABASE_URL + "/rest/v1/rpc/" + name, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY!, Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: "{}",
    });
    if (!r.ok) return false;
    return (await r.json()) === true;
  } catch {
    return false;
  }
}

// 0 = 로그인 안 됨, 1 = 로그인은 했지만 권한 없음, 2 = 사용 가능
async function access(req: Request): Promise<0 | 1 | 2> {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token || !SUPABASE_URL || !SUPABASE_ANON_KEY) return 0;
  try {
    const u = await fetch(SUPABASE_URL + "/auth/v1/user", {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + token },
    });
    if (!u.ok) return 0;
  } catch {
    return 0;
  }
  if (await rpcTrue("is_admin", token)) return 2;
  if (await rpcTrue("is_hitop_approved_staff", token)) return 2;
  return 1;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "POST 요청만 지원합니다." }, 405);
  }
  const level = await access(req);
  if (level === 0) {
    return jsonResponse({ error: "로그인이 필요해요. 로그인 후 다시 시도해 주세요." }, 401);
  }
  if (level === 1) {
    return jsonResponse({ error: "AI 글쓰기는 대표님과 승인된 하이탑 직원 계정만 쓸 수 있어요." }, 403);
  }
  if (!GEMINI_API_KEY && !OPENAI_API_KEY && !ANTHROPIC_API_KEY) {
    return jsonResponse({ error: "AI 키가 설정되지 않았습니다." }, 500);
  }

  let body: { prompt?: string; useSearch?: boolean; maxTokens?: number; model?: string; provider?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "요청 본문이 유효한 JSON이 아닙니다." }, 400);
  }

  const prompt = (body.prompt || "").trim();
  if (!prompt) {
    return jsonResponse({ error: "prompt가 비어 있습니다." }, 400);
  }
  const maxTokens = Number.isFinite(body.maxTokens) ? Number(body.maxTokens) : 8192;
  const useSearch = !!body.useSearch;

  DEADLINE = Date.now() + TOTAL_BUDGET_MS;
  const errors: string[] = [];
  const only = body.provider;
  if (GEMINI_API_KEY && (!only || only === "gemini")) {
    try {
      return jsonResponse({ text: await callGemini(prompt, useSearch, maxTokens, body.model), provider: "gemini" });
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (OPENAI_API_KEY && timeLeft() > 3000 && (!only || only === "openai")) {
    try {
      return jsonResponse({ text: await callOpenAI(prompt, useSearch, maxTokens), provider: "openai" });
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (ANTHROPIC_API_KEY && timeLeft() > 3000 && (!only || only === "anthropic")) {
    try {
      return jsonResponse({ text: await callAnthropic(prompt, useSearch, Math.min(maxTokens, 4096)), provider: "anthropic" });
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  const all = errors.join(" / ");
  const friendly = /429|quota|credit|billing/i.test(all)
    ? "AI 사용 한도를 다 썼거나 충전금이 부족해요. 잠시 뒤 다시 해 보시고, 계속 안 되면 AI 결제 설정을 확인해 주세요."
    : "AI가 지금 응답하지 못했어요. 잠시 뒤 다시 눌러 주세요.";
  return jsonResponse({ error: friendly, detail: all.slice(0, 1500) }, 502);
});
