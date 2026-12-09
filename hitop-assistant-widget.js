/* 하이탑 대표님 전용 AI 비서 공통 위젯 (v5 — 7단계: 아침 브리핑 자동 표시 + 음성 + 확인 저장 + 되돌리기)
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
    return window.hitopWcAuthClient || window.hitopAuthClient || window.__hitopSupabase || null;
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
      "@media print{#hitopAiFab,#hitopAiPanel{display:none!important}}",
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
      "@media(max-width:760px){#hitopAiPanel{width:100vw;left:0;border-left:0}#hitopAiFab{right:14px;bottom:14px;height:44px;padding:0 14px;font-size:13px}}"
    ].join("");
    document.head.appendChild(st);
  }

  async function init() {
    var client = await waitForClient(8000);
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
      '  <button type="button" id="haSettingsBtn">⚙️ 알림 설정</button>',
      '  <button type="button" data-q="오늘 광고 몇 건 돌아가? 플랫폼별로 알려줘">📢 광고 현황</button>',
      '  <button type="button" data-q="이번 주 새 매물 정리해줘">🏠 이번 주 새 매물</button>',
      '  <button type="button" data-q="분양 매물 중 수익률 7% 이상 정리해줘">📈 수익률 7%↑</button>',
      '  <button type="button" data-q="오늘 처리한 거 보여줘">📜 오늘 처리 내역</button>',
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
            meta: res.log_ids && res.log_ids.length ? "작업 로그 " + res.log_ids.length + "건 기록됨" : ""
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
      if (opts.pendingAction) {
        renderPendingCard(div, opts.pendingAction, opts.userMessage || "");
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

    async function showSettings() {
      var wait = appendMsg("bot", "⚙️ 알림 설정을 불러오고 있어요…");
      try {
        var s = await callEdge({ mode: "settings_get" });
        wait.remove();
        var r = s.rules || {};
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
          '<button type="button" data-save style="padding:6px 14px;border-radius:8px;border:0;background:#C9A84C;color:#fff;font-weight:700;cursor:pointer">저장</button> <span data-status></span>'
        ].join("");
        msgsEl.appendChild(card);
        msgsEl.scrollTop = msgsEl.scrollHeight;
        card.querySelector("[data-save]").addEventListener("click", async function () {
          var st = card.querySelector("[data-status]");
          var payload = {};
          ["balance_days", "mid_payment_days", "ad_end_days"].forEach(function (g) {
            payload[g] = Array.prototype.map.call(card.querySelectorAll('[data-grp="' + g + '"]:checked'), function (el) { return Number(el.value); });
          });
          Array.prototype.forEach.call(card.querySelectorAll("[data-flag]"), function (el) { payload[el.getAttribute("data-flag")] = el.checked; });
          st.textContent = "저장 중…";
          try {
            await callEdge({ mode: "settings_save", settings: payload });
            st.textContent = "✅ 저장했어요.";
          } catch (err) {
            st.textContent = "저장 실패: " + ((err && err.message) || err);
          }
        });
      } catch (err) {
        wait.remove();
        appendMsg("bot", "알림 설정을 불러오지 못했어요: " + ((err && err.message) || err), { err: true });
      }
    }
    var alertsBtn = panel.querySelector("#haAlertsBtn");
    if (alertsBtn) alertsBtn.addEventListener("click", showAlerts);
    var settingsBtn = panel.querySelector("#haSettingsBtn");
    if (settingsBtn) settingsBtn.addEventListener("click", showSettings);

    async function sendMessage(text) {
      var q = String(text || "").trim();
      if (!q || sending) return;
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
          pendingAction: data.pending_action || null,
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
      showWelcome();
    });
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
