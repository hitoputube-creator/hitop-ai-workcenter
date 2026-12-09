/* 하이탑 대표님 전용 AI 비서 공통 위젯 (v7 — 1~12단계 전체 완료: 브리핑·미리알림·손님연결·수익률·자료찾기·별칭·3장 A4 견적서)
 * - hitop-ai-workcenter, haitop-realty-system, haitop-realestate-diary 공용 단일 파일
 * - 대표님 관리자 계정(rpc/is_admin === true)만 표시·동작. 직원·외부 AI 계정·케이탑에는 전혀 노출되지 않음.
 * - API 키는 화면 코드에 절대 넣지 않고 Supabase Edge Function(hitop-assistant)만 호출.
 */
(function () {
  "use strict";
  if (window.__hitopAssistantLoaded) return;
  window.__hitopAssistantLoaded = true;

  var SUPABASE_URL = "https://xaxbkdnrzsghsabkdvzj.supabase.co";
  var SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhheGJrZG5yenNnaHNhYmtkdnpqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQwNjc5NTIsImV4cCI6MjA4OTY0Mzk1Mn0.l27ZYQHLt48p7EQrZ8gbAOmJHvCfIur84CtgoWlA8Wg";
  var FN_URL = SUPABASE_URL + "/functions/v1/hitop-assistant";

  var SKIP_PATH = /(login|reset-password|print-listing|property-print|scheduler)\.html$/i;
  if (SKIP_PATH.test(location.pathname)) return;
  if (typeof window.OfficeConfig !== "undefined" && window.OfficeConfig && window.OfficeConfig.id !== "hitop") return;

  var isEmbed = new URLSearchParams(location.search).get("embed") === "1" || /\/assistant\.html$/i.test(location.pathname);

  function findClient() {
    if (window.hitopWcAuthClient || window.hitopAuthClient || window.__hitopSupabase || window.__hitopAssistantClient) return window.hitopWcAuthClient || window.hitopAuthClient || window.__hitopSupabase || window.__hitopAssistantClient;
    // Shared auth files declare global lexical const, not window properties.
    try { if (typeof hitopWcAuthClient !== "undefined") return hitopWcAuthClient; } catch (_) {}
    try { if (typeof hitopAuthClient !== "undefined") return hitopAuthClient; } catch (_) {}
    return null;
  }
  async function createSharedSessionClient() {
    if (!window.supabase || !window.supabase.createClient) {
      await new Promise(function(resolve,reject){var s=document.createElement("script");s.src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js";s.onload=resolve;s.onerror=reject;document.head.appendChild(s);});
    }
    var existing=findClient();
    if(existing) return existing;
    if(!window.supabase || !window.supabase.createClient) return null;
    // Diary module client is not global. Reuse its normal project session storage.
    window.__hitopAssistantClient=window.supabase.createClient(SUPABASE_URL,SUPABASE_ANON_KEY);
    return window.__hitopAssistantClient;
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

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function formatReply(text) {
    var html = esc(text);
    html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    html = html.replace(/`([^`\n]+)`/g, "<code>$1</code>");
    html = html.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
    html = html.replace(/\n/g, "<br>");
    return html;
  }

  function injectStyles() {
    if (document.getElementById("hitop-ai-assistant-css")) return;
    var st = document.createElement("style");
    st.id = "hitop-ai-assistant-css";
    st.textContent = [
      "@media print{#hitopAiFab,#hitopAiPanel,#hitopQuoteModal{display:none!important}}",
      "#hitopAiFab{position:fixed;right:20px;bottom:20px;z-index:9998;display:inline-flex;align-items:center;gap:8px;height:48px;padding:0 18px;border-radius:999px;border:1.5px solid #C9A84C;background:linear-gradient(135deg,#081840,#14306E);color:#fff;font:700 14px Pretendard,'Noto Sans KR','Malgun Gothic',sans-serif;box-shadow:0 8px 24px rgba(8,24,64,.32);cursor:pointer;transition:transform .15s,box-shadow .15s}",
      "#hitopAiFab:hover{transform:translateY(-2px);box-shadow:0 12px 28px rgba(8,24,64,.42)}",
      "#hitopAiFab .ha-dot{width:8px;height:8px;border-radius:50%;background:#34D399;box-shadow:0 0 0 3px rgba(52,211,153,.28)}",
      "#hitopAiFab .ha-badge{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 6px;border-radius:999px;background:#DC2626;color:#fff;font-size:11px;font-weight:800;margin-left:2px}",
      ".ha-briefing{background:#FFFDF7!important;border:1.5px solid #C9A84C!important}",
      "#hitopAiPanel{position:fixed;top:0;right:0;bottom:0;width:430px;max-width:100vw;z-index:9999;display:flex;flex-direction:column;background:#F5F7FB;color:#141E3C;border-left:1px solid #CBD2E1;box-shadow:-12px 0 36px rgba(8,24,64,.22);font-family:Pretendard,'Noto Sans KR','Malgun Gothic',sans-serif;transform:translateX(100%);transition:transform .22s ease}",
      "#hitopAiPanel.open{transform:translateX(0)}",
      "#hitopAiPanel.embed{position:fixed;inset:0;width:100%;max-width:none;border-left:0;box-shadow:none;transform:none}",
      ".ha-head{background:#081840;color:#fff;padding:13px 16px;border-bottom:2px solid #C9A84C;display:flex;align-items:center;justify-content:space-between;gap:10px;flex:none}",
      ".ha-head-title{display:flex;align-items:center;gap:9px;min-width:0}",
      ".ha-head-title b{font-size:15px;white-space:nowrap}",
      ".ha-head-title small{display:block;font-size:11px;color:#F6E2A6;font-weight:500}",
      ".ha-head-btns{display:flex;gap:6px;flex:none}",
      ".ha-head-btns button{background:rgba(255,255,255,.12);color:#fff;border:1px solid rgba(255,255,255,.25);border-radius:8px;padding:6px 10px;font:700 12px inherit;cursor:pointer}",
      ".ha-head-btns button:hover{background:rgba(255,255,255,.22)}",
      ".ha-quick{display:flex;gap:6px;padding:9px 12px;background:#fff;border-bottom:1px solid #E2E6F0;overflow-x:auto;flex:none}",
      ".ha-quick button{flex:none;border:1px solid #CBD2E1;background:#F8FAFC;color:#0A1F5C;border-radius:999px;padding:6px 11px;font:700 12px inherit;cursor:pointer;white-space:nowrap}",
      ".ha-quick button:hover{background:#EEF2FA;border-color:#0A1F5C}",
      ".ha-msgs{flex:1;overflow-y:auto;padding:14px 12px;display:flex;flex-direction:column;gap:10px}",
      ".ha-msg{max-width:92%;padding:10px 13px;border-radius:14px;font-size:13.5px;line-height:1.6;word-break:break-word}",
      ".ha-msg.user{align-self:flex-end;background:#0A1F5C;color:#fff;border-bottom-right-radius:4px}",
      ".ha-msg.bot{align-self:flex-start;background:#fff;color:#141E3C;border:1px solid #E2E6F0;border-bottom-left-radius:4px;box-shadow:0 2px 6px rgba(8,24,64,.05)}",
      ".ha-msg.bot a{color:#0A1F5C;text-decoration:underline;word-break:break-all}",
      ".ha-msg.bot code{background:#EEF2FA;padding:1px 5px;border-radius:5px;font-size:12px}",
      ".ha-msg.err{background:#FEF2F2;border-color:#FECACA;color:#991B1B}",
      ".ha-links{display:flex;flex-wrap:wrap;gap:6px;margin-top:9px;padding-top:8px;border-top:1px solid #EEF2FA}",
      ".ha-links a{display:inline-flex;align-items:center;gap:4px;padding:5px 10px;border-radius:8px;background:#EEF2FA;border:1px solid #CBD2E1;color:#0A1F5C;font-size:12px;font-weight:700;text-decoration:none}",
      ".ha-links a:hover{background:#0A1F5C;color:#fff;border-color:#0A1F5C}",
      ".ha-meta{font-size:10.5px;color:#64748B;margin-top:5px}",
      ".ha-card{margin-top:10px;border:1.5px solid #0A1F5C;border-radius:12px;background:#F8FAFF;padding:11px 12px;display:grid;gap:8px}",
      ".ha-card.danger{border-color:#B45309;background:#FFFBEB}",
      ".ha-card.done{border-color:#059669;background:#ECFDF5}",
      ".ha-card.cancelled{border-color:#CBD5E1;background:#F8FAFC;opacity:.75}",
      ".ha-card-head{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}",
      ".ha-card-badge{font-size:11px;font-weight:800;padding:3px 8px;border-radius:999px;background:#0A1F5C;color:#fff}",
      ".ha-card.danger .ha-card-badge{background:#B45309}",
      ".ha-card.done .ha-card-badge{background:#059669}",
      ".ha-card-title{font-size:13.5px;font-weight:800;color:#141E3C}",
      ".ha-card-list{margin:0;padding-left:18px;font-size:12.5px;line-height:1.65;color:#1E293B}",
      ".ha-card-warn{font-size:12px;font-weight:700;color:#92400E;background:#FEF3C7;border:1px solid #FCD34D;border-radius:8px;padding:7px 9px;line-height:1.5}",
      ".ha-card-btns{display:flex;gap:6px;flex-wrap:wrap}",
      ".ha-card-btns button{border-radius:8px;padding:7px 12px;font:700 12.5px inherit;cursor:pointer;border:1px solid #CBD2E1;background:#fff;color:#1E293B}",
      ".ha-card-btns .ha-save{background:#0A1F5C;color:#fff;border-color:#0A1F5C}",
      ".ha-card.danger .ha-card-btns .ha-save{background:#B45309;border-color:#B45309}",
      ".ha-card-btns button:disabled{opacity:.45;cursor:not-allowed}",
      ".ha-card-confirm2{border:1px solid #FCA5A5;background:#FEF2F2;border-radius:8px;padding:8px 10px;display:grid;gap:7px;font-size:12px;color:#991B1B;font-weight:700}",
      ".ha-card-confirm2[hidden]{display:none!important}",
      ".ha-card-confirm2 .ha-confirm-go{background:#DC2626;color:#fff;border-color:#DC2626}",
      ".ha-foot{padding:10px 12px;background:#fff;border-top:1px solid #E2E6F0;display:flex;gap:7px;align-items:flex-end;flex:none;padding-bottom:calc(10px + env(safe-area-inset-bottom))}",
      ".ha-foot textarea{flex:1;min-width:0;resize:none;border:1.5px solid #CBD2E1;border-radius:11px;padding:9px 11px;font:14px/1.45 inherit;max-height:110px;min-height:42px;outline:none;background:#FAFBFD;color:#141E3C}",
      ".ha-foot textarea:focus{border-color:#0A1F5C;background:#fff}",
      ".ha-btn-mic,.ha-btn-send{height:42px;border-radius:11px;font:700 13px inherit;cursor:pointer;flex:none}",
      ".ha-btn-mic{width:42px;border:1.5px solid #CBD2E1;background:#fff;color:#0A1F5C;font-size:17px}",
      ".ha-btn-mic.listening{background:#DC2626;color:#fff;border-color:#DC2626;animation:haPulse 1s infinite}",
      "@keyframes haPulse{0%,100%{box-shadow:0 0 0 0 rgba(220,38,38,.45)}50%{box-shadow:0 0 0 7px rgba(220,38,38,0)}}",
      ".ha-revert-row{margin-top:8px;padding-top:8px;border-top:1px solid #EEF2FA;display:flex;align-items:center;gap:8px;flex-wrap:wrap}",
      ".ha-revert-btn{border:1px solid #FCA5A5;background:#FEF2F2;color:#B91C1C;border-radius:8px;padding:5px 10px;font:700 12px inherit;cursor:pointer}",
      ".ha-revert-btn:hover{background:#DC2626;color:#fff;border-color:#DC2626}",
      ".ha-revert-btn:disabled{opacity:.45;cursor:not-allowed}",
      ".ha-btn-send{padding:0 15px;border:0;background:#0A1F5C;color:#fff}",
      ".ha-btn-send:disabled,.ha-btn-mic:disabled{opacity:.45;cursor:not-allowed}",
      ".ha-matched-box{margin-top:9px;display:grid;gap:7px}",
      ".ha-matched-card{border:1px solid #CBD2E1;background:#F8FAFC;border-radius:10px;padding:9px 10px;display:grid;gap:6px}",
      ".ha-matched-title{font-size:13px;font-weight:800;color:#0A1F5C}",
      ".ha-matched-sub{font-size:11.5px;color:#475569}",
      ".ha-matched-acts{display:flex;flex-wrap:wrap;gap:5px}",
      ".ha-matched-acts button,.ha-matched-acts a{border:1px solid #CBD2E1;background:#fff;color:#0A1F5C;border-radius:7px;padding:4px 8px;font:700 11.5px inherit;cursor:pointer;text-decoration:none}",
      ".ha-matched-acts button:hover,.ha-matched-acts a:hover{background:#0A1F5C;color:#fff;border-color:#0A1F5C}",
      ".ha-brief-box,.ha-quote-box{margin-top:10px;border:1.5px solid #C9A84C;background:#FFFDF7;border-radius:12px;padding:11px 12px;display:grid;gap:8px}",
      ".ha-brief-head,.ha-quote-head{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}",
      ".ha-brief-badge,.ha-quote-badge{font-size:11px;font-weight:800;padding:3px 8px;border-radius:999px;background:#0A1F5C;color:#F6E2A6}",
      ".ha-brief-pre{margin:0;white-space:pre-wrap;word-break:break-word;font:12.5px/1.6 Pretendard,'Noto Sans KR',sans-serif;background:#fff;border:1px solid #E2E6F0;border-radius:8px;padding:10px;max-height:240px;overflow-y:auto;color:#141E3C}",
      ".ha-sheet-checks{display:flex;flex-wrap:wrap;gap:8px;font-size:12px;font-weight:700;color:#1E293B}",
      ".ha-sheet-checks label{display:inline-flex;align-items:center;gap:4px;cursor:pointer;background:#fff;border:1px solid #CBD2E1;border-radius:7px;padding:5px 8px}",
      ".ha-alias-list{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}",
      ".ha-alias-chip{display:inline-flex;align-items:center;gap:5px;background:#EEF2FA;border:1px solid #CBD2E1;border-radius:999px;padding:3px 9px;font-size:12px;font-weight:700;color:#0A1F5C}",
      ".ha-alias-chip button{border:0;background:transparent;color:#B91C1C;font-weight:800;cursor:pointer;padding:0 2px}",
      ".ha-alias-add{display:flex;gap:5px;flex-wrap:wrap;margin:6px 0}",
      ".ha-alias-add input{flex:1;min-width:95px;border:1px solid #CBD2E1;border-radius:7px;padding:5px 8px;font:12px inherit}",
      ".ha-alias-add button{border:1px solid #0A1F5C;background:#0A1F5C;color:#fff;border-radius:7px;padding:5px 10px;font:700 12px inherit;cursor:pointer}",
      "#hitopQuoteModal{position:fixed;inset:0;z-index:10050;background:rgba(8,24,64,.72);display:flex;flex-direction:column;font-family:Pretendard,'Noto Sans KR','Malgun Gothic',sans-serif}",
      ".ha-qm-bar{background:#081840;color:#fff;padding:11px 16px;border-bottom:2px solid #C9A84C;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;flex:none}",
      ".ha-qm-bar-left{display:flex;align-items:center;gap:10px;flex-wrap:wrap}",
      ".ha-qm-bar-btns{display:flex;gap:7px;flex-wrap:wrap}",
      ".ha-qm-bar button{border-radius:8px;padding:7px 13px;font:700 12.5px inherit;cursor:pointer;border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.12);color:#fff}",
      ".ha-qm-bar button.primary{background:#C9A84C;color:#081840;border-color:#C9A84C}",
      ".ha-qm-body{flex:1;overflow-y:auto;padding:22px 14px;display:flex;flex-direction:column;align-items:center;gap:20px}",
      "@media(max-width:760px){#hitopAiPanel{width:100vw;left:0;border-left:0}#hitopAiFab{right:14px;bottom:14px;height:44px;padding:0 14px;font-size:13px}}"
    ].join("");
    document.head.appendChild(st);
  }

  async function init() {
    var client = await waitForClient(1800);
    if (!client) { try { client = await createSharedSessionClient(); } catch (_) { return; } }
    if (!client) return;

    var sessionRes = await client.auth.getSession();
    var session = sessionRes && sessionRes.data && sessionRes.data.session;
    if (!session || !session.access_token) return;

    // 대표님(관리자) 전용 확인: is_admin !== true 이면 위젯을 절대 렌더링하지 않음
    try {
      var adminRes = await client.rpc("is_admin");
      if (adminRes.error || adminRes.data !== true) return;
    } catch (_) {
      return;
    }

    injectStyles();

    var history = [];
    var lastPendingOffer = null;
    var sending = false;

    var fab = null;
    if (!isEmbed) {
      fab = document.createElement("button");
      fab.id = "hitopAiFab";
      fab.type = "button";
      fab.innerHTML = '<span class="ha-dot"></span><span>🤖 AI 비서</span>';
      document.body.appendChild(fab);
    }

    var panel = document.createElement("aside");
    panel.id = "hitopAiPanel";
    panel.setAttribute("aria-label", "하이탑 대표님 AI 비서");
    if (isEmbed) panel.className = "open embed";
    panel.innerHTML = [
      '<header class="ha-head">',
      '  <div class="ha-head-title">',
      '    <div><b>🤖 하이탑 AI 비서</b><small>대표님 전용 · 음성 · 확인 저장 · 되돌리기</small></div>',
      '  </div>',
      '  <div class="ha-head-btns">',
      '    <button type="button" id="haResetBtn">새 대화</button>',
      isEmbed ? '' : '    <button type="button" id="haCloseBtn">닫기</button>',
      '  </div>',
      '</header>',
      '<div class="ha-quick">',
      '  <button type="button" id="haBriefingBtn">☀️ 아침 브리핑</button>',
      '  <button type="button" id="haAlertsBtn">🔔 미리 알림</button>',
      '  <button type="button" id="haSettingsBtn">⚙️ 설정</button>',
      '  <button type="button" data-q="오늘 광고 몇 건 돌아가? 플랫폼별로 알려줘">📢 광고 현황</button>',
      '  <button type="button" data-q="이번 주 새 매물 정리해줘">🏠 이번 주 새 매물</button>',
      '  <button type="button" data-q="분양 매물 중 수익률 7% 이상 정리해줘">📈 수익률 7%↑</button>',
      '  <button type="button" data-q="오늘 처리한 거 보여줘">📜 오늘 처리 내역</button>',
      '  <button type="button" id="haWeeklyBtn">지난주 보고</button>',
      '</div>',
      '<div class="ha-msgs" id="haMsgs"></div>',
      '<form class="ha-foot" id="haForm">',
      '  <button type="button" class="ha-btn-mic" id="haMicBtn" title="음성으로 말하기 (한국어 자동 전송)">🎤</button>',
      '  <textarea id="haInput" rows="1" placeholder="예: 운정 공장 매물 나왔어 / 오늘 광고 몇 건 돌아가?"></textarea>',
      '  <button type="submit" class="ha-btn-send" id="haSendBtn">전송</button>',
      '</form>'
    ].join("");
    document.body.appendChild(panel);

    var msgsEl = panel.querySelector("#haMsgs");
    var inputEl = panel.querySelector("#haInput");
    var sendBtn = panel.querySelector("#haSendBtn");
    var micBtn = panel.querySelector("#haMicBtn");

    async function callEdge(payload) {
      var sRes = await client.auth.getSession();
      var token = sRes && sRes.data && sRes.data.session && sRes.data.session.access_token;
      if (!token) throw new Error("로그인 세션이 만료되었어요. 새로고침 후 다시 로그인해 주세요.");
      var res = await fetch(FN_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": SUPABASE_ANON_KEY,
          "Authorization": "Bearer " + token
        },
        body: JSON.stringify(payload)
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || data.error) throw new Error(data.error || ("요청 실패 (" + res.status + ")"));
      return data;
    }

    function renderOffers(parentEl, contentOffer, adOffer) {
      if (contentOffer && contentOffer.listing_id) {
        lastPendingOffer = { kind: "content", data: contentOffer };
        history.push({role:"model",text:"매물 ID "+contentOffer.listing_id+"의 블로그·쇼츠·카페 콘텐츠 카드로 만들까요?"});
        var contentBox = document.createElement("div");
        contentBox.className = "ha-card";
        contentBox.innerHTML = '<div class="ha-card-title">블로그·쇼츠·카페 콘텐츠 카드로 만들까요?</div><div class="ha-card-btns"><button type="button" class="ha-save" data-create-content>콘텐츠 카드 만들기</button><button type="button" data-skip-content>건너뛰기</button></div>';
        contentBox.querySelector("[data-create-content]").addEventListener("click", function () {
          sendMessage("매물 ID " + String(contentOffer.listing_id) + " 블로그·쇼츠·네이버카페 콘텐츠 카드로 만들어줘");
        });
        contentBox.querySelector("[data-skip-content]").addEventListener("click", function () {
          lastPendingOffer = null;
          contentBox.remove();
          history.push({ role: "model", text: "콘텐츠 카드 생성은 건너뛰었습니다." });
          appendMsg("bot", "콘텐츠 카드 생성을 건너뛰었어요.");
        });
        parentEl.appendChild(contentBox);
      }
      if (adOffer && adOffer.listing_id) {
        lastPendingOffer = { kind: "ad", data: adOffer };
        history.push({role:"model",text:"매물 ID "+adOffer.listing_id+"의 "+adOffer.channel+" 광고를 등록할까요? "+(adOffer.url||"게시물 주소 필요")});
        var adBox = document.createElement("div");
        adBox.className = "ha-card";
        adBox.innerHTML = '<div class="ha-card-title">게시된 콘텐츠를 광고로 등록할까요?</div><div class="ha-card-list">' + esc(adOffer.channel || "채널") + (adOffer.url ? '<br><a href="' + esc(adOffer.url) + '" target="_blank" rel="noopener noreferrer">게시물 보기</a>' : "<br>게시물 주소를 채팅으로 보내 주세요.") + '</div><div class="ha-card-btns"><button type="button" class="ha-save" data-propose-ad>광고 등록 제안</button></div></div>';
        adBox.querySelector("[data-propose-ad]").addEventListener("click", function () {
          var prompt = adOffer.url
            ? "매물 ID " + String(adOffer.listing_id) + "의 " + String(adOffer.channel || "") + " 광고를 등록해줘. 게시물 주소: " + String(adOffer.url)
            : "매물 ID " + String(adOffer.listing_id) + "의 " + String(adOffer.channel || "") + " 광고 등록을 제안해줘. 게시물 주소가 없으니 주소를 물어봐줘.";
          sendMessage(prompt);
        });
        parentEl.appendChild(adBox);
      }
    }
    function renderPendingCard(parentEl, action, userMessage) {
      var card = document.createElement("div");
      card.className = "ha-card" + (action.requires_double_confirm ? " danger" : "");
      var linesHtml = (action.preview_lines || []).map(function (line) { return "<li>" + esc(line) + "</li>"; }).join("");
      var warnHtml = action.warning_note ? '<div class="ha-card-warn">⚠️ ' + esc(action.warning_note).replace(/\n/g, "<br>") + '</div>' : "";
      card.innerHTML = [
        '<div class="ha-card-head">',
        '  <span class="ha-card-badge">' + esc(action.target_program || "저장 확인") + '</span>',
        action.requires_double_confirm ? '<small style="color:#B45309;font-weight:800">⚠️ 2차 확인 필요</small>' : '',
        '</div>',
        '<div class="ha-card-title">' + esc(action.title || "이렇게 저장할까요?") + '</div>',
        linesHtml ? '<ul class="ha-card-list">' + linesHtml + '</ul>' : '',
        warnHtml,
        '<div class="ha-card-btns">',
        '  <button type="button" class="ha-save">✅ 저장</button>',
        '  <button type="button" class="ha-edit">✏️ 수정</button>',
        '  <button type="button" class="ha-cancel">✕ 취소</button>',
        '</div>',
        '<div class="ha-card-confirm2" hidden>',
        '  <div>⚠️ 되돌리기 어려운 작업이에요. 정말 진행할까요?</div>',
        '  <div class="ha-card-btns">',
        '    <button type="button" class="ha-confirm-go">네, 실행합니다</button>',
        '    <button type="button" class="ha-confirm-back">돌아가기</button>',
        '  </div>',
        '</div>'
      ].join("");
      parentEl.appendChild(card);

      var saveBtn = card.querySelector(".ha-save");
      var editBtn = card.querySelector(".ha-edit");
      var cancelBtn = card.querySelector(".ha-cancel");
      var btnsRow = card.querySelector(".ha-card-btns");
      var c2Box = card.querySelector(".ha-card-confirm2");
      var goBtn = card.querySelector(".ha-confirm-go");
      var backBtn = card.querySelector(".ha-confirm-back");

      function lockButtons(disabled) {
        [saveBtn, editBtn, cancelBtn, goBtn, backBtn].forEach(function (b) { if (b) b.disabled = disabled; });
      }

      async function doExecute() {
        lockButtons(true);
        var waitMsg = appendMsg("bot", "저장하고 작업 로그를 남기는 중이에요…");
        try {
          var res = await callEdge({ mode: "execute", pending_action: action, user_message: userMessage });
          waitMsg.remove();
          card.classList.remove("danger");
          card.classList.add("done");
          card.querySelector(".ha-card-badge").textContent = "✅ 저장 완료";
          btnsRow.hidden = true;
          c2Box.hidden = true;
          var summaryText = (res.results || ["저장을 완료했어요."]).join("\n");
          if (res.follow_ups && res.follow_ups.length) {
            summaryText += "\n\n👉 " + res.follow_ups.join("\n👉 ");
          }
          var isRevertAction = (action.operations || []).every(function (o) { return o.action_type === "revert_log"; });
          history.push({ role: "model", text: "[저장 완료] " + summaryText });
          appendMsg("bot", summaryText, {
            links: res.links || [],
            revertLogIds: !isRevertAction && Array.isArray(res.log_ids) && res.log_ids.length ? res.log_ids : null,
            meta: res.log_ids && res.log_ids.length ? "작업 로그 " + res.log_ids.length + "건 기록됨" : "",
            contentOffer: res.content_offer || null,
            adOffer: res.ad_offer || null
          });
        } catch (err) {
          waitMsg.remove();
          lockButtons(false);
          appendMsg("bot", "저장 중 오류가 났어요: " + ((err && err.message) || err), { err: true });
        }
      }

      saveBtn.addEventListener("click", function () {
        if (action.requires_double_confirm) {
          c2Box.hidden = false;
          btnsRow.hidden = true;
          msgsEl.scrollTop = msgsEl.scrollHeight;
        } else {
          doExecute();
        }
      });
      goBtn.addEventListener("click", doExecute);
      backBtn.addEventListener("click", function () {
        c2Box.hidden = true;
        btnsRow.hidden = false;
      });
      editBtn.addEventListener("click", function () {
        inputEl.value = "방금 확인 카드 내용 수정할게: ";
        inputEl.focus();
      });
      cancelBtn.addEventListener("click", function () {
        lockButtons(true);
        card.classList.remove("danger");
        card.classList.add("cancelled");
        card.querySelector(".ha-card-badge").textContent = "취소됨";
        btnsRow.hidden = true;
        c2Box.hidden = true;
        appendMsg("bot", "저장을 취소했어요. 변경된 내용은 없습니다.");
      });
    }

    function appendMsg(role, text, opts) {
      opts = opts || {};
      var div = document.createElement("div");
      div.className = "ha-msg " + role + (opts.err ? " err" : "") + (opts.briefing ? " ha-briefing" : "");
      div.innerHTML = role === "user" ? esc(text).replace(/\n/g, "<br>") : formatReply(text);
      if (opts.contentOffer || opts.adOffer) renderOffers(div, opts.contentOffer, opts.adOffer);
      if (opts.pendingAction) {
        renderPendingCard(div, opts.pendingAction, opts.userMessage || "");
      }
      if (opts.quoteBundle) {
        renderQuoteCard(div, opts.quoteBundle);
      }
      if (opts.clientBrief) {
        renderClientBriefCard(div, opts.clientBrief);
      }
      if (Array.isArray(opts.matchedCards) && opts.matchedCards.length && !opts.quoteBundle) {
        renderMatchedCards(div, opts.matchedCards);
      }
      if (Array.isArray(opts.revertLogIds) && opts.revertLogIds.length) {
        var rRow = document.createElement("div");
        rRow.className = "ha-revert-row";
        var rBtn = document.createElement("button");
        rBtn.type = "button";
        rBtn.className = "ha-revert-btn";
        rBtn.textContent = "↩️ 되돌리기";
        rBtn.addEventListener("click", async function () {
          rBtn.disabled = true;
          var waitEl = appendMsg("bot", "되돌릴 내용을 확인하고 있어요…");
          try {
            var prep = await callEdge({ mode: "prepare_revert", log_ids: opts.revertLogIds });
            waitEl.remove();
            appendMsg("bot", prep.reply || "아래 작업을 되돌릴까요?", {
              pendingAction: prep.pending_action,
              userMessage: "되돌리기 버튼 클릭"
            });
          } catch (err) {
            waitEl.remove();
            rBtn.disabled = false;
            appendMsg("bot", (err && err.message) || "되돌리기 준비 중 오류가 났어요.", { err: true });
          }
        });
        rRow.appendChild(rBtn);
        div.appendChild(rRow);
      }
      if (Array.isArray(opts.links) && opts.links.length) {
        var lb = document.createElement("div");
        lb.className = "ha-links";
        opts.links.forEach(function (l) {
          var a = document.createElement("a");
          a.href = l.url;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = (l.kind === "drive" ? "📄 " : l.kind === "listing" ? "🏠 " : "🔗 ") + l.label;
          lb.appendChild(a);
        });
        div.appendChild(lb);
      }
      if (opts.meta) {
        var m = document.createElement("div");
        m.className = "ha-meta";
        m.textContent = opts.meta;
        div.appendChild(m);
      }
      msgsEl.appendChild(div);
      msgsEl.scrollTop = msgsEl.scrollHeight;
      return div;
    }

    function showWelcome() {
      msgsEl.innerHTML = "";
      appendMsg("bot", "안녕하세요, 대표님! 하이탑 AI 비서입니다.\n조회·검색은 바로 답해 드리고, 등록·수정·거래완료·광고·계약·고객 저장은 먼저 확인 카드를 보여드린 뒤 대표님이 [저장]을 눌러야 반영됩니다.");
    }
    function kstTodayStr() {
      try {
        return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      } catch (_) {
        return new Date().toISOString().slice(0, 10);
      }
    }

    function updateFabBadge(count) {
      if (!fab) return;
      var old = fab.querySelector(".ha-badge");
      if (old) old.remove();
      if (count > 0) {
        var sp = document.createElement("span");
        sp.className = "ha-badge";
        sp.textContent = String(count);
        fab.appendChild(sp);
      }
    }

    async function loadMorningBriefing(manual) {
      var waitNode = manual ? appendMsg("bot", "☀️ 오늘 아침 브리핑을 정리하고 있어요…") : null;
      try {
        var b = await callEdge({ mode: "briefing" });
        if (waitNode) waitNode.remove();
        updateFabBadge(b.alert_count || 0);
        var todayKey = b.today || kstTodayStr();
        var seenKey = "hitop_ai_briefing_seen";
        var alreadySeen = false;
        try { alreadySeen = localStorage.getItem(seenKey) === todayKey; } catch (_) {}

        if (manual || (b.briefing_auto !== false && !alreadySeen)) {
          try { localStorage.setItem(seenKey, todayKey); } catch (_) {}
          appendMsg("bot", b.briefing_text || "오늘 브리핑 내용이 없습니다.", {
            briefing: true,
            links: b.links || [],
            meta: b.alert_count > 0 ? "확인 필요 알림 " + b.alert_count + "건 · '브리핑 다시 보여줘'로 언제든 다시 볼 수 있어요" : "'브리핑 다시 보여줘'로 언제든 다시 볼 수 있어요"
          });
          if (!manual && (isEmbed || window.innerWidth > 760)) {
            panel.classList.add("open");
            if (fab) fab.style.display = "none";
          }
        }
      } catch (err) {
        if (waitNode) {
          waitNode.remove();
          appendMsg("bot", "아침 브리핑을 불러오지 못했어요: " + ((err && err.message) || err), { err: true });
        }
      }
    }

    showWelcome();
    loadMorningBriefing(false);

    var briefBtn = panel.querySelector("#haBriefingBtn");
    if (briefBtn) {
      briefBtn.addEventListener("click", function () {
        appendMsg("user", "브리핑 다시 보여줘");
        loadMorningBriefing(true);
      });
    }

    // ===== 8단계: 미리 알림 화면 + 알림 설정 =====
    async function showAlerts() {
      appendMsg("user", "미리 알림 보여줘");
      var wait = appendMsg("bot", "🔔 미리 알림을 확인하고 있어요…");
      try {
        var a = await callEdge({ mode: "alerts" });
        wait.remove();
        updateFabBadge(a.count || 0);
        appendMsg("bot", a.alert_text, { briefing: true });
      } catch (err) {
        wait.remove();
        appendMsg("bot", "미리 알림을 불러오지 못했어요: " + ((err && err.message) || err), { err: true });
      }
    }

    // ===== 10·11·12단계: 손님용 정리본 · 매물 빠른 액션 · A4 3장 상업용 견적서 =====
    var HITOP_LOGO_URL = "https://hitoputube-creator.github.io/hitop-ai-workcenter/hitop-logo.png?v=20261201";

    function fmtManUi(n) {
      if (n === null || n === undefined || !isFinite(Number(n))) return "-";
      var v = Number(n);
      var sign = v < 0 ? "-" : "";
      var abs = Math.abs(Math.round(v));
      if (abs === 0) return "0원";
      var eok = Math.floor(abs / 10000);
      var rest = abs % 10000;
      if (eok > 0 && rest > 0) return sign + eok + "억 " + rest.toLocaleString("ko-KR") + "만원";
      if (eok > 0) return sign + eok + "억원";
      return sign + abs.toLocaleString("ko-KR") + "만원";
    }
    function fmtManExact(n) {
      if (n === null || n === undefined || !isFinite(Number(n))) return "-";
      var v = Number(n);
      if (Math.abs(v) < 0.005) return "0만원";
      return (v % 1 === 0 ? v.toLocaleString("ko-KR") : v.toLocaleString("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 2 })) + "만원";
    }
    function fmtPctUi(v) {
      if (v === null || v === undefined || !isFinite(Number(v))) return "-";
      return Number(v).toFixed(2) + "%";
    }
    function fmtAreaUi(m2, py) {
      var parts = [];
      if (m2) parts.push(Number(m2).toLocaleString("ko-KR", { maximumFractionDigits: 1 }) + "㎡");
      if (py) parts.push("약 " + Number(py).toLocaleString("ko-KR", { maximumFractionDigits: 1 }) + "평");
      return parts.join(" (") + (parts.length === 2 ? ")" : "") || "-";
    }

    function buildSingleQuoteSheetHtml(bundle, s) {
      var p = bundle.property || {};
      var a = bundle.assumptions || {};
      var off = bundle.office || { name: "하이탑부동산공인중개사사무소", address: "경기도 파주시 책향기로 830, 1층", ceo: "주현희", reg_no: "41480-2016-00026", phone: "031-949-8969" };
      var subParts = [];
      if (p.address) subParts.push(p.address);
      if (p.floor) subParts.push(p.floor);
      if (p.area_m2 || p.area_py) subParts.push("전용 " + fmtAreaUi(p.area_m2, p.area_py));
      if (p.supply_area_m2 || p.supply_area_py) subParts.push("분양 " + fmtAreaUi(p.supply_area_m2, p.supply_area_py));
      if (p.business_type) subParts.push("업종: " + p.business_type);
      subParts.push("작성일: " + (a.generated_date || kstTodayStr()));

      var vatText = s.vat_mode === "별도" ? fmtManExact(s.vat_man) + " (" + s.vat_rate + "%)" : s.vat_mode;
      var vatNote = s.vat_mode === "별도"
        ? "※ 상기 금액은 부가세(" + s.vat_rate + "%) 별도 기준입니다."
        : s.vat_mode === "포함"
          ? "※ 상기 금액은 부가세 포함 금액입니다."
          : "※ 부가세 적용 여부 및 취득세·대출 조건은 계약 조건과 금융기관 심사에 따라 달라질 수 있습니다.";

      return [
        '<section class="est-page">',
        '  <div class="est-top">',
        '    <div>',
        '      <div class="est-kicker">' + esc(s.sheet_title) + '</div>',
        '      <h1 class="est-title">' + esc(p.title || "상업용 매물") + ' 견적서</h1>',
        '      <div class="est-sub">' + esc(subParts.join(" · ")) + '</div>',
        '    </div>',
        s.discount_amount_man
          ? '    <div class="est-disc-badge">원 분양가 대비<br><strong>' + esc(fmtManUi(s.discount_amount_man)) + ' 할인 (' + esc(Number(s.discount_rate_pct || 0).toFixed(1)) + '%)</strong></div>'
          : '    <div class="est-brand-tag">하이탑부동산<br><strong>031-949-8969</strong></div>',
        '  </div>',
        '  <div class="est-line"></div>',
        '  <div class="est-section">',
        '    <h3>1. 가격 및 비용</h3>',
        '    <table class="est-table"><tbody>',
        '      <tr><th>거래유형 / 업종</th><td>' + esc((p.deal_type || "분양/매매") + (p.business_type ? " · " + p.business_type : "")) + '</td></tr>',
        '      <tr><th>' + esc(s.price_label) + '</th><td><strong>' + esc(fmtManUi(s.price_man)) + '</strong> (' + esc(fmtManExact(s.price_man)) + ')</td></tr>',
        '      <tr><th>부가세</th><td>' + esc(vatText) + '</td></tr>',
        '      <tr><th>취득세 (참고 · ' + esc(Number(s.acq_tax_rate).toFixed(1)) + '%)</th><td>' + esc(fmtManExact(s.acq_tax_man)) + '</td></tr>',
        '      <tr><th>임대조건 (보증금 / 월세)</th><td>' + esc(fmtManUi(s.deposit_man)) + ' / <strong>' + esc(fmtManExact(s.monthly_rent_man)) + '</strong></td></tr>',
        '      <tr><th>실투자금 (취득세·부대비용 별도)</th><td><strong>' + esc(fmtManUi(s.cash_required_man)) + '</strong></td></tr>',
        '    </tbody></table>',
        '  </div>',
        '  <div class="est-section">',
        '    <h3>2. 대출 및 이자 조건</h3>',
        '    <table class="est-table"><tbody>',
        '      <tr><th>대출비율 (LTV)</th><td>' + (s.loan_pct > 0 ? esc(s.loan_pct + "%") : "대출 미적용 (0%)") + '</td></tr>',
        '      <tr><th>예상 대출금</th><td>' + (s.loan_pct > 0 ? esc(fmtManUi(s.loan_man)) : "-") + '</td></tr>',
        '      <tr><th>적용 금리 (연)</th><td>' + (s.loan_pct > 0 ? esc(Number(s.loan_rate).toFixed(2) + "%") : "-") + '</td></tr>',
        '      <tr><th>월 예상 이자</th><td>' + (s.loan_pct > 0 ? esc(fmtManExact(s.monthly_interest_man)) : "-") + '</td></tr>',
        '    </tbody></table>',
        '  </div>',
        '  <div class="est-section">',
        '    <h3>3. 수익 분석</h3>',
        '    <table class="est-table"><tbody>',
        '      <tr><th>연 임대수익 (월세 × 12)</th><td>' + esc(fmtManExact(s.annual_rent_man)) + '</td></tr>',
        '      <tr><th>월 순수익 (월세 − 월 이자)</th><td>' + esc(fmtManExact(s.monthly_net_man)) + '</td></tr>',
        '      <tr><th>연 순수익</th><td><strong>' + esc(fmtManExact(s.annual_net_man)) + '</strong></td></tr>',
        '    </tbody></table>',
        '    <div class="yield-box">',
        '      <div class="yield-row"><div class="k">단순 수익률 <small>(연 월세 ÷ (가격 − 보증금))</small></div><div class="v big">' + esc(fmtPctUi(s.base_yield_pct)) + '</div></div>',
        s.loan_pct > 0
          ? '      <div class="yield-row"><div class="k">대출 포함 실투자금 수익률 <small>(대출 ' + esc(s.loan_pct) + '% · 금리 ' + esc(s.loan_rate) + '%)</small></div><div class="v big accent">' + esc(fmtPctUi(s.loan_yield_pct)) + '</div></div>'
          : '',
        '    </div>',
        '    <div class="vat-note">' + esc(vatNote) + '<br>※ 본 견적서는 상담 참고용이며, 최종 거래 조건은 계약서 기준입니다.</div>',
        '  </div>',
        '  <div class="est-footer">',
        '    <img class="est-logo-img" src="' + HITOP_LOGO_URL + '" alt="하이탑" onerror="this.style.display=\'none\'">',
        '    <div class="est-footer-text"><strong>' + esc(off.name) + '</strong> · ☎ <strong>' + esc(off.phone) + '</strong><br><span>' + esc(off.address) + ' · 대표 공인중개사 ' + esc(off.ceo) + ' · 등록번호 ' + esc(off.reg_no) + '</span></div>',
        '  </div>',
        '</section>'
      ].join("");
    }

    function buildCompareSheetHtml(bundle, cmp) {
      var p = bundle.property || {};
      var a = bundle.assumptions || {};
      var off = bundle.office || { name: "하이탑부동산공인중개사사무소", address: "경기도 파주시 책향기로 830, 1층", ceo: "주현희", reg_no: "41480-2016-00026", phone: "031-949-8969" };
      var o = cmp.original;
      var d = cmp.discount;
      function diffPctStr(v) {
        if (v === null || v === undefined) return "-";
        return (v >= 0 ? "+" : "") + Number(v).toFixed(2) + "%p";
      }
      return [
        '<section class="est-page">',
        '  <div class="est-top">',
        '    <div>',
        '      <div class="est-kicker">' + esc(cmp.sheet_title) + '</div>',
        '      <h1 class="est-title">' + esc(p.title || "상업용 매물") + ' 원 분양가 vs 할인 분양가 비교표</h1>',
        '      <div class="est-sub">' + esc([p.floor, (p.area_m2 || p.area_py) ? "전용 " + fmtAreaUi(p.area_m2, p.area_py) : "", p.business_type ? "업종: " + p.business_type : "", "작성일: " + (a.generated_date || kstTodayStr())].filter(Boolean).join(" · ")) + '</div>',
        '    </div>',
        '    <div class="est-disc-badge">총 할인 혜택<br><strong>' + esc(fmtManUi(cmp.discount_amount_man)) + ' (' + esc(Number(cmp.discount_rate_pct).toFixed(1)) + '%↓)</strong></div>',
        '  </div>',
        '  <div class="est-line"></div>',
        '  <div class="est-kpi-grid">',
        '    <div class="est-kpi"><small>할인 금액 / 할인율</small><strong>' + esc(fmtManUi(cmp.discount_amount_man)) + ' (' + esc(Number(cmp.discount_rate_pct).toFixed(1)) + '%)</strong></div>',
        '    <div class="est-kpi"><small>단순 수익률 상승</small><strong class="accent">' + esc(diffPctStr(cmp.base_yield_diff_pp)) + '</strong></div>',
        '    <div class="est-kpi"><small>실투자금 절감액</small><strong>' + esc(fmtManUi(cmp.cash_saving_man)) + '</strong></div>',
        '    <div class="est-kpi"><small>연 순수익 증가</small><strong class="accent">+' + esc(fmtManExact(cmp.annual_net_gain_man)) + '</strong></div>',
        '  </div>',
        '  <div class="est-section">',
        '    <h3>상세 항목별 비교 (대출 ' + esc(o.loan_pct) + '% · 금리 ' + esc(o.loan_rate) + '% 기준)</h3>',
        '    <table class="est-table cmp"><thead><tr><th>구분</th><th>① 원 분양가</th><th>② 할인 분양가</th><th>차이 / 혜택</th></tr></thead><tbody>',
        '      <tr><th>분양/매매가</th><td>' + esc(fmtManUi(o.price_man)) + '</td><td><strong>' + esc(fmtManUi(d.price_man)) + '</strong></td><td class="pos">-' + esc(fmtManUi(cmp.discount_amount_man)) + ' (' + esc(Number(cmp.discount_rate_pct).toFixed(1)) + '% 할인)</td></tr>',
        '      <tr><th>보증금 / 월세</th><td>' + esc(fmtManUi(o.deposit_man)) + ' / ' + esc(fmtManExact(o.monthly_rent_man)) + '</td><td>' + esc(fmtManUi(d.deposit_man)) + ' / ' + esc(fmtManExact(d.monthly_rent_man)) + '</td><td>동일</td></tr>',
        '      <tr><th>취득세 (' + esc(Number(o.acq_tax_rate).toFixed(1)) + '% 참고)</th><td>' + esc(fmtManExact(o.acq_tax_man)) + '</td><td>' + esc(fmtManExact(d.acq_tax_man)) + '</td><td class="pos">-' + esc(fmtManExact(cmp.acq_tax_saving_man)) + ' 절감</td></tr>',
        '      <tr><th>예상 대출금 (' + esc(o.loan_pct) + '%)</th><td>' + esc(fmtManUi(o.loan_man)) + '</td><td>' + esc(fmtManUi(d.loan_man)) + '</td><td>-' + esc(fmtManUi(cmp.loan_diff_man)) + '</td></tr>',
        '      <tr><th>실투자금 (취득세 별도)</th><td>' + esc(fmtManUi(o.cash_required_man)) + '</td><td><strong>' + esc(fmtManUi(d.cash_required_man)) + '</strong></td><td class="pos">-' + esc(fmtManUi(cmp.cash_saving_man)) + ' 절감</td></tr>',
        '      <tr><th>월 예상 이자</th><td>' + esc(fmtManExact(o.monthly_interest_man)) + '</td><td>' + esc(fmtManExact(d.monthly_interest_man)) + '</td><td class="pos">-' + esc(fmtManExact(cmp.monthly_interest_saving_man)) + '/월</td></tr>',
        '      <tr><th>월 순수익</th><td>' + esc(fmtManExact(o.monthly_net_man)) + '</td><td><strong>' + esc(fmtManExact(d.monthly_net_man)) + '</strong></td><td class="pos">+' + esc(fmtManExact(cmp.monthly_net_gain_man)) + '/월</td></tr>',
        '      <tr><th>연 순수익</th><td>' + esc(fmtManExact(o.annual_net_man)) + '</td><td><strong>' + esc(fmtManExact(d.annual_net_man)) + '</strong></td><td class="pos">+' + esc(fmtManExact(cmp.annual_net_gain_man)) + '/년</td></tr>',
        '      <tr class="hi"><th>단순 수익률</th><td>' + esc(fmtPctUi(o.base_yield_pct)) + '</td><td><strong>' + esc(fmtPctUi(d.base_yield_pct)) + '</strong></td><td class="pos"><strong>' + esc(diffPctStr(cmp.base_yield_diff_pp)) + '</strong></td></tr>',
        o.loan_pct > 0
          ? '      <tr class="hi"><th>대출 포함 실투자 수익률</th><td>' + esc(fmtPctUi(o.loan_yield_pct)) + '</td><td><strong>' + esc(fmtPctUi(d.loan_yield_pct)) + '</strong></td><td class="pos"><strong>' + esc(diffPctStr(cmp.loan_yield_diff_pp)) + '</strong></td></tr>'
          : '',
        '    </tbody></table>',
        '    <div class="vat-note">※ 단순 수익률 = 연 월세 ÷ (분양·매매가 − 보증금) × 100 / 대출 포함 수익률 = (연 월세 − 연 이자) ÷ 실투자금 × 100.<br>※ 취득세·부가세·관리비 및 금융 조건에 따라 실제 수익률은 변동될 수 있습니다.</div>',
        '  </div>',
        '  <div class="est-footer">',
        '    <img class="est-logo-img" src="' + HITOP_LOGO_URL + '" alt="하이탑" onerror="this.style.display=\'none\'">',
        '    <div class="est-footer-text"><strong>' + esc(off.name) + '</strong> · ☎ <strong>' + esc(off.phone) + '</strong><br><span>' + esc(off.address) + ' · 대표 공인중개사 ' + esc(off.ceo) + ' · 등록번호 ' + esc(off.reg_no) + '</span></div>',
        '  </div>',
        '</section>'
      ].join("");
    }

    var QUOTE_DOC_CSS = [
      "@page{size:A4 portrait;margin:12mm}",
      "*{box-sizing:border-box}",
      "body{margin:0;background:#E8ECF4;color:#111;font-family:Pretendard,'Noto Sans KR','Malgun Gothic',sans-serif}",
      ".est-print-bar{position:sticky;top:0;z-index:10;background:#081840;color:#fff;padding:10px 18px;border-bottom:2px solid #C9A84C;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}",
      ".est-print-bar button{border-radius:8px;padding:7px 14px;font:700 13px inherit;cursor:pointer;border:1px solid rgba(255,255,255,.3);background:rgba(255,255,255,.12);color:#fff}",
      ".est-print-bar button.primary{background:#C9A84C;color:#081840;border-color:#C9A84C}",
      ".est-pages{padding:20px 12px;display:flex;flex-direction:column;align-items:center;gap:18px}",
      ".est-page{width:210mm;min-height:270mm;max-width:100%;background:#fff;padding:16mm 15mm 14mm;box-shadow:0 8px 28px rgba(0,0,0,.18);display:flex;flex-direction:column}",
      ".est-top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}",
      ".est-kicker{display:inline-block;font-size:11px;font-weight:800;color:#081840;background:#F6E2A6;padding:3px 9px;border-radius:999px;margin-bottom:6px}",
      ".est-title{font-size:21px;font-weight:900;letter-spacing:-0.3px;margin:0;color:#081840}",
      ".est-sub{margin-top:6px;font-size:12px;color:#475569;line-height:1.5}",
      ".est-disc-badge,.est-brand-tag{flex:none;text-align:right;background:#081840;color:#F6E2A6;border:1.5px solid #C9A84C;border-radius:10px;padding:8px 12px;font-size:11px;line-height:1.45}",
      ".est-disc-badge strong,.est-brand-tag strong{display:block;font-size:14px;color:#fff;margin-top:2px}",
      ".est-line{height:2px;background:linear-gradient(90deg,#081840,#C9A84C);margin:14px 0 16px}",
      ".est-kpi-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:14px}",
      ".est-kpi{border:1px solid #CBD2E1;background:#F8FAFC;border-radius:8px;padding:9px 10px}",
      ".est-kpi small{display:block;font-size:11px;color:#475569;font-weight:700}",
      ".est-kpi strong{display:block;margin-top:4px;font-size:14px;color:#081840}",
      ".est-kpi strong.accent{color:#B45309}",
      ".est-section{margin-top:14px}",
      ".est-section h3{margin:0 0 8px;font-size:13px;font-weight:900;color:#081840}",
      "table.est-table{width:100%;border-collapse:collapse;border:1px solid #779a94}",
      ".est-table th,.est-table td{font-size:12px;padding:8px 10px;border:1px solid #B7CCC7}",
      ".est-table th{background:#F3F7F6;text-align:left;color:#111;font-weight:800;width:40%}",
      ".est-table td{text-align:right;color:#111}",
      ".est-table.cmp th{width:auto}.est-table.cmp thead th{background:#081840;color:#fff;text-align:center}.est-table.cmp tbody th{width:28%}",
      ".est-table tr.hi td,.est-table tr.hi th{background:#FFFBEB}",
      ".est-table td.pos{color:#047857;font-weight:800}",
      ".yield-box{border:1.5px solid #081840;border-top:none;background:#FFFDF7;padding:10px 14px}",
      ".yield-row{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid #E2E6F0;font-size:12.5px}",
      ".yield-row:last-child{border-bottom:none}",
      ".yield-row .k{color:#1E293B;font-weight:700}.yield-row .k small{font-weight:500;color:#64748B}",
      ".yield-row .v.big{font-size:18px;font-weight:900;color:#081840}.yield-row .v.big.accent{color:#B45309}",
      ".vat-note{margin-top:10px;font-size:11px;color:#64748B;line-height:1.55}",
      ".est-footer{margin-top:auto;padding-top:14px;border-top:1.5px solid #081840;display:flex;align-items:center;justify-content:center;gap:10px;text-align:left}",
      ".est-logo-img{width:34px;height:34px;border-radius:8px;object-fit:cover}",
      ".est-footer-text{font-size:11.5px;color:#1E293B;line-height:1.5}.est-footer-text span{font-size:10.5px;color:#475569}",
      "@media print{body{background:#fff}.est-print-bar{display:none!important}.est-pages{padding:0;gap:0}.est-page{width:auto;min-height:265mm;padding:4mm 2mm;box-shadow:none;page-break-after:always;break-after:page}.est-page:last-child{page-break-after:auto;break-after:auto}table,tr,td,th{page-break-inside:avoid}}"
    ].join("");

    function renderQuotePagesHtml(bundle, selectedKeys) {
      var pages = [];
      selectedKeys.forEach(function (k) {
        if (k === "original" && bundle.sheets && bundle.sheets.original) pages.push(buildSingleQuoteSheetHtml(bundle, bundle.sheets.original));
        if (k === "discount" && bundle.sheets && bundle.sheets.discount) pages.push(buildSingleQuoteSheetHtml(bundle, bundle.sheets.discount));
        if (k === "compare" && bundle.sheets && bundle.sheets.compare) pages.push(buildCompareSheetHtml(bundle, bundle.sheets.compare));
      });
      return pages.join("");
    }

    function openQuotePrintWindow(bundle, selectedKeys, isPdf) {
      if (!selectedKeys.length) return;
      var pagesHtml = renderQuotePagesHtml(bundle, selectedKeys);
      var titleStr = (bundle.property && bundle.property.title ? bundle.property.title : "하이탑") + " 견적서";
      var docHtml = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>' + esc(titleStr) + '</title>' +
        '<link rel="stylesheet" crossorigin href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.css">' +
        '<style>' + QUOTE_DOC_CSS + '</style></head><body>' +
        '<div class="est-print-bar"><div><strong>📄 ' + esc(titleStr) + '</strong> · A4 세로 (' + selectedKeys.length + '장)' +
        (isPdf ? ' · 인쇄 창에서 대상을 <strong>PDF로 저장</strong>으로 선택해 주세요' : '') + '</div>' +
        '<div style="display:flex;gap:8px"><button type="button" class="primary" onclick="window.print()">🖨️ 인쇄 / PDF 저장</button>' +
        '<button type="button" onclick="window.close()">닫기</button></div></div>' +
        '<div class="est-pages">' + pagesHtml + '</div>' +
        '<script>setTimeout(function(){window.print();},350);<\/script></body></html>';
      var w = window.open("", "_blank");
      if (w) {
        w.document.open();
        w.document.write(docHtml);
        w.document.close();
      } else {
        openQuotePreviewModal(bundle, selectedKeys);
      }
    }

    function openQuotePreviewModal(bundle, initialSelected) {
      var old = document.getElementById("hitopQuoteModal");
      if (old) old.remove();
      var avail = bundle.available_sheets || [];
      var selected = (initialSelected && initialSelected.length ? initialSelected : avail).slice();
      var labels = { original: "① 원 분양가 견적서", discount: "② 할인 분양가 견적서", compare: "③ 원 분양가 vs 할인 분양가 비교표" };

      var modal = document.createElement("div");
      modal.id = "hitopQuoteModal";
      var checksHtml = avail.map(function (k) {
        return '<label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer"><input type="checkbox" data-qsheet="' + k + '"' +
          (selected.indexOf(k) >= 0 ? " checked" : "") + '> ' + esc(labels[k] || k) + '</label>';
      }).join("");
      var scopedCss = QUOTE_DOC_CSS
        .replace(/@page\{[^}]+\}/g, "")
        .replace(/@media print\{[\s\S]*$/g, "")
        .replace(/body\{[^}]+\}/g, "")
        .replace(/\*\{box-sizing:border-box\}/g, "");
      modal.innerHTML = [
        '<style>#hitopQuoteModal .est-page{min-height:auto;width:min(794px,100%);padding:34px 36px 26px;border-radius:8px}#hitopQuoteModal ' + scopedCss.replace(/(\.[a-zA-Z0-9_-]+|table\.est-table)/g, "#hitopQuoteModal $1").replace(/#hitopQuoteModal #hitopQuoteModal /g, "#hitopQuoteModal ") + '</style>',
        '<div class="ha-qm-bar">',
        '  <div class="ha-qm-bar-left"><strong>📄 A4 세로 견적서 미리보기</strong>' + checksHtml + '</div>',
        '  <div class="ha-qm-bar-btns">',
        '    <button type="button" class="primary" data-qprint>🖨️ 인쇄</button>',
        '    <button type="button" class="primary" data-qpdf>📄 PDF 저장</button>',
        '    <button type="button" data-qclose>✕ 닫기</button>',
        '  </div>',
        '</div>',
        '<div class="ha-qm-body" id="haQmBody"></div>'
      ].join("");
      document.body.appendChild(modal);

      var bodyEl = modal.querySelector("#haQmBody");
      function getSelected() {
        return Array.prototype.map.call(modal.querySelectorAll("[data-qsheet]:checked"), function (el) { return el.getAttribute("data-qsheet"); });
      }
      function refresh() {
        var sel = getSelected();
        bodyEl.innerHTML = sel.length
          ? renderQuotePagesHtml(bundle, sel)
          : '<div style="color:#fff;padding:40px;font-weight:700">출력할 견적서 장을 1개 이상 선택해 주세요.</div>';
      }
      refresh();
      Array.prototype.forEach.call(modal.querySelectorAll("[data-qsheet]"), function (el) { el.addEventListener("change", refresh); });
      modal.querySelector("[data-qprint]").addEventListener("click", function () { openQuotePrintWindow(bundle, getSelected(), false); });
      modal.querySelector("[data-qpdf]").addEventListener("click", function () { openQuotePrintWindow(bundle, getSelected(), true); });
      modal.querySelector("[data-qclose]").addEventListener("click", function () { modal.remove(); });
    }

    function renderQuoteCard(parentEl, bundle) {
      var box = document.createElement("div");
      box.className = "ha-quote-box";
      var avail = bundle.available_sheets || [];
      var initSel = bundle.selected_sheets && bundle.selected_sheets.length ? bundle.selected_sheets : avail;
      var labels = { original: "① 원 분양가", discount: "② 할인 분양가", compare: "③ 비교표" };
      var checks = avail.map(function (k) {
        return '<label><input type="checkbox" data-csheet="' + k + '"' + (initSel.indexOf(k) >= 0 ? " checked" : "") + '> ' + esc(labels[k] || k) + '</label>';
      }).join("");
      box.innerHTML = [
        '<div class="ha-quote-head">',
        '  <span class="ha-quote-badge">📄 상업용 견적서 · A4 세로 (' + initSel.length + '장)</span>',
        '  <small style="color:#64748B;font-weight:700">소유주·내부메모 자동 제외</small>',
        '</div>',
        '<div style="font-weight:800;font-size:13.5px;color:#081840">' + esc((bundle.property && bundle.property.title) || "매물 견적서") + '</div>',
        '<div class="ha-sheet-checks">' + checks + '</div>',
        '<div class="ha-card-btns">',
        '  <button type="button" class="ha-save" data-preview>👁️ 미리보기</button>',
        '  <button type="button" data-print>🖨️ 인쇄</button>',
        '  <button type="button" data-pdf>📄 PDF 저장</button>',
        '</div>'
      ].join("");
      parentEl.appendChild(box);
      function curSel() {
        return Array.prototype.map.call(box.querySelectorAll("[data-csheet]:checked"), function (el) { return el.getAttribute("data-csheet"); });
      }
      box.querySelector("[data-preview]").addEventListener("click", function () { openQuotePreviewModal(bundle, curSel()); });
      box.querySelector("[data-print]").addEventListener("click", function () { openQuotePrintWindow(bundle, curSel(), false); });
      box.querySelector("[data-pdf]").addEventListener("click", function () { openQuotePrintWindow(bundle, curSel(), true); });
    }

    function renderClientBriefCard(parentEl, brief) {
      var box = document.createElement("div");
      box.className = "ha-brief-box";
      box.innerHTML = [
        '<div class="ha-brief-head">',
        '  <span class="ha-brief-badge">📋 손님용 정리본 (' + esc(brief.count) + '건)</span>',
        '  <small style="color:#047857;font-weight:700">🔒 소유주·고객정보 제외 · 031-949-8969</small>',
        '</div>',
        '<pre class="ha-brief-pre">' + esc(brief.text || "") + '</pre>',
        '<div class="ha-card-btns">',
        '  <button type="button" class="ha-save" data-copy>📋 카톡·문자용 복사</button>',
        '  <button type="button" data-print-brief>🖨️ 인쇄</button>',
        '</div>'
      ].join("");
      parentEl.appendChild(box);
      var copyBtn = box.querySelector("[data-copy]");
      copyBtn.addEventListener("click", function () {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(brief.text || "").then(function () {
            copyBtn.textContent = "✅ 복사했어요!";
            setTimeout(function () { copyBtn.textContent = "📋 카톡·문자용 복사"; }, 2000);
          });
        }
      });
      box.querySelector("[data-print-brief]").addEventListener("click", function () {
        var w = window.open("", "_blank");
        if (!w) return;
        w.document.open();
        w.document.write('<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>' + esc(brief.title || "매물 안내") + '</title><style>@page{size:A4 portrait;margin:16mm}body{font-family:Pretendard,"Noto Sans KR",sans-serif;white-space:pre-wrap;line-height:1.75;font-size:13px;color:#111}</style></head><body>' + esc(brief.text || "") + '<script>setTimeout(function(){window.print();},250);<\/script></body></html>');
        w.document.close();
      });
    }

    function renderMatchedCards(parentEl, cards) {
      var wrap = document.createElement("div");
      wrap.className = "ha-matched-box";
      cards.forEach(function (c) {
        var el = document.createElement("div");
        el.className = "ha-matched-card";
        var driveBtns = (c.drive_links || []).map(function (dl) {
          return '<a href="' + esc(dl.url) + '" target="_blank" rel="noopener noreferrer">📄 ' + esc(dl.name.slice(0, 14)) + '</a>';
        }).join("");
        el.innerHTML = [
          '<div class="ha-matched-title">🏠 ' + esc(c.title) + '</div>',
          c.subtitle ? '<div class="ha-matched-sub">' + esc(c.subtitle) + '</div>' : '',
          '<div class="ha-matched-acts">',
          '  <a href="' + esc(c.detail_url) + '" target="_blank" rel="noopener noreferrer">매물 열기</a>',
          driveBtns,
          '  <button type="button" data-act="quote">🖨️ ' + (c.has_both_prices ? "3장 견적서" : "견적서 출력") + '</button>',
          '  <button type="button" data-act="yield">📈 대출 수익률</button>',
          '  <button type="button" data-act="ad">📢 광고 현황</button>',
          '  <button type="button" data-act="match">👥 맞는 손님</button>',
          '</div>'
        ].join("");
        el.querySelector('[data-act="quote"]').addEventListener("click", function () {
          sendMessage(c.title + " " + (c.has_both_prices ? "원 분양가, 할인 분양가 견적서랑 비교표 뽑아줘" : "견적서 뽑아줘"));
        });
        el.querySelector('[data-act="yield"]').addEventListener("click", function () {
          sendMessage(c.title + " 대출 60%, 금리 4.5% 기준 수익률 계산해줘");
        });
        el.querySelector('[data-act="ad"]').addEventListener("click", function () {
          sendMessage(c.title + " 광고 현황 알려줘");
        });
        el.querySelector('[data-act="match"]').addEventListener("click", function () {
          sendMessage(c.title + "에 맞는 손님 찾아줘");
        });
        wrap.appendChild(el);
      });
      parentEl.appendChild(wrap);
    }

    async function showSettings() {
      var wait = appendMsg("bot", "⚙️ 설정을 불러오고 있어요…");
      try {
        var s = await callEdge({ mode: "settings_get" });
        wait.remove();
        var r = s.rules || {};
        var aliasMap = Object.assign({}, s.aliases || { "남광": "남광하우스토리" });
        var card = document.createElement("div");
        card.className = "ha-msg bot";
        function dayBoxes(name, opts, sel) {
          return opts.map(function (d) {
            return '<label style="margin-right:10px;white-space:nowrap"><input type="checkbox" data-grp="' + name + '" value="' + d + '"' +
              ((sel || []).indexOf(d) >= 0 ? " checked" : "") + "> " + (d === 0 ? "당일" : d + "일 전") + "</label>";
          }).join("");
        }
        card.innerHTML = [
          "<b>⚙️ 알림 설정</b><br>",
          '<div style="margin:8px 0">잔금 · 입주일: ' + dayBoxes("balance_days", [7, 3, 1, 0], r.balance_days) + "</div>",
          '<div style="margin:8px 0">중도금: ' + dayBoxes("mid_payment_days", [7, 3, 1, 0], r.mid_payment_days) + "</div>",
          '<div style="margin:8px 0">광고 종료: ' + dayBoxes("ad_end_days", [7, 3, 1, 0], r.ad_end_days) + "</div>",
          '<div style="margin:8px 0"><label><input type="checkbox" data-flag="warn_completed_live_ads"' + (r.warn_completed_live_ads !== false ? " checked" : "") + "> 거래완료인데 광고가 살아있으면 경고</label></div>",
          '<div style="margin:8px 0"><label><input type="checkbox" data-flag="briefing_auto"' + (r.briefing_auto !== false ? " checked" : "") + "> 하루 첫 접속 시 아침 브리핑 자동 표시</label></div>",
          '<div style="margin:8px 0"><label><input type="checkbox" data-flag="telegram_enabled"' + (r.telegram_enabled ? " checked" : "") + "> 텔레그램 자동 발송 (매일 08:30 브리핑 · 09:00 당일 잔금·중도금)</label></div>",
          '<hr style="border:0;border-top:1px solid #E2E6F0;margin:10px 0">',
          '<b>🏷️ 건물 별칭 · 줄임말 설정</b><div style="font-size:11.5px;color:#64748B;margin-top:2px">예: 남광 → 남광하우스토리 (검색·견적서 찾기에 자동 적용)</div>',
          '<div class="ha-alias-list" data-alias-list></div>',
          '<div class="ha-alias-add"><input type="text" data-alias-short placeholder="줄임말 (예: 베델)"><input type="text" data-alias-full placeholder="정식 이름 (예: 베델타워)"><button type="button" data-alias-add>+ 추가</button></div>',
          '<div style="margin-top:10px"><button type="button" data-save style="padding:7px 16px;border-radius:8px;border:0;background:#0A1F5C;color:#fff;font-weight:700;cursor:pointer">✅ 설정 저장</button> <span data-status style="font-size:12px"></span></div>'
        ].join("");
        msgsEl.appendChild(card);
        msgsEl.scrollTop = msgsEl.scrollHeight;

        var listEl = card.querySelector("[data-alias-list]");
        var shortEl = card.querySelector("[data-alias-short]");
        var fullEl = card.querySelector("[data-alias-full]");
        function renderAliases() {
          var keys = Object.keys(aliasMap);
          if (!keys.length) {
            listEl.innerHTML = '<span style="font-size:12px;color:#94A3B8">등록된 별칭이 없습니다.</span>';
            return;
          }
          listEl.innerHTML = keys.map(function (k) {
            return '<span class="ha-alias-chip">' + esc(k) + ' → ' + esc(aliasMap[k]) + ' <button type="button" data-del-alias="' + esc(k) + '" title="삭제">×</button></span>';
          }).join("");
          Array.prototype.forEach.call(listEl.querySelectorAll("[data-del-alias]"), function (b) {
            b.addEventListener("click", function () {
              delete aliasMap[b.getAttribute("data-del-alias")];
              renderAliases();
            });
          });
        }
        renderAliases();
        card.querySelector("[data-alias-add]").addEventListener("click", function () {
          var sk = shortEl.value.trim();
          var fl = fullEl.value.trim();
          if (!sk || !fl) return;
          aliasMap[sk] = fl;
          shortEl.value = "";
          fullEl.value = "";
          renderAliases();
        });

        card.querySelector("[data-save]").addEventListener("click", async function () {
          var st = card.querySelector("[data-status]");
          var payload = {};
          ["balance_days", "mid_payment_days", "ad_end_days"].forEach(function (g) {
            payload[g] = Array.prototype.map.call(card.querySelectorAll('[data-grp="' + g + '"]:checked'), function (el) { return Number(el.value); });
          });
          Array.prototype.forEach.call(card.querySelectorAll("[data-flag]"), function (el) { payload[el.getAttribute("data-flag")] = el.checked; });
          st.textContent = "저장 중…";
          try {
            await callEdge({ mode: "settings_save", settings: payload, aliases: aliasMap });
            st.textContent = "✅ 알림·별칭 설정을 저장했어요.";
          } catch (err) {
            st.textContent = "저장 실패: " + ((err && err.message) || err);
          }
        });
      } catch (err) {
        wait.remove();
        appendMsg("bot", "설정을 불러오지 못했어요: " + ((err && err.message) || err), { err: true });
      }
    }
    var alertsBtn = panel.querySelector("#haAlertsBtn");
    if (alertsBtn) alertsBtn.addEventListener("click", showAlerts);
    var settingsBtn = panel.querySelector("#haSettingsBtn");
    if (settingsBtn) settingsBtn.addEventListener("click", showSettings);

    async function sendWeeklyReport() {
      if (sending) return;
      sending = true; sendBtn.disabled = true;
      appendMsg("user", "지난주 보고");
      var wait = appendMsg("bot", "지난주 보고를 정리하고 있어요…");
      try {
        var report = await callEdge({ mode: "weekly_report" });
        wait.remove();
        history.push({ role: "user", text: "지난주 보고" });
        history.push({ role: "model", text: report.reply || report.report_text || "" });
        appendMsg("bot", report.reply || report.report_text || "지난주 보고가 없습니다.", { links: report.links || [], contentOffer: report.content_offer || null, adOffer: report.ad_offer || null });
      } catch (err) { wait.remove(); appendMsg("bot", (err && err.message) || "지난주 보고를 불러오지 못했어요.", { err: true }); }
      finally { sending = false; sendBtn.disabled = false; }
    }

    async function sendMessage(text) {
      var q = String(text || "").trim();
      if (!q || sending) return;
      if (lastPendingOffer && /^(예|네|응|좋아|좋아요|만들어줘|등록해줘)[.! ]*$/.test(q)) {
        var offer = lastPendingOffer, d = offer.data;
        q = offer.kind === "content" ? "매물 ID " + d.listing_id + " 블로그·쇼츠·네이버카페 콘텐츠 카드로 만들어줘" : "매물 ID " + d.listing_id + "의 " + (d.channel || "") + " 광고 등록을 제안해줘. " + (d.url ? "게시물 주소: " + d.url : "게시물 주소가 없으니 주소를 물어봐줘.");
      }
      lastPendingOffer = null;
      sending = true;
      sendBtn.disabled = true;
      inputEl.value = "";
      inputEl.style.height = "42px";
      appendMsg("user", q);
      var loadingNode = appendMsg("bot", "데이터를 확인하고 있어요…");

      try {
        var data = await callEdge({ mode: "chat", message: q, history: history.slice(-12) });
        loadingNode.remove();
        history.push({ role: "user", text: q });
        history.push({ role: "model", text: data.reply || "" });
        var meta = data.tools_used && data.tools_used.length ? "사용 기능: " + data.tools_used.join(", ") : "";
        appendMsg("bot", data.reply || "응답이 비어 있어요.", {
          links: data.links || [],
          matchedCards: data.matched_cards || [],
          clientBrief: data.client_brief || null,
          quoteBundle: data.quote_bundle || null,
          pendingAction: data.pending_action || null,
          contentOffer: data.content_offer || null,
          adOffer: data.ad_offer || null,
          userMessage: q,
          meta: meta
        });
      } catch (err) {
        loadingNode.remove();
        appendMsg("bot", (err && err.message) || "오류가 발생했어요. 잠시 뒤 다시 시도해 주세요.", { err: true });
      } finally {
        sending = false;
        sendBtn.disabled = false;
        inputEl.focus();
      }
    }

    if (fab) {
      fab.addEventListener("click", function () {
        panel.classList.add("open");
        fab.style.display = "none";
        inputEl.focus();
      });
    }
    var closeBtn = panel.querySelector("#haCloseBtn");
    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        panel.classList.remove("open");
        if (fab) fab.style.display = "inline-flex";
      });
    }
    panel.querySelector("#haResetBtn").addEventListener("click", function () {
      history = [];
      lastPendingOffer = null;
      showWelcome();
    });
    var weeklyBtn = panel.querySelector("#haWeeklyBtn");
    if (weeklyBtn) weeklyBtn.addEventListener("click", sendWeeklyReport);
    panel.querySelector(".ha-quick").addEventListener("click", function (e) {
      var b = e.target.closest("[data-q]");
      if (b) sendMessage(b.getAttribute("data-q"));
    });
    panel.querySelector("#haForm").addEventListener("submit", function (e) {
      e.preventDefault();
      sendMessage(inputEl.value);
    });
    inputEl.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendMessage(inputEl.value);
      }
    });
    inputEl.addEventListener("input", function () {
      inputEl.style.height = "42px";
      inputEl.style.height = Math.min(110, inputEl.scrollHeight) + "px";
    });
    // ===== 4단계: 브라우저 음성인식 (ko-KR) → 글자 변환 후 바로 전송 =====
    var SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    var recognizer = null;
    var listening = false;
    function stopListening() {
      listening = false;
      micBtn.classList.remove("listening");
      micBtn.textContent = "🎤";
      micBtn.title = "음성으로 말하기 (한국어 자동 전송)";
      if (recognizer) { try { recognizer.stop(); } catch (_) {} }
    }
    micBtn.addEventListener("click", function () {
      if (sending) return;
      if (!SpeechRec) {
        appendMsg("bot", "이 브라우저는 음성인식을 지원하지 않아요. PC 크롬·엣지나 모바일 크롬에서 사용해 주세요.", { err: true });
        return;
      }
      if (listening) { stopListening(); return; }
      try {
        recognizer = new SpeechRec();
        recognizer.lang = "ko-KR";
        recognizer.interimResults = true;
        recognizer.continuous = false;
        var finalTranscript = "";
        recognizer.onstart = function () {
          listening = true;
          micBtn.classList.add("listening");
          micBtn.textContent = "⏹";
          micBtn.title = "듣는 중… 누르면 중지";
          inputEl.placeholder = "말씀해 주세요… (끝나면 자동으로 전송됩니다)";
        };
        recognizer.onresult = function (ev) {
          var interim = "";
          for (var i = ev.resultIndex; i < ev.results.length; i++) {
            var tr = ev.results[i][0].transcript || "";
            if (ev.results[i].isFinal) finalTranscript += tr;
            else interim += tr;
          }
          inputEl.value = (finalTranscript + interim).trim();
        };
        recognizer.onerror = function (ev) {
          stopListening();
          inputEl.placeholder = "예: 운정 공장 매물 나왔어 / 오늘 광고 몇 건 돌아가?";
          if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
            appendMsg("bot", "마이크 권한이 차단되어 있어요. 브라우저 주소창 왼쪽 자물쇠(권한)에서 마이크를 허용해 주세요.", { err: true });
          } else if (ev.error !== "no-speech" && ev.error !== "aborted") {
            appendMsg("bot", "음성인식 중 오류가 났어요 (" + ev.error + "). 다시 눌러 말씀해 주세요.", { err: true });
          }
        };
        recognizer.onend = function () {
          var spoken = (finalTranscript || inputEl.value || "").trim();
          stopListening();
          inputEl.placeholder = "예: 운정 공장 매물 나왔어 / 오늘 광고 몇 건 돌아가?";
          if (spoken) sendMessage(spoken);
        };
        recognizer.start();
      } catch (e) {
        stopListening();
        appendMsg("bot", "음성인식을 시작하지 못했어요: " + ((e && e.message) || e), { err: true });
      }
    });

    window.HitopAssistant = {
      open: function () { panel.classList.add("open"); if (fab) fab.style.display = "none"; },
      close: function () { panel.classList.remove("open"); if (fab) fab.style.display = "inline-flex"; },
      send: sendMessage
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();




