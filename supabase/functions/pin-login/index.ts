// 업무센터 6자리 간편로그인.
// verify_jwt=false: 로그인 전 호출이므로 함수 안에서 직접 인증한다.
//  - register: 방금(15분 이내) 이메일+비밀번호로 로그인한 사용자만
//  - login/remove: 기기에 저장된 비밀값이 맞아야 하며, login은 6자리까지 확인 (5회 실패 시 해제)
import { createClient } from "jsr:@supabase/supabase-js@2";

// 업무센터·매물관리(github.io)와 업무일지(vercel)
const ALLOWED_ORIGINS = [
  "https://hitoputube-creator.github.io",
  "https://haitop-realestate-diary.vercel.app",
];
const corsFor = (req: Request) => ({
  "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(req.headers.get("origin") || "")
    ? req.headers.get("origin")! : ALLOWED_ORIGINS[0],
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECRET = /^[0-9a-f]{64}$/;
const PIN = /^\d{6}$/;

async function sha256(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}
function isWeak(pin: string) {
  return /^(\d)\1{5}$/.test(pin) || "01234567890".includes(pin) || "09876543210".includes(pin);
}
// getUser()로 서명이 확인된 토큰에서만 호출한다.
function recentPasswordLogin(token: string) {
  try {
    let part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    part += "=".repeat((4 - (part.length % 4)) % 4);
    const claims = JSON.parse(atob(part));
    const now = Date.now() / 1000;
    return (claims.amr || []).some((m: { method: string; timestamp: number }) =>
      m.method === "password" && now - m.timestamp < 15 * 60);
  } catch {
    return false;
  }
}

Deno.serve(async (req: Request) => {
  const cors = corsFor(req);
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ status: "error" }, 405);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply({ status: "error" }, 400); }

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const action = String(body.action || "");
  const secret = String(body.secret || "");
  const pin = String(body.pin || "");
  const deviceId = String(body.deviceId || "");
  if (!SECRET.test(secret)) return reply({ status: "error" }, 400);

  try {
    if (action === "register") {
      const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data, error } = await admin.auth.getUser(token);
      if (error || !data.user) return reply({ status: "unauthorized" });
      if (!recentPasswordLogin(token)) return reply({ status: "reauth" });
      if (!PIN.test(pin) || isWeak(pin)) return reply({ status: "weak" });
      const result = await admin.rpc("hitop_pin_register", {
        p_user: data.user.id, p_secret_hash: await sha256(secret), p_pin: pin,
      });
      if (result.error) throw result.error;
      return reply({ status: "ok", deviceId: result.data });
    }

    if (!UUID.test(deviceId)) return reply({ status: "unknown" });

    if (action === "login") {
      if (!PIN.test(pin)) return reply({ status: "error" }, 400);
      const result = await admin.rpc("hitop_pin_verify", {
        p_device: deviceId, p_secret_hash: await sha256(secret), p_pin: pin,
      });
      if (result.error) throw result.error;
      if (result.data.status !== "ok") return reply(result.data);
      // 메일은 발송되지 않는다. 1회용 토큰을 만들어 브라우저가 세션으로 교환한다.
      const link = await admin.auth.admin.generateLink({ type: "magiclink", email: result.data.email });
      if (link.error) throw link.error;
      return reply({ status: "ok", tokenHash: link.data.properties.hashed_token });
    }

    if (action === "remove") {
      const result = await admin.from("hitop_pin_devices").delete()
        .eq("id", deviceId).eq("secret_hash", await sha256(secret));
      if (result.error) throw result.error;
      return reply({ status: "ok" });
    }

    return reply({ status: "error" }, 400);
  } catch (error) {
    console.error("pin-login", action, (error as Error).message);
    return reply({ status: "error" }, 500);
  }
});
