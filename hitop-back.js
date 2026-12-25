/* 이전 화면 (2026-12-25)
 * - 팝업·탭을 열 때마다 브라우저 기록에 한 칸씩 남겨, 뒤로가기를 누르면 홈이 아니라 바로 전 화면이 나오게 한다.
 * - "이전" 버튼은 하이탑·케이탑 공통 아래 메뉴(hitop-nav.js) 맨 왼쪽에 있다.
 * - 업무일지는 앱 안에서 직접 기록을 남기므로 팝업·탭 처리는 하지 않는다.
 */
(function () {
  "use strict";
  if (window.hitopGoBack) return;
  if (window.top !== window.self) return;

  // 바로 전 화면으로. 새 탭으로 열려 뒤가 없으면 이 탭을 닫아 열었던 화면으로 돌아간다.
  window.hitopGoBack = function () {
    var n = window.navigation, first = history.length <= 1;
    // navigation.canGoBack은 업무일지↔매물관리처럼 주소가 다른 화면을 못 세므로 쓰지 않는다
    try { if (n && n.currentEntry) first = first || (n.currentEntry.index === 0 && n.entries().length === history.length); } catch (_) {}
    if (!first) { history.back(); return; }
    window.close();
    setTimeout(function () { note("이 탭에서 처음 연 화면이에요. 탭을 닫으면 전에 보던 화면이 나와요."); }, 300);
  };
  function note(text) {
    var d = document.createElement("div");
    d.setAttribute("role", "status");
    d.textContent = text;
    d.style.cssText = "position:fixed;left:50%;bottom:86px;transform:translateX(-50%);z-index:99999;max-width:88vw;padding:10px 16px;border-radius:12px;background:#1E2F4A;color:#fff;font:500 13px/1.5 Pretendard,'Noto Sans KR','Malgun Gothic',sans-serif";
    document.body.appendChild(d);
    setTimeout(function () { d.remove(); }, 2600);
  }

  function onReady(fn) { if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn); else fn(); }

  if (location.host === "haitop-realestate-diary.vercel.app" || /\/ktop-diary\//.test(location.pathname)) return;

  /* ---------- 팝업 ---------- */
  var OV = ".modal-overlay,.unit-modal-overlay,.hr-overlay,.br-overlay,.modal-bg,.modal-backdrop,.td-modal,.sheet.open,#lightbox,#ep-overlay,dialog[open],[role=dialog][aria-modal=true]";
  function shown(el) {
    if (el.id === "hitopNavSheet" || !el.getClientRects().length) return false;
    var s = getComputedStyle(el), r = el.getBoundingClientRect();
    if (r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) return false; // 화면 밖으로 밀어 둔 창
    return s.visibility !== "hidden" && s.pointerEvents !== "none" && +s.opacity > 0.05;
  }
  function openLayers() {
    return Array.prototype.filter.call(document.querySelectorAll(OV), function (el) {
      return shown(el) && !(el.parentElement && el.parentElement.closest(OV));
    });
  }
  function depth(state) { return (state && state.hbOv) || 0; }
  function put(patch) { return Object.assign({}, history.state || {}, patch); }

  var at = depth(history.state); // 지금 서 있는 기록 칸의 팝업 단계
  var closing = false;
  var timer = 0;

  // 팝업이 새로 열렸으면 한 칸 남긴다. 버튼으로 닫힌 칸은 그대로 두었다가 다음 팝업이 다시 쓰거나, 뒤로가기 때 건너뛴다.
  function check() {
    timer = 0;
    if (closing) return;
    var n = openLayers().length;
    while (at < n) { at += 1; history.pushState(put({ hbOv: at }), ""); }
  }
  function schedule() { if (!timer) timer = setTimeout(check, 50); }

  function closeLayer(el) {
    var buttons = el.querySelectorAll("button,a,[role=button]");
    var pick = null;
    [/^(닫기|취소|✕|×|✖|x)$/i, /^(닫기|취소)/].some(function (re) {
      return Array.prototype.some.call(buttons, function (b) {
        if (!b.getClientRects().length || b.closest(OV) !== el && !el.contains(b)) return false;
        if (re.test((b.textContent || "").trim()) || re.test((b.getAttribute("aria-label") || "").trim())) { pick = b; return true; }
        return false;
      });
    });
    if (pick) pick.click();
    else if (typeof el.close === "function") el.close();
    else el.style.display = "none";
  }

  /* ---------- 탭 ---------- */
  var TAB = "[role=tab],.tab-btn[data-tab],.kind-tab[data-kind],.ov-tab[data-tab],.tab[data-type],.ftab";
  function isOn(b) { return b.getAttribute("aria-selected") === "true" || /(^|\s)(active|on|is-active|is-on|selected)(\s|$)/.test(b.className); }
  function group(b) {
    var p = b.parentElement;
    return p ? p.tagName + "#" + (p.id || "") + "." + (p.id ? "" : String(p.className).split(/\s+/)[0]) : "";
  }
  function name(b) {
    var d = [];
    for (var k in b.dataset) d.push(k + "=" + b.dataset[k]);
    return b.id || d.sort().join("&") || (b.textContent || "").replace(/[\d,\s()]+/g, "");
  }
  function tabsOf(g) { return Array.prototype.filter.call(document.querySelectorAll(TAB), function (b) { return group(b) === g; }); }
  function current(g) { return tabsOf(g).filter(isOn)[0]; }
  var replaying = false;

  document.addEventListener("click", function (e) {
    if (replaying || !e.target.closest) return;
    var b = e.target.closest(TAB);
    if (!b || (b.tagName === "A" && b.getAttribute("href"))) return;
    var g = group(b), before = current(g), to = name(b);
    if (!before || name(before) === to) return;
    var from = name(before), oldUrl = location.href, oldState = history.state, len = history.length;
    setTimeout(function () {
      var now = current(g);
      if (!now || name(now) !== to || history.length !== len) return;
      var newUrl = location.href;
      var base = Object.assign({}, (oldState && oldState.hbTabs) || {});
      var a = Object.assign({}, base), z = Object.assign({}, base);
      a[g] = from; z[g] = to;
      try {
        history.replaceState(Object.assign({}, oldState || {}, { hbTabs: a }), "", oldUrl);
        history.pushState(Object.assign({}, oldState || {}, { hbTabs: z }), "", newUrl);
      } catch (_) { /* 기록을 쓸 수 없어도 화면은 그대로 쓴다 */ }
    }, 0);
  }, true);

  // 기록에 적힌 탭으로 맞춘다. 목록을 불러오는 중이면 버튼이 생길 때까지 잠깐 기다린다.
  function restoreTabs(state, tries) {
    var want = state && state.hbTabs;
    if (!want) return;
    var missing = false;
    Object.keys(want).forEach(function (g) {
      var b = tabsOf(g).filter(function (x) { return name(x) === want[g]; })[0];
      if (!b) { missing = true; return; }
      if (isOn(b)) return;
      replaying = true;
      try { b.click(); } finally { replaying = false; }
    });
    if (missing && tries > 0) setTimeout(function () { if (history.state && history.state.hbTabs === state.hbTabs) restoreTabs(state, tries - 1); }, 300);
  }

  window.addEventListener("popstate", function (e) {
    var from = at, to = depth(e.state);
    at = to;
    if (to < from) {
      var layers = openLayers();
      if (layers.length > to) {
        closing = true;
        closeLayer(layers[layers.length - 1]);
        // 쓰던 내용이 있어 닫지 않기로 했으면 기록을 되돌려 놓는다
        setTimeout(function () { closing = false; check(); }, 350);
        return;
      }
      // 이미 버튼으로 닫은 팝업 칸이면 한 번 더 뒤로 간다
      if (layers.length === to) { history.back(); return; }
    }
    restoreTabs(e.state, 0);
  });

  onReady(function () {
    new MutationObserver(schedule).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["style", "class", "open", "hidden"] });
    schedule();
    if (history.state && history.state.hbTabs) setTimeout(function () { restoreTabs(history.state, 12); }, 200);
  });
})();
