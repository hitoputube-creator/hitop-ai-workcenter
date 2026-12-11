/* 하이탑 대표님 전용 「Claude 듀엣 열기」 버튼 (2026-12-11)
 * - 예전 AI 비서 챗봇 위젯을 없애고, 같은 자리(오른쪽 아래)에 Claude 듀엣을 새 탭으로 여는 버튼만 둔다.
 * - hitop-ai-workcenter, haitop-realty-system, 업무일지가 이 한 파일을 함께 불러온다.
 * - 대표님 관리자 계정(rpc/is_admin === true)일 때만 보인다. 직원·외부 AI 계정·케이탑에는 보이지 않는다.
 * - 이 파일에는 API 키나 서버 호출이 없다. 버튼은 링크만 연다.
 */
(function () {
  "use strict";
  if (window.__hitopDuetLoaded) return;
  window.__hitopDuetLoaded = true;

  // 공통 아래 메뉴 줄(hitop-nav.js)도 이 파일이 함께 불러온다. 업무센터·매물관리·업무일지 모두 여기서 받는다.
  (function loadHitopNav() {
    if (document.getElementById("hitop-nav-loader") || window.__hitopNavLoaded) return;
    var me = document.currentScript && document.currentScript.src;
    var base = me ? me.replace(/[^\/]*(\?.*)?$/, "") : "https://hitoputube-creator.github.io/hitop-ai-workcenter/";
    var n = document.createElement("script");
    n.id = "hitop-nav-loader";
    n.src = base + "hitop-nav.js?v=20261212-topic";
    n.defer = true;
    (document.head || document.documentElement).appendChild(n);
  })();

  var DUET_URL = "https://claude.ai/messages";
  var SKIP_PATH = /(login|reset-password|print-listing|property-print|scheduler)\.html$/i;
  if (SKIP_PATH.test(location.pathname)) return;
  if (typeof window.OfficeConfig !== "undefined" && window.OfficeConfig && window.OfficeConfig.id !== "hitop") return;

  function findClient() {
    if (window.hitopWcAuthClient || window.hitopAuthClient || window.__hitopSupabase) return window.hitopWcAuthClient || window.hitopAuthClient || window.__hitopSupabase;
    try { if (typeof hitopWcAuthClient !== "undefined") return hitopWcAuthClient; } catch (_) {}
    try { if (typeof hitopAuthClient !== "undefined") return hitopAuthClient; } catch (_) {}
    return null;
  }
  async function waitForClient(maxMs) {
    var end = Date.now() + (maxMs || 8000);
    while (Date.now() < end) {
      var c = findClient();
      if (c && c.auth) return c;
      await new Promise(function (r) { setTimeout(r, 200); });
    }
    return null;
  }

  function addStyle() {
    if (document.getElementById("hitopDuetStyle")) return;
    var st = document.createElement("style");
    st.id = "hitopDuetStyle";
    st.textContent =
      "@media print{#hitopDuetFab{display:none!important}}" +
      "#hitopDuetFab{position:fixed;right:20px;bottom:calc(20px + env(safe-area-inset-bottom));z-index:9998;display:inline-flex;align-items:center;gap:8px;min-height:48px;padding:0 18px;border-radius:999px;border:0;background:#0E6B5C;color:#fff;font:700 14px Pretendard,'Noto Sans KR','Malgun Gothic',sans-serif;box-shadow:0 8px 22px rgba(14,107,92,.32);cursor:pointer;text-decoration:none;-webkit-tap-highlight-color:transparent;touch-action:manipulation;transition:transform .15s,box-shadow .15s}" +
      "#hitopDuetFab:hover{transform:translateY(-2px);box-shadow:0 12px 26px rgba(14,107,92,.42)}" +
      "#hitopDuetFab:active{transform:scale(.97)}" +
      "#hitopDuetFab .hd-dot{width:8px;height:8px;border-radius:50%;background:#F7C08A;box-shadow:0 0 0 3px rgba(247,192,138,.3)}" +
      "@media(max-width:760px){#hitopDuetFab{right:14px;bottom:calc(14px + env(safe-area-inset-bottom));min-height:46px;padding:0 16px;font-size:13.5px}}";
    document.head.appendChild(st);
  }

  function addButton() {
    if (document.getElementById("hitopDuetFab")) return;
    addStyle();
    var a = document.createElement("a");
    a.id = "hitopDuetFab";
    a.href = DUET_URL;
    a.target = "_blank";
    a.rel = "noopener";
    a.setAttribute("aria-label", "Claude 듀엣 열기 (새 탭)");
    a.innerHTML = '<span class="hd-dot"></span><span>Claude 듀엣 열기</span>';
    document.body.appendChild(a);
  }

  async function start() {
    var client = await waitForClient(10000);
    if (!client) return;
    try {
      var s = await client.auth.getSession();
      if (!s || !s.data || !s.data.session) return;
      var res = await client.rpc("is_admin");
      if (res.error || res.data !== true) return;
    } catch (_) { return; }
    addButton();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
