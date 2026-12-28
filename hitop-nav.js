/* 하이탑 공통 아래 메뉴 줄 (2026-12-11)
 * - 업무센터·매물관리·업무일지 등 모든 하이탑 화면 아래에 같은 메뉴 줄을 붙인다.
 * - 맨 왼쪽 "이전"은 바로 전 화면으로 간다. 탭 4개: 업무일지 · 매물관리 · 콘텐츠실 · 더보기(나머지 화면 목록).
 * - 지금 있는 화면의 탭은 청록색으로 표시한다.
 * - 대표님 관리자 계정(rpc/is_admin === true)일 때만 보인다. 손님용 화면·인쇄 화면·로그인 화면에는 붙지 않는다.
 * - 케이탑 화면에서는 같은 모양에 케이탑 화면만 나온다(2026-12-25). 하이탑 화면으로 가는 링크는 케이탑 목록에 넣지 않는다.
 * - 이 파일 하나만 고치면 모든 화면 메뉴가 같이 바뀐다. 각 화면은 hitop-assistant-widget.js 또는 직접 이 파일을 불러온다.
 */
(function () {
  "use strict";
  if (window.__hitopNavLoaded) return;
  window.__hitopNavLoaded = true;
  if (window.top !== window.self) return; // 다른 화면 안에 끼워진 경우

  var SB_URL = "https://xaxbkdnrzsghsabkdvzj.supabase.co";
  var SB_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhheGJrZG5yenNnaHNhYmtkdnpqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQwNjc5NTIsImV4cCI6MjA4OTY0Mzk1Mn0.l27ZYQHLt48p7EQrZ8gbAOmJHvCfIur84CtgoWlA8Wg";
  var TOKEN_KEY = "sb-xaxbkdnrzsghsabkdvzj-auth-token";
  var GH = "https://hitoputube-creator.github.io";
  var WC = GH + "/hitop-ai-workcenter/";
  var RS = GH + "/haitop-realty-system/";
  var DIARY = "https://haitop-realestate-diary.vercel.app/";
  // 스케줄러는 업무일지로 합쳤다(2026-12-24). 예전 구글 스케줄러는 더보기에 보관한다.
  var OLD_SCHED = "https://script.google.com/macros/s/AKfycbyW-46izBbi9sLT9jZmu15nXyZFTSYNb6lDSFLfJqqWvLtDInl7TBSIj99Ik4ZfEYA/exec?authuser=hh720403@gmail.com";

  // 이전 화면(팝업·탭 기록)도 이 파일이 함께 불러온다
  (function loadBack() {
    if (window.hitopGoBack || document.getElementById("hitop-back-loader")) return;
    var b = document.createElement("script");
    b.id = "hitop-back-loader";
    b.src = WC + "hitop-back.js?v=20261225";
    (document.head || document.documentElement).appendChild(b);
  })();

  var SKIP = /(login|reset-password|print-listing|property-print|scheduler-app|storage-admin)\.html$/i;
  if (SKIP.test(location.pathname)) return;
  // 지금 화면이 케이탑인지: 주소의 office=ktop, 매물관리의 OfficeConfig, 케이탑 업무일지·업무센터 주소
  var office = "";
  try { if (typeof OfficeConfig !== "undefined" && OfficeConfig) office = OfficeConfig.id || ""; } catch (_) {}
  var KTOP = office === "ktop" || window.QuoteOffice === "ktop" || /[?&]office=ktop\b/.test(location.search)
    || /\/haitop-realty-system\/ktop-diary\//.test(location.pathname) || /\/hitop-ai-workcenter\/ktop\.html$/.test(location.pathname);
  if (!KTOP && office && office !== "hitop") return;
  var LABEL = KTOP ? "케이탑" : "하이탑";

  var TABS = [
    { key: "diary", name: "업무일지", url: DIARY, sso: true, icon: '<path d="M7 4h8l3 3v13H7z"/><path d="M14 4v4h4"/><path d="M9.5 12h5M9.5 16h5"/>' },
    { key: "prop", name: "매물관리", url: RS + "property-main.html", icon: '<path d="M4 10.5L12 4l8 6.5"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>' },
    { key: "content", name: "콘텐츠실", url: WC + "content-room.html", icon: '<rect x="4" y="5" width="16" height="14" rx="3"/><path d="M10 9.5v5l4.5-2.5z"/>' },
    { key: "more", name: "더보기", icon: '<circle cx="6" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18" cy="12" r="1.6"/>' }
  ];

  var MORE = [
    { group: "업무", tone: "#DDF1E7", items: [
      { name: "업무센터", url: WC + "index.html" },
      { name: "승인함", url: WC + "scheduler.html" },
      { name: "고객관리", url: RS + "customers.html?office=hitop" },
      { name: "계약관리", url: RS + "contracts.html?office=hitop" },
      { name: "광고관리", url: RS + "ad-manager.html?office=hitop" },
      { name: "LH 토지", url: RS + "lh-land-sales.html?office=hitop" },
      { name: "상가 조사", url: WC + "shop-research.html" },
      { name: "공장·창고 조사", url: WC + "factory-research.html" },
      { name: "산업단지자료", url: "https://hitoprealty.com/admin-parks.html", sso: true },
      { name: "상가견적서", url: GH + "/Commercial-Property-Quote/" },
      { name: "계약문자", url: GH + "/Contract-Message/index.html" },
      { name: "구글캘린더", url: "https://calendar.google.com/calendar/u/0/r", newTab: true },
      { name: "부동산포스", url: "https://www.rfine.kr/manage/", newTab: true }
    ]},
    { group: "콘텐츠", tone: "#E1EDFA", items: [
      { name: "콘텐츠 달력", url: WC + "content-calendar.html" },
      { name: "의견정리 보드", url: WC + "opinion-board.html" },
      { name: "클로드 공부", url: WC + "claude-study.html" },
      { name: "나두한다 AI", url: WC + "ai-dreamteam.html" },
      { name: "AI 포털", url: WC + "ai-portal.html" },
      { name: "Claude 듀엣", url: "https://claude.ai/messages", newTab: true }
    ]},
    { group: "홈페이지", tone: "#FAEFC9", items: [
      { name: "홈페이지", url: GH + "/hitop-property-platform/", sso: true },
      { name: "매물광고", url: GH + "/hitop-property-platform/listings.html", sso: true }
    ]},
    { group: "예전 화면", items: [
      { name: "예전 AI 드림팀", url: WC + "ai-dreamteam-old.html" },
      { name: "예전 콘텐츠 보드", url: WC + "content-board.html" },
      { name: "예전 전체 목록", url: WC + "library-all.html" },
      { name: "예전 소재 게시판", url: WC + "topic-board.html" },
      { name: "예전 자료실", url: WC + "action-hub-list.html" },
      { name: "예전 스케줄러", url: OLD_SCHED, newTab: true }
    ]}
  ];

  // 케이탑용 메뉴
  if (KTOP) {
    var K = "?office=ktop";
    TABS = [
      { key: "diary", name: "업무일지", url: RS + "ktop-diary/", icon: TABS[0].icon },
      { key: "prop", name: "매물관리", url: RS + "property-main.html?category=all&office=ktop", icon: TABS[1].icon },
      { key: "center", name: "업무센터", url: WC + "ktop.html", icon: '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>' },
      TABS[3]
    ];
    MORE = [
      { group: "업무", tone: "#DDF1E7", items: [
        { name: "고객관리", url: RS + "customers.html" + K },
        { name: "계약관리", url: RS + "contracts.html" + K },
        { name: "광고관리", url: RS + "ad-manager.html" + K },
        { name: "매물 목록", url: RS + "properties.html" + K },
        { name: "새 매물 등록", url: RS + "register.html" + K },
        { name: "LH 분양기록", url: RS + "lh-land-sales.html" + K },
        { name: "통합관리", url: RS + "index.html" + K },
        { name: "상가견적서", url: GH + "/Commercial-Property-Quote/" + K },
        { name: "구글캘린더", url: "https://calendar.google.com/calendar/r?authuser=ktop2027@gmail.com", newTab: true }
      ]},
      { group: "업무 도구", tone: "#E1EDFA", items: [
        { name: "계약문자", url: GH + "/Contract-Message/index.html" + K, newTab: true },
        { name: "부동산 계산기", url: "https://hitoprealty.com/calculator.html" + K, newTab: true },
        { name: "수익률 계산기", url: GH + "/calculator/" + K, newTab: true },
        { name: "통합 계산기", url: GH + "/hitop-unified-calculator/index.html" + K, newTab: true },
        { name: "서식모음", url: "https://hitoprealty.com/forms.html" + K, newTab: true }
      ]},
      { group: "케이탑부동산", tone: "#FAEFC9", items: [
        { name: "홈페이지", url: "https://pajuktop.com/", newTab: true },
        { name: "네이버 매물", url: "https://fin.land.naver.com/realtors/1IYVu4Y7ST", newTab: true },
        { name: "블로그", url: "https://blog.naver.com/k-top3", newTab: true }
      ]}
    ];
  }

  function pathOf(u) { try { var x = new URL(u, location.href); return x.host + x.pathname.replace(/index\.html$/, ""); } catch (_) { return ""; } }
  var here = location.host + location.pathname.replace(/index\.html$/, "");

  function activeKey() {
    if (location.host === "haitop-realestate-diary.vercel.app" || /\/ktop-diary\//.test(location.pathname)) return "diary";
    if (KTOP && /\/hitop-ai-workcenter\/ktop\.html$/.test(location.pathname)) return "center";
    if (KTOP && /\/haitop-realty-system\/(index|properties|register)?(\.html)?$/.test(location.pathname)) return "prop";
    if (/\/hitop-ai-workcenter\/(content-room|content-board|topic-board|content-calendar)\.html$/.test(location.pathname)) return "content";
    for (var g = 0; g < MORE.length; g++) for (var i = 0; i < MORE[g].items.length; i++) if (pathOf(MORE[g].items[i].url) === here) return "more";
    if (/\/haitop-realty-system\//.test(location.pathname)) return "prop";
    return "more";
  }

  function ssoHelper() { return window.hitopWcSsoUrl || window.hitopSsoUrl || null; }
  function go(item) {
    var helper = item.sso && location.host !== pathOf(item.url).split("/")[0] ? ssoHelper() : null;
    if (item.newTab) { window.open(item.url, "_blank", "noopener"); return; }
    if (!helper) { location.href = item.url; return; }
    helper(item.url).then(function (u) { location.href = u; }, function () { location.href = item.url; });
  }

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  function addStyle() {
    if (document.getElementById("hitopNavStyle")) return;
    var st = document.createElement("style");
    st.id = "hitopNavStyle";
    st.textContent = [
      "#hitopNav{position:fixed;left:0;right:0;bottom:0;z-index:45;background:rgba(255,255,255,.97);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);border-top:1px solid #E4E2DB;box-shadow:0 -6px 18px rgba(31,41,38,.06);padding-bottom:env(safe-area-inset-bottom);font-family:Pretendard,'Noto Sans KR','Malgun Gothic',sans-serif}",
      "#hitopNav .hn-in{max-width:640px;margin:0 auto;display:grid;grid-template-columns:repeat(5,1fr);height:62px;padding:0 6px}",
      "#hitopNav a,#hitopNav button{all:unset;box-sizing:border-box;cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;margin:6px 3px;border-radius:14px;color:#6B7270;font-size:11.5px;font-weight:700;letter-spacing:-.2px;-webkit-tap-highlight-color:transparent;touch-action:manipulation;white-space:nowrap}",
      "#hitopNav svg{width:23px;height:23px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}",
      "#hitopNav .hn-more svg{fill:currentColor;stroke:none}",
      "#hitopNav a:hover,#hitopNav button:hover{color:#1E3A5F}",
      "#hitopNav .on{color:#1E3A5F;background:#E4E9F0}",
      "#hitopNav a:focus-visible,#hitopNav button:focus-visible,#hitopNavSheet a:focus-visible{outline:2px solid #1E3A5F;outline-offset:2px}",
      ".hn-spacer{height:calc(78px + env(safe-area-inset-bottom))}",
      "#hitopNavBg{position:fixed;inset:0;z-index:99990;background:rgba(20,28,26,.38);display:flex;align-items:flex-end;justify-content:center}",
      "#hitopNavBg[hidden]{display:none}",
      "#hitopNavSheet{width:100%;max-width:640px;max-height:78vh;overflow:auto;background:#F7F6F2;border-radius:22px 22px 0 0;padding:10px 18px calc(22px + env(safe-area-inset-bottom));font-family:Pretendard,'Noto Sans KR','Malgun Gothic',sans-serif;box-shadow:0 -12px 30px rgba(0,0,0,.16)}",
      "#hitopNavSheet .hn-grab{width:42px;height:5px;border-radius:3px;background:#D6D3CA;margin:2px auto 12px}",
      "#hitopNavSheet .hn-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}",
      "#hitopNavSheet .hn-head b{font-size:17px;color:#1F2926}",
      "#hitopNavSheet .hn-x{all:unset;cursor:pointer;width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:20px;color:#6B7270}",
      "#hitopNavSheet h4{margin:14px 2px 8px;font-size:12.5px;color:#8A8F8C;font-weight:700}",
      "#hitopNavSheet .hn-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}",
      "#hitopNavSheet .hn-grid a{display:flex;align-items:center;justify-content:center;text-align:center;min-height:52px;padding:8px 6px;border-radius:14px;background:#fff;border:1px solid #E4E2DB;color:#1F2926;font-size:13.5px;font-weight:700;text-decoration:none;-webkit-tap-highlight-color:transparent}",
      "#hitopNavSheet .hn-toned a{background:var(--hn-tone);border-color:transparent}",
      "#hitopNavSheet .hn-grid a.on{border-color:#1E3A5F;color:#1E3A5F;background:#E4E9F0}",
      "#hitopNavSheet .hn-grid a .hn-ext{margin-left:3px;font-size:11px;color:#8A8F8C}",
      "@media(min-width:560px){#hitopNavSheet .hn-grid{grid-template-columns:repeat(4,1fr)}}",
      "@media(min-width:900px){#hitopNav .hn-in{height:58px}#hitopNav a,#hitopNav button{flex-direction:row;gap:7px;font-size:13px}#hitopNav svg{width:20px;height:20px}}",
      /* 화면 아래쪽에 떠 있던 버튼·알림이 메뉴에 가리지 않게 위로 올린다 */
      "body.hitop-has-nav .toast,body.hitop-has-nav #toast,body.hitop-has-nav .ad-toast,body.hitop-has-nav #recLbCaption{bottom:calc(82px + env(safe-area-inset-bottom))!important}",
      "@media print{#hitopNav,#hitopNavBg,.hn-spacer{display:none!important}}"
    ].join("\n");
    if (KTOP) st.textContent = st.textContent.replace(/#1E3A5F/g, "#152960").replace(/#E4E9F0/g, "#E3EAF8");
    document.head.appendChild(st);
  }

  function buildSheet(active) {
    var bg = document.createElement("div");
    bg.id = "hitopNavBg";
    bg.hidden = true;
    var html = '<div id="hitopNavSheet" role="dialog" aria-modal="true" aria-label="' + LABEL + ' 화면 더보기"><div class="hn-grab"></div><div class="hn-head"><b>' + LABEL + ' 화면</b><button type="button" class="hn-x" aria-label="닫기">✕</button></div>';
    MORE.forEach(function (g, gi) {
      html += "<h4>" + esc(g.group) + '</h4><div class="hn-grid' + (g.tone ? ' hn-toned" style="--hn-tone:' + g.tone : "") + '">';
      g.items.forEach(function (it, ii) {
        var on = pathOf(it.url) === here ? " on" : "";
        html += '<a href="' + esc(it.url) + '" data-g="' + gi + '" data-i="' + ii + '" class="' + on.trim() + '"' + (it.newTab ? ' target="_blank" rel="noopener"' : "") + ">" + esc(it.name) + (it.newTab ? '<span class="hn-ext">↗</span>' : "") + "</a>";
      });
      html += "</div>";
    });
    html += "</div>";
    bg.innerHTML = html;
    document.body.appendChild(bg);
    bg.addEventListener("click", function (e) {
      if (e.target === bg || e.target.closest(".hn-x")) { closeSheet(); return; }
      var a = e.target.closest("a[data-g]");
      if (!a) return;
      var it = MORE[+a.getAttribute("data-g")].items[+a.getAttribute("data-i")];
      if (it.newTab) { closeSheet(); return; } // 새 탭은 링크 그대로 연다
      e.preventDefault();
      closeSheet();
      go(it);
    });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeSheet(); });
    return bg;
  }
  function openSheet() { var bg = document.getElementById("hitopNavBg"); if (bg) { bg.hidden = false; var x = bg.querySelector(".hn-x"); if (x) x.focus(); } }
  function closeSheet() { var bg = document.getElementById("hitopNavBg"); if (bg) bg.hidden = true; }

  function render() {
    if (document.getElementById("hitopNav")) return;
    addStyle();
    var active = activeKey();
    var nav = document.createElement("nav");
    nav.id = "hitopNav";
    nav.setAttribute("aria-label", LABEL + " 메뉴");
    var html = '<div class="hn-in"><button type="button" class="hn-back" aria-label="이전 화면으로"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 6l-6 6 6 6"/><path d="M4 12h16"/></svg><span>이전</span></button>';
    TABS.forEach(function (t) {
      var svg = '<svg viewBox="0 0 24 24" aria-hidden="true">' + t.icon + "</svg>";
      var on = t.key === active ? " on" : "";
      if (t.key === "more") html += '<button type="button" class="hn-more' + on + '" aria-haspopup="dialog">' + svg + "<span>" + t.name + "</span></button>";
      else html += '<a href="' + esc(t.url) + '" data-k="' + t.key + '" class="' + on.trim() + '"' + (on ? ' aria-current="page"' : "") + ">" + svg + "<span>" + t.name + "</span></a>";
    });
    html += "</div>";
    nav.innerHTML = html;
    var spacer = document.createElement("div");
    spacer.className = "hn-spacer";
    spacer.setAttribute("aria-hidden", "true");
    document.body.appendChild(spacer);
    document.body.appendChild(nav);
    document.body.classList.add("hitop-has-nav");
    buildSheet(active);
    nav.addEventListener("click", function (e) {
      if (e.target.closest(".hn-back")) { if (window.hitopGoBack) window.hitopGoBack(); else history.back(); return; }
      if (e.target.closest(".hn-more")) { openSheet(); return; }
      var a = e.target.closest("a[data-k]");
      if (!a) return;
      var t = TABS.filter(function (x) { return x.key === a.getAttribute("data-k"); })[0];
      if (!t || !t.sso) return;
      e.preventDefault();
      go(t);
    });
  }

  function storedToken() {
    try {
      var raw = localStorage.getItem(TOKEN_KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      var s = o && (o.currentSession || o);
      if (!s || !s.access_token) return null;
      if (s.expires_at && s.expires_at * 1000 < Date.now() - 60000) return null;
      return s.access_token;
    } catch (_) { return null; }
  }
  function findClient() {
    var c = window.hitopWcAuthClient || window.hitopAuthClient || window.__hitopSupabase;
    if (c) return c;
    try { if (typeof hitopWcAuthClient !== "undefined") return hitopWcAuthClient; } catch (_) {}
    try { if (typeof hitopAuthClient !== "undefined") return hitopAuthClient; } catch (_) {}
    return null;
  }
  async function clientToken() {
    var end = Date.now() + 6000;
    while (Date.now() < end) {
      var c = findClient();
      if (c && c.auth) {
        try { var r = await c.auth.getSession(); return r && r.data && r.data.session ? r.data.session.access_token : null; } catch (_) { return null; }
      }
      await new Promise(function (r) { setTimeout(r, 250); });
    }
    return null;
  }

  async function start() {
    if (KTOP) {
      // 케이탑 화면은 각 페이지가 케이탑 로그인을 직접 확인한다. 여기서는 이 브라우저에 케이탑 로그인이 있을 때만 메뉴를 보인다.
      try { if (!localStorage.getItem("sb-enefadyhmhfphtochlku-auth-token")) return; } catch (_) { return; }
      render();
      return;
    }
    var token = storedToken() || await clientToken();
    if (!token) return;
    try {
      var res = await fetch(SB_URL + "/rest/v1/rpc/is_admin", {
        method: "POST",
        headers: { apikey: SB_ANON, Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: "{}"
      });
      if (!res.ok) return;
      if ((await res.json()) !== true) return;
    } catch (_) { return; }
    render();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
