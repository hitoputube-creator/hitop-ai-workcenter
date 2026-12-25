/* 하이탑 콘텐츠 검사 규칙 (2026-12-25)
 * 화면(content-room.js)과 자동 진행(scripts/content-board-review.mjs)이 같이 쓰는 규칙입니다.
 *  초록 = 올려도 됨 / 노랑 = 소장님이 볼 것 / 빨강 = 올리면 안 됨
 * 결과는 카드 '확인포인트' 칸 맨 앞에 '[검사'로 시작하는 줄로 저장합니다.
 *  [검사] 상태=look;날짜=2026-12-25 15:23;h=1a2b3c
 *  [검사·고침] 앞 문장 ⇒ 고친 문장 (이유)      [검사·볼것] …      [검사·막음] …
 * h는 검사한 글(제목·본문)의 지문이라, 글이 바뀌면 자동으로 '다시 검사'가 됩니다.
 */
(function (root) {
  'use strict';
  var NAME = '하이탑부동산', PHONE = '031-949-8969', OLD_PHONE = /031[-.\s)]*943[-.\s]*5511/g, KTOP_PHONE = /031[-.\s)]*943[-.\s]*8000/;
  var HYPE = /무조건\s?(오르|수익|이득|사야|돈)|확정\s?수익|확실한\s?수익|수익\s?보장|원금\s?보장|100\s?%\s?(보장|수익)|대박|반드시\s?(오르|오른)/;
  var CAREER = /23년\s*(?:차|경력의?)\s*(?=(?:공인)?중개사|소장|대표)/g;
  var str = function (v) { return String(v == null ? '' : v); };

  function hash(card) {
    var s = (str(card['제목후보']) + '\n' + str(card['본문'])).replace(/\s+/g, ' ').trim(), h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36);
  }

  /* ---------- 저장된 결과 읽기 · 쓰기 ---------- */
  function lines(v) { return str(v).split(/\r?\n/); }
  function isMark(l) { return /^\s*\[검사/.test(l); }
  function strip(v) { return lines(v).filter(function (l) { return !isMark(l); }).join('\n').trim(); }
  function parse(card) {
    var out = null;
    lines(card['확인포인트']).forEach(function (l) {
      var m = l.match(/^\s*\[검사(?:·(고침|볼것|막음))?\]\s*(.*)$/); if (!m) return;
      if (!m[1]) {
        out = out || { fixed: [], look: [], stop: [] };
        m[2].split(';').forEach(function (kv) { var i = kv.indexOf('='); if (i > 0) out[{ '상태': 'state', '날짜': 'date', '확인': 'n', h: 'h' }[kv.slice(0, i).trim()] || '_'] = kv.slice(i + 1).trim(); });
      } else if (out) out[{ '고침': 'fixed', '볼것': 'look', '막음': 'stop' }[m[1]]].push(m[2].trim());
    });
    return out && out.h ? out : null;
  }
  function write(card, r) {
    var one = function (s) { return str(s).replace(/\s+/g, ' ').trim().slice(0, 420); };
    var head = ['[검사] 상태=' + r.state + ';날짜=' + r.date + (r.n ? ';확인=' + r.n : '') + ';h=' + hash(card)]
      .concat((r.stop || []).map(function (s) { return '[검사·막음] ' + one(s); }), (r.look || []).map(function (s) { return '[검사·볼것] ' + one(s); }), (r.fixed || []).map(function (s) { return '[검사·고침] ' + one(s); }));
    var rest = strip(card['확인포인트']).split('\n').filter(Boolean), out = head.concat(rest);
    while (out.length > head.length && out.join('\n').length > 7900) out.pop();
    return out.join('\n').slice(0, 7900);
  }

  /* ---------- 글만 보고 바로 아는 것 ---------- */
  // 매물 글: 법정 표시사항 검사는 다음 단계라, 초록불을 주지 않습니다.
  function isListing(card) {
    if (/매물/.test(str(card['분류']))) return true;
    var t = str(card['제목후보']) + ' ' + str(card['소재제목']), b = str(card['본문']);
    return /(급매|추천\s?매물|매물\s?소개)/.test(t) || (/보증금\s*[:：]?\s*\d/.test(b) && /월세\s*[:：]?\s*\d/.test(b) && /(전용|공급|임대)\s?면적\s*[:：]?\s*(약\s*)?\d/.test(b));
  }
  function isBlog(card) { return (str(card['채널']) || '블로그') === '블로그'; }

  function local(card) {
    var b = str(card['본문']), t = str(card['제목후보']) + '\n' + b, stop = [], look = [], m;
    if (t.match(OLD_PHONE)) stop.push('옛 전화번호(031-943-5511)가 들어 있어요');
    if (/대한민국부동산/.test(t)) stop.push('옛 상호(대한민국부동산)가 들어 있어요');
    if (KTOP_PHONE.test(t)) stop.push('케이탑 전화번호(031-943-8000)가 들어 있어요');
    if (isBlog(card) && (b.indexOf(PHONE) < 0 || b.indexOf(NAME) < 0)) stop.push('글에 ' + NAME + ' ' + PHONE + ' 표시가 빠졌어요');
    if ((m = t.match(HYPE))) look.push('과장으로 보일 수 있는 표현이 있어요: "' + m[0] + '"');
    if (isListing(card)) look.push('매물 글로 보여요. 법정 표시사항은 아직 자동 검사하지 않으니 직접 확인해 주세요');
    return { stop: stop, look: look };
  }
  // 확실한 것만 고칩니다. recent: 최근 다른 글 본문들
  function autofix(card, recent) {
    var b = str(card['본문']), t = str(card['제목후보']), fixed = [];
    if ((t + b).match(OLD_PHONE)) { b = b.replace(OLD_PHONE, PHONE); t = t.replace(OLD_PHONE, PHONE); fixed.push('옛 전화번호 ⇒ ' + PHONE); }
    if (b.match(CAREER) && (recent || []).some(function (x) { return /23년\s*(차|경력)/.test(str(x)); })) { b = b.replace(CAREER, ''); fixed.push('"23년차" 문구를 뺐어요 (최근 글에도 똑같이 들어 있어서)'); }
    if (isBlog(card) && (b.indexOf(PHONE) < 0 || b.indexOf(NAME) < 0)) { b = b.replace(/\s+$/, '') + '\n\n' + NAME + ' ' + PHONE; fixed.push('글 끝에 ' + NAME + ' ' + PHONE + ' 표시를 넣었어요'); }
    return { body: b, titles: t, fixed: fixed };
  }

  /* ---------- 금액 지키기: 금액·비율·면적이 달라지는 수정은 자동으로 하지 않습니다 ---------- */
  function amounts(s) {
    return (str(s).replace(/(\d),(?=\d{3})/g, '$1').match(/\d+(?:\.\d+)?\s*(?:조|억|천만|백만|만|천)?\s*(?:원|%|퍼센트|㎡|평|배|조|억|천만|백만|만)(?:\s*\d+(?:\.\d+)?\s*(?:억|천만|만)?\s*원?)?/g) || [])
      .map(function (x) { return x.replace(/\s+/g, ''); }).sort().join('|');
  }
  function sameAmounts(a, b) { return amounts(a) === amounts(b); }
  function numbers(s) { return (str(s).match(/\d+/g) || []).sort().join('|'); }

  /* ---------- 신호등 ---------- */
  function signal(card) {
    var r = parse(card), l = local(card), fresh = !!r && r.h === hash(card);
    var o = { review: r, fresh: fresh, fixed: r ? r.fixed : [], stop: [], look: [], date: r ? r.date : '', n: r ? Number(r.n) || 0 : 0 };
    if (fresh && r.state === 'confirmed') { o.level = 'ok'; o.confirmed = true; o.look = r.stop.concat(r.look); return o; }
    var add = function (to, xs) { xs.forEach(function (x) { if (to.indexOf(x) < 0) to.push(x); }); };
    add(o.stop, l.stop); add(o.look, l.look);
    if (fresh) { add(o.stop, r.stop); add(o.look, r.look); }
    o.level = o.stop.length ? 'stop' : !fresh ? 'none' : o.look.length ? 'look' : 'ok';
    return o;
  }

  var api = { NAME: NAME, PHONE: PHONE, hash: hash, parse: parse, write: write, strip: strip, isMark: isMark, isListing: isListing, isBlog: isBlog, local: local, autofix: autofix, amounts: amounts, sameAmounts: sameAmounts, numbers: numbers, signal: signal };
  root.HitopReview = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
