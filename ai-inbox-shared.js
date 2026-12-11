/* 하이탑 AI 수집함 공용 도구 (올리기 화면·검토 화면 함께 사용) */
(function () {
  'use strict';
  var CATEGORIES = [
    { id: 'ai', label: 'AI·자동화', icon: '🤖' },
    { id: 'shorts', label: '숏폼·쇼츠', icon: '📱' },
    { id: 'video', label: '영상·편집', icon: '🎬' },
    { id: 'image', label: '이미지·디자인', icon: '🖼️' },
    { id: 'audio', label: '음성·BGM', icon: '🎙️' },
    { id: 'marketing', label: '마케팅·SNS', icon: '📣' },
    { id: 'realestate', label: '부동산·법령', icon: '🏢' },
    { id: 'prompt', label: '프롬프트·문서', icon: '📝' },
    { id: 'ops', label: '운영·메모', icon: '📌' }
  ];
  function plain(s) { return String(s || '').replace(/[^가-힣A-Za-z]/g, '').toLowerCase(); }
  function categoryId(v) {
    var p = plain(v);
    if (!p) return '';
    for (var i = 0; i < CATEGORIES.length; i++) {
      if (CATEGORIES[i].id === p || plain(CATEGORIES[i].label) === p) return CATEGORIES[i].id;
    }
    return '';
  }
  function urlKey(url) {
    var s = String(url || '').trim().toLowerCase();
    if (!s) return '';
    var m = s.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/))([a-z0-9_-]{6,20})/);
    if (m) return 'youtube:' + m[1];
    s = s.replace(/^[a-z][a-z0-9+.\-]*:\/\//, '').replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/^(www\.|m\.)/, '');
    m = s.match(/^instagram\.com\/(?:[^\/]+\/)?(?:p|reels?|tv)\/([^\/]+)/);
    if (m) return 'instagram:' + m[1];
    m = s.match(/^threads\.(?:net|com)\/@[^\/]+\/post\/([^\/]+)/);
    if (m) return 'threads:' + m[1];
    return s;
  }
  function ratingOf(v) {
    var s = String(v == null ? '' : v);
    var stars = (s.match(/★/g) || []).length;
    var n = stars || Math.round(Number(s.replace(/[^0-9.]/g, '')));
    return isFinite(n) && n >= 1 ? Math.min(5, n) : 0;
  }
  // 정해진 양식 글을 칸별로 나눕니다. "제목: …" / "[제목] …" / "■ 제목 : …" 모두 됩니다.
  var LABELS = [
    ['title', ['제목']],
    ['sourceUrl', ['출처', '원문 링크', '원문링크', '원문', '링크', 'url', '주소']],
    ['category', ['분야', '카테고리']],
    ['rating', ['중요도', '별점', '중요도 별점']],
    ['summary', ['요약', '본문 요약', '본문요약', '핵심 요약']],
    ['comments', ['댓글 요점', '댓글요점', '댓글', '댓글 중 쓸만한 내용']],
    ['howToUse', ['활용법', '활용', '활용 아이디어', '활용방법', '하이탑 활용법']],
    ['caution', ['주의', '주의점', '주의사항']]
  ];
  var labelIndex = [];
  LABELS.forEach(function (pair) { pair[1].forEach(function (w) { labelIndex.push([w, pair[0]]); }); });
  labelIndex.sort(function (a, b) { return b[0].length - a[0].length; });
  function matchLabel(line) {
    var t = line.replace(/^[\s>*•■□▶▷◆◇●○\-#]+/, '').replace(/^\d+[.)]\s*/, '').replace(/\*\*/g, '');
    for (var i = 0; i < labelIndex.length; i++) {
      var w = labelIndex[i][0];
      var re = new RegExp('^(?:\\[\\s*' + w + '\\s*\\]|【\\s*' + w + '\\s*】|' + w + '\\s*[:：])\\s*(.*)$', 'i');
      var m = t.match(re);
      if (m) return { key: labelIndex[i][1], rest: m[1] };
    }
    return null;
  }
  function parseTemplate(text) {
    var out = {}; var cur = null;
    String(text || '').replace(/\r\n?/g, '\n').split('\n').forEach(function (line) {
      var hit = matchLabel(line);
      if (hit) { cur = hit.key; out[cur] = (out[cur] ? out[cur] + '\n' : '') + hit.rest.trim(); return; }
      if (cur) out[cur] = (out[cur] ? out[cur] + '\n' : '') + line;
    });
    Object.keys(out).forEach(function (k) { out[k] = out[k].replace(/^\n+|\s+$/g, ''); });
    if (out.sourceUrl) { var u = out.sourceUrl.match(/https?:\/\/[^\s)\]>"']+/); out.sourceUrl = u ? u[0] : ''; }
    if (!out.sourceUrl) { var any = String(text || '').match(/https?:\/\/[^\s)\]>"']+/); if (any) out.sourceUrl = any[0]; }
    if (out.rating) out.rating = ratingOf(out.rating);
    if (out.category) { var cid = categoryId(out.category.replace(/^[^가-힣A-Za-z]+/, '')); out.category = cid ? labelOf(cid) : out.category.trim(); }
    return out;
  }
  function labelOf(id) { for (var i = 0; i < CATEGORIES.length; i++) if (CATEGORIES[i].id === id) return CATEGORIES[i].label; return ''; }
  async function call(body, timeoutMs) {
    var url = window.HITOP_AI_INBOX_URL;
    if (!url) throw new Error('NOT_CONNECTED');
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs || 30000) : null;
    try {
      var res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: ctrl ? ctrl.signal : undefined, redirect: 'follow' });
      if (!res.ok) throw new Error('HTTP_' + res.status);
      return await res.json();
    } catch (err) {
      if (err && err.name === 'AbortError') throw new Error('TIMEOUT');
      throw err;
    } finally { if (timer) clearTimeout(timer); }
  }
  var ERRORS = {
    NOT_CONNECTED: '수집함 서버가 아직 연결되지 않았어요. 소장님이 구글 설치를 마치면 열려요.',
    BAD_CODE: '비밀 코드가 맞지 않아요. 소장님께 받은 코드를 다시 확인해 주세요.',
    TITLE_REQUIRED: '제목은 꼭 넣어 주세요.',
    BAD_URL: '원문 링크는 https:// 로 시작하는 주소여야 해요.',
    DAILY_LIMIT: '오늘 올릴 수 있는 개수(300개)를 넘었어요. 내일 다시 올려 주세요.',
    NOT_ADMIN: '업무센터 관리자 로그인이 필요해요.',
    NOT_SETUP: '구글 시트 설치(setupAiInbox)가 아직 안 됐어요.',
    TIMEOUT: '응답이 늦어요. 잠시 후 다시 눌러 주세요.',
    REQUEST_TOO_LARGE: '글이 너무 길어요. 요약을 줄여 주세요.'
  };
  function errorText(code) { return ERRORS[code] || ('저장하지 못했어요 (' + code + ')'); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function safeHref(u) { return /^https?:\/\//i.test(String(u || '')) ? esc(u) : '#'; }
  window.HitopAiInbox = { CATEGORIES: CATEGORIES, categoryId: categoryId, labelOf: labelOf, urlKey: urlKey, ratingOf: ratingOf, parseTemplate: parseTemplate, call: call, errorText: errorText, esc: esc, safeHref: safeHref };
})();
