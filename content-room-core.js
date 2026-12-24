/* 하이탑 콘텐츠실 — 정리 규칙 (2026-12-22)
 * 화면(content-room.html)이 쓰는 계산만 모아 둔 파일입니다. 저장된 자료는 바꾸지 않습니다.
 *  1) 4칸으로 다시 나누기   2) 끝난 소식 판정   3) 같은 소식 묶기   4) 오늘의 추천 고르기
 * 소재를 모으는 일은 topic-board-rules.js(HitopTopicRules)가 그대로 맡습니다.
 */
(function (root) {
  'use strict';

  var GROUPS = [
    { id: 'paju', label: '파주 소식' },
    { id: 'law', label: '법령·세금' },
    { id: 'shop', label: '상가' },
    { id: 'land', label: '공장·토지' }
  ];

  /* ---------- 1) 칸 나누기 ---------- */
  var RE_PAJU = /(파주|운정|금촌|문산|교하|야당역|야당동|탄현면|조리읍|광탄|적성면|파평|월롱|장단|법원읍|법원1|다율동|연다산|선유리|축현리|경의중앙선|평화경제특구|GTX-?A)/;
  var RE_LAWISH = /(토허|토지\s?거래\s?허가|공시\s?(지가|가격)|종부세|양도세|취득세|재산세|보유세|세법|세금|세수|과세|시행령|개정|법안|임대차|대출|전월세|전세|규제|중개업|공인중개사|양성화)/;
  var RE_SHOPISH = /(상가|상업\s?용지|상업용|점포|공실|렌트\s?프리|임대료|신규\s?오픈|재분양|근린\s?생활|노상\s?주차장)/;
  var RE_LANDISH = /(공장|창고|물류|산업\s?단지|산단|지식산업센터|지산|토지|용지|공업\s?지역|관리지역)/;
  // 제미나이가 올린 자료는 모두 '공장·창고'로 들어오므로, 제목을 보고 도로·교통·예산 이야기는 다시 나눕니다 (2026-12-24)
  var RE_LANDMAIN = /(공장|창고|물류|지식산업센터|지산|제조)/;
  var RE_LANDANY = /(산업\s?단지|산단|테크노밸리|토지|용지|택지|유보지|농지|임야|농림지역|공업\s?지역|관리지역|경제자유구역|특구|레미콘)/;
  var RE_BUDGET = /(예산|국비|교부세|추경)/;
  var RE_CIVIC = /(예산|국비|교부세|지방도|국지도|국도|시도\d|고속도로|도로|호선|철도|GTX|교통|버스|보행)/;
  // 소재가 아니라 '만드는 도구' 자료 (AI 수집함에서 부동산 칸으로 잘못 들어온 것)
  var RE_TOOL = /(\[묶음\]|프롬프트|영상|애니메이션|렌더링|평면도|도면|3D|CAD|인테리어|마감재|LED|간판|클로드|Claude|MCP|오픈소스|@[a-z0-9_.]{3,})/i;

  function isToolTopic(t) {
    if (t.origin !== 'inbox') return false;
    if (/(github\.com|instagram\.com|threads\.(com|net)|github\.io)/i.test(t.sourceUrl || '')) return RE_TOOL.test(t.title);
    return /^\s*\[묶음\]/.test(t.title);
  }

  function groupOf(t, cat, manual) {
    var title = t.title || '';
    if (cat === '법령 정보') return 'law';
    if (cat === '상가 자료') return !manual && /양성화/.test(title) ? 'law' : 'shop';
    if (cat === '공장·창고') {
      title = title.replace(/^\s*(\[[^\]]{1,8}\]\s*)+/, '') || title; // '[물류]' 같은 말머리는 빼고 봅니다
      if (!manual && RE_BUDGET.test(title) && RE_PAJU.test(title) && !/(공장|창고|지식산업센터)/.test(title)) return 'paju';
      if (manual || RE_LANDMAIN.test(title) || (RE_LANDANY.test(title) && !RE_CIVIC.test(title))) return 'land';
      return RE_PAJU.test(title) ? 'paju' : RE_SHOPISH.test(title) ? 'shop' : RE_LAWISH.test(title) ? 'law' : 'land';
    }
    if (cat === '파주시 뉴스') {
      // 제목에 파주가 없는데 세금·규제 이야기면 법령 칸으로
      if (!manual && !RE_PAJU.test(title) && RE_LAWISH.test(title)) return 'law';
      return 'paju';
    }
    if (cat === '공고') {
      if (manual || RE_PAJU.test(title)) return RE_SHOPISH.test(title) ? 'shop' : 'paju';
    }
    if (RE_PAJU.test(title)) return 'paju';
    if (RE_SHOPISH.test(title)) return 'shop';
    if (RE_LANDISH.test(title)) return 'land';
    return 'law';
  }

  /* ---------- 2) 끝난 소식 ---------- */
  function toUtc(d) { var p = String(d).split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]); }
  function dayDiff(a, b) { return Math.round((toUtc(a) - toUtc(b)) / 86400000); }
  function iso(y, m, d) {
    if (m < 1 || m > 12 || d < 1 || d > 31) return '';
    var t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCMonth() === m - 1 ? t.toISOString().slice(0, 10) : '';
  }
  // 글에 나온 날짜들. 연도가 없으면 소식 날짜와 가장 가까운 해로 봅니다.
  function datesIn(text, base) {
    var out = [], by = Number(String(base || '').slice(0, 4)) || new Date().getFullYear();
    var push = function (y, m, d) {
      m = Number(m); d = Number(d);
      if (y) { var a = iso(Number(y), m, d); if (a) out.push(a); return; }
      var best = '', gap = 1e9;
      [by - 1, by, by + 1].forEach(function (yy) {
        var c = iso(yy, m, d); if (!c || !base) { if (c && yy === by && !best) best = c; return; }
        var g = Math.abs(dayDiff(c, base)); if (g < gap) { gap = g; best = c; }
      });
      if (best) out.push(best);
    };
    String(text || '')
      .replace(/(20\d{2})\s*[.\-\/년]\s*(\d{1,2})\s*[.\-\/월]\s*(\d{1,2})일?/g, function (_, y, m, d) { push(y, m, d); return ' '; })
      .replace(/(\d{1,2})월\s*(\d{1,2})일/g, function (_, m, d) { push('', m, d); return ' '; })
      .replace(/(^|[^\d.\/])(\d{1,2})\/(\d{1,2})(?![\d\/])/g, function (_, p, m, d) { push('', m, d); return ' '; });
    return out.sort();
  }

  var RE_EVENT = /(입찰|납부|마감|파업|접수|청약|설명회|열람|의견\s?제출|모집|재분양|할인\s?공급|공시송달|입법예고|임박|만료)/;
  // 기한이 있는 소식의 마지막 날짜 (없으면 '')
  function deadlineOf(t) {
    if (!RE_EVENT.test(t.title)) return '';
    var ds = datesIn(t.title + ' ' + (t.summary || ''), t.date);
    return ds.length ? ds[ds.length - 1] : '';
  }
  // 앞으로 다가오는 가장 가까운 날짜 (예: 입찰 12/28, 계약 1/12 중 12/28)
  function nextDateOf(t, today) {
    if (!RE_EVENT.test(t.title)) return '';
    return datesIn(t.title + ' ' + (t.summary || ''), t.date).filter(function (d) { return d > today; })[0] || '';
  }
  function isOver(t, today) {
    var d = deadlineOf(t);
    if (!d || d >= today) return false;
    // 소식 날짜보다 앞선 날짜만 적힌 글은 기한을 모르는 것이라 그대로 둡니다.
    // (열람·공고 날짜가 소식 날짜와 같으면 언제 끝나는지 모르므로 그대로 둡니다)
    if (t.date && (d < t.date || (d === t.date && !/(파업|납부|마감)/.test(t.title)))) return false;
    // 통계·전망 글은 납부일이 지나도 쓸 수 있습니다.
    return !/(만명|조원|추계|통계|전망)/.test(t.title);
  }

  /* ---------- 3) 같은 소식 묶기 ---------- */
  var STOP = {};
  ('파주 파주시 경기 경기도 경기북부 서울 수도권 전국 국토부 국토교통부 정부 하이탑 부동산 관련 추진 개최 예정 발표 확정 공고 고시 결정 변경 계획 사업 신규 연간 최대 규모 일대 일원 기준 올해 내년 지난해 이번 대상 지역 가능 필요 확대 지원 조성 개발 공급 ' +
   '시행 개정 통과 본회의 연내 검토 공개 보고서 증가 감소 상승 하락 최고 최저 대비 활용 상담 안내 손님 위해 통해 대한 따라 이후 이상 이하 까지 부터 에서 으로 전환 도입 첫 및 등 약 총 만 억원 조원 물류 규제 산단 지산 공장 창고 상가 토지 공실 도로 고양시 김포시 고양 김포 양주 2026년 2027년 12월 11월').split(/\s+/).forEach(function (w) { STOP[w] = 1; });
  var JOSA = /(에서는|에서|으로는|으로|에게|까지|부터|이라|라는|이며|하며|하고|했다|한다|된다|에는|에도|이나|은|는|이|가|을|를|의|에|와|과|로|도|만)$/;

  var THEMES = ['토허구역', '3호선연장', '평화경제특구'];

  function normText(s) {
    return String(s || '')
      // 금액 표기 맞추기: '2조 2,497억원' = '2조2,497억 원'
      .replace(/(\d),(?=\d{3})/g, '$1').replace(/(\d+조)\s*(\d+억)/g, '$1$2').replace(/(\d+(?:조|억|만))\s*원/g, '$1')
      .replace(/토지\s?거래\s?허가\s?구역/g, '토허구역').replace(/토허제/g, '토허구역')
      .replace(/지식산업센터/g, '지산').replace(/산업단지/g, '산단').replace(/렌트\s?프리/g, '렌트프리')
      .replace(/종합부동산세/g, '종부세').replace(/양도소득세/g, '양도세').replace(/공시가격|공시지가/g, '공시가')
      .replace(/(지방도)\s*(\d+)호선/g, '$1$2호선').replace(/서해선\s*파주\s*연장/g, '서해선연장').replace(/3호선\s*파주\s*연장/g, '3호선연장').replace(/파주\s*연장/g, '3호선연장');
  }
  function tokens(s) {
    var out = {};
    (normText(s).match(/[가-힣A-Za-z0-9.]+/g) || []).forEach(function (w) {
      w = w.replace(/\.+$/, '');
      if (/^[가-힣]{3,}$/.test(w)) w = w.replace(JOSA, '');
      if (/^[가-힣]{3,}(동|면|읍)$/.test(w)) w = w.slice(0, -1);
      if (w.length < 2 || STOP[w] || /^\d{1,2}$/.test(w)) return;
      out[w.toLowerCase()] = 1;
    });
    return Object.keys(out);
  }

  function cluster(list) {
    var docs = list.map(function (t) {
      var tt = tokens(String(t.title).replace(/^\s*\[[^\]]{1,8}\]\s*/, ''));
      return { t: t, title: tt, all: tokens(t.title + ' ' + String(t.summary || '').slice(0, 260)) };
    });
    var df = {};
    docs.forEach(function (d) { d.all.forEach(function (w) { df[w] = (df[w] || 0) + 1; }); });
    var N = Math.max(docs.length, 20);
    var idf = function (w) { return Math.log(1 + N / (df[w] || 1)); };
    var sum = function (ws) { return ws.reduce(function (s, w) { return s + idf(w); }, 0); };
    docs.forEach(function (d) {
      d.set = {}; d.all.forEach(function (w) { d.set[w] = 1; });
      d.tset = {}; d.title.forEach(function (w) { d.tset[w] = 1; });
      d.tw = sum(d.title) || 1;
    });
    function sim(a, b) {
      if (a.t.sourceUrl && a.t.sourceUrl === b.t.sourceUrl && a.t.infoId !== b.t.infoId) return 1;
      if (a.t.date && b.t.date && Math.abs(dayDiff(a.t.date, b.t.date)) > 21) return 0;
      // 며칠 간격으로 계속 이어지는 한 가지 이야기
      if (THEMES.some(function (w) { return a.tset[w] && b.tset[w]; })) return 1;
      // 서로의 제목 낱말이 상대 글에 얼마나 들어 있나 (드문 낱말일수록 크게)
      var ab = sum(a.title.filter(function (w) { return b.set[w]; })) / a.tw;
      var ba = sum(b.title.filter(function (w) { return a.set[w]; })) / b.tw;
      var both = a.title.filter(function (w) { return b.tset[w]; });
      // 제목에 같은 금액(예: 2조2497억)과 같은 낱말이 함께 있으면 한 소식
      if (both.length > 1 && both.some(function (w) { return /^(\d+조(\d+억)?|\d{3,}억)$/.test(w); })) return 1;
      if (both.length < 2) return Math.min(ab, ba) * 0.8;
      return (ab + ba) / 2;
    }
    var order = docs.slice().sort(function (a, b) { return String(b.t.date).localeCompare(String(a.t.date)) || String(b.t.createdAt).localeCompare(String(a.t.createdAt)); });
    var out = [];
    order.forEach(function (d) {
      var best = null, bs = 0;
      out.forEach(function (c) {
        // 대표(가장 최신) 소식과 비교해서, 비슷한 것끼리 꼬리를 물고 커지지 않게 합니다.
        var s = Math.max(sim(c.docs[0], d), c.docs.length > 1 ? sim(c.docs[1], d) * 0.9 : 0);
        if (s > bs) { bs = s; best = c; }
      });
      if (best && bs > 0.4) best.docs.push(d); else out.push({ docs: [d] });
    });
    return out.map(function (c) {
      var items = c.docs.map(function (d) { return d.t; });
      var latest = items[0].date;
      // 대표: 가장 최신 날짜 중 내용이 가장 자세한 것
      var rep = items.filter(function (t) { return t.date === latest; }).sort(function (a, b) { return String(b.summary || '').length - String(a.summary || '').length; })[0];
      return { key: rep.key, rep: rep, items: [rep].concat(items.filter(function (t) { return t !== rep; })), date: latest };
    });
  }

  /* ---------- 4) 오늘의 추천 ---------- */
  var RE_MONEY = /(세금|양도세|취득세|종부세|재산세|대출|보증|감면|공제|전세|월세|재분양|할인)/;
  var RE_HOT = /(GTX|3호선|고속도로|평화경제특구|특별계획구역|주차장|개통|착공|준공|경제자유구역|유보지)/;
  var RE_DRY = /(실시계획|공시송달|실시설계|용역\s?(입찰|수주)|CM용역|업무협약|조례안|공사완료|통보서|추계|OECD|세입통계|송년회|\[신규오픈\]|감독권한)/;

  function score(c, group, today) {
    var t = c.rep, why = [], s = 0;
    var inTitle = RE_PAJU.test(t.title), inBody = RE_PAJU.test(t.summary || '') && !/파주는[^.]{0,30}(아닙니다|아니|없|않)/.test(t.summary || '');
    if (inTitle) { s += 40; why.push('파주 직접 소식'); } else if (inBody) { s += 18; why.push('파주와 관련'); }
    var age = t.date ? Math.max(0, dayDiff(today, t.date)) : 30;
    s += Math.max(0, 30 - age * 3);
    var dl = nextDateOf(t, today);
    if (dl && dayDiff(dl, today) <= 14) { s += 26; why.unshift(Number(dl.slice(5, 7)) + '/' + Number(dl.slice(8, 10)) + ' 일정이 다가와요'); }
    if (RE_MONEY.test(t.title)) { s += 18; why.push('손님이 자주 묻는 돈 문제'); }
    if (RE_HOT.test(t.title)) { s += 14; why.push('관심 큰 개발·교통'); }
    if (c.items.length > 1) { s += Math.min(12, (c.items.length - 1) * 4); why.push('여러 곳에서 다룬 소식 ' + c.items.length + '건'); }
    if (age <= 2 && why.length < 3) why.push(age === 0 ? '오늘 들어옴' : '최근 소식');
    if (RE_DRY.test(t.title)) s -= 30;
    if (group === 'shop' || group === 'land') s += 4;
    if (t.unverified) s -= 4;
    return { score: s, why: why.slice(0, 2) };
  }

  // 점수 순으로 고르되 되도록 서로 다른 칸에서 하나씩
  function pick(clusters, n) {
    var sorted = clusters.slice().sort(function (a, b) { return b.score - a.score || String(b.date).localeCompare(String(a.date)); });
    var out = [], used = {};
    sorted.forEach(function (c) { if (out.length < n && !used[c.group]) { used[c.group] = 1; out.push(c); } });
    sorted.forEach(function (c) { if (out.length < n && out.indexOf(c) < 0) out.push(c); });
    return out;
  }

  /** topics: HitopTopicRules 소재, opt: { today, catOf(t), manualOf(t), statusOf(t) } */
  function build(topics, opt) {
    var live = [], tools = [], over = [], used = [], hidden = [];
    topics.forEach(function (t) {
      if (t.origin === 'news') return;
      if (isToolTopic(t)) { tools.push(t); return; }
      var st = opt.statusOf(t);
      if (st.status === '숨김') { hidden.push(t); return; }
      if (st.status === '선택됨') { used.push(t); return; }
      if (st.status === '지난 소재' || (!st.manual && isOver(t, opt.today))) { over.push(t); return; }
      live.push(t);
    });
    // 이미 쓴 소식과 같은 이야기는 추천에서 빠지도록 함께 묶어 봅니다.
    var usedKeys = {}; used.forEach(function (t) { usedKeys[t.key] = 1; });
    var all = cluster(live.concat(used)), clusters = [], done = [];
    all.forEach(function (c) {
      var fresh = c.items.filter(function (t) { return !usedKeys[t.key]; });
      if (!fresh.length) { done.push(c); return; }
      var hadUsed = fresh.length !== c.items.length;
      var rep = fresh[0];
      var o = { key: rep.key, rep: rep, items: c.items.slice().sort(function (a, b) { return a === rep ? -1 : b === rep ? 1 : String(b.date).localeCompare(String(a.date)); }), date: rep.date, similarUsed: hadUsed };
      o.group = groupOf(rep, opt.catOf(rep), opt.manualOf(rep));
      var s = score(o, o.group, opt.today); o.score = s.score - (hadUsed ? 60 : 0); o.why = s.why;
      clusters.push(o);
    });
    clusters.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)) || b.score - a.score; });
    return { clusters: clusters, tools: tools, over: over, used: used, hidden: hidden, liveCount: live.length };
  }

  var api = { GROUPS: GROUPS, build: build, cluster: cluster, pick: pick, score: score, groupOf: groupOf, isOver: isOver, deadlineOf: deadlineOf, datesIn: datesIn, isToolTopic: isToolTopic };
  root.HitopRoomCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
