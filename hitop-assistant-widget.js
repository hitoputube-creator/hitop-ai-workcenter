/* 하이탑 공통 아래 메뉴 줄(hitop-nav.js)을 불러오는 파일
 * - 업무센터(hitop-ai-workcenter), 매물관리(haitop-realty-system), 업무일지가 이 한 파일을 함께 불러온다. 지우면 아래 메뉴가 사라진다.
 * - 오른쪽 아래에 떠 있던 「Claude 듀엣 열기」 버튼은 소장님 요청으로 없앴다(2026-12-24). 다시 넣지 않는다.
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
    n.src = base + "hitop-nav.js?v=20261225-back1";
    n.defer = true;
    (document.head || document.documentElement).appendChild(n);
  })();
})();
