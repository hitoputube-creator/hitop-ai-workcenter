/* 나두한다 AI 작업실 (2026-12-24)
 * 주제 하나 = nadu_contents 한 줄. 영상·스레드·블로그·클립을 한 카드에서 보고, 복사하고, 올린 것을 완료로 넘긴다.
 * - 글과 상태: Supabase nadu_contents (관리자만) / 영상·이미지: 구글 드라이브(파일 ID만 저장)
 * - 블로그·유튜브는 공개 글 목록(data/content-calendar-feed.json, 1시간마다 갱신)에서 제목을 찾아 자동으로 '올림' 처리
 * - 스레드·클립에서 [올렸어요]를 누르면 콘텐츠 달력에도 같이 기록
 */
(function () {
  'use strict';
  var FEEDS = ['https://raw.githubusercontent.com/hitoputube-creator/hitop-ai-workcenter/main/data/content-calendar-feed.json', './data/content-calendar-feed.json'];
  var WRITE_URL = 'https://blog.naver.com/romangdreamlife?Redirect=Write';
  var BLOG_URL = 'https://blog.naver.com/romangdreamlife';
  var CHS = [['shorts', '유튜브'], ['reels', '인스타'], ['fb', '페이스북'], ['threads', '스레드'], ['blog', '블로그'], ['clip', '클립']];
  var CNAME = {}; CHS.forEach(function (c) { CNAME[c[0]] = c[1]; });
  var STATE = { todo: '올릴 것', scheduled: '예약됨', posted: '올림', skip: '안 올림', check: '확인 필요', none: '기록 없음' };
  var S = { rows: [], feed: [], tab: 'ready', id: null, seg: 'video', fix: false, loaded: false };

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]; }); }
  function url(u) { u = String(u || '').trim(); return /^https?:\/\//i.test(u) ? u : ''; }
  function today() { return new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10); }
  function md(d) { var a = String(d || '').slice(0, 10).split('-'); return a.length === 3 ? (+a[1]) + '월 ' + (+a[2]) + '일' : ''; }
  function sb() { try { return hitopWcAuthClient; } catch (e) { return null; } }
  function toast(t) { var e = $('toast'); e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { e.hidden = true; }, 2400); }
  function notice(t) { $('notice').textContent = t || ''; $('notice').hidden = !t; }

  /* ── 상태 계산 ── */
  function chState(r, k) {
    var c = (r.channels || {})[k] || {}, st = c.state || 'todo';
    if (st === 'scheduled' && c.date && c.date < today()) st = 'check';
    return st;
  }
  function closed(st) { return st === 'posted' || st === 'skip' || st === 'none'; }
  function allClosed(r) { return CHS.every(function (c) { return closed(chState(r, c[0])); }); }
  function hasVideo(r) { return !!(r.video && r.video.driveId); }
  function stale(r) { return Date.now() - new Date(r.updated_at).getTime() > 24 * 36e5; }
  function row(id) { return S.rows.filter(function (r) { return r.id === id; })[0]; }
  function listOf(tab) { return S.rows.filter(function (r) { return r.status === tab; }); }

  /* ── 불러오기 ── */
  async function load() {
    var c = sb(); if (!c) { notice('로그인 확인이 안 됐어요. 새로고침해 주세요.'); return; }
    var r = await c.from('nadu_contents').select('*').neq('status', 'archived').order('updated_at', { ascending: false });
    if (r.error) { notice('글을 불러오지 못했어요: ' + r.error.message); return; }
    notice(''); S.rows = r.data || []; S.loaded = true;
    // 완료 칸은 올린 날짜가 최근인 것부터
    S.rows.sort(function (a, b) { return a.status === 'done' && b.status === 'done' ? String(b.done_at).localeCompare(String(a.done_at)) : 0; });
  }
  async function loadFeed() {
    for (var i = 0; i < FEEDS.length; i++) {
      try { var res = await fetch(FEEDS[i] + '?t=' + Date.now(), { cache: 'no-store' }); if (!res.ok) continue; var j = await res.json(); S.feed = (j.items || []).filter(function (x) { return x.page === 'nadu'; }); return; } catch (e) { /* 다음 주소 */ }
    }
  }

  /* 최신 줄을 다시 읽고 채널 상태만 바꾼다 (Claude가 같은 때 고친 내용을 덮지 않게) */
  async function setChannel(id, k, val) {
    var c = sb(), cur = await c.from('nadu_contents').select('channels,status,done_at').eq('id', id).single();
    if (cur.error) { toast('저장하지 못했어요: ' + cur.error.message); return false; }
    var channels = Object.assign({}, cur.data.channels); channels[k] = val;
    var patch = { channels: channels, updated_at: new Date().toISOString() };
    if (allClosed({ channels: channels })) { patch.status = 'done'; patch.done_at = cur.data.done_at || new Date().toISOString(); }
    else if (cur.data.status === 'done' && !closed(val.state)) { patch.status = 'ready'; patch.done_at = null; }
    var u = await c.from('nadu_contents').update(patch).eq('id', id);
    if (u.error) { toast('저장하지 못했어요: ' + u.error.message); return false; }
    var r = row(id); if (r) Object.assign(r, patch);
    return true;
  }

  /* ── 자동 완료: 블로그·유튜브 공개 목록에서 제목 찾기 ── */
  function norm(s) { return String(s || '').toLowerCase().replace(/[^0-9a-z가-힣]/g, ''); }
  function same(a, b) { a = norm(a); b = norm(b); if (!a || !b) return false; return a === b || (Math.min(a.length, b.length) >= 12 && (a.indexOf(b) >= 0 || b.indexOf(a) >= 0)); }
  function findPosted(r, k) {
    var names = k === 'blog' ? [r.blog.title].concat(r.blog.titles || []) : [(r.video.captions || {}).shorts_title].concat(r.video.known_titles || []);
    var key = k === 'blog' ? norm(r.blog.keyword) : '', born = String(r.created_at).slice(0, 10);
    return S.feed.filter(function (f) {
      if (f.channel !== k) return false;
      return names.some(function (n) { return same(n, f.title); }) || (key.length >= 6 && f.date >= born && norm(f.title).indexOf(key) >= 0);
    })[0];
  }
  async function autoDone() {
    var n = 0;
    for (var i = 0; i < S.rows.length; i++) for (var j = 0; j < 2; j++) {
      var r = S.rows[i], k = ['blog', 'shorts'][j], c = (r.channels || {})[k] || {};
      if (c.auto === false || (c.state === 'posted' && c.url) || c.state === 'skip') continue;
      var f = findPosted(r, k); if (!f) continue;
      var was = c.state;
      if (await setChannel(r.id, k, Object.assign({}, c, { state: 'posted', date: f.date, url: f.url })) && was !== 'posted') n++;
    }
    if (n) toast('올라간 글 ' + n + '건을 찾아 표시했어요');
  }

  /* ── 본문 변환 ── */
  function inline(s) { return esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>'); }
  function toHtml(src, forCopy) {
    var L = String(src || '').split('\n'), out = [], i = 0;
    var td = forCopy ? ' style="border:1px solid #ccd5e0;padding:8px"' : '';
    while (i < L.length) {
      var t = L[i].trim();
      if (!t) { i++; continue; }
      if (/^\|/.test(t)) {
        var rows = []; while (i < L.length && /^\|/.test(L[i].trim())) { rows.push(L[i].trim().replace(/^\||\|$/g, '').split('|').map(function (x) { return x.trim(); })); i++; }
        rows = rows.filter(function (r) { return !r.every(function (x) { return /^:?-+:?$/.test(x); }); });
        out.push('<table' + (forCopy ? ' style="border-collapse:collapse"' : '') + '>' + rows.map(function (r, n) { var g = n ? 'td' : 'th'; return '<tr>' + r.map(function (x) { return '<' + g + td + '>' + inline(x) + '</' + g + '>'; }).join('') + '</tr>'; }).join('') + '</table>'); continue;
      }
      if (/^## /.test(t)) { out.push(forCopy ? '<p>&nbsp;</p><h3>' + inline(t.slice(3)) + '</h3>' : '<h3>' + inline(t.slice(3)) + '</h3>'); i++; continue; }
      if (/^\[이미지\d+\]$/.test(t)) { out.push(forCopy ? '<p>' + esc(t) + '</p>' : '<p class="img">' + esc(t) + ' 여기에 이미지를 넣으세요</p>'); i++; continue; }
      var m = /^- /.test(t) ? 'ul' : /^\d+\. /.test(t) ? 'ol' : '';
      if (m) { var li = [], re = m === 'ul' ? /^- / : /^\d+\. /; while (i < L.length && re.test(L[i].trim())) { li.push('<li>' + inline(L[i].trim().replace(re, '')) + '</li>'); i++; } out.push('<' + m + '>' + li.join('') + '</' + m + '>'); continue; }
      var p = []; while (i < L.length && L[i].trim() && !/^(\||## |- |\d+\. |\[이미지)/.test(L[i].trim())) { p.push(inline(L[i].trim())); i++; }
      out.push('<p>' + p.join('<br>') + '</p>');
    }
    return out.join('');
  }
  function toPlain(src) {
    return String(src || '').split('\n').filter(function (l) { return !/^\|[\s:|-]+\|$/.test(l.trim()); }).map(function (l) {
      var t = l.trim(); if (/^\|/.test(t)) return t.replace(/^\||\|$/g, '').split('|').map(function (x) { return x.trim(); }).join(' / ');
      return l.replace(/^## /, '');
    }).join('\n').replace(/\*\*/g, '');
  }
  async function copy(text, html) {
    try {
      if (html && window.ClipboardItem) await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
      else await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      var a = document.createElement('textarea'); a.value = text; a.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(a); a.select();
      var ok = false; try { ok = document.execCommand('copy'); } catch (x) { ok = false; } a.remove(); return ok;
    }
  }

  /* ── 그리기 ── */
  function badge(r) {
    if (r.status === 'making') return stale(r) ? '<span class="st warn">멈춤</span>' : '<span class="st info">' + esc(r.worker) + ' 작업 중</span>';
    if (CHS.some(function (c) { return chState(r, c[0]) === 'check'; })) return '<span class="st warn">확인 필요</span>';
    if (r.status === 'done') return r.rewrite_hint ? '<span class="st no">고쳐 쓰기 추천</span>' : '<span class="st ok">완료</span>';
    if (hasVideo(r) && !r.video.approved_at) return '<span class="st no">영상 승인 기다림</span>';
    var left = CHS.filter(function (c) { return !closed(chState(r, c[0])); }).length;
    return '<span class="st">' + left + '곳 남음</span>';
  }
  function itemHtml(r) {
    var when = r.status === 'done' ? md(r.done_at) : md(r.updated_at);
    var v = r.blog && r.blog.views != null ? '블로그 ' + r.blog.views + '회' : '';
    return '<button type="button" class="post" data-id="' + r.id + '" aria-pressed="' + (r.id === S.id) + '"><span class="t">' + esc(r.topic) + '</span><span class="m">' + badge(r) + '<span>' + [when, v].filter(Boolean).join(', ') + '</span></span>'
      + '<span class="prog" aria-hidden="true">' + CHS.map(function (c) { return '<i class="' + chState(r, c[0]) + '"></i>'; }).join('') + '</span></button>';
  }
  var EMPTY = {
    ready: '올릴 글이 없어요.<br>새 글이 완성되면 여기에 나와요.',
    making: '지금 만드는 글이 없어요.<br>Claude에게 “나두한다 다음 글 만들어줘”라고 하면 시작해요.',
    done: '아직 완료된 글이 없어요.'
  };
  function render() {
    ['ready', 'making', 'done'].forEach(function (t) {
      $('tab-' + t).setAttribute('aria-selected', t === S.tab); $('n-' + t).textContent = listOf(t).length || '';
    });
    if (!S.loaded) return;
    var list = listOf(S.tab);
    if (!list.some(function (r) { return r.id === S.id; })) { S.id = list[0] ? list[0].id : null; S.seg = null; }
    var r = row(S.id); if (r && !S.seg) S.seg = firstSeg(r);
    var keep = document.querySelector('.ready-list'), sx = keep ? keep.scrollLeft : 0;
    $('view').setAttribute('aria-labelledby', 'tab-' + S.tab);
    $('view').innerHTML = '<div class="cols done"><div><div class="list ready-list">' + (list.map(itemHtml).join('') || '<p class="empty">' + EMPTY[S.tab] + '</p>') + '</div>'
      + '<p class="oldlink"><a href="./ai-dreamteam-old.html">예전 AI 드림팀 화면</a>에 하이탑·로망드림 글이 그대로 있어요.</p></div>'
      + (r ? '<article class="panel">' + panel(r) + '</article>' : '') + '</div>';
    var nl = document.querySelector('.ready-list'); if (nl) nl.scrollLeft = sx;
  }
  function firstSeg(r) {
    if (hasVideo(r) && !r.video.approved_at) return 'video';
    if (r.rewrite_hint && r.blog.body) return 'blog';
    if (r.threads.post && !closed(chState(r, 'threads'))) return 'threads';
    if (r.blog.body && !closed(chState(r, 'blog'))) return 'blog';
    return 'video';
  }
  function segDot(r, ks) {
    var st = ks.map(function (k) { return chState(r, k); });
    if (st.every(function (x) { return x === 'none' || x === 'skip'; })) return '';
    return st.every(closed) ? '<i class="dot ok" title="끝"></i>' : '<i class="dot" title="남음"></i>';
  }
  function panel(r) {
    var segs = [['video', '영상', ['shorts', 'reels', 'fb']], ['threads', '스레드', ['threads']], ['blog', '블로그', ['blog']], ['clip', '네이버 클립', ['clip']]];
    return '<h1>' + esc(r.topic) + '</h1>'
      + (r.reason ? '<p class="why">' + esc(r.reason) + '</p>' : '')
      + (r.rewrite_hint ? '<div class="rewrite"><b>고쳐 쓰기 추천</b><br>' + esc(r.rewrite_hint) + '</div>' : '')
      + '<ul class="chs" aria-label="채널별 상태">' + CHS.map(function (c) {
        var st = chState(r, c[0]), d = ((r.channels || {})[c[0]] || {}).date;
        return '<li class="' + st + '"><b>' + c[1] + '</b>' + STATE[st] + (d && st !== 'todo' && st !== 'skip' && st !== 'none' ? ' ' + (+d.slice(5, 7)) + '/' + (+d.slice(8, 10)) : '') + '</li>';
      }).join('') + '</ul>'
      + '<div class="seg" role="group" aria-label="채널 고르기">' + segs.map(function (s) { return '<button type="button" data-seg="' + s[0] + '" aria-pressed="' + (S.seg === s[0]) + '">' + s[1] + segDot(r, s[2]) + '</button>'; }).join('') + '</div>'
      + ({ video: videoHtml, threads: threadsHtml, blog: blogHtml, clip: clipHtml }[S.seg])(r)
      + ((r.sources || []).length ? '<details class="srcs"><summary>사실확인 자료' + (r.checked_on ? ' (' + md(r.checked_on) + ' 확인)' : '') + '</summary>' + r.sources.map(function (s) { return url(s.url) ? '<a href="' + esc(url(s.url)) + '" target="_blank" rel="noopener">' + esc(s.name) + '</a>' : ''; }).join('') + '</details>' : '');
  }
  function block(title, body, btn) { return '<div class="block"><div class="bh"><h2>' + title + '</h2>' + (btn || '') + '</div>' + body + '</div>'; }
  function cbtn(key, label) { return '<button type="button" class="copy" data-copy="' + key + '">' + (label || '복사') + '</button>'; }

  /* 채널 하나의 올림 표시 줄 */
  function doneBar(r, k, openUrl, openLabel) {
    var c = (r.channels || {})[k] || {}, st = chState(r, k), link = url(c.url);
    if (closed(st)) return '<div class="donebar"><p class="meta">' + (st === 'posted' ? CNAME[k] + '에 올렸어요' + (c.date ? ' (' + md(c.date) + ')' : '') : st === 'none' ? CNAME[k] + '에 올린 기록이 없어요' : CNAME[k] + '에는 올리지 않아요') + '</p>' + (link ? '<a class="txt" href="' + esc(link) + '" target="_blank" rel="noopener">올린 글 보기</a>' : '') + '<button type="button" class="txt dim" data-undo="' + k + '">되돌리기</button></div>';
    return '<div class="donebar">' + (openUrl ? '<a class="main" href="' + esc(openUrl) + '" target="_blank" rel="noopener">' + openLabel + '</a>' : '') + '<button type="button" class="okbtn" data-posted="' + k + '">올렸어요</button><button type="button" class="txt dim" data-skip="' + k + '">여기엔 안 올리기</button></div>';
  }
  function drive(id) { return encodeURIComponent(id); }
  function videoLinks(r) {
    var id = drive(r.video.driveId);
    return '<a class="ghost" href="https://drive.google.com/uc?export=download&id=' + id + '" target="_blank" rel="noopener">영상 내려받기</a><a class="txt" href="https://drive.google.com/file/d/' + id + '/view" target="_blank" rel="noopener">크게 보기</a>';
  }
  function noVideo(r) {
    var c = r.channels || {}, links = ['shorts', 'reels', 'fb'].filter(function (k) { return url((c[k] || {}).url); });
    if (r.status === 'done') return '<div class="block"><p class="meta">' + (links.length ? '이 영상은 채널에서 볼 수 있어요.' : '이 주제는 영상 파일이 여기에 없어요.') + '</p><div class="links">' + links.map(function (k) { return '<a class="txt" href="' + esc(url(c[k].url)) + '" target="_blank" rel="noopener">' + CNAME[k] + '에서 보기</a>'; }).join('') + '</div></div>';
    return '<div class="block"><div class="making"><b>영상은 아직 만들기 전이에요.</b><br>' + (r.work_note ? esc(r.work_note) : 'Claude에게 “영상 만들어줘”라고 하면 완성본이 여기에 올라와요.') + '</div></div>';
  }
  function videoHtml(r) {
    var v = r.video || {}, cap = v.captions || {}, caps = '';
    if (cap.shorts_title) caps += block('유튜브 제목', '<p class="txtbox">' + esc(cap.shorts_title) + '</p>', cbtn('shorts_title'));
    [['shorts', '유튜브 설명'], ['reels', '인스타 문구'], ['fb', '페이스북 문구']].forEach(function (x) { if (cap[x[0]]) caps += block(x[1], '<p class="txtbox">' + esc(cap[x[0]]) + '</p>', cbtn('cap_' + x[0])); });
    var checks = ['shorts', 'reels', 'fb'].filter(function (k) { return chState(r, k) === 'check'; });
    var ck = checks.length ? '<div class="block"><div class="bh"><h2>예약일이 지났어요</h2></div><p class="meta">실제로 올라갔는지 보고 눌러 주세요.</p>' + checks.map(function (k) { return '<div class="donebar"><span>' + CNAME[k] + '</span><button type="button" class="okbtn" data-posted="' + k + '">올라갔어요</button><button type="button" class="txt dim" data-skip="' + k + '">안 올라갔어요, 그냥 두기</button></div>'; }).join('') + '</div>' : '';
    if (!hasVideo(r)) return noVideo(r) + ck + caps;
    var act = v.approved_at ? '<p class="meta">' + md(v.approved_at) + '에 승인했어요. Claude에게 “나두한다 올려줘”라고 하면 유튜브·인스타·페이스북에 예약해요.</p><div class="row">' + videoLinks(r) + '<button type="button" class="txt dim" data-unapprove>승인 취소</button></div>'
      : '<p class="meta">보고 괜찮으면 승인해 주세요. 승인한 영상만 예약해요.</p><div class="row"><button type="button" class="main" data-approve>승인</button><button type="button" class="ghost" data-fix>고쳐 주세요</button></div><div class="row">' + videoLinks(r) + '</div>';
    var fix = S.fix ? '<div class="fix"><label for="fixText" class="meta">어디를 고칠까요?</label><textarea id="fixText" placeholder="예: 글자가 너무 빨리 지나가요"></textarea><div class="row"><button type="button" class="main" data-fixsave>보내기</button><button type="button" class="ghost" data-fixcancel>취소</button></div></div>' : '';
    var asked = v.fix_note ? '<div class="rewrite"><b>고칠 내용을 남겼어요</b><br>' + esc(v.fix_note) + '</div>' : '';
    return '<div class="block"><div class="vwrap"><iframe class="player" src="https://drive.google.com/file/d/' + drive(v.driveId) + '/preview" title="완성 영상" allow="autoplay; fullscreen" allowfullscreen loading="lazy"></iframe><div>' + act + fix + asked + '</div></div></div>' + ck + caps;
  }
  function threadsHtml(r) {
    var t = r.threads || {};
    if (!t.post) return '<div class="block"><p class="meta">스레드 글은 만들지 않은 주제예요.</p>' + (closed(chState(r, 'threads')) ? '' : doneBar(r, 'threads')) + '</div>';
    return block('본문', '<p class="txtbox">' + esc(t.post) + '</p>', cbtn('threads_post'))
      + (t.replies || []).map(function (x, i) { return block('댓글 ' + (i + 1), '<p class="txtbox">' + esc(x) + '</p>', cbtn('threads_' + i)); }).join('')
      + '<div class="block">' + doneBar(r, 'threads', 'https://www.threads.com/', '스레드 열기') + '</div>';
  }
  function blogHtml(r) {
    var b = r.blog || {}, bar = '<div class="block">' + doneBar(r, 'blog', WRITE_URL, '블로그 글쓰기 열기') + (closed(chState(r, 'blog')) ? '' : '<p class="meta" style="margin-top:10px">발행하면 1시간쯤 뒤 블로그 글 목록에서 찾아 저절로 올림으로 바뀌어요.</p>') + '</div>';
    if (!b.body) return '<div class="block"><p class="meta">' + (b.title ? '올린 제목: ' + esc(b.title) : '블로그 글은 만들지 않은 주제예요.') + '</p>' + (b.views != null ? '<p class="meta">조회수 ' + esc(b.views) + '회' + (b.views_on ? ' (' + md(b.views_on) + ' 기준)' : '') + '</p>' : '') + doneBar(r, 'blog') + '</div>';
    return (r.rewrite_hint ? '' : bar)
      + block('제목', '<ul class="titles">' + (b.titles || [b.title]).map(function (t, i) { return '<li' + (i ? '' : ' class="best"') + '><span>' + (i ? '' : '<small>추천</small>') + esc(t) + '</span>' + cbtn('title_' + i) + '</li>'; }).join('') + '</ul>')
      + block('본문', '<div class="body" tabindex="0">' + toHtml(b.body) + '</div>', cbtn('body', '본문 복사'))
      + (b.tags ? block('태그', '<p class="txtbox">' + esc(b.tags) + '</p>', cbtn('tags')) : '')
      + ((b.images || []).length ? block('이미지 만들 때 쓰는 문구', '<div class="prompts">' + b.images.map(function (m, i) { return '<div><div class="bh"><h2>' + esc(m.name) + '</h2>' + cbtn('img_' + i) + '</div><p>' + esc(m.prompt) + '</p></div>'; }).join('') + '</div>') : '')
      + (r.rewrite_hint ? '<div class="block"><a class="main" href="' + BLOG_URL + '" target="_blank" rel="noopener">블로그 열어 기존 글 고치기</a></div>' : '')
      + ((b.checks || []).length ? block('발행 전에 볼 것', '<ul style="margin:0;padding-left:20px;font-size:14px;line-height:1.8">' + b.checks.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>') : '');
  }
  function clipHtml(r) {
    if (closed(chState(r, 'clip'))) return '<div class="block">' + doneBar(r, 'clip') + '</div>';
    if (!hasVideo(r)) return '<div class="block"><div class="making"><b>영상이 나오면 같은 파일을 클립에 올리면 돼요.</b><br>영상이 완성되면 여기에 내려받기 버튼이 생겨요.</div>' + doneBar(r, 'clip') + '</div>';
    return '<div class="block"><p class="meta">유튜브에 올린 것과 같은 영상을 내려받아 네이버 클립에 올려 주세요.</p><div class="row">' + videoLinks(r) + '</div>' + doneBar(r, 'clip') + '</div>';
  }

  /* ── 복사할 글 고르기 ── */
  function copyText(r, key) {
    var b = r.blog || {}, t = r.threads || {}, cap = (r.video || {}).captions || {}, m;
    if (key === 'body') return [toPlain(b.body), toHtml(b.body, true)];
    if (key === 'tags') return [b.tags];
    if (key === 'threads_post') return [t.post];
    if (key === 'shorts_title') return [cap.shorts_title];
    if ((m = key.match(/^cap_(\w+)$/))) return [cap[m[1]]];
    if ((m = key.match(/^threads_(\d+)$/))) return [t.replies[m[1]]];
    if ((m = key.match(/^title_(\d+)$/))) return [(b.titles || [b.title])[m[1]]];
    if ((m = key.match(/^img_(\d+)$/))) return [b.images[m[1]].prompt];
    return [''];
  }

  /* ── 버튼 동작 ── */
  function extId(r, k) { return 'nadu-room:' + r.id + ':' + k; }
  async function markPosted(r, k) {
    var c = Object.assign({}, (r.channels || {})[k], { state: 'posted' });
    if (!c.date || c.date > today()) c.date = today();
    if (!await setChannel(r.id, k, c)) return;
    // 블로그·유튜브는 달력이 공개 목록으로 직접 기록하므로 겹치지 않게 뺀다
    if (k === 'threads' || k === 'clip') {
      var p = await sb().from('content_calendar_posts').upsert({ page_id: 'nadu', channel: k, post_date: c.date, status: 'posted', source: 'nadu-room', title: r.topic.slice(0, 200), ext_id: extId(r, k) }, { onConflict: 'ext_id' });
      if (p.error) { toast('올림으로 바꿨지만 달력 기록은 못 했어요'); after(r); return; }
    } else if (k === 'reels' || k === 'fb') {
      await sb().from('content_calendar_posts').update({ status: 'posted' }).eq('page_id', 'nadu').eq('channel', k).eq('post_date', c.date).eq('status', 'scheduled');
    }
    after(r);
  }
  function after(r) {
    var n = row(r.id);
    if (n && n.status === 'done' && S.tab !== 'done') toast('모두 올렸어요. 완료로 넘겼어요'); else toast('표시했어요');
    render();
  }
  async function saveVideo(r, patch, msg) {
    var cur = await sb().from('nadu_contents').select('video').eq('id', r.id).single();
    if (cur.error) { toast('저장하지 못했어요: ' + cur.error.message); return; }
    var v = Object.assign({}, cur.data.video, patch), u = await sb().from('nadu_contents').update({ video: v, updated_at: new Date().toISOString() }).eq('id', r.id);
    if (u.error) { toast('저장하지 못했어요: ' + u.error.message); return; }
    r.video = v; S.fix = false; toast(msg); render();
  }
  $('view').addEventListener('click', async function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.id) { S.id = b.dataset.id; S.seg = null; S.fix = false; render(); try { history.replaceState(null, '', '#' + S.id); } catch (x) { /* 무시 */ } return; }
    var r = row(S.id); if (!r) return;
    if (b.dataset.seg) { S.seg = b.dataset.seg; S.fix = false; render(); var f = document.querySelector('[data-seg="' + S.seg + '"]'); if (f) f.focus({ preventScroll: true }); return; }
    if (b.dataset.copy) {
      var c = copyText(r, b.dataset.copy), ok = await copy(c[0] || '', c[1]), old = b.dataset.label || b.textContent;
      if (!ok) { toast('복사하지 못했어요. 글을 길게 눌러 직접 복사해 주세요'); return; }
      b.dataset.label = old; b.textContent = '복사했어요'; b.classList.add('did');
      setTimeout(function () { b.textContent = old; b.classList.remove('did'); }, 1800); return;
    }
    if ('fix' in b.dataset) { S.fix = true; render(); $('fixText').focus(); return; }
    if ('fixcancel' in b.dataset) { S.fix = false; render(); return; }
    b.disabled = true;
    try {
      if (b.dataset.posted) await markPosted(r, b.dataset.posted);
      else if (b.dataset.skip) { if (await setChannel(r.id, b.dataset.skip, Object.assign({}, r.channels[b.dataset.skip], { state: 'skip' }))) after(r); }
      else if (b.dataset.undo) {
        var k = b.dataset.undo;
        if (await setChannel(r.id, k, { state: 'todo', auto: false })) { await sb().from('content_calendar_posts').delete().eq('ext_id', extId(r, k)); toast('올릴 것으로 되돌렸어요'); render(); }
      }
      else if ('approve' in b.dataset) await saveVideo(r, { approved_at: new Date().toISOString(), fix_note: '' }, '승인했어요');
      else if ('unapprove' in b.dataset) await saveVideo(r, { approved_at: null }, '승인을 취소했어요');
      else if ('fixsave' in b.dataset) { var t = $('fixText').value.trim(); if (!t) { toast('고칠 내용을 적어 주세요'); return; } await saveVideo(r, { fix_note: t, approved_at: null }, '남겼어요. Claude에게 “고쳐줘”라고 해 주세요'); }
    } catch (x) { toast('저장하지 못했어요. 인터넷 연결을 확인해 주세요'); }
    finally { b.disabled = false; }
  });
  document.querySelector('.tabs').addEventListener('click', function (e) { var t = e.target.closest('[data-tab]'); if (!t) return; S.tab = t.dataset.tab; S.id = null; S.seg = null; S.fix = false; render(); });
  async function refresh() { await Promise.all([load(), loadFeed()]); render(); await autoDone(); render(); }
  $('refreshBtn').onclick = async function () { this.disabled = true; try { await refresh(); toast('새로 불러왔어요'); } finally { this.disabled = false; } };

  (async function start() {
    var end = Date.now() + 8000;
    while (Date.now() < end) { var c = sb(); if (c) { var s = await c.auth.getSession(); if (s.data && s.data.session) break; } await new Promise(function (r) { setTimeout(r, 200); }); }
    await Promise.all([load(), loadFeed()]);
    var h = row(location.hash.slice(1));
    if (h) { S.tab = h.status; S.id = h.id; S.seg = null; } else if (!listOf('ready').length && listOf('making').length) S.tab = 'making';
    render(); await autoDone(); render();
  })();
})();
