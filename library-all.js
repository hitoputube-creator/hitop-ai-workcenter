/* 자료 전체 목록 (2026-12-22) — 보기 전용. 저장·숨김·삭제 기능이 없습니다.
 * 내 자료 + AI 수집함 + 정보함 + 오픈소스를 빠짐없이 한 줄씩 보여 줍니다.
 * AI 수집함에서 '내 자료'로 복사된 같은 글(card-aiinbox-<id>)만 한 줄로 셉니다. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var isHttp = function (u) { return /^https?:\/\/[^\s]+$/i.test(String(u || '')); };
  var host = function (u) { try { return new URL(u).host.replace(/^www\./, ''); } catch (e) { return ''; } };
  var HUB_URL = 'https://script.google.com/macros/s/AKfycby86L-8Eb27X_ahB6gV9Rlh5-gvM9oT04vgPp5HVSvJ-D9N7CFeCy8TAUo16o7E5l2B/exec';
  var PER = 100, all = [], view = [], page = 0, lastFocus = null, other = 0, sub = '', cat = '', mode = location.hash === '#ai' ? 'ai' : 'news';
  var R = window.HitopTopicRules, C = window.HitopRoomCore;
  var CATS = window.HitopAiInbox.CATEGORIES;
  function catId(v) { return window.HitopAiInbox.categoryId(v) || 'ops'; }

  async function getJson(url, opt) {
    var ctrl = new AbortController(), t = setTimeout(function () { ctrl.abort(); }, 45000);
    try { var r = await fetch(url, Object.assign({ signal: ctrl.signal }, opt || {})); if (!r.ok) throw new Error('HTTP ' + r.status); var d = await r.json(); if (!d || d.ok !== true) throw new Error((d && d.error) || 'FAILED'); return d; } finally { clearTimeout(t); }
  }
  function ls(k) { try { return (localStorage.getItem(k) || '').trim(); } catch (e) { return ''; } }
  async function loadHub() {
    var url = ls('hitop_gas_url') || HUB_URL, token = ls('hitop_action_sync_token_v1');
    if (!token) { var st = await window.HitopHubSync.getCloudState(HUB_URL); if (st.creds) { url = st.creds.gasUrl; token = st.creds.syncToken; } }
    if (!token) throw new Error('연결키 없음');
    var u = new URL(url); u.searchParams.set('token', token);
    return (await getJson(u.toString(), { cache: 'no-store' })).cards || [];
  }
  async function loadInfo() {
    var url = ls('hitop_cb_gas_url_v1'), token = ls('hitop_cb_token_v1');
    if (!url || !token) { var r = await hitopWcAuthClient.auth.getUser(); var m = r.data.user.user_metadata.content_board || {}; url = m.gasUrl; token = m.syncToken; }
    if (!url || !token) throw new Error('연결키 없음');
    return (await getJson(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'listInfo', token: token }) })).items || [];
  }
  async function loadInbox() {
    var s = await hitopWcAuthClient.auth.getSession();
    var r = await window.HitopAiInbox.call({ action: 'list', auth: s.data && s.data.session ? s.data.session.access_token : '' }, 45000);
    if (!r || !r.ok) throw new Error('FAILED'); return r.items || [];
  }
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
  function time(v) { var n = Number(v); if (n > 1e11) return n; var t = Date.parse(v); return isNaN(t) ? 0 : t; }
  function dayOf(ts) { return ts ? new Date(ts + 324e5).toISOString().slice(0, 10) : ''; }
  function dayLabel(d) { if (!d) return '날짜 없음'; var p = d.split('-').map(Number); return p[0] + '년 ' + p[1] + '월 ' + p[2] + '일 (' + '일월화수목금토'[new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay()] + ')'; }

  async function load() {
    $('list').innerHTML = '<div class="empty"><div class="spin" style="margin:0 auto 12px"></div>자료가 많아서 조금 걸려요</div>'; $('pager').hidden = true;
    var fail = [], g = function (name, p) { return p.catch(function (e) { fail.push(name); console.warn(name, e); return []; }); };
    var r = await Promise.all([g('내 자료', loadHub()), g('AI 수집함', loadInbox()), g('정보함', loadInfo()), g('오픈소스', window.HitopOpenSourceStore.list().then(function (x) { return x.items || []; }))]);
    var out = [], copied = {}, agent = {};
    r[1].forEach(function (x) { agent[String(x.id).replace(/[^A-Za-z0-9_-]/g, '')] = x.agent; });
    r[0].forEach(function (c) {
      var m = String(c.id).match(/^card-aiinbox-(.+)$/); if (m) copied[m[1]] = 1;
      var memoWho = (String(c.memo || '').match(/AI가 올린 자료 · (.+?)이\(가\)/) || [])[1];
      out.push({ cat: catId(c.category), place: '내 자료', who: m ? agent[m[1]] || memoWho || 'AI' : '소장님', title: c.title, one: c.oneLiner, url: c.sourceUrl, ts: time(c.createdAt), star: Number(c.rating) || 0, body: function () { return original(c) || c.draft || c.oneLiner; }, text: [c.oneLiner, c.draft, c.memo].join(' ') });
    });
    r[1].forEach(function (x) {
      if (copied[String(x.id).replace(/[^A-Za-z0-9_-]/g, '')]) return;
      var b = [x.summary, x.comments && '댓글 요점\n' + x.comments, x.howToUse && '활용법\n' + x.howToUse, x.caution && '주의\n' + x.caution].filter(Boolean).join('\n\n');
      out.push({ cat: catId(x.category), place: 'AI 수집함', who: x.agent || 'AI', title: x.title, one: x.summary, url: x.sourceUrl, ts: time(x.createdAt), star: Number(x.rating) || 0, body: function () { return b; }, text: b });
    });
    R.fromInfo(r[2]).forEach(function (t) {
      out.push({ cat: 'realestate', topic: t, place: '정보함', who: t.ai, title: t.title, one: t.summary, url: t.sourceUrl, ts: time(t.date), star: 0, body: function () { return [t.summary, t.unverified && '확인이 필요해요\n' + t.unverified].filter(Boolean).join('\n\n'); }, text: t.summary + ' ' + t.parentTitle });
    });
    r[3].forEach(function (o) {
      var b = [o.summary, Array.isArray(o.features) ? o.features.join('\n') : '', o.howToUse && '활용법\n' + o.howToUse].filter(Boolean).join('\n\n');
      out.push({ cat: 'ai', place: '오픈소스', who: o.addedBy || '자동 수집', title: (o.koTitle || o.name || '') + (o.koTitle && o.name ? ' (' + o.name + ')' : ''), one: o.highlight || o.summary, url: o.url, ts: time(o.date), star: 0, body: function () { return b; }, text: b });
    });
    out.forEach(function (x) {
      if (x.cat !== 'realestate') x.group = '';
      else if (x.topic) x.group = newsGroup(x.topic, x.topic.autoCategory);
      // 내 자료의 부동산 칸에는 AI 도구·기획 자료가 많이 섞여 있어 AI 파트로 보냅니다
      else if (x.place === '내 자료' && RE_AI_ITEM.test(x.title)) x.group = '';
      else x.group = newsGroup({ origin: 'inbox', title: String(x.title || ''), summary: String(x.one || ''), sourceUrl: x.url || '', ai: x.who });
    });
    out.forEach(function (x) { x.title = String(x.title || '(제목 없음)'); x.one = String(x.one || '').replace(/\s+/g, ' ').trim(); x.sub = window.HitopLibraryCats.subOf(x.group || x.cat, x.title, x.one); x.hay = [x.title, x.text, x.url, x.who].join(' ').toLowerCase(); });
    all = out;
    drawFilters();
    $('total').textContent = '모두 ' + all.length.toLocaleString() + '건이에요. 숨긴 자료 없이 다 보여요.';
    $('notice').hidden = !fail.length; $('notice').textContent = fail.join(', ') + '을(를) 불러오지 못해 빠져 있어요. 새로고침을 눌러 주세요.';
    if (fail.length) $('total').textContent = '지금 ' + all.length.toLocaleString() + '건을 불러왔어요.';
    apply();
  }
  // 모든 자료는 부동산 아니면 AI, 둘 중 한 파트에 꼭 들어갑니다.
  function pool(m) { return all.filter(function (x) { return ((m || mode) === 'news') === !!x.group; }); }
  function drawFilters() {
    var src = pool();
    $('nNews').textContent = pool('news').length.toLocaleString(); $('nAi').textContent = pool('ai').length.toLocaleString();
    document.querySelectorAll('[data-mode]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.mode === mode)); });
    var tally = function (k) { var o = {}; src.forEach(function (x) { o[x[k]] = (o[x[k]] || 0) + 1; }); return o; };
    var fill = function (id, label, o) { var keep = $(id).value; $(id).innerHTML = '<option value="">' + label + '</option>' + Object.keys(o).sort(function (a, b) { return o[b] - o[a]; }).map(function (k) { return '<option value="' + esc(k) + '">' + esc(k) + ' (' + o[k] + ')</option>'; }).join(''); $(id).value = o[keep] ? keep : ''; };
    fill('fPlace', '모든 보관함', tally('place')); fill('fWho', '올린 사람 전체', tally('who'));
  }
  function keyOf(x) { return mode === 'news' ? x.group : x.cat; }
  function apply() {
    var w = $('q').value.trim().toLowerCase().split(/\s+/).filter(Boolean), p = $('fPlace').value, o = $('fWho').value, s = $('fSort').value;
    // 분야 버튼의 숫자는 다른 조건(검색·보관함·올린 사람)을 먼저 적용한 결과입니다.
    var hit = function (x) { return w.every(function (k) { return x.hay.indexOf(k) >= 0; }); };
    var base = pool().filter(function (x) { return (!p || x.place === p) && (!o || x.who === o) && hit(x); }), n = {};
    other = w.length ? pool(mode === 'news' ? 'ai' : 'news').filter(hit).length : 0;
    base.forEach(function (x) { var k = keyOf(x); n[k] = (n[k] || 0) + 1; });
    $('cats').innerHTML = [{ id: '', label: '전체' }].concat(mode === 'news' ? C.GROUPS : CATS.map(function (c) { return c.id === 'realestate' ? { id: c.id, label: '부동산용 도구' } : c; })).map(function (c) { return '<button type="button" class="chip" data-cat="' + c.id + '" aria-pressed="' + (cat === c.id) + '">' + esc(c.label) + ' ' + (c.id ? n[c.id] || 0 : base.length) + '</button>'; }).join('');
    var inCat = base.filter(function (x) { return !cat || keyOf(x) === cat; }), sn = {};
    inCat.forEach(function (x) { sn[x.sub] = (sn[x.sub] || 0) + 1; });
    var names = cat ? window.HitopLibraryCats.namesOf(cat).filter(function (k) { return sn[k] || k === sub; }) : [];
    $('subs').hidden = names.length < 2;
    $('subs').innerHTML = $('subs').hidden ? '' : [''].concat(names).map(function (k) { return '<button type="button" class="chip" data-sub="' + esc(k) + '" aria-pressed="' + (sub === k) + '">' + esc(k || '모두') + ' ' + (k ? sn[k] || 0 : inCat.length) + '</button>'; }).join('');
    view = inCat.filter(function (x) { return !sub || x.sub === sub; });
    view.sort(s === 'old' ? function (a, b) { return (a.ts || 9e15) - (b.ts || 9e15); } : s === 'star' ? function (a, b) { return b.star - a.star || b.ts - a.ts; } : s === 'name' ? function (a, b) { return a.title.localeCompare(b.title, 'ko'); } : function (a, b) { return b.ts - a.ts; });
    page = 0; draw();
  }
  function draw() {
    var pages = Math.max(1, Math.ceil(view.length / PER)), from = page * PER, h = '', last = null, byDay = /new|old/.test($('fSort').value);
    view.slice(from, from + PER).forEach(function (x, i) {
      var d = dayOf(x.ts); if (byDay && d !== last) { last = d; h += '<div class="day">' + dayLabel(d) + '</div>'; }
      h += '<button type="button" class="item" data-i="' + (from + i) + '"><span class="t">' + esc(x.title) + '</span>' + (x.one ? '<span class="s">' + esc(x.one.slice(0, 160)) + '</span>' : '') + '<span class="m">' + esc([x.sub && x.sub !== '그 밖' ? x.sub : '', x.place, x.who, x.star ? '별 ' + x.star + '개' : '', byDay ? '' : d, host(x.url)].filter(Boolean).join(', ')) + '</span></button>';
    });
    $('list').innerHTML = h || '<div class="empty">맞는 자료가 없어요. 다른 낱말로 찾아보세요.</div>';
    $('count').textContent = view.length ? view.length.toLocaleString() + '건 중 ' + (from + 1) + '~' + Math.min(from + PER, view.length) + '번째' : '0건';
    if (other) $('count').innerHTML = esc($('count').textContent) + ' <button type="button" class="link" data-other>' + (mode === 'news' ? 'AI' : '부동산') + ' 쪽에도 ' + other.toLocaleString() + '건 있어요</button>';
    $('pager').hidden = pages < 2;
    $('pager').innerHTML = '<button type="button" class="ghost" data-go="-1"' + (page ? '' : ' disabled') + '>이전</button><select aria-label="페이지 고르기">' + Array.from({ length: pages }, function (_, i) { return '<option value="' + i + '"' + (i === page ? ' selected' : '') + '>' + (i + 1) + ' / ' + pages + '</option>'; }).join('') + '</select><button type="button" class="ghost" data-go="1"' + (page < pages - 1 ? '' : ' disabled') + '>다음</button>';
  }
  function go(n) { page = n; draw(); window.scrollTo({ top: 0 }); }
  function close() { $('sheetBg').hidden = true; document.body.style.overflow = ''; if (lastFocus && lastFocus.isConnected) lastFocus.focus(); }
  $('list').addEventListener('click', function (e) {
    var b = e.target.closest('[data-i]'); if (!b) return; var x = view[+b.dataset.i]; lastFocus = b;
    $('sheet').innerHTML = '<button type="button" class="x" aria-label="닫기">×</button><h2 id="sheetTitle">' + esc(x.title) + '</h2><p class="meta" style="margin:0">' + esc([dayLabel(dayOf(x.ts)), x.place, x.who].join(', ')) + '</p><p>' + esc(x.body() || x.one || '내용이 없어요.') + '</p>' + (isHttp(x.url) ? '<a class="src" href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer">원문 보기 ↗<small>' + esc(host(x.url)) + '</small></a>' : '');
    $('sheetBg').hidden = false; $('sheet').scrollTop = 0; $('sheet').focus(); document.body.style.overflow = 'hidden';
  });
  $('sheetBg').addEventListener('click', function (e) { if (e.target === $('sheetBg') || e.target.closest('.x')) close(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('sheetBg').hidden) close(); });
  $('pager').addEventListener('click', function (e) { var b = e.target.closest('[data-go]'); if (b) go(page + Number(b.dataset.go)); });
  $('pager').addEventListener('change', function (e) { go(Number(e.target.value)); });
  var t; $('q').addEventListener('input', function () { clearTimeout(t); t = setTimeout(apply, 150); });
  ['fPlace', 'fWho', 'fSort'].forEach(function (id) { $(id).addEventListener('change', apply); });
  $('cats').addEventListener('click', function (e) { var b = e.target.closest('[data-cat]'); if (!b) return; cat = b.dataset.cat; sub = ''; apply(); var n = $('cats').querySelector('[data-cat="' + cat + '"]'); if (n) n.focus(); });
  $('subs').addEventListener('click', function (e) { var b = e.target.closest('[data-sub]'); if (!b) return; sub = b.dataset.sub; apply(); var n = $('subs').querySelector('[aria-pressed=true]'); if (n) n.focus(); });
  $('modes').addEventListener('click', function (e) {
    var b = e.target.closest('[data-mode]'); if (!b || b.dataset.mode === mode) return;
    mode = b.dataset.mode; cat = ''; sub = '';
    try { history.replaceState(null, '', mode === 'ai' ? '#ai' : location.pathname); } catch (e2) {}
    drawFilters(); if (all.length) apply();
  });
  $('count').addEventListener('click', function (e) { if (e.target.closest('[data-other]')) document.querySelector('[data-mode="' + (mode === 'news' ? 'ai' : 'news') + '"]').click(); });
  $('refreshBtn').addEventListener('click', load);
  load();
})();
