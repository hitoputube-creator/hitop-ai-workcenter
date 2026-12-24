/* 자료 전체 모으기 (2026-12-24) — 내 자료 + AI 수집함 + 정보함 + 오픈소스를 빠짐없이 한 목록으로 만듭니다.
 * 콘텐츠실 '자료 > 모두 보기'와 예전 '자료 전체 목록'이 같이 씁니다. 저장된 자료는 바꾸지 않습니다.
 * AI 수집함에서 '내 자료'로 복사된 같은 글(card-aiinbox-<id>)만 한 줄로 셉니다. */
(function () {
  'use strict';
  var R = window.HitopTopicRules, C = window.HitopRoomCore;
  function catId(v) { return window.HitopAiInbox.categoryId(v) || 'ops'; }
  function time(v) { var n = Number(v); if (n > 1e11) return n; var t = Date.parse(v); return isNaN(t) ? 0 : t; }
  // 부동산 소식이면 4칸(파주·법령·상가·공장토지) 중 하나, 도구 자료면 ''
  function newsGroup(t, category) {
    if (C.isToolTopic(t)) return '';
    return C.groupOf(t, category || R.classify(t.title, t.summary, t.ai || '', ''), false);
  }
  var RE_AI_ITEM = /(AI|GPT|클로드|Claude|제미나이|피클|비서|자동|스킬|skill|kit|GitHub|깃허브|오픈소스|프롬프트|스타일|리소스|홈페이지|콘텐츠|블로그|유튜브|숏츠|쇼츠|영상|도면|평면도|인테리어|프롭테크|빌드모어|반방|MCP|OCR|앱\b)/i;
  function original(c) {
    if (typeof c.originalTextBase64 !== 'string') return c.originalText || '';
    try { return new TextDecoder().decode(Uint8Array.from(atob(c.originalTextBase64), function (x) { return x.charCodeAt(0); })); } catch (e) { return c.originalText || ''; }
  }
  /** src: { hub, inbox, info, os } 각 보관함의 원본 목록 */
  function assemble(src) {
    var out = [], copied = {}, agent = {};
    src.inbox.forEach(function (x) { agent[String(x.id).replace(/[^A-Za-z0-9_-]/g, '')] = x.agent; });
    src.hub.forEach(function (c) {
      var m = String(c.id).match(/^card-aiinbox-(.+)$/); if (m) copied[m[1]] = 1;
      var memoWho = (String(c.memo || '').match(/AI가 올린 자료 · (.+?)이\(가\)/) || [])[1];
      out.push({ key: 'lib:' + c.id, inboxId: m ? m[1] : '', cat: catId(c.category), place: '내 자료', who: m ? agent[m[1]] || memoWho || 'AI' : '소장님', title: c.title, one: c.oneLiner, url: c.sourceUrl, ts: time(c.createdAt), star: Number(c.rating) || 0, body: function () { return original(c) || c.draft || c.oneLiner; }, text: [c.oneLiner, c.draft, c.memo].join(' ') });
    });
    src.inbox.forEach(function (x) {
      if (copied[String(x.id).replace(/[^A-Za-z0-9_-]/g, '')]) return;
      var b = [x.summary, x.comments && '댓글 요점\n' + x.comments, x.howToUse && '활용법\n' + x.howToUse, x.caution && '주의\n' + x.caution].filter(Boolean).join('\n\n');
      out.push({ key: 'inb:' + x.id, inboxId: String(x.id), cat: catId(x.category), place: 'AI 수집함', who: x.agent || 'AI', title: x.title, one: x.summary, url: x.sourceUrl, ts: time(x.createdAt), star: Number(x.rating) || 0, body: function () { return b; }, text: b });
    });
    R.fromInfo(src.info).forEach(function (t) {
      out.push({ key: 'all:' + t.key, cat: 'realestate', topic: t, place: '정보함', who: t.ai, title: t.title, one: t.summary, url: t.sourceUrl, ts: time(t.date), star: 0, body: function () { return [t.summary, t.unverified && '확인이 필요해요\n' + t.unverified].filter(Boolean).join('\n\n'); }, text: t.summary + ' ' + t.parentTitle });
    });
    src.os.forEach(function (o) {
      var b = [o.summary, Array.isArray(o.features) ? o.features.join('\n') : '', o.howToUse && '활용법\n' + o.howToUse].filter(Boolean).join('\n\n');
      out.push({ key: 'os:' + (o.id || o.url), cat: 'ai', place: '오픈소스', who: o.addedBy || '자동 수집', title: (o.koTitle || o.name || '') + (o.koTitle && o.name ? ' (' + o.name + ')' : ''), one: o.highlight || o.summary, url: o.url, ts: time(o.date), star: 0, body: function () { return b; }, text: b });
    });
    out.forEach(function (x) {
      if (x.cat !== 'realestate') x.group = '';
      else if (x.topic) x.group = newsGroup(x.topic, x.topic.autoCategory);
      // 내 자료의 부동산 칸에는 AI 도구·기획 자료가 많이 섞여 있어 AI 파트로 보냅니다
      else if (x.place === '내 자료' && RE_AI_ITEM.test(x.title)) x.group = '';
      else x.group = newsGroup({ origin: 'inbox', title: String(x.title || ''), summary: String(x.one || ''), sourceUrl: x.url || '', ai: x.who });
    });
    out.forEach(function (x) { x.title = String(x.title || '(제목 없음)'); x.one = String(x.one || '').replace(/\s+/g, ' ').trim(); x.sub = window.HitopLibraryCats.subOf(x.group || x.cat, x.title, x.one); x.hay = [x.title, x.text, x.url, x.who].join(' ').toLowerCase(); });
    // 같은 번호가 겹쳐도 한 건도 가려지지 않게 합니다.
    var seen = {}; out.forEach(function (x, i) { if (seen[x.key]) x.key += '~' + i; seen[x.key] = 1; });
    return out;
  }
  window.HitopLibraryData = { assemble: assemble };
})();
