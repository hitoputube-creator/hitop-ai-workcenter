// shorts-tts: 쇼츠 스튜디오 "자동 음성" — 대본 한 줄 = 음성 파일 하나
// - 대표님(admin_users) 또는 하이탑 승인 직원(hitop_approved_staff)만
// - 1순위 Gemini TTS (GEMINI_API_KEY, 24kHz PCM → WAV로 감싸서) / 2순위 OpenAI TTS (OPENAI_API_KEY, mp3)
// - 키는 Supabase 시크릿에만. 응답에는 음성 데이터(base64)만.
// POST {lines:["문장1","문장2",…], voice?:"female"|"male", speed?:"normal"|"fast"}
//  → {ok, provider, clips:[{i, mime, b64}], failed:[i…]}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY");
const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");
const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY");
const GEMINI_TTS_MODELS = ["gemini-2.5-flash-preview-tts", "gemini-2.5-pro-preview-tts"];
const OPENAI_TTS_MODELS = ["gpt-4o-mini-tts", "tts-1"];
const MAX_LINES = 24;
const MAX_CHARS = 220;

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

async function rpcTrue(name: string, token: string) {
  try {
    const r = await fetch(SUPABASE_URL + "/rest/v1/rpc/" + name, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY!, Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: "{}",
    });
    return r.ok && (await r.json()) === true;
  } catch { return false; }
}
async function access(req: Request): Promise<0 | 1 | 2> {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token || !SUPABASE_URL || !SUPABASE_ANON_KEY) return 0;
  try {
    const u = await fetch(SUPABASE_URL + "/auth/v1/user", { headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + token } });
    if (!u.ok) return 0;
  } catch { return 0; }
  if (await rpcTrue("is_admin", token)) return 2;
  if (await rpcTrue("is_hitop_approved_staff", token)) return 2;
  return 1;
}

function b64ToBytes(b64: string) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64(u8: Uint8Array) {
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}
// 16비트 모노 PCM 앞에 WAV 머리말
function pcmToWav(pcm: Uint8Array, rate = 24000) {
  const h = new ArrayBuffer(44);
  const v = new DataView(h);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + pcm.length, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, "data"); v.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length);
  out.set(new Uint8Array(h), 0); out.set(pcm, 44);
  return out;
}

async function geminiLine(model: string, text: string, voice: string, fast: boolean) {
  const style = fast ? "밝고 또렷한 부동산 안내 말투로, 조금 빠르게 읽어 주세요: " : "밝고 또렷한 부동산 안내 말투로 읽어 주세요: ";
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY! },
    body: JSON.stringify({
      contents: [{ parts: [{ text: style + text }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice === "male" ? "Charon" : "Kore" } } },
      },
    }),
    signal: AbortSignal.timeout(45000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error("Gemini TTS " + model + " " + res.status + ": " + (data?.error?.message || ""));
  const part = (data?.candidates?.[0]?.content?.parts || []).find((p: any) => p.inlineData?.data);
  if (!part) throw new Error("Gemini TTS 빈 응답");
  const mime = String(part.inlineData.mimeType || "");
  const raw = b64ToBytes(part.inlineData.data);
  if (/wav|mpeg|mp3|ogg/i.test(mime)) return { mime, b64: part.inlineData.data };
  const rate = Number((mime.match(/rate=(\d+)/) || [])[1]) || 24000;
  return { mime: "audio/wav", b64: bytesToB64(pcmToWav(raw, rate)) };
}
async function openaiLine(model: string, text: string, voice: string, fast: boolean) {
  const res = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + OPENAI_API_KEY! },
    body: JSON.stringify({ model, voice: voice === "male" ? "onyx" : "nova", input: text, response_format: "mp3", speed: fast ? 1.12 : 1.0 }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error("OpenAI TTS " + model + " " + res.status + ": " + (await res.text()).slice(0, 200));
  return { mime: "audio/mpeg", b64: bytesToB64(new Uint8Array(await res.arrayBuffer())) };
}

// 한 서비스로 전부 (목소리가 섞이지 않게) — 첫 줄로 쓸 수 있는 모델을 정한 뒤 나머지를 4개씩 동시에
async function runAll(lines: string[], voice: string, fast: boolean) {
  const tries: { name: string; fn: (t: string) => Promise<{ mime: string; b64: string }> }[] = [];
  if (GEMINI_API_KEY) for (const m of GEMINI_TTS_MODELS) tries.push({ name: "gemini", fn: (t) => geminiLine(m, t, voice, fast) });
  if (OPENAI_API_KEY) for (const m of OPENAI_TTS_MODELS) tries.push({ name: "openai", fn: (t) => openaiLine(m, t, voice, fast) });
  const errs: string[] = [];
  for (const t of tries) {
    let first;
    try { first = await t.fn(lines[0]); } catch (e) { errs.push(String((e as Error).message || e)); continue; }
    const clips: { i: number; mime: string; b64: string }[] = [{ i: 0, ...first }];
    const failed: number[] = [];
    const rest = lines.map((_, i) => i).slice(1);
    for (let k = 0; k < rest.length; k += 4) {
      await Promise.all(rest.slice(k, k + 4).map(async (i) => {
        for (let a = 0; a < 2; a++) {
          try { clips.push({ i, ...(await t.fn(lines[i])) }); return; } catch { /* 한 번 더 */ }
        }
        failed.push(i);
      }));
    }
    clips.sort((a, b) => a.i - b.i);
    return { provider: t.name, clips, failed };
  }
  throw new Error(errs.join(" | ") || "음성 AI 키가 없어요.");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST만 돼요." }, 405);
  const lv = await access(req);
  if (lv === 0) return json({ error: "로그인이 필요해요. 업무센터에 다시 로그인한 뒤 눌러 주세요." }, 401);
  if (lv === 1) return json({ error: "자동 음성은 대표님과 승인된 하이탑 직원 계정만 쓸 수 있어요." }, 403);
  const body = await req.json().catch(() => ({}));
  const lines = (Array.isArray(body.lines) ? body.lines : []).map((x: unknown) => String(x || "").replace(/\s+/g, " ").trim().slice(0, MAX_CHARS));
  if (!lines.length || lines.some((x: string) => !x)) return json({ error: "읽을 문장이 비어 있어요. 컷마다 대본이 있어야 해요." }, 400);
  if (lines.length > MAX_LINES) return json({ error: `한 번에 ${MAX_LINES}줄까지 만들 수 있어요.` }, 400);
  try {
    const r = await runAll(lines, body.voice === "male" ? "male" : "female", body.speed === "fast");
    return json({ ok: true, ...r });
  } catch (e) {
    const m = String((e as Error).message || e);
    return json({ error: /429|quota|billing|credit/i.test(m) ? "음성 AI 사용 한도를 다 썼거나 충전금이 부족해요." : "음성을 만들지 못했어요. 잠시 뒤 다시 눌러 주세요.", detail: m.slice(0, 1500) }, 502);
  }
});
