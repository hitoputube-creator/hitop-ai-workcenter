/* 하이탑 소재 게시판 — 소재를 모으고, 칸(카테고리)을 나누고, 상태를 정하는 규칙.
 * 화면(topic-board.html)과 Claude 안내문(reference/topic-board/README.md)이 같은 규칙을 씁니다.
 * 원문은 정보함(콘텐츠 보드 시트)과 AI 수집함(수집함 시트)에 그대로 있고,
 * 여기서는 읽어서 보여 주기만 합니다. 표시(선택됨 등)는 '소재게시판' 탭에 따로 저장됩니다. */
(function () {
  'use strict';

  var MAIN_CATEGORIES = ['파주시 뉴스', '법령 정보', '부동산 소식', '공고', '상가 자료', '공장·창고'];
  // '기타'는 예전에 직접 기타로 옮겨 둔 소재만 담습니다 (부동산이 아닌 AI 수집함 자료는 게시판에 안 들어오고 자료실에만 있음)
  var CATEGORIES = MAIN_CATEGORIES.concat(['기타']);
  var COLORS = {
    '파주시 뉴스': { fg: '#0F766E', bg: '#E6F4F1' },
    '법령 정보': { fg: '#6D28D9', bg: '#F3EEFE' },
    '부동산 소식': { fg: '#C2410C', bg: '#FFF1E8' },
    '공고': { fg: '#BE123C', bg: '#FFEEF1' },
    '상가 자료': { fg: '#1D4ED8', bg: '#EAF1FE' },
    '공장·창고': { fg: '#4D7C0F', bg: '#F0F7E6' },
    '기타': { fg: '#52525B', bg: '#F1F1F3' }
  };
  // 이 날 수가 지나면 자동으로 '지난 소재' (직접 '대기'로 표시하면 다시 살아남)
  var STALE_DAYS = { '파주시 뉴스': 14, '부동산 소식': 21, '법령 정보': 60, '공고': 30, '상가 자료': 30, '공장·창고': 30, '기타': 30 };
  // AI 수집함에서 소재 게시판에 들어오는 분야 (나머지 분야는 자료실에서만 봄)
  var INBOX_TOPIC_CATEGORY = '부동산·법령';

  var AI_COLORS = {
    '피클': { fg: '#B45309', bg: '#FEF3C7', line: '#FCD34D' },
    '하크': { fg: '#1D4ED8', bg: '#DBEAFE', line: '#93C5FD' },
    'Claude': { fg: '#C2410C', bg: '#FFEDD5', line: '#FDBA74' },
    '뮤즈': { fg: '#BE185D', bg: '#FCE7F3', line: '#F9A8D4' },
    '닷츠': { fg: '#047857', bg: '#D1FAE5', line: '#6EE7B7' },
    '제미나이': { fg: '#4338CA', bg: '#E0E7FF', line: '#A5B4FC' },
    '소장님': { fg: '#334155', bg: '#E2E8F0', line: '#CBD5E1' },
    '홈페이지': { fg: '#0E7490', bg: '#CFFAFE', line: '#67E8F9' },
    '자동뉴스': { fg: '#525252', bg: '#F5F5F5', line: '#D4D4D4' }
  };
  var PALETTE = [
    { fg: '#9333EA', bg: '#F3E8FF', line: '#D8B4FE' },
    { fg: '#0369A1', bg: '#E0F2FE', line: '#7DD3FC' },
    { fg: '#15803D', bg: '#DCFCE7', line: '#86EFAC' },
    { fg: '#A16207', bg: '#FEF9C3', line: '#FDE047' }
  ];
  function aiColor(name) {
    if (AI_COLORS[name]) return AI_COLORS[name];
    var h = 0; String(name || '').split('').forEach(function (c) { h = (h * 31 + c.charCodeAt(0)) >>> 0; });
    return PALETTE[h % PALETTE.length];
  }

  /* ---------- 날짜 ---------- */
  function kstDate(d) {
    var t = d instanceof Date ? d : new Date(d);
    if (isNaN(t.getTime())) return '';
    return new Date(t.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  }
  function today() { return kstDate(new Date()); }
  function normDate(v) {
    var s = String(v || '').trim();
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) && /(Z|[+-]\d{2}:?\d{2})$/.test(s)) return kstDate(s);
    var m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
    if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
    return '';
  }
  function daysAgo(d) {
    if (!d) return 0;
    var a = new Date(d + 'T00:00:00+09:00').getTime(), b = new Date(today() + 'T00:00:00+09:00').getTime();
    return Math.round((b - a) / 86400000);
  }

  /* ---------- 칸 나누기 ---------- */
  var RE_TAG = /^\s*\[(공고|법령[^\]]*|파주[^\]]*|부동산[^\]]*|상가[^\]]*|신규\s?오픈|오픈\s?예정|폐업|공실|공장[^\]]*|창고[^\]]*|물류[^\]]*|지산[^\]]*|지식산업센터)\]/;
  var RE_FACTORY = /(공장|창고|물류|지식산업센터|지산|산업\s?단지|산단|제조업|공업\s?지역|계획\s?관리)/;
  var RE_SHOP = /(상가|공실|점포|신규\s?오픈|오픈\s?예정|폐업|프랜차이즈|권리금|임대료|근린\s?생활|근생|상권|렌트\s?프리|편의점|카페\s?(창업|오픈))/;
  // 이 AI가 올린 소재는 무조건 이 칸 (부이 = 운정 상가 일일 리포트, 제미나이 = 경기 북부 공장·창고 시트)
  var SOURCE_FORCE = { '부이': '상가 자료', '제미나이': '공장·창고' };
  var RE_NOTICE = /(공고|입찰|모집|청약|공모|분양\s?공고|매각|공급\s?(계획|공고)|용지[^,.]{0,12}공급|토지\s?공급|할인\s?공급|LH\s?토지|경매\s?공고|입주자\s?모집)/;
  var RE_LAW = /(법률|법령|법안|특별법|시행령|시행규칙|개정|세법|양도세|양도소득세|취득세|종부세|종합부동산세|재산세|보유세|과세|세금|세율|비과세|임대차|전월세|규제|조례|DSR|LTV|전매\s?제한|토지\s?거래\s?허가|중개보수|공인중개사법)/;
  var RE_PAJU = /(파주|경의중앙선|경의선|통일로|운정|금촌|문산|교하|야당|탄현|조리|광탄|적성|파평|월롱|장단|금릉|LCD\s?산단|헤이리|심학산|GTX-?A)/;
  var RE_NOTICE_STRONG = /(입주자\s?모집\s?공고|분양\s?공고|입찰\s?공고|매각\s?공고|공급\s?공고)/;
  var SOURCE_DEFAULT = { '하크': '법령 정보' };

  function classify(title, summary, ai, inboxCategory) {
    title = String(title || ''); summary = String(summary || '');
    if (SOURCE_FORCE[ai]) return SOURCE_FORCE[ai];
    var tag = title.match(RE_TAG);
    if (tag) {
      var t = tag[1];
      if (t === '공고') return '공고';
      if (/^법령/.test(t)) return '법령 정보';
      if (/^파주/.test(t)) return '파주시 뉴스';
      if (/^(공장|창고|물류|지산|지식산업센터)/.test(t)) return '공장·창고';
      if (/^(상가|신규|오픈|폐업|공실)/.test(t)) return '상가 자료';
      return '부동산 소식';
    }
    if (inboxCategory && inboxCategory !== INBOX_TOPIC_CATEGORY) return '기타';
    if (RE_NOTICE.test(title)) return '공고';
    if (RE_LAW.test(title)) return '법령 정보';
    if (RE_FACTORY.test(title)) return '공장·창고';
    if (RE_SHOP.test(title)) return '상가 자료';
    if (RE_PAJU.test(title)) return '파주시 뉴스';
    if (RE_NOTICE_STRONG.test(summary)) return '공고';
    if (RE_PAJU.test(summary)) return '파주시 뉴스';
    if (SOURCE_DEFAULT[ai]) return SOURCE_DEFAULT[ai];
    return '부동산 소식';
  }

  /* ---------- 소재 만들기 ---------- */
  function aiName(source) {
    var s = String(source || '').trim();
    if (!s || s === '직접') return '소장님';
    if (s === '홈페이지 뉴스') return '홈페이지';
    return s;
  }
  function safeKeyPart(v) {
    var s = String(v || '');
    if (/^[A-Za-z0-9_.:-]{1,120}$/.test(s)) return s;
    var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return 'h' + h.toString(36);
  }
  function clip(s, n) { s = String(s || '').trim(); return s.length > n ? s.slice(0, n) + '…' : s; }

  // 정보함: 묶음 안 항목(items) 하나하나가 소재 하나. 항목이 없으면 묶음 전체가 소재 하나.
  function fromInfo(list) {
    var out = [];
    (list || []).forEach(function (info) {
      if (!info || !info.id) return;
      var ai = aiName(info.source);
      var baseDate = normDate(info.date) || normDate(info.createdAt);
      var links = Array.isArray(info.linkedCardIds) ? info.linkedCardIds : [];
      var cardLinks = links.filter(function (x) { return x && (x.mode || 'card') === 'card'; });
      var cardIdx = cardLinks.map(function (x) { return Number(x.itemIndex); });
      var cardIdOf = function (idx) { var l = cardLinks.find(function (x) { return Number(x.itemIndex) === idx; }) || cardLinks.find(function (x) { return Number(x.itemIndex) === -1; }); return l ? String(l.cardId || '') : ''; };
      var common = { origin: 'info', originLabel: '정보함 (' + (info.type || '자료') + ')', ai: ai, infoId: info.id, infoStatus: info.status || '활성', parentTitle: info.title || '', questions: Array.isArray(info.questions) ? info.questions.map(String) : [], createdAt: info.createdAt || '' };
      var items = Array.isArray(info.items) ? info.items : [];
      if (items.length) {
        items.forEach(function (it, idx) {
          if (!it || !it.title) return;
          var date = normDate(it.date) || baseDate;
          out.push(Object.assign({}, common, {
            key: 'info:' + safeKeyPart(info.id) + '#' + idx, itemIndex: idx,
            title: String(it.title), summary: String(it.summary || ''), sourceUrl: String(it.sourceUrl || ''),
            unverified: it.unverified ? String(it.unverified) : '', date: date,
            carded: cardIdx.indexOf(idx) >= 0 || cardIdx.indexOf(-1) >= 0, cardId: cardIdOf(idx),
            autoCategory: classify(it.title, it.summary, ai)
          }));
        });
      } else {
        var url = (String(info.body || '').match(/https:\/\/[^\s)"'<>]+/) || [''])[0];
        out.push(Object.assign({}, common, {
          key: 'info:' + safeKeyPart(info.id), itemIndex: -1,
          title: String(info.title || '(제목 없음)'), summary: String(info.summary || clip(info.body, 400)), sourceUrl: url,
          unverified: '', date: baseDate, carded: cardIdx.length > 0, cardId: cardLinks.length ? String(cardLinks[0].cardId || '') : '',
          autoCategory: classify(info.title, info.summary, ai)
        }));
      }
    });
    return out;
  }

  // AI 수집함: 한 줄이 소재 하나.
  function fromInbox(list) {
    return (list || []).filter(function (x) { return x && x.id && x.title; }).map(function (x) {
      return {
        key: 'inbox:' + safeKeyPart(x.id), origin: 'inbox', originLabel: 'AI 수집함' + (x.category ? ' (' + x.category + ')' : ''),
        ai: String(x.agent || '알 수 없음'), title: String(x.title), summary: String(x.summary || ''), sourceUrl: String(x.sourceUrl || ''),
        howToUse: String(x.howToUse || ''), unverified: String(x.caution || ''), questions: [], parentTitle: '',
        date: normDate(x.createdAt), createdAt: x.createdAt || '', inboxStatus: x.status || 'new', rating: x.rating || 0,
        autoCategory: classify(x.title, x.summary, x.agent, x.category || '')
      };
    });
  }

  // 소재 게시판에 넣을 AI 수집함 글만 고름: 부동산·법령이 아닌 분야(영상·편집, AI 도구, 인테리어 등)는
  // 소재가 아니라 도구 자료라 자료실(AI 수집함)에서만 봅니다.
  function isTopicInbox(x) { return !!x && (!x.category || x.category === INBOX_TOPIC_CATEGORY); }

  // 자동뉴스(홈페이지 뉴스 수집): 기본은 숨겨 두고, 켜면 보임.
  function fromAutoNews(list) {
    return (list || []).filter(function (x) { return x && x.title; }).map(function (x) {
      return {
        key: 'news:' + safeKeyPart(x.id || x.url || x.title), origin: 'news', originLabel: '자동뉴스' + (x.source ? ' (' + x.source + ')' : ''),
        ai: '자동뉴스', newsId: String(x.id || ''), title: String(x.title), summary: '', sourceUrl: String(x.url || ''), questions: [], parentTitle: '',
        unverified: '', date: normDate(x.date), createdAt: '', autoCategory: classify(x.title, '', '')
      };
    });
  }

  // 같은 원문 링크가 정보함·수집함·자동뉴스에 겹쳐 있으면 하나만 (정보함 > 수집함 > 자동뉴스 순으로 남김)
  function urlKey(u) { return String(u || '').trim().toLowerCase().replace(/^https?:\/\/(www\.|m\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, ''); }
  function dedupe(list) {
    var rank = { info: 0, inbox: 1, news: 2 }, seen = {}, keys = {};
    var sorted = list.slice().sort(function (a, b) { return rank[a.origin] - rank[b.origin]; });
    return sorted.filter(function (t) {
      if (keys[t.key]) return false; keys[t.key] = 1;
      var u = urlKey(t.sourceUrl);
      if (!u) return true;
      // 같은 곳(정보함 안끼리 등)의 같은 링크는 서로 다른 소재일 수 있어 남기고, 다른 곳에서 겹친 것만 뺌
      if (seen[u] && seen[u] !== t.origin) return false;
      if (!seen[u]) seen[u] = t.origin;
      return true;
    });
  }

  /* ---------- 상태 ---------- */
  // '소재게시판' 탭에 표시가 없을 때의 기본 상태
  function baseStatus(t, cat) {
    if (t.origin === 'info') {
      if (t.infoStatus === '숨김') return { status: '숨김', why: '정보함에서 숨김', auto: true };
      if (t.carded) return { status: '선택됨', why: '콘텐츠 보드 카드로 만들었어요', auto: true };
      if (t.infoStatus === '보관') return { status: '지난 소재', why: '정보함에서 보관함', auto: true };
    }
    if (t.carded) return { status: '선택됨', why: '콘텐츠 보드 카드로 만들었어요', auto: true };
    if (t.origin === 'inbox' && t.inboxStatus === 'discarded') return { status: '숨김', why: 'AI 수집함에서 버림', auto: true };
    var limit = STALE_DAYS[cat] || 30;
    if (t.date && daysAgo(t.date) > limit) return { status: '지난 소재', why: limit + '일 넘게 지나 자동으로 내려갔어요', auto: true };
    return { status: '대기', why: '', auto: false };
  }

  function sortTopics(a, b) {
    if (a.date !== b.date) return String(b.date || '').localeCompare(String(a.date || ''));
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  }

  window.HitopTopicRules = {
    MAIN_CATEGORIES: MAIN_CATEGORIES, CATEGORIES: CATEGORIES, COLORS: COLORS, STALE_DAYS: STALE_DAYS,
    aiColor: aiColor, today: today, classify: classify,
    fromInfo: fromInfo, fromInbox: fromInbox, isTopicInbox: isTopicInbox, fromAutoNews: fromAutoNews, dedupe: dedupe,
    baseStatus: baseStatus, sortTopics: sortTopics
  };
})();
