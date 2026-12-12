/* 하이탑 자료실 공통 탭 줄
 * 내 자료 · AI가 올린 자료 · 오픈소스 5선 · 클로드 공부 를 한 자료실로 묶어 보여줍니다.
 * 각 페이지의 header.topbar 안 맨 아래에 탭 줄을 붙이고, 머리 높이를 --hl-top 변수로 알려줍니다.
 * 저장된 자료는 원래 자리 그대로이고, 화면만 서로 이어줍니다.
 */
(function(){
  if (window.__hitopLibraryTabs) return;
  window.__hitopLibraryTabs = true;

  var TABS = [
    { key: 'mine',   label: '내 자료',        icon: '🗂️', href: './action-hub-list.html', match: ['action-hub-list.html'] },
    { key: 'ai',     label: 'AI가 올린 자료', icon: '🤖', href: './ai-inbox.html',        match: ['ai-inbox.html'] },
    { key: 'os',     label: '오픈소스 5선',   icon: '🧩', href: './opensource-hub.html',  match: ['opensource-hub.html'] },
    { key: 'study',  label: '클로드 공부',    icon: '📘', href: './claude-study.html',    match: ['claude-study.html'] }
  ];
  var ADD = { label: '+ 자료 넣기', href: './action-hub.html', match: ['action-hub.html'] };

  var path = (location.pathname.split('/').pop() || '').toLowerCase();
  function isOn(m){ return m.indexOf(path) >= 0; }

  var css = ''
    + '.hl-bar{display:flex;align-items:center;gap:6px;padding:8px 16px 10px;border-top:1px solid #E7ECEA;background:#fff;overflow-x:auto;-webkit-overflow-scrolling:touch;scrollbar-width:none;max-width:1400px;margin:0 auto;box-sizing:border-box;width:100%}'
    + '.hl-bar::-webkit-scrollbar{display:none}'
    + '.hl-name{flex:0 0 auto;font-weight:800;font-size:14px;color:#0E6B5C;margin-right:4px;white-space:nowrap;text-decoration:none}'
    + '.hl-tab{flex:0 0 auto;display:inline-flex;align-items:center;gap:5px;padding:7px 12px;border-radius:999px;font-size:13.5px;font-weight:700;color:#334155;background:#F3F5F4;text-decoration:none;white-space:nowrap;border:1px solid transparent;font-family:inherit;line-height:1.2}'
    + '.hl-tab:hover{background:#E9EEEC}'
    + '.hl-tab.on{background:#E3F1EE;color:#0E6B5C;border-color:#B9DCD4}'
    + '.hl-sp{flex:1 1 auto;min-width:8px}'
    + '.hl-add{flex:0 0 auto;padding:7px 12px;border-radius:999px;font-size:13px;font-weight:800;color:#fff;background:#0E6B5C;text-decoration:none;white-space:nowrap}'
    + '.hl-add.on{background:#0B5549}'
    + '.hl-bar.in-pad{border-radius:12px;margin-top:10px;border-top:0;max-width:none}'
    + '@media (max-width:560px){.hl-bar{padding:6px 10px 8px;gap:5px}.hl-name{display:none}.hl-tab{padding:6px 10px;font-size:13px}.hl-ico{display:none}}';

  function build(){
    var head = document.querySelector('header.topbar');
    if (!head || head.querySelector('.hl-bar')) return;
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
    try { if (parseFloat(getComputedStyle(head).paddingLeft) > 4) bar.classList.add('in-pad'); } catch (e) {}
    head.appendChild(bar);

    var onTab = bar.querySelector('.hl-tab.on');
    if (onTab && onTab.scrollIntoView) { try { onTab.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) {} }

    function setTop(){
      var h = Math.round(head.getBoundingClientRect().height) || 65;
      document.documentElement.style.setProperty('--hl-top', h + 'px');
    }
    setTop();
    window.addEventListener('resize', setTop);
    if (window.ResizeObserver) { try { new ResizeObserver(setTop).observe(head); } catch (e) {} }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();
