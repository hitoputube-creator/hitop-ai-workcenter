/* 하이탑 콘텐츠실 (2026-12-22, 2026-12-24 왼쪽 목록 + 오른쪽 내용 배치로 정돈)
 * 오늘(추천 6건) · 자료(전부 검색) · 완성(보고 올리기) 세 화면.
 * 저장소는 새로 만들지 않습니다. 정보함·AI 수집함·자료실·오픈소스·콘텐츠 보드를 그대로 읽어 한 화면에 보여 주므로
 * AI들이 올리는 곳과 옛 화면은 바뀌지 않습니다. 정리 규칙은 content-room-core.js.
 */
(function () {
  'use strict';
  var R = window.HitopTopicRules, C = window.HitopRoomCore, O = window.HitopOpinion, V = window.HitopReview;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var isHttp = function (u) { return /^https?:\/\/[^\s]+$/i.test(String(u || '')); };
  var HUB_URL = 'https://script.google.com/macros/s/AKfycby86L-8Eb27X_ahB6gV9Rlh5-gvM9oT04vgPp5HVSvJ-D9N7CFeCy8TAUo16o7E5l2B/exec';
  var OLD_REASON = /^(\[(?:오늘의 글|넘김)[^\]]*\]\s*)+/;

  var cfg = { url: '', token: '' };
  var S = { topics: [], marks: {}, marksReady: false, cards: [], built: null, lib: null, libErr: '', os: [], notes: [], decided: null, loaded: false, errors: [] };
  var ui = { tab: 'today', page: 0, seg: 'news', chip: 'ALL', q: '', past: false, limit: 30, doneId: '', channel: 'blog', sel: '', allReady: false, all: { place: '', who: '', sort: 'new' } };
  var PER = 6; // 오늘 화면에 한 번에 보여 줄 소재 수
  var wide = window.matchMedia('(min-width:960px)');
  var busy = {}, pollTimer = null, imgCache = {}, video = { id: '', url: '', blob: null }, rows = {}, lastFocus = null;
  var madeIds = {}, lastMade = null; // 방금 누른 자료: 목록에서 빠져도 진행 상태를 계속 보여 줍니다

  function toast(m) { var t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { t.hidden = true; }, 4200); }
  function host(u) { try { return new URL(u).host.replace(/^www\./, ''); } catch (e) { return ''; } }
  function cleanTitle(s) { return String(s || '').replace(/^\s*(\[[^\]]{1,8}\]\s*)+/, '').trim() || String(s || ''); }
  function shortDate(d) { var m = String(d || '').match(/(\d{4})-(\d{2})-(\d{2})/); return m ? Number(m[2]) + '월 ' + Number(m[3]) + '일' : ''; }
  function firstSentence(s) { s = String(s || '').replace(/[#*■]+/g, ' ').replace(/\s+/g, ' ').trim(); var m = s.match(/^.{20,}?[.!?](?=\s|$)/); return (m ? m[0] : s).slice(0, 180); }

  /* ================= 연결 ================= */
  function validUrl(u) { return /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(String(u || '')); }
  async function loadConfig() {
    try { cfg.url = (localStorage.getItem('hitop_cb_gas_url_v1') || '').trim(); cfg.token = (localStorage.getItem('hitop_cb_token_v1') || '').trim(); } catch (e) {}
    if (validUrl(cfg.url) && cfg.token) return true;
    try {
      var r = await hitopWcAuthClient.auth.getUser();
      var m = r.data.user.user_metadata.content_board;
      if (m && validUrl(m.gasUrl) && m.syncToken) {
        cfg = { url: m.gasUrl.trim(), token: String(m.syncToken).trim() };
        try { localStorage.setItem('hitop_cb_gas_url_v1', cfg.url); localStorage.setItem('hitop_cb_token_v1', cfg.token); localStorage.setItem('hitop_cb_cfg_updated_v1', String(m.updatedAt || Date.now())); } catch (e) {}
        return true;
      }
    } catch (e) {}
    return false;
  }
  async function getJson(url, opt, ms) {
    var ctrl = new AbortController(), t = setTimeout(function () { ctrl.abort(); }, ms || 40000);
    try {
      var res = await fetch(url, Object.assign({ signal: ctrl.signal }, opt || {}));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var d = await res.json();
      if (!d || d.ok !== true) throw new Error((d && d.error) || 'SERVER_ERROR');
      return d;
    } catch (e) { throw e && e.name === 'AbortError' ? new Error('응답이 늦어요') : e; } finally { clearTimeout(t); }
  }
  function board(action, payload, ms) {
    if (!validUrl(cfg.url) || !cfg.token) return Promise.reject(new Error('콘텐츠 보드 연결 정보가 없어요'));
    return getJson(cfg.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({}, payload || {}, { action: action, token: cfg.token })) }, ms || (/^studio/.test(action) ? 180000 : 40000));
  }
  async function inboxList() {
    var s = await hitopWcAuthClient.auth.getSession();
    var r = await window.HitopAiInbox.call({ action: 'list', auth: s.data && s.data.session ? s.data.session.access_token : '' }, 40000);
    if (!r || !r.ok) throw new Error((r && r.error) || 'FAILED');
    return r;
  }
  async function hubCreds() {
    var url = '', token = '';
    try { url = localStorage.getItem('hitop_gas_url') || ''; token = localStorage.getItem('hitop_action_sync_token_v1') || ''; } catch (e) {}
    if (!token && window.HitopHubSync) { var st = await window.HitopHubSync.getCloudState(HUB_URL); if (st.creds) { url = st.creds.gasUrl; token = st.creds.syncToken; } }
    return { url: validUrl(url) ? url : HUB_URL, token: token };
  }

  /* ================= 불러오기 ================= */
  async function loadAll() {
    S.errors = [];
    var ok = await loadConfig();
    var guard = function (name, p) { return p.catch(function (e) { S.errors.push(name); console.warn(name, e); return null; }); };
    var r = await Promise.all([
      ok ? guard('정보함', board('listInfo')) : null,
      guard('AI 수집함', inboxList()),
      ok ? guard('선택 기록', board('topicMarks')) : null,
      ok ? guard('콘텐츠 보드', board('list')) : null,
      ok ? guard('의견정리', board('opinionList')) : null
    ]);
    if (!ok) S.errors.push('콘텐츠 보드 연결 정보');
    // 일부만 실패하면 전에 불러온 것을 지우지 않습니다.
    if (r[0] || r[1]) {
      S.info = r[0] ? r[0].items || [] : S.info || [];
      S.inbox = r[1] ? r[1].items || [] : S.inbox || [];
      S.topics = R.dedupe(R.fromInfo(S.info).concat(R.fromInbox(S.inbox.filter(R.isTopicInbox))));
    }
    if (r[2] && Array.isArray(r[2].marks)) { S.marksReady = true; S.marks = {}; r[2].marks.forEach(function (m) { S.marks[m.key] = m; }); }
    if (r[3] && Array.isArray(r[3].cards)) S.cards = r[3].cards;
    if (r[4] && Array.isArray(r[4].notes)) S.notes = r[4].notes;
    S.loaded = true;
    rebuild(); render();
  }
  async function reloadCards() { try { var r = await board('list'); if (Array.isArray(r.cards)) { S.cards = r.cards; render(); } } catch (e) {} }

  function markOf(t) { return S.marks[t.key] || {}; }
  function catOf(t) { return markOf(t).category || t.autoCategory; }
  function statusOf(t) { var m = markOf(t); return m.status ? { status: m.status, manual: true } : R.baseStatus(t, catOf(t)); }
  // 소장님이 직접 가져온 글은 '내가 넣은 자료'에 두고 추천에는 섞지 않습니다.
  function isMine(t) { return t.origin === 'info' && t.ai === '소장님'; }
  function rebuild() {
    S.built = C.build(S.topics.filter(function (t) { return !isMine(t); }), { today: R.today(), catOf: catOf, manualOf: function (t) { return !!markOf(t).category; }, statusOf: statusOf });
    S.picks = C.pick(S.built.clusters.filter(function (c) { return !c.similarUsed; }), 60);
  }

  async function loadLib(force) {
    if (S.lib && !force) return;
    if (loadLib.p) return loadLib.p;
    loadLib.p = (async function () {
      S.libErr = '';
      try {
        var c = await hubCreds();
        if (!c.token) throw new Error('자료실 연결키가 이 브라우저에 없어요');
        var u = new URL(c.url); u.searchParams.set('token', c.token);
        var d = await getJson(u.toString(), { cache: 'no-store' }, 45000);
        S.libRaw = Array.isArray(d.cards) ? d.cards : [];
        S.lib = Array.isArray(d.cards) ? d.cards.filter(function (x) { return x && x.status !== 'deleted'; }) : [];
      } catch (e) { S.lib = S.lib || []; S.libErr = e.message; }
      try { var o = await window.HitopOpenSourceStore.list(); S.os = Array.isArray(o.items) ? o.items : []; } catch (e) { S.libErr = S.libErr || '오픈소스 목록을 못 불러왔어요'; }
      loadLib.p = null; if (ui.tab === 'lib') renderLib();
    })();
    return loadLib.p;
  }

  /* ================= 카드(제작) 상태 ================= */
  var today = function () { return R.today(); };
  function pickDate(c) { return (String(c['추천이유'] || '').match(/^\[오늘의 글 (\d{4}-\d{2}-\d{2})\]/) || [])[1] || ''; }
  function skipped(c) { return /^\[넘김/.test(String(c['추천이유'] || '')); }
  function hasBody(c) { return !!String(c['본문'] || '').trim(); }
  function published(c) { return c['상태'] === '발행 완료'; }
  function rewriting(c) { return hasBody(c) && (c['초안상태'] === '대기' || c['초안상태'] === '작성중'); }
  function newest(a, b) { return (pickDate(b) || '').localeCompare(pickDate(a) || '') || String(b['수정일'] || '').localeCompare(String(a['수정일'] || '')); }
  function making() { return S.cards.filter(function (c) { return pickDate(c) && !hasBody(c) && !published(c); }).sort(newest); }
  function readyCards() { return S.cards.filter(function (c) { return hasBody(c) && !published(c) && !skipped(c); }).sort(newest); }
  function doneCards() { return S.cards.filter(published).sort(function (a, b) { return String(b['발행일'] || '').localeCompare(String(a['발행일'] || '')); }); }
  function titleOf(c) {
    var t = String(c['제목후보'] || '').split(/\r?\n/).map(function (l) { return l.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').trim(); }).filter(Boolean)[0];
    return t || String(c['소재제목'] || '').trim();
  }
  function files(c) { return Array.isArray(c['이미지파일목록']) ? c['이미지파일목록'] : []; }
  function photos(c) { return files(c).filter(function (f) { return !/^카드_/.test(String(f.name || '')); }); }
  function slides(c) { return files(c).filter(function (f) { return /^카드_/.test(String(f.name || '')); }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); }); }
  function media(c) {
    var raw = String(c['대체텍스트'] || ''); if (raw.indexOf('AUTO:') !== 0) return {};
    var o = {}; raw.slice(5).split(';').forEach(function (kv) { var p = kv.split('='); if (p[0]) o[p[0].trim()] = (p[1] || '').trim(); }); return o;
  }

  /* ---------- 만들기 안내: 어느 탭에서든 진행과 완성을 알려 줍니다 (2026-12-26) ---------- */
  // 초안을 아직 요청하지 않은 글(링크만 넣은 것)은 자동 진행 차례를 기다립니다. GitHub 예약이 몇 시간씩 밀리기도 합니다.
  function eta(c) { return isHttp(c['출처링크']) && !c['초안상태'] ? '원문을 먼저 읽을 차례를 기다리고 있어요. 몇 시간 걸릴 수 있어요' : '보통 10~20분 걸려요'; }
  function cardOf(r) {
    var t = r.kind === 'cluster' ? r.c.rep : r.t, id = madeIds[r.key] || (t && (markOf(t).cardId || t.cardId)) || '';
    return S.cards.find(function (c) { return id ? c.id === id : !t && c.newsId === ('library:' + r.key).slice(0, 120); }) || (madeIds[r.key] ? { id: madeIds[r.key], '추천이유': '[오늘의 글 ' + today() + ']' } : null);
  }
  var WATCH = 'hitop_room_watch_v1';
  function watch() { if (!watch.v) { try { watch.v = JSON.parse(localStorage.getItem(WATCH) || '{}') || {}; } catch (e) { watch.v = {}; } } return watch.v; }
  function saveWatch() { try { localStorage.setItem(WATCH, JSON.stringify(watch())); } catch (e) {} }
  // 만드는 중이던 글에 본문이 생기면 'done'. 글을 열어 보거나 닫으면 지웁니다.
  function syncWatch() {
    if (!S.loaded || !S.cards.length) return;
    var w = watch(), fresh = 0;
    making().forEach(function (c) { w[c.id] = 'wait'; });
    Object.keys(w).forEach(function (id) {
      var c = S.cards.find(function (x) { return x.id === id; });
      if (!c || published(c) || skipped(c)) delete w[id];
      else if (w[id] === 'wait' && hasBody(c)) { w[id] = 'done'; fresh++; }
    });
    saveWatch();
    if (fresh) toast("글이 완성됐어요. '완성' 탭에서 볼 수 있어요");
  }
  function seen(id) { if (watch()[id] === 'done') { delete watch()[id]; saveWatch(); } }
  function renderFlow() {
    var w = watch(), h = '', mk = S.loaded ? making() : [], fin = S.loaded ? S.cards.filter(function (c) { return w[c.id] === 'done'; }).sort(newest) : [];
    fin.slice(0, 2).forEach(function (c) {
      h += '<div class="now fin"><span><b>글이 완성됐어요</b><br>' + esc(titleOf(c)) + '</span><span class="go"><button type="button" class="main" data-act="openDone" data-id="' + esc(c.id) + '">보러 가기</button><button type="button" class="txt dim" data-act="seen" data-id="' + esc(c.id) + '">닫기</button></span></div>';
    });
    if (fin.length > 2) h += '<p class="meta">그 밖에 ' + (fin.length - 2) + "건도 '완성' 탭에 있어요</p>";
    // '오늘' 탭에는 진행 줄이 이미 있습니다.
    if (mk.length && ui.tab !== 'today') {
      var c = mk[0], fail = c['초안상태'] === '실패';
      h += '<div class="now wait">' + (fail ? '' : '<span class="spin"></span>') + '<span><b>' + esc(cleanTitle(c['소재제목'])) + '</b>' + (mk.length > 1 ? ' 외 ' + (mk.length - 1) + '건' : '') + '<br>' + (fail ? '글쓰기가 실패했어요' : "만드는 중이에요. 다 되면 '완성' 탭에 들어가요") + '</span><button type="button" class="txt go" data-tab="today">진행 보기</button></div>';
    }
    $('flow').innerHTML = h; $('flow').hidden = !h;
  }
  // 자료 내용 아래 버튼: 지금 상태에 맞는 버튼과 다음에 갈 곳을 함께 보여 줍니다.
  function makeHtml(r) {
    var key = ' data-key="' + esc(r.key) + '"', c = cardOf(r), id = c ? ' data-id="' + esc(c.id) + '"' : '', note = function (x) { return '<p class="mk-note">' + x + '</p>'; };
    if (busy[r.key]) return '<button type="button" class="main" disabled><span class="spin"></span>시작하는 중…</button>' + note('잠시만 기다려 주세요');
    if (c && hasBody(c) && !skipped(c)) return '<button type="button" class="main" data-act="openDone"' + id + '>' + (published(c) ? '올린 글 보기' : '완성된 글 보러 가기') + '</button>' + note(published(c) ? '이 자료로 이미 올린 글이 있어요' : "이 자료로 만든 글이 '완성' 탭에 있어요");
    if (c && c['초안상태'] === '실패' && pickDate(c)) return '<button type="button" class="main" data-act="retry"' + id + '>다시 시도</button>' + note('글쓰기가 실패했어요. 다시 눌러 주세요');
    if (c && pickDate(c) && !published(c)) return '<button type="button" class="main" disabled><span class="spin"></span>만드는 중…</button><button type="button" class="ghost" data-tab="today">진행 보기</button>' + note(eta(c) + ". 다 되면 위쪽 <b>'완성' 탭 → 올릴 글</b>에 들어가요. 이 화면은 닫아 두셔도 돼요");
    return '<button type="button" class="main" data-act="make"' + key + '>이걸로 만들기</button>' + (r.kind === 'cluster' && S.marksReady ? '<button type="button" class="link" data-act="hide"' + key + '>이 소식은 안 쓸래요</button>' : '') + note("누르면 블로그 글, 카드뉴스, 쇼츠를 만들어 위쪽 <b>'완성' 탭</b>에 넣어 둬요");
  }

  /* ================= 화면 ================= */
  function render() {
    syncWatch();
    ['today', 'lib', 'done'].forEach(function (k) { $('tab-' + k).setAttribute('aria-selected', String(ui.tab === k)); $('view-' + k).hidden = ui.tab !== k; });
    var n = readyCards().length; $('doneCount').hidden = !n; $('doneCount').textContent = n;
    var nt = $('notice');
    nt.hidden = !(S.loaded && S.errors.length);
    if (!nt.hidden) nt.innerHTML = esc(S.errors.join(', ')) + '을(를) 불러오지 못했어요. 나머지는 그대로 쓸 수 있어요. <button type="button" class="link" data-act="refresh">다시 불러오기</button>';
    if (ui.tab === 'today') renderToday(); else if (ui.tab === 'lib') renderLib(); else renderDone();
    renderFlow();
    poll(making().length > 0 || readyCards().some(rewriting));
  }
  function poll(on) {
    if (on && !pollTimer) pollTimer = setInterval(function () { if (document.visibilityState === 'visible' && $('sheetBg').hidden) reloadCards(); }, 90000);
    if (!on && pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }
  var loadingHtml = '<div class="empty"><div class="spin" style="margin:0 auto 12px"></div>불러오는 중이에요</div>';

  function groupLabel(id) { var g = C.GROUPS.find(function (x) { return x.id === id; }); return g ? g.label : '소식'; }
  function tag(id, label) { return '<span class="tag g-' + esc(id) + '">' + esc(label) + '</span>'; }
  function stateOf(x) { return rewriting(x) ? ['wait', '다시 쓰는 중'] : photos(x).length ? ['ok', '올릴 준비 됨'] : pickDate(x) ? ['wait', '사진 만드는 중'] : ['no', '사진 없음']; }
  /* 올리기 전 검사 신호등 (규칙: content-review-core.js, 검사는 1시간마다 자동) */
  var SIG = { ok: '올려도 됨', look: '볼 것 있음', stop: '올리면 안 됨', none: '검사 전' };
  function sig(x) { var g = V.signal(x); return '<span class="sg ' + g.level + '">' + SIG[g.level] + '</span>'; }
  function readyRow(x, on) {
    var st = stateOf(x);
    return '<button type="button" class="post" data-act="openDone" data-id="' + esc(x.id) + '"' + (on == null ? '' : ' aria-pressed="' + on + '"') + '><span class="t">' + esc(titleOf(x)) + '</span><span class="m">' + (rewriting(x) ? '' : sig(x)) + (st[0] === 'ok' ? '' : '<span class="st ' + st[0] + '">' + st[1] + '</span>') + esc(shortDate(pickDate(x) || x['수정일'])) + '</span></button>';
  }

  /* 의견정리 결정 대기: 한 건씩 보여 주고, 다 정하면 사라집니다 */
  function decideHtml() {
    var list = O.waiting(S.notes), d = S.decided;
    if (!list.length && !d) return '';
    var h = '<section class="ask" aria-label="소장님 결정 대기">';
    if (d) h += '<p class="ask-did"><span><b>' + esc(d.topic) + '</b> ' + esc(O.DECIDE[d.way].label) + (d.way === 'go' ? ', 내일 아침부터 진행해요' : '') + '</span><button type="button" class="txt" data-act="undoDecide"' + (busy.decide ? ' disabled' : '') + '>되돌리기</button></p>';
    if (list.length) {
      var n = list[0], c = O.conclusion(n.conclusion), one = c.one || ((n.opinions || [])[0] || {}).text || '', ds = busy.decide ? ' disabled' : '';
      h += '<div class="ask-h"><span>소장님 결정 대기 <b>' + list.length + '건</b></span><a class="txt" href="./opinion-board.html">전체 보기</a></div>' +
        '<a class="ttl" href="./opinion-board.html#open=' + encodeURIComponent(n.id) + '">' + esc(n.topic) + '</a><p class="one">' + esc(firstSentence(c.ask || one)) + '</p>' +
        '<div class="row"><button type="button" class="main" data-act="decide" data-way="go" data-id="' + esc(n.id) + '"' + ds + '>해보자</button><button type="button" class="ghost" data-act="decide" data-way="hold" data-id="' + esc(n.id) + '"' + ds + '>보류</button><button type="button" class="ghost" data-act="decide" data-way="drop" data-id="' + esc(n.id) + '"' + ds + '>안 함</button></div>';
    }
    return h + '</section>';
  }
  // 누르면 바로 다음 건을 보여 주고, 저장에 실패하면 원래대로 되돌립니다.
  async function decide(id, way) {
    var n = S.notes.find(function (x) { return x.id === id; }); if (!n || busy.decide) return;
    var old = n.status, before = S.decided;
    n.status = O.DECIDE[way].status; S.decided = way === 'wait' ? null : { id: id, topic: n.topic, way: way }; busy.decide = true; renderToday();
    try { var r = await board('opinionStatus', { id: id, status: n.status }); if (r.note) S.notes = S.notes.map(function (x) { return x.id === id ? r.note : x; }); }
    catch (e) { n.status = old; S.decided = before; toast('저장하지 못했어요. 다시 눌러 주세요: ' + e.message); }
    busy.decide = false; if (ui.tab === 'today') renderToday();
  }

  function renderToday() {
    var v = $('view-today');
    if (!S.loaded) { v.innerHTML = loadingHtml; return; }
    var h = decideHtml(), mk = making(), rd = readyCards(), dn = doneCards();
    if (mk.length || rd.length) {
      h += '<div class="nows">';
      mk.slice(0, 2).forEach(function (c) {
        var fail = c['초안상태'] === '실패';
        h += '<div class="now wait">' + (fail ? '' : '<span class="spin"></span>') + '<span><b>' + esc(cleanTitle(c['소재제목'])) + '</b><br>' + (fail ? '글쓰기가 실패했어요' : '글을 만드는 중이에요. ' + eta(c) + ". 다 되면 '완성' 탭에 들어가요") + '</span>' + (fail ? '<button type="button" class="ghost go" data-act="retry" data-id="' + esc(c.id) + '">다시 시도</button>' : '') + '</div>';
      });
      if (mk.length > 2) h += '<p class="meta">그 밖에 ' + (mk.length - 2) + '건을 더 만들고 있어요</p>';
      if (rd.length) h += '<button type="button" class="now ready-line" data-act="openDone" data-id="' + esc(rd[0].id) + '"><span>올릴 글 <b>' + rd.length + '건</b>이 준비됐어요</span><span class="go">보기</span></button>';
      h += '</div>';
    }
    var list = S.picks || [], pages = Math.max(1, Math.ceil(list.length / PER)), start = (ui.page % pages) * PER, show = list.slice(start, start + PER);
    h += '<div class="cols"><section class="col-main"><div class="headline"><h1>오늘은 어떤 이야기를 올릴까요?</h1><span class="meta">고르시면 블로그 글, 카드뉴스, 쇼츠까지 만들어 둘게요</span></div><div class="list">';
    if (!show.length) h += '<div class="empty">추천할 새 소식이 없어요.<br>오른쪽 위 <b>+ 넣기</b>로 직접 넣어 보세요.</div>';
    rows = {};
    show.forEach(function (c) {
      rows[c.key] = { kind: 'cluster', c: c };
      var due = /일정/.test(c.why[0] || '') ? c.why[0] : '';
      h += '<article class="topic" title="' + esc(c.why.join(', ')) + '">' + tag(c.group, groupLabel(c.group)) +
        '<button type="button" class="ttl" data-row="' + esc(c.key) + '"><span class="t">' + esc(cleanTitle(c.rep.title)) + '</span><span class="s">' + (due ? '<b class="due">' + esc(due) + '</b> ' : '') + esc(firstSentence(c.rep.summary)) + '</span></button>' +
        '<button type="button" class="mk" data-act="make" data-key="' + esc(c.key) + '"' + (busy[c.key] ? ' disabled' : '') + '>' + (busy[c.key] ? '시작 중' : '만들기') + '</button></article>';
    });
    if (list.length > PER) h += '<button type="button" class="more" data-act="nextPicks">다른 소재 보기</button>';
    h += '</div></section><aside class="col-side"><div class="sidehead"><h2>올릴 글 ' + rd.length + '</h2>' + (rd.length ? '<button type="button" class="txt" data-tab="done">모두 보기</button>' : '') + '</div><div class="list">' +
      (rd.length ? rd.slice(0, 4).map(function (x) { return readyRow(x); }).join('') : '<div class="empty">아직 올릴 글이 없어요.</div>') + '</div>';
    if (dn.length) h += '<h2 class="small">최근 올린 글</h2><div class="recent">' + dn.slice(0, 3).map(function (x) { return '<button type="button" data-act="openDone" data-id="' + esc(x.id) + '"><span>' + esc(shortDate(x['발행일']) || '날짜 없음') + '</span><span>' + esc(titleOf(x)) + '</span></button>'; }).join('') + '</div>';
    v.innerHTML = h + '</aside></div>';
  }

  /* ---------- 자료 ---------- */
  var LIB_CATS = [['ai', 'AI·자동화'], ['video', '영상'], ['image', '이미지'], ['shorts', '쇼츠'], ['marketing', '마케팅'], ['etc', '그 밖']];
  function libCat(c) { return c === 'ai' || c === 'video' || c === 'image' || c === 'shorts' || c === 'marketing' ? c : 'etc'; }
  function libRow(x) {
    return { key: 'lib:' + x.id, kind: 'lib', title: String(x.title || '(제목 없음)'), one: String(x.oneLiner || x.visualSummary || ''), body: String(x.draft || x.summary || ''), url: String(x.sourceUrl || ''),
      ts: Number(x.createdAt) || Date.parse(x.createdAt) || 0, cat: libCat(x.category), raw: x, rating: Number(x.rating) || 0,
      hay: [x.title, x.oneLiner, x.memo, x.sourceUrl, x.draft, Array.isArray(x.tags) ? x.tags.map(function (g) { return typeof g === 'string' ? g : (g && g.name) || ''; }).join(' ') : x.tags].join(' ') };
  }
  function topicRow(t) { return { key: t.key, kind: 'topic', t: t, title: t.title, one: t.summary, body: t.summary, url: t.sourceUrl, ts: Date.parse(t.date) || 0, cat: 'etc', hay: [t.title, t.summary, t.ai, t.sourceUrl].join(' ') }; }
  function libRows() {
    var topicInbox = {}; S.topics.forEach(function (t) { if (t.origin === 'inbox' && !C.isToolTopic(t)) topicInbox['card-aiinbox-' + t.key.slice(6)] = 1; });
    var tools = [], mine = [], seen = {};
    (S.lib || []).forEach(function (x) {
      if (topicInbox[x.id]) return;
      seen[String(x.id).replace('card-aiinbox-', '')] = 1;
      (/^card-aiinbox-/.test(String(x.id)) ? tools : mine).push(libRow(x));
    });
    // 아직 자료실로 옮겨지지 않은 AI 수집함 글
    (S.inbox || []).forEach(function (x) {
      if (x.status !== 'new' || seen[x.id] || R.isTopicInbox(x)) return;
      tools.push({ key: 'inb:' + x.id, kind: 'inbox', title: x.title, one: x.summary, body: [x.summary, x.howToUse && '활용법\n' + x.howToUse, x.caution && '주의\n' + x.caution].filter(Boolean).join('\n\n'), url: x.sourceUrl, ts: Date.parse(x.createdAt) || 0, cat: libCat(window.HitopAiInbox.categoryId(x.category)), hay: [x.title, x.summary, x.howToUse, x.agent].join(' ') });
    });
    S.os.forEach(function (o) {
      tools.push({ key: 'os:' + (o.id || o.url), kind: 'os', title: (o.koTitle || o.name || '') + (o.koTitle && o.name ? ' (' + o.name + ')' : ''), one: o.highlight || o.summary || '', body: [o.summary, o.howToUse && '활용법\n' + o.howToUse].filter(Boolean).join('\n\n'), url: o.url || '', ts: Date.parse(o.date) || 0, cat: 'ai', hay: [o.name, o.koTitle, o.summary, o.highlight, o.category].join(' ') });
    });
    S.topics.filter(isMine).forEach(function (t) { mine.push(topicRow(t)); });
    var by = function (a, b) { return b.ts - a.ts; };
    return { tools: tools.sort(by), mine: mine.sort(by) };
  }
  /* ---------- 모두 보기: 묶거나 숨기지 않고 모든 보관함의 자료를 한 줄씩 (예전 '자료 전체 목록') ---------- */
  function allRows() {
    var from = [S.libRaw, S.inbox, S.info, S.os];
    if (!allRows.v || from.some(function (x, i) { return x !== allRows.from[i]; })) {
      allRows.from = from;
      allRows.v = window.HitopLibraryData.assemble({ hub: S.libRaw || [], inbox: S.inbox || [], info: S.info || [], os: S.os || [] });
      var by = {}; S.topics.forEach(function (t) { by[t.key] = t; });
      allRows.v.forEach(function (x) {
        // 부동산 소재는 원래 소재로 이어서, 여기서 만들어도 '쓴 소식' 기록이 남게 합니다.
        x.t = x.topic || (x.group && x.inboxId && by['inbox:' + x.inboxId]) || null;
      });
    }
    return allRows.v;
  }
  function allLabel(x) { if (x.group) return groupLabel(x.group); if (x.cat === 'realestate') return '부동산 도구'; return window.HitopAiInbox.labelOf(x.cat) || '그 밖'; }
  function renderAll(top, box, segs) {
    var A = ui.all, src = allRows(), num = function (n) { return n.toLocaleString(); };
    var kind = function (x) { return x.group || 'c-' + x.cat; };
    var base = src.filter(function (x) { return (!A.place || x.place === A.place) && (!A.who || x.who === A.who) && match(x.hay); }), n = {}, name = {};
    src.forEach(function (x) { name[kind(x)] = allLabel(x); }); base.forEach(function (x) { n[kind(x)] = (n[kind(x)] || 0) + 1; });
    var ids = C.GROUPS.map(function (g) { return g.id; }).concat(window.HitopAiInbox.CATEGORIES.map(function (c) { return 'c-' + c.id; })).filter(function (k) { return name[k]; });
    top.innerHTML = segs + '<div class="chips">' + ['ALL'].concat(ids).map(function (k) { return '<button type="button" class="chip g-' + k + '" data-chip="' + k + '" aria-pressed="' + (ui.chip === k) + '">' + esc(k === 'ALL' ? '전체' : name[k]) + ' <span class="cn">' + num(k === 'ALL' ? base.length : n[k] || 0) + '</span></button>'; }).join('') + '</div>';
    var list = base.filter(function (x) { return ui.chip === 'ALL' || kind(x) === ui.chip; });
    list.sort(A.sort === 'old' ? function (a, b) { return (a.ts || 9e15) - (b.ts || 9e15); } : A.sort === 'star' ? function (a, b) { return b.star - a.star || b.ts - a.ts; } : A.sort === 'name' ? function (a, b) { return a.title.localeCompare(b.title, 'ko'); } : function (a, b) { return b.ts - a.ts; });
    var sel = function (id, label, first, key) {
      var o = {}; src.forEach(function (x) { o[x[key]] = (o[x[key]] || 0) + 1; });
      return '<select data-all="' + id + '" aria-label="' + label + '"><option value="">' + first + '</option>' + Object.keys(o).sort(function (a, b) { return o[b] - o[a]; }).map(function (k) { return '<option value="' + esc(k) + '"' + (A[id] === k ? ' selected' : '') + '>' + esc(k) + ' (' + num(o[k]) + ')</option>'; }).join('') + '</select>';
    };
    var h = '<div class="countline all"><span class="meta">숨김 없이 ' + num(list.length) + '건' + (S.libErr ? ' (' + esc(S.libErr) + ')' : '') + '</span><span class="sels">' + sel('place', '보관함', '모든 보관함', 'place') + sel('who', '올린 사람', '올린 사람 전체', 'who') +
      '<select data-all="sort" aria-label="순서">' + [['new', '최신순'], ['old', '오래된순'], ['star', '별점순'], ['name', '가나다순']].map(function (x) { return '<option value="' + x[0] + '"' + (A.sort === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></span></div>';
    rows = {}; var html = '';
    list.slice(0, ui.limit).forEach(function (x) {
      rows[x.key] = { key: x.key, kind: x.t ? 'topic' : 'lib', t: x.t, all: x, title: x.title, one: x.one, url: String(x.url || ''), body: '' };
      html += '<button type="button" class="line" data-row="' + esc(x.key) + '" title="' + esc([x.place, x.who].join(', ')) + '">' + tag(x.group || 'c-' + x.cat, allLabel(x)) + '<span class="t">' + esc(cleanTitle(x.title)) + '</span>' + (x.star && A.sort === 'star' ? '<span class="rel">별 ' + x.star + '</span>' : '') + '<span class="d">' + esc(allDate(x.ts)) + '</span></button>';
    });
    h += '<div class="list">' + (html || '<div class="empty">맞는 자료가 없어요. 다른 낱말로 찾아보세요.</div>') + '</div>';
    if (list.length > ui.limit) h += '<button type="button" class="ghost wide" style="margin-top:12px" data-act="moreRows">더 보기 (' + num(list.length - ui.limit) + '건 남음)</button>';
    box.innerHTML = h;
    pickSel(list);
    showDetail();
  }
  function allDate(ts) { if (!ts) return ''; var d = new Date(ts + 324e5).toISOString().slice(0, 10); return d.slice(0, 4) === today().slice(0, 4) ? shortDate(d) : d.slice(2).replace(/-/g, '.'); }

  function match(hay) { if (!ui.q) return true; hay = String(hay).toLowerCase(); return ui.q.split(/\s+/).every(function (w) { return hay.indexOf(w) >= 0; }); }

  function renderLib() {
    var v = $('view-lib');
    if (!v.firstChild) {
      v.innerHTML = '<h1 class="vh">자료</h1><div class="libbar"><div id="libTop"></div><input id="q" class="search" type="search" placeholder="검색 (예: 3호선)" aria-label="자료 검색"></div><div class="cols lib"><div id="libBody" class="col-list"></div><section id="libDetail" class="detail" aria-label="선택한 자료"></section></div>';
      $('q').addEventListener('input', function () { ui.q = this.value.trim().toLowerCase(); ui.limit = 30; clearTimeout(renderLib.t); renderLib.t = setTimeout(renderLibBody, 120); });
    }
    renderLibBody();
    if (!S.lib) loadLib();
  }
  function renderLibBody() {
    var box = $('libBody'), top = $('libTop'); if (!box) return;
    if (!S.loaded) { box.innerHTML = loadingHtml; $('libDetail').hidden = true; return; }
    var lr = libRows(), clusters = S.built.clusters.filter(function (c) { return match(c.items.map(function (t) { return t.title + ' ' + t.summary + ' ' + t.ai; }).join(' ')); });
    var past = S.built.over.concat(S.built.used).filter(function (t) { return match(t.title + ' ' + t.summary); });
    var tools = lr.tools.filter(function (x) { return match(x.hay); }), mine = lr.mine.filter(function (x) { return match(x.hay); });
    var wait = !S.lib, cnt = function (n) { return ' <span class="meta">' + n + '</span>'; };
    var h = '<div class="seg" role="group" aria-label="자료 종류">' + [['news', '부동산 소식', cnt(clusters.length)], ['tools', 'AI·제작 도구', wait ? '' : cnt(tools.length)], ['mine', '내가 넣은 자료', wait ? '' : cnt(mine.length)], ['all', '모두 보기', wait ? '' : cnt(allRows().length)]].map(function (s) {
      return '<button type="button" data-seg="' + s[0] + '" aria-pressed="' + (ui.seg === s[0]) + '">' + s[1] + s[2] + '</button>'; }).join('') + '</div>';
    if (ui.seg === 'all') { if (wait) { top.innerHTML = h; box.innerHTML = loadingHtml; $('libDetail').hidden = true; return; } return renderAll(top, box, h); }
    var chips = ui.seg === 'news' ? C.GROUPS.map(function (g) { return [g.id, g.label]; }) : LIB_CATS;
    h += '<div class="chips">' + [['ALL', '전체']].concat(chips).map(function (c) { return '<button type="button" class="chip g-' + c[0] + '" data-chip="' + c[0] + '" aria-pressed="' + (ui.chip === c[0]) + '">' + c[1] + '</button>'; }).join('') + '</div>';
    top.innerHTML = h; h = '';
    rows = {};
    var list, html = '';
    if (ui.seg === 'news') {
      list = ui.past ? past.map(topicRow).sort(function (a, b) { return b.ts - a.ts; }) : clusters.map(function (c) { return { key: c.key, kind: 'cluster', c: c }; });
      if (ui.chip !== 'ALL') list = list.filter(function (r) { return r.kind === 'cluster' ? r.c.group === ui.chip : C.groupOf(r.t, catOf(r.t), !!markOf(r.t).category) === ui.chip; });
      h += '<div class="countline"><span class="meta">' + (ui.past ? '지난 소식과 이미 쓴 소식 ' : '같은 소식은 하나로 묶었어요. ') + list.length + '건</span><button type="button" class="link" data-act="past">' + (ui.past ? '새 소식 보기' : '지난 소식 보기') + '</button></div>';
    } else {
      if (wait) { box.innerHTML = loadingHtml; $('libDetail').hidden = true; return; }
      list = (ui.seg === 'tools' ? tools : mine).filter(function (r) { return ui.chip === 'ALL' || r.cat === ui.chip; });
      h += '<div class="countline"><span class="meta">' + list.length + '건' + (S.libErr ? ' (' + esc(S.libErr) + ')' : '') + '</span></div>';
    }
    list.slice(0, ui.limit).forEach(function (r) {
      rows[r.key] = r;
      var c = r.c, t = c ? c.rep : r.t, ttl = t ? cleanTitle(t.title) : r.title;
      var date = t ? shortDate(t.date) : (r.ts ? shortDate(new Date(r.ts + 324e5).toISOString()) : '');
      var m = [date, t ? t.ai : host(r.url)].filter(Boolean).join(', ');
      var g = c ? c.group : t ? C.groupOf(t, catOf(t), !!markOf(t).category) : '', lc = g ? null : LIB_CATS.find(function (x) { return x[0] === r.cat; });
      html += '<button type="button" class="line" data-row="' + esc(r.key) + '" title="' + esc(m) + '">' + (g ? tag(g, groupLabel(g)) : tag(r.cat, lc ? lc[1] : '그 밖')) + '<span class="t">' + esc(ttl) + '</span>' +
        (c && c.items.length > 1 ? '<span class="rel">' + c.items.length + '건</span>' : '') + (c && c.similarUsed ? '<span class="rel used">쓴 적 있음</span>' : '') + '<span class="d">' + esc(date) + '</span></button>';
    });
    h += '<div class="list">' + (html || '<div class="empty">맞는 자료가 없어요. 다른 낱말로 찾아보세요.</div>') + '<div class="foot"><button type="button" class="txt" data-seg="all">숨긴 것까지 모두 보기</button></div></div>';
    if (list.length > ui.limit) h += '<button type="button" class="ghost wide" style="margin-top:12px" data-act="moreRows">더 보기 (' + (list.length - ui.limit) + '건 남음)</button>';
    box.innerHTML = h;
    pickSel(list);
    showDetail();
  }
  // 넓은 화면에서는 고른 자료를 오른쪽에 펼쳐 둡니다. 휴대폰에서는 옆 창(openRow)으로 엽니다.
  function pickSel(list) {
    if (!rows[ui.sel] && lastMade && lastMade.key === ui.sel) rows[ui.sel] = lastMade;
    if (!rows[ui.sel]) ui.sel = list.length ? list[0].key : '';
  }
  function showDetail() {
    var d = $('libDetail'); if (!d) return;
    var same = showDetail.k === ui.sel, y = d.scrollTop; showDetail.k = ui.sel;
    d.hidden = !rows[ui.sel]; d.innerHTML = rows[ui.sel] ? detailHtml(ui.sel, '') : ''; d.scrollTop = same ? y : 0;
    Array.prototype.forEach.call($('libBody').querySelectorAll('[data-row]'), function (b) { b.classList.toggle('on', b.dataset.row === ui.sel); });
  }

  /* ---------- 완성 ---------- */
  function plain(c) { return String(c['본문'] || '').replace(/^#{1,6}\s*/gm, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/\r\n/g, '\n').trim(); }
  function summary(c, max) {
    var out = '', flat = plain({ '본문': String(c['본문'] || '').replace(/^#{1,6}\s.*$/gm, '') }).replace(/\s+/g, ' '); flat.split(/(?<=[.!?])\s+/).some(function (x) { if (x.length <= 10) return false; if ((out + ' ' + x).length > max) return true; out = (out + ' ' + x).trim(); return false; });
    return out || flat.slice(0, max);
  }
  function hashtags(c, n) { var raw = String(c['태그'] || ''); var t = raw.match(/#[^\s#,]+/g) || raw.split(/[,\s]+/).filter(Boolean).map(function (x) { return '#' + x; }); return t.filter(function (x, i) { return t.indexOf(x) === i; }).slice(0, n); }
  var noHash = function (s) { return String(s || '').replace(/#[^\s#]+/g, '').replace(/[ \t]{2,}/g, ' ').trim(); };
  var COPY = {
    title: ['제목', titleOf],
    tags: ['태그', function (c) { return String(c['태그'] || ''); }],
    insta: ['인스타 글', function (c) { return titleOf(c) + '\n\n' + summary(c, 220) + '\n\n📞 상담: 031-949-8969 (하이탑부동산)\n자세한 글은 프로필 링크의 블로그에서!\n\n' + hashtags(c, 15).join(' '); }],
    facebook: ['페이스북 글', function (c) { var u = /^https:\/\/blog\.naver\.com\//.test(c['발행URL'] || '') ? c['발행URL'] : 'https://blog.naver.com/newpajucity'; return titleOf(c) + '\n\n' + summary(c, 260) + '\n\n👉 자세한 내용은 블로그에서 확인하세요\n' + u + '\n\n📞 상담 문의: 하이탑부동산 031-949-8969\n\n' + hashtags(c, 5).join(' '); }],
    ytTitle: ['쇼츠 제목', function (c) { return titleOf(c).slice(0, 80) + ' #shorts'; }],
    ytDesc: ['쇼츠 설명', function (c) { return summary(c, 160) + '\n\n자세한 내용은 블로그에서 확인하세요.\n하이탑부동산 · 파주 운정 23년\n☎ 031-949-8969\n블로그: blog.naver.com/newpajucity\n\n' + hashtags(c, 8).join(' '); }],
    // 네이버 클립 태그는 5개까지
    clip: ['클립 문구', function (c) {
      var all = hashtags(c, 30), tags = all.slice(0, 3).concat(['#파주부동산', '#하이탑부동산', '#운정'], all.slice(3)); tags = tags.filter(function (x, i) { return tags.indexOf(x) === i; }).slice(0, 5);
      return noHash(titleOf(c)).slice(0, 60) + '\n' + noHash(summary(c, 90)) + '\n\n📞 하이탑부동산 031-949-8969\n' + tags.join(' '); }]
  };
  async function copy(text, msg) {
    var ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { var a = document.createElement('textarea'); a.value = text; a.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(a); a.select(); ok = document.execCommand('copy'); a.remove(); }
    toast(ok ? msg : '복사가 막혔어요. 아래 본문 보기에서 직접 복사해 주세요'); return ok;
  }
  function cp(k, label, main) { return '<button type="button" class="' + (main ? 'main' : 'ghost') + '" data-act="copy" data-copy="' + k + '">' + label + '</button>'; }

  function renderDone() {
    var v = $('view-done');
    if (!S.loaded) { v.innerHTML = loadingHtml; return; }
    var rd = readyCards(), dn = doneCards(), c = current();
    var h = '';
    var few = rd.slice(0, PER), cut = !ui.allReady && rd.length > PER && (!c || published(c) || few.indexOf(c) >= 0);
    h += '<div class="cols done"><section class="col-ready"><h1 class="side-t">올릴 글 ' + rd.length + '</h1><div class="list ready-list">' +
      (rd.length ? (cut ? few : rd).map(function (x) { return readyRow(x, !!c && c.id === x.id); }).join('') + (cut ? '<button type="button" class="more" data-act="allReady">나머지 ' + (rd.length - PER) + '건 보기</button>' : '') : '<div class="empty">아직 올릴 글이 없어요.</div>') + '</div>';
    if (dn.length) {
      h += '<details class="posted"' + (c && published(c) || ui.posted ? ' open' : '') + '><summary>올린 기록 ' + dn.length + '</summary><div class="recent">' + dn.slice(0, 30).map(function (x) {
        return '<button type="button" data-act="openDone" data-id="' + esc(x.id) + '"><span>' + esc(shortDate(x['발행일']) || '날짜 없음') + '</span><span>' + esc(titleOf(x)) + '</span></button>'; }).join('') + '</div></details>';
    }
    h += '</section>' + (c ? panel(c) : ui.doneId ? '<div class="panel empty">선택한 원고를 찾지 못했거나 본문이 아직 없어요. <a class="ghost" href="./content-board.html#card=' + encodeURIComponent(ui.doneId) + '">해당 카드 확인</a></div>' : '<div class="panel empty">오늘 화면에서 소재를 하나 골라 보세요.</div>') + '</div>';
    v.innerHTML = h;
    var pd = v.querySelector('.posted'); if (pd) pd.addEventListener('toggle', function () { ui.posted = pd.open; });
    if (c) { seen(c.id); loadThumbs(c); }
  }

  /* 올리기 전 확인할 것: 체크한 표시는 이 브라우저에만 남습니다 (저장된 글은 바꾸지 않음) */
  var CHK = 'hitop_room_checks_v1';
  function checkLines(c) { return V.strip(c['확인포인트']).split(/\r?\n/).map(function (l) { return l.replace(/^\s*(\d+[.)]|[-*•□☐✔✅])\s*/, '').trim(); }).filter(Boolean); }
  function checkState() { if (!checkState.v) { try { checkState.v = JSON.parse(localStorage.getItem(CHK) || '{}') || {}; } catch (e) { checkState.v = {}; } } return checkState.v; }
  function setCheck(id, line, on) {
    var st = checkState(), a = (st[id] || []).filter(function (x) { return x !== line; }); if (on) a.push(line); st[id] = a;
    Object.keys(st).forEach(function (k) { if (!st[k].length || (S.cards.length && !S.cards.some(function (c) { return c.id === k; }))) delete st[k]; });
    try { localStorage.setItem(CHK, JSON.stringify(st)); } catch (e) {}
  }
  // 긴 주소는 '근거 보기' 링크로 줄여서 보여 줍니다
  function checkHtml(l) {
    var urls = l.match(/https?:\/\/[^\s<>"']+/g) || [], text = l.replace(/https?:\/\/[^\s<>"']+/g, '').replace(/\s*(→|->|:|\(\s*\))\s*$/, '').trim();
    return esc(text || '근거 확인') + urls.map(function (u) { return ' <a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">근거 보기</a>'; }).join('');
  }
  function leftText(c) { var ls = checkLines(c), a = checkState()[c.id] || [], n = ls.filter(function (l) { return a.indexOf(l) < 0; }).length; return n ? n + '개 남음' : '모두 확인했어요'; }

  /* 검사 결과: 신호 한 줄 + 이유 + 고친 곳. 근거 목록은 접어 둡니다 */
  function reviewHtml(c, lines, on) {
    var g = V.signal(c), pub = published(c), li = function (a) { return '<ul>' + a.map(function (l) { return '<li>' + checkHtml(l) + '</li>'; }).join('') + '</ul>'; };
    var say = g.level === 'stop' ? '아래를 고치기 전에는 올리지 마세요' : g.level === 'look' ? '아래만 한 번 보시고 괜찮으면 올리세요' : g.level === 'none' ? (g.review ? '글이 바뀌어서 다시 검사할 차례예요. 1~2시간 안에 끝나요' : '차례가 되면 1시간마다 자동으로 검사해요. 급하면 아래 근거를 직접 확인해 주세요') : g.confirmed ? '소장님이 확인한 글이에요' : '숫자·날짜·법령' + (g.n ? ' ' + g.n + '곳을' : '을') + ' 출처와 맞춰 봤어요';
    var h = '<div class="sig ' + g.level + '"><p class="sig-h"><b>' + SIG[g.level] + '</b><span>' + say + '</span></p>' + (g.confirmed ? '' : (g.stop.length ? li(g.stop) : '') + (g.look.length ? li(g.look) : ''));
    if (!pub && !g.confirmed && g.level !== 'ok') h += '<div class="row"><a class="ghost" href="./content-board.html#card=' + encodeURIComponent(c.id) + '">직접 고치기</a><button type="button" class="ghost" data-act="confirmOk">확인했어요, 올릴게요</button></div>';
    h += '</div>';
    if (g.fixed.length) h += '<details class="fixes" open><summary>AI가 고친 곳 ' + g.fixed.length + '</summary>' + li(g.fixed) + '</details>';
    if (lines.length) h += '<details class="proof"' + (g.level === 'none' ? ' open' : '') + '><summary>근거 목록 ' + lines.length + ' <span class="left" id="chkLeft"' + (g.level === 'none' ? '' : ' hidden') + '>' + leftText(c) + '</span></summary><div class="checks">' + lines.map(function (l, i) { return '<label><input type="checkbox" data-check="' + i + '"' + (on.indexOf(l) >= 0 ? ' checked' : '') + '><span>' + checkHtml(l) + '</span></label>'; }).join('') + '</div></details>';
    return h;
  }

  function panel(c) {
    var m = media(c), ph = photos(c), sl = slides(c), rw = rewriting(c), ch = ui.channel, pub = published(c);
    var auto = !!pickDate(c), show = '', up = '', row = function (x) { return '<div class="row">' + x + '</div>'; };
    var doneBtn = pub ? '' : '<button type="button" class="okbtn" data-act="markDone">올렸어요</button>';
    if (ch === 'blog') {
      show = ph.length ? '<div class="thumbs">' + ph.map(function (f) { return '<div data-file="' + esc(f.fileId) + '">사진</div>'; }).join('') + '</div>' : '<p class="sub">' + (auto ? '사진은 글이 끝난 뒤 1시간 안에 자동으로 붙어요.' : '이 글에는 사진이 없어요.') + '</p>';
      up = row('<button type="button" class="main" data-act="copyBody"' + (rw ? ' disabled' : '') + '>본문 복사하고 네이버 열기</button><button type="button" class="ghost" data-act="zip" data-kind="photos"' + (ph.length ? '' : ' disabled') + '>사진 ' + ph.length + '장 받기</button>' + cp('title', '제목 복사') + cp('tags', '태그 복사') + doneBtn);
    } else if (ch === 'insta') {
      if (sl.length || m.reel) {
        show = (sl.length ? '<div class="thumbs tall">' + sl.map(function (f, i) { return '<div data-file="' + esc(f.fileId) + '">' + (i + 1) + '</div>'; }).join('') + '</div>' : '') +
          (m.reel ? '<div id="vbox"><button type="button" class="ghost" data-act="play" data-kind="reel">릴스 미리보기</button></div>' : '');
        up = row((m.reel ? '<button type="button" class="main" data-act="save" data-kind="reel">릴스 받기</button>' : '') + (sl.length ? '<button type="button" class="' + (m.reel ? 'ghost' : 'main') + '" data-act="zip" data-kind="slides">카드뉴스 ' + sl.length + '장 받기</button>' : '')) +
          row(cp('insta', '인스타 글 복사') + '<a class="ghost" href="https://www.instagram.com/newpajucity/" target="_blank" rel="noopener">인스타 열기</a>') +
          row(cp('facebook', '페이스북 글 복사') + '<a class="ghost" href="https://www.facebook.com/newpajucity" target="_blank" rel="noopener">페이스북 열기</a>' + doneBtn);
      } else show = '<p class="sub">' + (auto && !m.done ? '카드뉴스와 릴스는 블로그 사진이 붙은 뒤 1시간 안에 자동으로 생겨요.' : '이 글에는 카드뉴스가 없어요.') + '</p>';
    } else if (m.mp4) {
      show = '<div id="vbox"><button type="button" class="ghost" data-act="play" data-kind="mp4">영상 미리보기</button></div>' +
        (m.yt ? '<p class="sub">유튜브에 올린 것을 확인했어요. <a href="https://youtube.com/shorts/' + esc(m.yt) + '" target="_blank" rel="noopener">보기</a></p>' : '');
      up = row('<button type="button" class="main" data-act="save" data-kind="mp4">영상 받기</button>') +
        row(cp('ytTitle', '쇼츠 제목 복사') + cp('ytDesc', '쇼츠 설명 복사') + '<a class="ghost" href="https://studio.youtube.com/channel/UCzEyJQMtDDpUZHNBLVNTIeQ/videos/upload?d=ud" target="_blank" rel="noopener">유튜브 열기</a>') +
        row(cp('clip', '네이버 클립 문구 복사') + doneBtn) + '<p class="meta">클립은 휴대폰 네이버 블로그 앱에서만 올릴 수 있어요</p>';
    } else show = '<p class="sub">' + (auto ? '쇼츠 영상은 블로그 사진이 붙은 뒤 1시간 안에 자동으로 생겨요.' : '이 글에는 영상이 없어요.') + '</p>';

    var lines = checkLines(c), on = checkState()[c.id] || [], n = 0;
    var head = function (t, extra) { n++; return '<h2>' + n + '. ' + t + (extra || '') + '</h2>'; };
    return '<article class="panel"><div class="phead"><h1>' + esc(titleOf(c)) + '</h1><div class="pact"><a class="txt" href="./content-board.html#card=' + encodeURIComponent(c.id) + '">직접 고치기</a>' +
      (pub ? '' : '<button type="button" class="txt" data-act="redraft"' + (rw ? ' disabled' : '') + '>다시 써줘</button><button type="button" class="txt dim" data-act="drop">안 쓸래요</button>') + '</div></div>' +
      (pub ? '<p class="sub">' + esc(shortDate(c['발행일'])) + '에 올렸어요.' + (isHttp(c['발행URL']) ? ' <a href="' + esc(c['발행URL']) + '" target="_blank" rel="noopener">올린 글 보기</a>' : '') + '</p>' : rw ? '<p class="sub">다시 쓰는 중이에요. 보통 10~20분 걸려요.</p>' : '') +
      '<div class="seg" role="group" aria-label="올릴 곳">' + [['blog', '블로그'], ['insta', '인스타·페북'], ['shorts', '유튜브·클립']].map(function (x) { return '<button type="button" data-channel="' + x[0] + '" aria-pressed="' + (ch === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div>' +
      (rw || pub ? '' : head('올리기 전 검사') + reviewHtml(c, lines, on)) +
      head(ch === 'blog' ? '사진과 본문' : ch === 'insta' ? '카드뉴스와 릴스' : '영상') + show +
      (ch === 'blog' ? '<p class="peek">' + esc(summary(c, 170)) + '</p>' : '') + '<details class="full"><summary>본문 전체 보기</summary><pre>' + esc(plain(c)) + '</pre></details>' +
      (up ? head('올리기') + (!pub && !rw && V.signal(c).level === 'stop' ? '<p class="sub">빨간불이 풀리면 올리기 버튼이 나와요.</p>' : '<div class="ups">' + up + '</div>') : '') + '</article>';
  }
  async function image(f) {
    if (!imgCache[f]) { var r = await board('getImage', { fileId: f }); if (!/^data:image\//.test(r.dataUrl || '')) throw new Error('사진을 읽지 못했어요'); imgCache[f] = { url: r.dataUrl, name: r.name }; }
    return imgCache[f];
  }
  async function loadThumbs(c) {
    var cells = Array.prototype.slice.call($('view-done').querySelectorAll('[data-file]'));
    for (var i = 0; i < cells.length; i++) { if (!cells[i].isConnected) return; try { var d = await image(cells[i].dataset.file); cells[i].innerHTML = '<img alt="사진 ' + (i + 1) + '" src="' + d.url + '">'; } catch (e) { cells[i].textContent = '못 불러옴'; } }
  }
  function saveBlob(blob, name) { var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000); }
  function fileName(s) { return String(s || '콘텐츠').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 50); }
  async function getVideo(c, kind) {
    var id = media(c)[kind]; if (!id) throw new Error('영상이 아직 없어요');
    if (video.id !== id) { toast('영상을 불러오는 중이에요'); var r = await board('studioGetAsset', { id: c.id, fileId: id }); var b = await (await fetch(r.dataUrl)).blob(); if (video.url) URL.revokeObjectURL(video.url); video = { id: id, blob: b, url: URL.createObjectURL(b) }; }
    return video;
  }
  // 압축 없는 zip (사진은 이미 압축돼 있음)
  var crcT = null;
  function crc32(u) { if (!crcT) { crcT = []; for (var n = 0; n < 256; n++) { var k = n; for (var j = 0; j < 8; j++) k = k & 1 ? 0xEDB88320 ^ (k >>> 1) : k >>> 1; crcT[n] = k >>> 0; } } var c = 0xFFFFFFFF; for (var i = 0; i < u.length; i++) c = crcT[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zip(list) {
    var parts = [], dir = [], off = 0, enc = new TextEncoder();
    list.forEach(function (f) {
      var nm = enc.encode(f.name), crc = crc32(f.data), h = new DataView(new ArrayBuffer(30)), d = new DataView(new ArrayBuffer(46));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(12, 33, true); h.setUint32(14, crc, true); h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true); h.setUint16(26, nm.length, true);
      d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); d.setUint16(6, 20, true); d.setUint16(8, 0x800, true); d.setUint16(14, 33, true); d.setUint32(16, crc, true); d.setUint32(20, f.data.length, true); d.setUint32(24, f.data.length, true); d.setUint16(28, nm.length, true); d.setUint32(42, off, true);
      parts.push(h.buffer, nm, f.data); dir.push(d.buffer, nm); off += 30 + nm.length + f.data.length;
    });
    var size = dir.reduce(function (s, x) { return s + x.byteLength; }, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, list.length, true); e.setUint16(10, list.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
    return new Blob(parts.concat(dir, [e.buffer]), { type: 'application/zip' });
  }

  /* ================= 만들기 ================= */
  function reasonOf(c) { return String(c['추천이유'] || '').replace(OLD_REASON, ''); }
  // 카드에 '오늘의 글' 표시를 하고 제작을 시작합니다. 이후는 콘텐츠 보드 자동 진행이 맡습니다.
  async function startCard(id, reason) {
    await board('update', { id: id, '추천이유': ('[오늘의 글 ' + today() + '] ' + (reason || '소장님이 고른 소재')).trim() });
    // 바로 초안을 요청합니다. 원문 읽기를 기다리면 자동 진행 예약이 밀릴 때 몇 시간씩 멈춰 보입니다 (2026-12-26).
    // 사실 확인은 초안 작성 때 검색과, 글이 나온 뒤 '올리기 전 검사'가 맡습니다.
    await board('move', { id: id, '상태': '작업중', requestDraft: true });
  }
  async function makeRow(key) {
    var r = rows[key]; if (!r || busy[key]) return;
    var inSheet = !$('sheetBg').hidden && ui.tab === 'lib';
    busy[key] = true; closeSheet(); render(); toast('만들기를 시작하고 있어요');
    try {
      var id = '', dup = false, res;
      if (r.kind === 'cluster' || (r.kind === 'topic' && S.marksReady)) {
        if (!S.marksReady) throw new Error('선택 기록을 불러오지 못했어요. 새로고침해 주세요');
        var t = r.kind === 'cluster' ? r.c.rep : r.t, more = r.kind === 'cluster' ? r.c.items.slice(1, 5) : [];
        var sum = t.summary || '';
        if (more.length) sum += '\n\n[같은 주제의 다른 소식 (날짜가 늦은 것이 최신)]\n' + more.map(function (x) { return '- ' + x.date + ' ' + x.title + ': ' + String(x.summary || '').slice(0, 400) + (x.sourceUrl ? ' (' + x.sourceUrl + ')' : ''); }).join('\n');
        res = await board('topicMakeCard', { by: '소장님', topic: { key: t.key, origin: t.origin, title: cleanTitle(t.title), summary: sum, howToUse: t.howToUse || '', sourceUrl: t.sourceUrl || '', category: catOf(t), ai: t.ai, date: t.date || '', unverified: t.unverified || '', questions: t.questions || [], parentTitle: t.parentTitle || '', infoId: t.infoId || '', itemIndex: t.itemIndex, newsId: '' } });
        if (res.mark) S.marks[t.key] = res.mark;
        id = res.cardId; dup = !!res.duplicate;
      } else {
        res = await board('create', { card: { '소재제목': r.title.slice(0, 300), '분류': '', '한줄코멘트': '자료에서 고름', '출처링크': /^https:\/\//.test(r.url) ? r.url : '', '제보원문': String((r.all && r.all.body()) || r.body || r.one || '').slice(0, 20000), '채널': '블로그', '형식': '글', '상태': '소재 대기', '등록자': '나', newsId: ('library:' + key).slice(0, 120) } });
        id = (res.card && res.card.id) || res.existingCardId || ''; dup = !!res.duplicate;
      }
      if (!id) throw new Error('카드 번호를 받지 못했어요');
      lastMade = r;
      var old = dup ? S.cards.find(function (c) { return c.id === id; }) : null;
      if (old && hasBody(old)) { ui.tab = 'done'; ui.doneId = id; toast('이미 만들어 둔 글이 있어서 열었어요'); }
      else if (old && pickDate(old) && !published(old)) toast('이미 만들고 있는 소재예요');
      else { await startCard(id, old ? reasonOf(old) : ''); madeIds[key] = id; toast("시작했어요. 10~20분 뒤 '완성' 탭에서 볼 수 있어요"); }
      await reloadCards(); rebuild();
    } catch (e) { toast('시작하지 못했어요: ' + e.message); }
    delete busy[key]; render();
    // 휴대폰에서는 보던 창을 다시 열어 '만드는 중'과 다음에 갈 곳을 보여 줍니다.
    if (inSheet && ui.tab === 'lib') { rows[key] = rows[key] || r; openRow(key); }
  }
  async function hideCluster(key) {
    var r = rows[key]; if (!r || !r.c) return;
    var list = r.c.items.filter(function (t) { return statusOf(t).status !== '선택됨'; });
    closeSheet();
    try {
      var res = await board('topicSetMark', { by: '소장님', marks: list.slice(0, 50).map(function (t) { return { key: t.key, status: '숨김' }; }) });
      (res.marks || []).forEach(function (m) { S.marks[m.key] = m; });
      rebuild(); render(); toast('이 소식은 더 보이지 않아요');
    } catch (e) { toast('숨기지 못했어요: ' + e.message); }
  }

  /* ================= 옆 창 ================= */
  function openSheet(html) { if ($('sheetBg').hidden) lastFocus = document.activeElement; $('sheet').innerHTML = '<button type="button" class="x" data-act="close" aria-label="닫기">×</button>' + html; $('sheetBg').hidden = false; $('sheet').scrollTop = 0; $('sheet').focus(); document.body.style.overflow = 'hidden'; }
  function closeSheet() { if ($('sheetBg').hidden) return; $('sheetBg').hidden = true; document.body.style.overflow = ''; if (lastFocus && lastFocus.isConnected) lastFocus.focus(); }
  function openRow(key) {
    if (!rows[key]) return;
    if (ui.tab === 'lib' && wide.matches) { ui.sel = key; return showDetail(); }
    openSheet(detailHtml(key, ' id="sheetTitle"'));
  }
  function detailHtml(key, idAttr) {
    var r = rows[key];
    var t = r.kind === 'cluster' ? r.c.rep : r.t, h;
    var url = t ? t.sourceUrl : r.url;
    var x = r.all;
    h = (r.c ? tag(r.c.group, groupLabel(r.c.group)) : x ? tag(x.group || 'c-' + x.cat, allLabel(x)) : '') + '<h2' + idAttr + '>' + esc(t ? cleanTitle(t.title) : r.title) + '</h2><p class="meta" style="margin:0">' + esc((x ? [allDate(x.ts), x.who, x.place, x.star ? '별 ' + x.star + '개' : ''] : [t ? shortDate(t.date) : '', t ? t.ai + '이(가) 올림' : host(url)]).filter(Boolean).join(', ')) + '</p>';
    h += '<p>' + esc(x ? String(x.body() || x.one || '내용이 없어요.').trim() : t ? t.summary || '요약이 없어요.' : r.body || r.one || '요약이 없어요.') + '</p>';
    if (!x && t && t.unverified) h += '<div class="caution"><b>확인이 필요해요</b>\n' + esc(t.unverified) + '</div>';
    if (isHttp(url)) h += '<a class="src" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">원문 보기 ↗<small>' + esc(host(url)) + '</small></a>';
    if (r.kind === 'cluster' && r.c.items.length > 1) h += '<h3>같은 소식</h3>' + r.c.items.slice(1).map(function (x) {
      var inner = esc(cleanTitle(x.title)) + '<small>' + esc([shortDate(x.date), x.ai].join(', ')) + '</small>';
      return isHttp(x.sourceUrl) ? '<a class="src" href="' + esc(x.sourceUrl) + '" target="_blank" rel="noopener noreferrer">' + inner + '</a>' : '<div class="src">' + inner + '</div>'; }).join('');
    h += '<div class="actions">' + makeHtml(r) + '</div>';
    return h;
  }
  function openAdd() {
    openSheet('<h2 id="sheetTitle">무엇을 넣을까요?</h2><label for="addText">링크나 글을 그대로 붙여넣으세요</label><textarea id="addText" rows="9" maxlength="40000" placeholder="기사 링크, 블로그 글, 메모 모두 괜찮아요"></textarea><label for="addNote">바라는 점 (비워도 돼요)</label><input type="text" id="addNote" maxlength="300" placeholder="예: 상가 임차인 입장에서 쉽게">' +
      '<div class="actions"><button type="button" class="main" data-act="addMake">바로 콘텐츠로 만들기</button><button type="button" class="ghost" data-act="addKeep">자료로만 보관하기</button></div>');
    $('addText').focus();
  }
  async function submitAdd(keep, btn) {
    var raw = $('addText').value.trim(), note = $('addNote').value.trim(); if (!raw) return toast('링크나 글을 붙여넣어 주세요');
    var m = raw.match(/https?:\/\/[^\s<>"']+/), url = m ? m[0].replace(/^http:/, 'https:') : '', text = (m ? raw.replace(m[0], '') : raw).trim();
    if (!url && text.length < 20) return toast('글이 너무 짧아요. 조금 더 붙여넣어 주세요');
    var first = text.split('\n').map(function (s) { return s.replace(/^[#>*\-\s•·]+/, '').trim(); }).find(function (s) { return s.length >= 4; });
    var title = first ? first.slice(0, 80) : '가져온 소식 · ' + host(url);
    var linkOnly = text.length < 60 && !!url;
    btn.disabled = true;
    try {
      if (keep) {
        var body = [text, note && '바라는 점: ' + note, url].filter(Boolean).join('\n\n');
        await board('createInfo', { info: { type: '리서치', title: title, date: today(), summary: text.slice(0, 1500), body: body, items: [], questions: [] } });
        closeSheet(); toast('자료에 넣었어요'); ui.tab = 'lib'; ui.seg = 'mine'; ui.chip = 'ALL'; await loadAll();
      } else {
        var research = linkOnly ? '' : '=== 가져온 자료 (남의 글·기사 · ' + today() + ') ===\n※ 숫자·날짜·지명·기관·법령 같은 사실만 근거로 쓰고, 문장은 절대 그대로 옮기지 말 것. 새 문장으로 쓰고 출처를 밝힐 것.\n\n' + text + (url ? '\n원문 링크: ' + url : '');
        await board('create', { '소재제목': title, '출처링크': url, '분류': '직접 가져온 소식', '한줄코멘트': note, '채널': '블로그', '형식': '글', '상태': '작업중', '등록자': '나', '리서치자료': research, '추천이유': '[오늘의 글 ' + today() + '] 소장님이 가져온 소식', '초안상태': research ? '대기' : '' });
        closeSheet(); toast(linkOnly ? '넣었어요. 원문을 먼저 읽어야 해서 몇 시간 걸릴 수 있어요' : '시작했어요. 10~20분 뒤 글이 준비돼요'); ui.tab = 'today'; await reloadCards(); render();
      }
    } catch (e) { btn.disabled = false; toast('넣지 못했어요: ' + e.message); }
  }
  function ask(title, label, okText, act, input) {
    openSheet('<h2 id="sheetTitle">' + esc(title) + '</h2>' + (input ? '<label for="askIn">' + esc(label) + '</label><input type="text" id="askIn" maxlength="500">' : '<p>' + esc(label) + '</p>') + '<div class="actions"><button type="button" class="main" data-act="' + act + '">' + esc(okText) + '</button></div>');
    if (input) $('askIn').focus();
  }

  /* ================= 누르기 ================= */
  function current() { return ui.doneId ? S.cards.find(function (x) { return x.id === ui.doneId && hasBody(x); }) : readyCards()[0]; }
  async function act(b) {
    var a = b.dataset.act, c = current(), id = b.dataset.id, r;
    if (a === 'close') return closeSheet();
    if (a === 'refresh') { toast('새로 불러오고 있어요'); S.lib && loadLib(true); return loadAll(); }
    if (a === 'nextPicks') { ui.page++; renderToday(); return window.scrollTo({ top: 0 }); }
    if (a === 'decide') return decide(id, b.dataset.way);
    if (a === 'undoDecide') return S.decided && decide(S.decided.id, 'wait');
    if (a === 'seen') { seen(id); return renderFlow(); }
    if (a === 'make') return makeRow(b.dataset.key);
    if (a === 'hide') return hideCluster(b.dataset.key);
    if (a === 'openDone') { closeSheet(); ui.tab = 'done'; ui.doneId = id; ui.channel = 'blog'; setHash(); render(); return window.scrollTo({ top: 0 }); }
    if (a === 'past') { ui.past = !ui.past; ui.limit = 30; return renderLibBody(); }
    if (a === 'allReady') { ui.allReady = true; return renderDone(); }
    if (a === 'moreRows') { ui.limit += 50; return renderLibBody(); }
    if (a === 'addMake' || a === 'addKeep') return submitAdd(a === 'addKeep', b);
    if (a === 'copy') return copy(COPY[b.dataset.copy][1](c), COPY[b.dataset.copy][0] + '을(를) 복사했어요');
    if (a === 'copyBody') { if (!c) return toast('선택한 원고를 찾지 못했어요'); if (await copy(plain(c), '본문을 복사했어요. 네이버 글쓰기에 붙여넣으세요')) window.open('https://blog.naver.com/GoBlogWrite.naver', '_blank', 'noopener'); return; }
    if (a === 'markDone') return ask('올린 글로 기록할까요?', '올린 글 주소 (몰라도 돼요)', '올렸어요', 'markDone2', true);
    if (a === 'redraft') return ask('어떻게 고쳐 쓸까요?', '한 줄로 적어 주세요 (비우면 새로 써요)', '다시 쓰기', 'redraft2', true);
    if (a === 'drop') return ask('이 글은 안 쓸까요?', '올릴 글 목록에서 빠져요. 글은 지워지지 않고 예전 콘텐츠 보드의 소재 대기에 남아요.', '목록에서 빼기', 'drop2');
    if (a === 'confirmOk') return ask('확인하셨어요?', '이 글을 초록불로 바꾸고 올리기 버튼을 열어요. 글을 고치면 다시 검사해요.', '확인했어요', 'confirmOk2');
    var val = $('askIn') ? $('askIn').value.trim() : '';
    b.disabled = true;
    try {
      if (a === 'retry') { await board('requestRedraft', { id: id }); toast('다시 쓰기를 요청했어요'); await reloadCards(); }
      else if (a === 'play') { r = await getVideo(c, b.dataset.kind); if ($('vbox')) $('vbox').innerHTML = '<video controls autoplay playsinline src="' + r.url + '"></video>'; return; }
      else if (a === 'save') { r = await getVideo(c, b.dataset.kind); saveBlob(r.blob, fileName(titleOf(c)) + (b.dataset.kind === 'reel' ? '_릴스.mp4' : '_쇼츠.mp4')); toast('영상을 받았어요'); }
      else if (a === 'zip') {
        var fs = b.dataset.kind === 'slides' ? slides(c) : photos(c), out = [];
        for (var i = 0; i < fs.length; i++) { toast('사진 준비 중 ' + (i + 1) + ' / ' + fs.length); var im = await image(fs[i].fileId); out.push({ name: (/^\d/.test(fs[i].name || '') ? '' : ('0' + (i + 1)).slice(-2) + '_') + fileName(fs[i].name || im.name || 'image.jpg'), data: new Uint8Array(await (await fetch(im.url)).arrayBuffer()) }); }
        saveBlob(zip(out), fileName(titleOf(c)) + (b.dataset.kind === 'slides' ? '_카드뉴스.zip' : '_사진.zip')); toast('받았어요. 압축을 풀어서 올리세요');
      }
      else if (a === 'markDone2') { var p = { id: c.id, '상태': '발행 완료', '발행일': today() }; if (isHttp(val)) p['발행URL'] = val; await board('move', p); closeSheet(); ui.doneId = ''; toast('올린 글로 기록했어요'); await reloadCards(); }
      else if (a === 'confirmOk2') {
        // 화면에서 본 글과 저장된 글이 같을 때만 확인으로 남깁니다
        var now = (await board('get', { id: c.id })).card, g = V.signal(c);
        if (V.hash(now) !== V.hash(c)) { closeSheet(); toast('그사이 글이 바뀌었어요. 다시 보고 눌러 주세요'); await reloadCards(); return; }
        await board('update', { id: c.id, '확인포인트': V.write(now, { state: 'confirmed', date: today(), stop: g.stop, look: g.look, fixed: g.fixed }) });
        closeSheet(); toast('확인했어요. 이제 올리셔도 돼요'); await reloadCards();
      }
      else if (a === 'drop2') { await board('update', { id: c.id, '추천이유': ('[넘김 ' + today() + '] ' + reasonOf(c)).trim() }); await board('move', { id: c.id, '상태': '소재 대기' }); closeSheet(); ui.doneId = ''; toast('목록에서 뺐어요'); await reloadCards(); }
      else if (a === 'redraft2') {
        var q = { id: c.id }; if (val) q['한줄코멘트'] = val; await board('requestRedraft', q);
        // 새 글에 맞는 사진·영상을 다시 만들도록 자동으로 만든 것만 정리합니다 (콘텐츠 보드의 '다시 써줘'와 같은 방식)
        if (pickDate(c)) { var fl = files(c); for (var k = 0; k < fl.length; k++) { try { await board('deleteImage', { id: c.id, fileId: fl[k].fileId }); } catch (e) {} } try { await board('update', { id: c.id, '대체텍스트': '' }); } catch (e) {} }
        closeSheet(); toast('다시 쓰기를 요청했어요'); await reloadCards();
      }
    } catch (e) { toast(e.message || '처리하지 못했어요'); }
    if (b.isConnected) b.disabled = false;
  }
  function setHash() { try { history.replaceState(null, '', ui.tab === 'today' ? location.pathname : '#' + (ui.tab === 'lib' && ui.seg === 'all' ? 'all' : ui.tab) + (ui.tab === 'done' && ui.doneId ? '&card=' + encodeURIComponent(ui.doneId) + '&channel=' + encodeURIComponent(ui.channel) : '')); } catch (e) {} }

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act],[data-row],[data-tab],[data-seg],[data-chip],[data-channel]');
    if (!b) { if (e.target === $('sheetBg')) closeSheet(); return; }
    var d = b.dataset;
    if (d.act) act(b);
    else if (d.row) openRow(d.row);
    else if (d.tab) { closeSheet(); ui.tab = d.tab; setHash(); render(); window.scrollTo({ top: 0 }); }
    else if (d.seg) { ui.seg = d.seg; ui.chip = 'ALL'; ui.past = false; ui.limit = 30; setHash(); renderLibBody(); if (b.closest('.foot')) window.scrollTo({ top: 0 }); }
    else if (d.chip) { ui.chip = d.chip; ui.limit = 30; renderLibBody(); }
    else if (d.channel) { ui.channel = d.channel; setHash(); renderDone(); }
  });
  document.addEventListener('change', function (e) {
    if (e.target.dataset && e.target.dataset.all) { ui.all[e.target.dataset.all] = e.target.value; ui.limit = 30; var k = e.target.dataset.all; renderLibBody(); var f = $('libBody').querySelector('[data-all=' + k + ']'); if (f) f.focus(); return; }
    var i = e.target.dataset && e.target.dataset.check, c; if (i == null || !(c = current())) return;
    setCheck(c.id, checkLines(c)[+i], e.target.checked); $('chkLeft').textContent = leftText(c);
  });
  document.addEventListener('keydown', function (e) {
    if ($('sheetBg').hidden) return;
    if (e.key === 'Escape') return closeSheet();
    if (e.key === 'Tab') { var f = $('sheet').querySelectorAll('button:not(:disabled),a[href],input,textarea'); if (!f.length) return; var x = f[0], y = f[f.length - 1]; if (e.shiftKey && (document.activeElement === x || document.activeElement === $('sheet'))) { e.preventDefault(); y.focus(); } else if (!e.shiftKey && document.activeElement === y) { e.preventDefault(); x.focus(); } }
  });
  // 다른 창을 보다 돌아오면 바로 진행을 확인합니다.
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && pollTimer && $('sheetBg').hidden) reloadCards(); });
  $('refreshBtn').addEventListener('click', function () { act({ dataset: { act: 'refresh' } }); });
  $('addBtn').addEventListener('click', openAdd);

  var hs = (location.hash || '').slice(1); if (hs === 'lib' || hs === 'done') ui.tab = hs;
  if (hs === 'all') { ui.tab = 'lib'; ui.seg = 'all'; }
  if (hs.indexOf('done&') === 0) {
    var dp = new URLSearchParams(hs.slice(5)), card = dp.get('card'), channel = dp.get('channel');
    ui.tab = 'done';
    if (card) ui.doneId = card;
    if (['blog', 'insta', 'shorts'].indexOf(channel) >= 0) ui.channel = channel;
  }
  render(); loadAll();
})();
