/* 하이탑 AI 수집함 → 내 자료 자동 올리기 (2026-12-12)
 * 소장님 결정: AI가 올린 자료는 검토 없이 바로 자료실(내 자료)에 들어간다.
 * 수집함에서 아직 옮기지 않은 글(상태 new)을 모두 내 자료 카드로 한 번에 넣고 '내 자료로 옮김'으로 표시한다.
 * 카드 id를 수집함 글 id로 고정해서(card-aiinbox-…) 두 번 들어가지 않는다. 지우는 것은 없다.
 * 필요: ai-inbox-config.js, ai-inbox-shared.js, action-hub-auth-sync.js(HitopHubSync), supabase-js.
 */
(function () {
  'use strict';
  var DEFAULT_HUB_GAS = 'https://script.google.com/macros/s/AKfycby86L-8Eb27X_ahB6gV9Rlh5-gvM9oT04vgPp5HVSvJ-D9N7CFeCy8TAUo16o7E5l2B/exec';
  var SB_URL = 'https://xaxbkdnrzsghsabkdvzj.supabase.co';
  var SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhheGJrZG5yenNnaHNhYmtkdnpqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQwNjc5NTIsImV4cCI6MjA4OTY0Mzk1Mn0.l27ZYQHLt48p7EQrZ8gbAOmJHvCfIur84CtgoWlA8Wg';
  var running = null;
  var sbc = null;

  function A() { return window.HitopAiInbox; }
  async function authToken() {
    try {
      var c = (typeof hitopWcAuthClient !== 'undefined' && hitopWcAuthClient) || sbc;
      if (!c && window.supabase && window.supabase.createClient) c = sbc = window.supabase.createClient(SB_URL, SB_KEY);
      if (!c) return '';
      var r = await c.auth.getSession();
      return r && r.data && r.data.session ? r.data.session.access_token : '';
    } catch (e) { return ''; }
  }
  async function inboxCall(body, ms) {
    body.auth = await authToken();
    var r = await A().call(body, ms || 40000);
    if (!r || !r.ok) throw new Error((r && r.error) || 'FAILED');
    return r;
  }
  function timed(url, opts, ms) {
    var ctrl = new AbortController(); var t = setTimeout(function () { ctrl.abort(); }, ms || 25000);
    return fetch(url, Object.assign({}, opts || {}, { signal: ctrl.signal })).finally(function () { clearTimeout(t); });
  }
  async function parse(res) {
    if (res.status === 409) throw new Error('conflict');
    if (!res.ok) throw new Error('http');
    var d = await res.json();
    if (!d || d.ok !== true) throw new Error((d && d.error) || 'rejected');
    return d;
  }
  function getUrl(gas, token) { var u = new URL(gas); u.searchParams.set('token', token); return u.toString(); }
  function enc(card) {
    if (typeof card.originalText !== 'string') return card;
    var bytes = new TextEncoder().encode(card.originalText), bin = '';
    for (var i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    return Object.assign({}, card, { originalTextBase64: btoa(bin) });
  }
  function dec(card) {
    if (typeof card.originalTextBase64 !== 'string') return card;
    try {
      var bin = atob(card.originalTextBase64);
      return Object.assign({}, card, { originalText: new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, function (c) { return c.charCodeAt(0); })) });
    } catch (e) { return card; }
  }
  function lines(s) { return String(s || '').split('\n').map(function (x) { return x.replace(/^\s*(?:[-•*·▶▷■□]|\d+[.)])\s*/, '').trim(); }).filter(Boolean); }
  function cardId(it) { return 'card-aiinbox-' + String(it.id).replace(/[^A-Za-z0-9_-]/g, ''); }
  function buildCard(it, now) {
    var parts = [];
    if (it.summary) parts.push('■ 요약\n' + it.summary);
    if (it.comments) parts.push('■ 댓글 요점\n' + it.comments);
    if (it.howToUse) parts.push('■ 활용법\n' + it.howToUse);
    if (it.caution) parts.push('■ 주의\n' + it.caution);
    var body = parts.join('\n\n');
    var original = ['제목: ' + it.title, it.sourceUrl ? '출처: ' + it.sourceUrl : '', it.category ? '분야: ' + it.category : '',
      it.rating ? '중요도: ' + '★'.repeat(it.rating) : '', '올린 AI: ' + it.agent, '', body].filter(function (x, i) { return x !== '' || i === 5; }).join('\n');
    var first = lines(it.summary)[0] || '';
    var agentTag = String(it.agent || '').replace(/\s+/g, '');
    return {
      id: cardId(it), title: it.title || '새 자료',
      category: A().categoryId(it.category) || 'prompt',
      rating: it.rating >= 1 && it.rating <= 5 ? it.rating : 3,
      referenceFormat: true, originalText: original,
      memo: 'AI가 올린 자료 · ' + (it.agent || 'AI') + '이(가) 정리',
      tags: ['AI수집함'].concat(agentTag ? [agentTag] : []),
      oneLiner: first.length > 140 ? first.slice(0, 139) + '…' : first,
      visualSummary: '', ideas: lines(it.howToUse), channels: [], draft: body,
      sourceUrl: it.sourceUrl || '', status: 'active', version: 1,
      createdAt: now, updatedAt: now, history: []
    };
  }
  async function hubCreds(given) {
    if (given && given.gasUrl && given.syncToken) return given;
    if (!window.HitopHubSync) return null;
    var s = await window.HitopHubSync.bootstrap(DEFAULT_HUB_GAS);
    return { gasUrl: s.gasUrl || DEFAULT_HUB_GAS, syncToken: s.syncToken || '' };
  }

  /* 결과: { added: 새로 넣은 카드 수, marked: '옮김'으로 표시한 글 수, items: 수집함 전체 글 } */
  async function run(opts) {
    if (running) return running;
    running = (async function () {
      opts = opts || {};
      if (!window.HITOP_AI_INBOX_URL || !A()) return { added: 0, marked: 0, items: [] };
      var list = (await inboxCall({ action: 'list' })).items || [];
      var todo = list.filter(function (x) { return x.status === 'new'; });
      if (!todo.length) return { added: 0, marked: 0, items: list };
      var c = await hubCreds(opts.creds);
      if (!c || !c.syncToken) throw new Error('NO_HUB_KEY');
      var added = 0;
      for (var attempt = 0; attempt < 3; attempt++) {
        var latest = await parse(await timed(getUrl(c.gasUrl, c.syncToken), { cache: 'no-store' }, 25000));
        if (latest.initialized !== true || !Array.isArray(latest.cards) || !Number.isInteger(latest.revision)) throw new Error('schema');
        var have = new Set(), haveKeys = new Set();
        latest.cards.forEach(function (x) { have.add(x.id); var k = A().urlKey(x.sourceUrl); if (k) haveKeys.add(k); });
        var now = Date.now(), fresh = [];
        todo.forEach(function (it, i) {
          var k = it.sourceKey || A().urlKey(it.sourceUrl);
          if (have.has(cardId(it)) || (k && haveKeys.has(k))) return;
          if (k) haveKeys.add(k);
          fresh.push(buildCard(it, now - i));
        });
        if (!fresh.length) { added = 0; break; }
        try {
          await parse(await timed(c.gasUrl, {
            method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
              action: 'syncAll', token: c.syncToken, baseRevision: latest.revision,
              cards: fresh.concat(latest.cards.map(dec)).map(enc),
              proposals: Array.isArray(latest.proposals) ? latest.proposals : [],
              settings: latest.settings || {}
            })
          }, 45000));
          added = fresh.length;
          break;
        } catch (e) {
          if (e.message === 'conflict' && attempt < 2) continue;
          throw e;
        }
      }
      var marked = 0, queue = todo.slice();
      async function worker() {
        while (queue.length) {
          var it = queue.shift();
          try { await inboxCall({ action: 'setStatus', id: it.id, status: 'moved_my' }); it.status = 'moved_my'; marked++; } catch (e) { /* 다음에 다시 표시 */ }
        }
      }
      await Promise.all([worker(), worker(), worker()]);
      return { added: added, marked: marked, items: list };
    })();
    try { return await running; } finally { running = null; }
  }
  window.HitopAiAutoMove = { run: run };
})();
