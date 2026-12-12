/* 하이탑 앱 설치 버튼 (리퀴드 글래스) — 2026-12-08 (12-12: 자동 팝업 없음, 상단 버튼만)
 * 사용법: <script src="hitop-install.js" data-app="customers" data-name="고객관리"
 *          data-manifest="customers.webmanifest" data-icon="assets/app-icons/customers-192.png"
 *          data-apple-icon="assets/app-icons/customers-apple-180.png" data-color="#993C1D"
 *          data-sw="hitop-app-sw.js" data-skip-ktop="1" defer></script>
 * - Android·PC 크롬/엣지/삼성인터넷: 버튼 한 번으로 설치
 * - 아이폰: '공유 → 홈 화면에 추가' 안내창
 * - 이미 설치된 앱으로 실행 중이면 버튼을 숨김
 * - 주소에 ?install=1 이 붙으면 설치 안내를 바로 띄움
 */
(function () {
  'use strict';
  var me = document.currentScript;
  if (!me || window.__hitopInstallLoaded) return;
  window.__hitopInstallLoaded = true;
  var d = me.dataset;
  var APP = d.app || 'app';
  var NAME = d.name || '하이탑';
  var COLOR = d.color || '#185FA5';
  var abs = function (p) { return p ? new URL(p, location.href).href : ''; };
  var ICON = abs(d.icon);
  var params = new URLSearchParams(location.search);

  var CATALOG = [
    ['workcenter', '업무센터', 'https://hitoputube-creator.github.io/hitop-ai-workcenter/index.html?install=1', 'https://hitoputube-creator.github.io/hitop-ai-workcenter/icons/app/workcenter-192.png?v=2'],
    ['property', '매물관리', 'https://hitoputube-creator.github.io/haitop-realty-system/property-main.html?office=hitop&install=1', 'https://hitoputube-creator.github.io/haitop-realty-system/assets/app-icons/property-192.png?v=2'],
    ['diary', '업무일지', 'https://haitop-realestate-diary.vercel.app/?install=1', 'https://haitop-realestate-diary.vercel.app/icons/diary-192.png?v=2'],
    ['homepage', '홈페이지', 'https://hitoprealty.com/?install=1', 'https://hitoprealty.com/assets/app-icons/homepage-192.png?v=2'],
    ['scheduler', '스케줄러', 'https://hitoputube-creator.github.io/haitop-realty-system/scheduler-app.html?install=1', 'https://hitoputube-creator.github.io/haitop-realty-system/assets/app-icons/scheduler-192.png?v=2'],
    ['customers', '고객관리', 'https://hitoputube-creator.github.io/haitop-realty-system/customers.html?office=hitop&install=1', 'https://hitoputube-creator.github.io/haitop-realty-system/assets/app-icons/customers-192.png?v=2'],
    ['contracts', '계약관리', 'https://hitoputube-creator.github.io/haitop-realty-system/contracts.html?office=hitop&install=1', 'https://hitoputube-creator.github.io/haitop-realty-system/assets/app-icons/contracts-192.png?v=2'],
    ['lh', 'LH분양기록', 'https://hitoputube-creator.github.io/haitop-realty-system/lh-land-sales.html?office=hitop&install=1', 'https://hitoputube-creator.github.io/haitop-realty-system/assets/app-icons/lh-192.png?v=2'],
    ['ads', '광고관리', 'https://hitoputube-creator.github.io/haitop-realty-system/ad-manager.html?office=hitop&install=1', 'https://hitoputube-creator.github.io/haitop-realty-system/assets/app-icons/ads-192.png?v=2']
  ];

  /* 케이탑으로 열린 화면에는 하이탑 아이콘을 설치하지 않는다 */
  if (d.skipKtop === '1') {
    var office = (params.get('office') || '').toLowerCase();
    var cfg = window.OfficeConfig && window.OfficeConfig.id;
    if (office === 'ktop' || cfg === 'ktop') return;
  }

  var ua = navigator.userAgent || '';
  var isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var isAndroid = /Android/i.test(ua);
  var inApp = /KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|Line\//i.test(ua);
  var standalone = function () {
    return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  };
  /* 앱으로 실행 중인 창: 지금 화면이 바로 그 앱이면 숨기고, 업무센터 앱 안에서 다른 페이지를 연 경우에는 버튼을 보여준다 */
  var IN_APP_WINDOW = standalone();
  var SELF_APP = false;
  if (IN_APP_WINDOW) {
    var LK = 'hitopLaunchApp';
    var launched = null;
    try { launched = sessionStorage.getItem(LK); } catch (_) {}
    if (!launched && history.length <= 1 && !document.referrer) {
      launched = APP; try { sessionStorage.setItem(LK, APP); } catch (_) {}
    }
    if (launched === APP) { if (d.catalog !== '1') return; SELF_APP = true; }
  }
  var isDesktop = !isIOS && !isAndroid;

  /* head 설정: manifest · 아이콘 · 테마색 */
  function headLink(rel, href, extra) {
    var el = document.querySelector('link[rel="' + rel + '"]');
    if (!el) { el = document.createElement('link'); el.rel = rel; document.head.appendChild(el); }
    el.href = href;
    if (extra) for (var k in extra) el.setAttribute(k, extra[k]);
  }
  function headMeta(name, content, keep) {
    var el = document.querySelector('meta[name="' + name + '"]');
    if (el && keep) return;
    if (!el) { el = document.createElement('meta'); el.name = name; document.head.appendChild(el); }
    el.content = content;
  }
  if (d.manifest) headLink('manifest', abs(d.manifest));
  if (d.appleIcon) headLink('apple-touch-icon', abs(d.appleIcon));
  headMeta('apple-mobile-web-app-capable', 'yes', true);
  headMeta('mobile-web-app-capable', 'yes', true);
  headMeta('apple-mobile-web-app-title', NAME, false);
  headMeta('theme-color', COLOR, true);

  if (d.sw && location.protocol === 'https:' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register(abs(d.sw), d.swScope ? { scope: abs(d.swScope) } : undefined).catch(function () {});
  }

  /* ---------- 스타일 ---------- */
  var css = '' +
    '.hti-pill{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 14px 0 10px;border-radius:999px;cursor:pointer;' +
      'font:700 13px/1 Pretendard,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;color:#fff;letter-spacing:-.2px;white-space:nowrap;' +
      'background:linear-gradient(145deg,rgba(255,255,255,.28),rgba(255,255,255,0) 55%),var(--hti-c);' +
      'box-shadow:inset 0 1px 0 rgba(255,255,255,.55),inset 0 -1px 0 rgba(0,0,0,.12),0 6px 16px -6px var(--hti-c);transition:transform .15s,filter .15s;flex:0 0 auto}' +
    '.hti-pill:hover{filter:brightness(1.07)}.hti-pill:active{transform:scale(.96)}' +
    '.hti-pill svg{width:16px;height:16px;flex:0 0 auto}' +
    '.hti-pill:focus-visible,.hti-btn:focus-visible,.hti-x:focus-visible{outline:3px solid rgba(250,199,117,.9);outline-offset:2px}' +
    '.hti-float{position:fixed;right:16px;bottom:calc(16px + env(safe-area-inset-bottom));z-index:2147482000}' +
    '.hti-banner{position:fixed;left:50%;bottom:calc(14px + env(safe-area-inset-bottom));z-index:2147483000;width:min(440px,calc(100vw - 24px));' +
      'transform:translate(-50%,140%);transition:transform .45s cubic-bezier(.2,.9,.25,1.15);' +
      'display:flex;align-items:center;gap:12px;padding:12px 12px 12px 12px;border-radius:22px;box-sizing:border-box;' +
      'font-family:Pretendard,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;color:#0f172a;' +
      'background:rgba(255,255,255,.78);-webkit-backdrop-filter:blur(22px) saturate(1.6);backdrop-filter:blur(22px) saturate(1.6);' +
      'border:1px solid rgba(255,255,255,.9);box-shadow:0 18px 44px -12px rgba(15,23,42,.35),inset 0 1px 0 #fff}' +
    '.hti-banner.on{transform:translate(-50%,0)}' +
    '.hti-banner img{width:48px;height:48px;border-radius:13px;flex:0 0 auto;box-shadow:0 4px 12px -4px rgba(0,0,0,.35)}' +
    '.hti-t{flex:1;min-width:0}.hti-t b{display:block;font-size:15px;font-weight:800;letter-spacing:-.3px}' +
    '.hti-t span{display:block;font-size:12.5px;color:#64748b;margin-top:2px}' +
    '.hti-x{all:unset;box-sizing:border-box;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;color:#94a3b8;cursor:pointer;flex:0 0 auto}' +
    '.hti-x:hover{background:rgba(148,163,184,.18)}' +
    '.hti-sheet-bg{position:fixed;inset:0;z-index:2147483100;background:rgba(2,6,23,.45);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px);' +
      'display:flex;align-items:flex-end;justify-content:center;opacity:0;transition:opacity .25s}' +
    '.hti-sheet-bg.on{opacity:1}' +
    '.hti-sheet{width:min(480px,100vw);max-height:88vh;overflow:auto;box-sizing:border-box;padding:10px 20px calc(22px + env(safe-area-inset-bottom));' +
      'border-radius:26px 26px 0 0;background:rgba(255,255,255,.92);-webkit-backdrop-filter:blur(26px) saturate(1.6);backdrop-filter:blur(26px) saturate(1.6);' +
      'color:#0f172a;font-family:Pretendard,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;transform:translateY(30px);transition:transform .3s}' +
    '.hti-sheet-bg.on .hti-sheet{transform:none}.hti-sheet:focus{outline:none}' +
    '.hti-grab{width:40px;height:5px;border-radius:3px;background:#cbd5e1;margin:0 auto 14px}' +
    '.hti-head{display:flex;align-items:center;gap:12px;margin-bottom:14px}.hti-head img{width:56px;height:56px;border-radius:15px}' +
    '.hti-head b{font-size:18px;font-weight:800;letter-spacing:-.4px;display:block}.hti-head span{font-size:13px;color:#64748b}' +
    '.hti-steps{list-style:none;margin:0 0 14px;padding:0;display:grid;gap:8px}' +
    '.hti-steps li{display:flex;align-items:center;gap:12px;padding:12px 14px;border-radius:16px;background:rgba(241,245,249,.9);font-size:14.5px;line-height:1.45}' +
    '.hti-steps i{font-style:normal;width:26px;height:26px;border-radius:50%;display:grid;place-items:center;flex:0 0 auto;color:#fff;font-weight:800;font-size:13px;background:var(--hti-c)}' +
    '.hti-steps svg{width:20px;height:20px;vertical-align:-4px;color:#2563eb}' +
    '.hti-btn{all:unset;box-sizing:border-box;width:100%;height:48px;border-radius:15px;display:flex;align-items:center;justify-content:center;gap:8px;cursor:pointer;' +
      'font-weight:800;font-size:15px;color:#fff;background:linear-gradient(145deg,rgba(255,255,255,.25),rgba(255,255,255,0) 60%),var(--hti-c);box-shadow:inset 0 1px 0 rgba(255,255,255,.5)}' +
    '.hti-btn.ghost{background:rgba(241,245,249,.95);color:#334155;box-shadow:none;margin-top:8px}' +
    '.hti-sec{font-size:13px;font-weight:800;color:#475569;margin:18px 2px 10px}' +
    '.hti-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px 6px}' +
    '.hti-grid a{display:flex;flex-direction:column;align-items:center;gap:6px;text-decoration:none;color:#0f172a;font-size:12px;font-weight:600;text-align:center;letter-spacing:-.3px}' +
    '.hti-grid img{width:58px;height:58px;border-radius:16px;box-shadow:0 6px 14px -6px rgba(0,0,0,.4)}' +
    '.hti-grid a[aria-current] img{outline:3px solid #F2B544;outline-offset:2px}' +
    '.hti-note{font-size:12.5px;color:#64748b;margin:10px 2px 0;line-height:1.5}' +
    '@media (prefers-color-scheme:dark){.hti-banner,.hti-sheet{background:rgba(15,23,42,.82);color:#f1f5f9;border-color:rgba(255,255,255,.12);box-shadow:0 18px 44px -12px rgba(0,0,0,.6),inset 0 1px 0 rgba(255,255,255,.08)}' +
      '.hti-t span,.hti-head span,.hti-note{color:#94a3b8}.hti-steps li,.hti-btn.ghost{background:rgba(51,65,85,.6);color:#e2e8f0}.hti-grid a{color:#e2e8f0}.hti-sec{color:#cbd5e1}}' +
    '@media (prefers-reduced-motion:reduce){.hti-banner,.hti-sheet,.hti-sheet-bg{transition:none}}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  var ICO_DL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>';
  var ICO_SHARE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m8 7 4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
  var ICO_PLUS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';
  var ICO_X = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  var deferred = null, pill = null, banner = null, shown = false;
  var KEY = 'hitopInstallDismiss:' + APP;
  function dismissedRecently() {
    try { var t = +localStorage.getItem(KEY); return t && Date.now() - t < 14 * 864e5; } catch (_) { return false; }
  }
  function setDismissed() { try { localStorage.setItem(KEY, String(Date.now())); } catch (_) {} }

  function makePill() {
    if (pill) return;
    pill = document.createElement('button');
    pill.type = 'button'; pill.className = 'hti-pill';
    pill.style.setProperty('--hti-c', COLOR);
    pill.innerHTML = ICO_DL + (SELF_APP ? '앱 모음' : '앱 설치');
    pill.setAttribute('aria-label', NAME + ' 앱 설치');
    pill.addEventListener('click', install);
    var slot = document.querySelector('[data-hitop-install-slot]') || document.querySelector('header nav:not(#mainNav)') || document.querySelector('header');
    if (slot) { slot.appendChild(pill); }
    var r = slot ? pill.getBoundingClientRect() : null;
    if (!slot || !r || r.width < 10 || r.height < 10 || r.right > innerWidth + 2 || r.bottom < 0) {
      pill.classList.add('hti-float'); document.body.appendChild(pill);
    }
  }

  function makeBanner() {
    if (SELF_APP || banner || (dismissedRecently() && params.get('install') !== '1')) return;
    banner = document.createElement('div');
    banner.className = 'hti-banner'; banner.setAttribute('role', 'dialog'); banner.setAttribute('aria-label', NAME + ' 앱 설치 안내');
    banner.innerHTML = (ICON ? '<img src="' + esc(ICON) + '" alt="">' : '') +
      '<div class="hti-t"><b>' + esc(NAME) + ' 앱</b><span>홈 화면에서 바로 열기</span></div>' +
      '<button type="button" class="hti-pill" style="--hti-c:' + esc(COLOR) + '">' + ICO_DL + '앱 설치</button>' +
      '<button type="button" class="hti-x" aria-label="닫기">' + ICO_X + '</button>';
    banner.querySelector('.hti-pill').addEventListener('click', install);
    banner.querySelector('.hti-x').addEventListener('click', function () { setDismissed(); hideBanner(); });
    document.body.appendChild(banner);
    requestAnimationFrame(function () { requestAnimationFrame(function () { banner && banner.classList.add('on'); }); });
  }
  function hideBanner() {
    if (!banner) return;
    var b = banner; banner = null; b.classList.remove('on');
    setTimeout(function () { b.remove(); }, 500);
  }
  function hideAll() { if (pill) { pill.remove(); pill = null; } hideBanner(); }

  function ready() {
    if (shown) return; shown = true;
    makePill();
    var delay = params.get('install') === '1' ? 300 : 1600;
    /* 2026-12-12 소장님 요청: 열 때마다 뜨던 설치 안내 팝업(배너)은 없애고, 상단 바의 '앱 설치' 버튼만 둔다.
       주소에 ?install=1 을 붙여 연 경우에만 설치 방법 안내를 띄운다. */
    if (params.get('install') === '1' && !deferred) setTimeout(openSheet, delay);
  }

  function install() {
    if (deferred) {
      var p = deferred; deferred = null;
      hideBanner();
      p.prompt();
      p.userChoice.then(function (r) { if (r && r.outcome === 'accepted') hideAll(); }).catch(function () {});
      return;
    }
    openSheet();
  }

  function chromeIntent() {
    var u = new URL(location.href); u.searchParams.set('install', '1');
    return 'intent://' + u.host + u.pathname + u.search + '#Intent;scheme=https;package=com.android.chrome;end';
  }
  function stepsHTML() {
    if (IN_APP_WINDOW && isAndroid) return '<li><i>1</i><span>지금은 <b>업무센터 앱 안</b>에서 열린 화면이라 여기서는 바로 설치가 안 돼요.</span></li>' +
      '<li><i>2</i><span>아래 <b>크롬에서 열기</b>를 누르면 크롬으로 이 화면이 열려요.</span></li>' +
      '<li><i>3</i><span>크롬에서 <b>앱 설치</b> 버튼을 누르면 홈 화면에 따로 생겨요.</span></li>';
    if (IN_APP_WINDOW && isIOS) return '<li><i>1</i><span>지금은 <b>앱 안</b>에서 열린 화면이라 여기서는 설치가 안 돼요.</span></li>' +
      '<li><i>2</i><span>아래 <b>주소 복사</b>를 누른 뒤 <b>Safari</b>를 열어 주소창에 붙여 넣으세요.</span></li>' +
      '<li><i>3</i><span>Safari 아래 ' + ICO_SHARE + ' <b>공유</b> → ' + ICO_PLUS + ' <b>홈 화면에 추가</b>를 누르면 끝!</span></li>';
    if (isDesktop) return '<li><i>1</i><span>크롬 주소창 오른쪽 끝의 <b>설치 아이콘(모니터 모양)</b>을 누르세요.</span></li>' +
      '<li><i>2</i><span>아이콘이 없으면 오른쪽 위 <b>⋮</b> → <b>전송, 저장 및 공유</b> → <b>페이지를 앱으로 설치</b>를 누르세요. (엣지는 <b>⋯</b> → <b>앱</b> → <b>이 사이트를 앱으로 설치</b>)</span></li>' +
      '<li><i>3</i><span><b>설치</b>를 누르면 바탕화면·작업표시줄에서 바로 열려요.</span></li>';
    if (isIOS && inApp) return '<li><i>1</i><span>오른쪽 아래(또는 위) <b>···</b> 메뉴에서 <b>Safari로 열기</b>를 누르세요.</span></li>' +
      '<li><i>2</i><span>Safari 아래쪽 ' + ICO_SHARE + ' <b>공유</b> 버튼을 누르세요.</span></li>' +
      '<li><i>3</i><span>' + ICO_PLUS + ' <b>홈 화면에 추가</b> → <b>추가</b>를 누르면 끝!</span></li>';
    if (isIOS) return '<li><i>1</i><span>화면 아래(아이패드는 위) ' + ICO_SHARE + ' <b>공유</b> 버튼을 누르세요.</span></li>' +
      '<li><i>2</i><span>목록을 올려서 ' + ICO_PLUS + ' <b>홈 화면에 추가</b>를 누르세요.</span></li>' +
      '<li><i>3</i><span>오른쪽 위 <b>추가</b>를 누르면 홈 화면에 아이콘이 생겨요.</span></li>';
    if (isAndroid && inApp) return '<li><i>1</i><span>오른쪽 위 <b>⋮</b> 메뉴에서 <b>다른 브라우저로 열기</b>(크롬)를 누르세요.</span></li>' +
      '<li><i>2</i><span>크롬에서 다시 <b>앱 설치</b> 버튼을 누르면 바로 설치돼요.</span></li>';
    return '<li><i>1</i><span>크롬 오른쪽 위 <b>⋮</b> 메뉴를 누르세요. (삼성인터넷은 아래 <b>≡</b> 메뉴)</span></li>' +
      '<li><i>2</i><span><b>앱 설치</b> 또는 <b>홈 화면에 추가</b>를 누르세요.</span></li>' +
      '<li><i>3</i><span><b>설치</b>를 누르면 홈 화면에 아이콘이 생겨요.</span></li>';
  }

  function openSheet() {
    hideBanner();
    if (document.querySelector('.hti-sheet-bg')) return;
    var bg = document.createElement('div');
    bg.className = 'hti-sheet-bg';
    var grid = '';
    if (d.catalog === '1') {
      grid = '<div class="hti-sec">다른 하이탑 앱도 설치하기</div><div class="hti-grid">' + CATALOG.map(function (c) {
        var href = c[2]; if (IN_APP_WINDOW && isAndroid) { var u = new URL(href); href = 'intent://' + u.host + u.pathname + u.search + '#Intent;scheme=https;package=com.android.chrome;end'; }
        return '<a href="' + esc(href) + '"' + (c[0] === APP ? ' aria-current="page"' : '') + '><img src="' + esc(c[3]) + '" alt="" loading="lazy">' + esc(c[1]) + '</a>';
      }).join('') + '</div><p class="hti-note">아이콘을 누르면 그 화면이 열리고, <b>크롬</b>에서 열리면 다시 <b>앱 설치</b>를 눌러 주세요. 각각 따로 설치돼요.</p>';
    }
    bg.innerHTML = '<div class="hti-sheet" role="dialog" aria-modal="true" aria-label="' + esc(NAME) + ' 앱 설치 방법" style="--hti-c:' + esc(COLOR) + '">' +
      '<div class="hti-grab"></div>' +
      '<div class="hti-head">' + (ICON ? '<img src="' + esc(ICON) + '" alt="">' : '') + '<div><b>' + esc(SELF_APP ? '하이탑 앱 모음' : NAME + ' 앱 설치') + '</b><span>홈 화면에서 아이콘 한 번으로 바로 열려요</span></div></div>' +
      (SELF_APP ? '' : deferred ? '<button type="button" class="hti-btn" data-go>' + ICO_DL + '지금 설치하기</button>' : '<ol class="hti-steps">' + stepsHTML() + '</ol>' +
        (IN_APP_WINDOW && isAndroid ? '<a class="hti-btn" style="text-decoration:none" href="' + esc(chromeIntent()) + '">크롬에서 열기</a>' : '') +
        (IN_APP_WINDOW && isIOS ? '<button type="button" class="hti-btn" data-copy>주소 복사</button>' : '')) +
      grid +
      '<button type="button" class="hti-btn ghost" data-close>닫기</button></div>';
    function close() { bg.classList.remove('on'); setTimeout(function () { bg.remove(); }, 260); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    bg.addEventListener('click', function (e) { if (e.target === bg || e.target.closest('[data-close]')) close(); });
    var go = bg.querySelector('[data-go]');
    if (go) go.addEventListener('click', function () { close(); install(); });
    var cp = bg.querySelector('[data-copy]');
    if (cp) cp.addEventListener('click', function () {
      var u = new URL(location.href); u.searchParams.set('install', '1');
      var done = function () { cp.textContent = '복사됐어요! Safari에 붙여 넣으세요'; };
      if (navigator.clipboard) navigator.clipboard.writeText(u.href).then(done, done); else done();
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(bg);
    var sh = bg.querySelector('.hti-sheet'); sh.tabIndex = -1;
    requestAnimationFrame(function () { bg.classList.add('on'); sh.focus({ preventScroll: true }); });
  }

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault(); deferred = e; ready();
  });
  window.addEventListener('appinstalled', function () { deferred = null; hideAll(); });

  function boot() {
    /* 설치 버튼 이벤트가 없는 환경(아이폰, 인앱 브라우저, 안드로이드 기타 브라우저)은 안내형으로 표시 */
    if (isIOS || IN_APP_WINDOW) { ready(); return; }
    setTimeout(function () { if (!deferred) ready(); }, 1800);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true }); else boot();
})();
