/* 하이탑 자료실 공통 탭 줄
 * 내 자료 · AI가 올린 자료 · 오픈소스 5선 · 클로드 공부 · 의견정리 · 상가 조사 를 한 자료실로 묶어 보여줍니다.
 * 예전 화면(header.topbar)은 머리 안 맨 아래에, 새 공통 상단 바(header.hh-bar, 2026-12-12~) 화면은
 * 상단 바 바로 아래에 탭 줄을 붙입니다. 상단 바에 붙어 있는 높이를 --hl-top 변수로 알려줍니다.
 * (2026-12-13) 상단 바가 hh-bar로 바뀐 뒤 탭 줄이 안 보이던 것을 고치고 '의견정리' 탭을 더했습니다.
 * 저장된 자료는 원래 자리 그대로이고, 화면만 서로 이어줍니다.
 */
(function(){
  if (window.__hitopLibraryTabs) return;
  window.__hitopLibraryTabs = true;

  var TABS = [
    { key: 'mine',   label: '내 자료',        icon: '🗂️', href: './action-hub-list.html', match: ['action-hub-list.html'] },
    { key: 'ai',     label: 'AI가 올린 자료', icon: '🤖', href: './ai-inbox.html',        match: ['ai-inbox.html'] },
    { key: 'os',     label: '오픈소스 5선',   icon: '🧩', href: './opensource-hub.html',  match: ['opensource-hub.html'] },
    { key: 'study',  label: '클로드 공부',    icon: '📘', href: './claude-study.html',    match: ['claude-study.html'] },
    { key: 'talk',   label: '의견정리',       icon: '🗣️', href: './opinion-board.html',   match: ['opinion-board.html'] },
    { key: 'shop',   label: '상가 조사',      icon: '🏬', href: './shop-research.html',   match: ['shop-research.html'] },
    { key: 'factory', label: '공장·창고 조사', icon: '🏭', href: './factory-research.html', match: ['factory-research.html'] }
  ];
  var ADD = { label: '+ 자료 넣기', href: './action-hub.html', match: ['action-hub.html'] };

  var path = (location.pathname.split('/').pop() || '').toLowerCase();
  function isOn(m){ return m.indexOf(path) >= 0; }

  var css = ''
    + '.hl-bar{display:flex;align-items:center;gap:6px;padding:8px 16px 10px;border-top:1px solid #E5E7EB;background:#fff;overflow-x:auto;-webkit-overflow-scrolling:touch;scrollbar-width:none;max-width:1400px;margin:0 auto;box-sizing:border-box;width:100%}'
    + '.hl-bar::-webkit-scrollbar{display:none}'
    + '.hl-name{flex:0 0 auto;font-weight:800;font-size:14px;color:#1E3A5F;margin-right:4px;white-space:nowrap;text-decoration:none}'
    + '.hl-tab{flex:0 0 auto;display:inline-flex;align-items:center;gap:5px;padding:7px 12px;border-radius:999px;font-size:13.5px;font-weight:700;color:#334155;background:#F4F6F9;text-decoration:none;white-space:nowrap;border:1px solid transparent;font-family:inherit;line-height:1.2}'
    + '.hl-tab:hover{background:#E9EEF5}'
    + '.hl-tab.on{background:#EEF2F7;color:#1E3A5F;border-color:#CBD5E1}'
    + '.hl-sp{flex:1 1 auto;min-width:8px}'
    + '.hl-add{flex:0 0 auto;padding:7px 12px;border-radius:999px;font-size:13px;font-weight:800;color:#fff;background:#1E3A5F;text-decoration:none;white-space:nowrap}'
    + '.hl-add.on{background:#152A45}'
    + '.hl-bar.in-pad{border-radius:12px;margin-top:10px;border-top:0;max-width:none}'
    + '.hl-bar.under-hh{max-width:none;border-top:0;border-bottom:1px solid #E5E7EB;padding:8px clamp(12px,2vw,24px) 9px;grid-area:tabs;position:relative;z-index:5}'
    + '.hl-bar.under-hh .hl-name{color:#1E3A5F}'
    + '@media (max-width:560px){.hl-bar{padding:6px 10px 8px;gap:5px}.hl-name{display:none}.hl-tab{padding:6px 10px;font-size:13px}.hl-ico{display:none}}';

  function build(){
    var head = document.querySelector('header.topbar');
    var hh = head ? null : document.querySelector('header.hh-bar');
    if (!head && !hh) return;
    if (document.querySelector('.hl-bar')) return;
    var st = document.createElement('style');
    st.textContent = css;
    document.head.appendChild(st);

    var bar = document.createElement('nav');
    bar.className = 'hl-bar';
    bar.setAttribute('aria-label', '자료실 메뉴');
    var html = '<a class="hl-name" href="./action-hub-list.html" title="자료실 첫 화면">📚 자료실</a>';
    TABS.forEach(function(t){
      var on = isOn(t.match);
      html += '<a class="hl-tab' + (on ? ' on' : '') + '" href="' + t.href + '"' + (on ? ' aria-current="page"' : '') + '>'
           + '<span class="hl-ico" aria-hidden="true">' + t.icon + '</span>' + t.label + '</a>';
    });
    html += '<span class="hl-sp"></span>';
    html += '<a class="hl-add' + (isOn(ADD.match) ? ' on' : '') + '" href="' + ADD.href + '">' + ADD.label + '</a>';
    bar.innerHTML = html;
    if (hh) {
      // 새 공통 상단 바는 높이가 정해져 있어서 안에 넣지 않고 바로 아래에 붙입니다 (스크롤하면 함께 올라감).
      bar.classList.add('under-hh');
      hh.parentNode.insertBefore(bar, hh.nextSibling);
      document.documentElement.classList.add('hl-has-tabs');
    } else {
      try { if (parseFloat(getComputedStyle(head).paddingLeft) > 4) bar.classList.add('in-pad'); } catch (e) {}
      head.appendChild(bar);
    }

    var onTab = bar.querySelector('.hl-tab.on');
    if (onTab && onTab.scrollIntoView) { try { onTab.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) {} }

    var stickyHead = head || hh;
    function setTop(){
      var h = Math.round(stickyHead.getBoundingClientRect().height) || (hh ? 56 : 65);
      document.documentElement.style.setProperty('--hl-top', h + 'px');
    }
    setTop();
    window.addEventListener('resize', setTop);
    if (window.ResizeObserver) { try { new ResizeObserver(setTop).observe(stickyHead); } catch (e) {} }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();
