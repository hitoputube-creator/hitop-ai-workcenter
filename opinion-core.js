/* 하이탑 의견정리 · 공통 규칙 (opinion-core.js)  2026-12-24
 * 의견정리 보드와 콘텐츠실 '오늘' 탭이 같이 씁니다. 시트 열이나 구글 스크립트는 바꾸지 않습니다.
 *
 * 단계 (시트의 '상태' 값으로 정함)
 *   논의중 → 결정 대기 / 결론 → 진행 중 (할 일이 모두 끝나면 끝남) / 보류 → 보류 / 보관 → 보관함
 * 할 일 담당·기한은 글 끝 괄호로 적습니다.  예) 첫 장면 만들기 (담당: Claude, 기한: 2026-12-30)
 *   담당이 없는 일은 Claude가 맡습니다.
 * 결론 칸은 첫 줄이 한 줄 결론, 이어서 '하이탑에 쓸 곳:' '정할 것:' 줄을 둘 수 있습니다.
 */
(function (root) {
  'use strict';
  var STAGES = { wait: '결정 대기', doing: '진행 중', done: '끝남', hold: '보류', archive: '보관함' };
  var DECIDE = { go: { status: '결론', label: '해보자' }, hold: { status: '보류', label: '보류' }, drop: { status: '보관', label: '안 함' }, wait: { status: '논의중', label: '결정 대기' } };
  var NAMES = ['소장님', 'Claude', 'Muse', '피클', '하크', '뮤즈', '부이', '키링', '닷츠', '팔리', '인스팅크트', '큐', '제미나이', 'GPT'];

  function stageOf(n) {
    if (n.status === '보관') return 'archive';
    if (n.status === '보류') return 'hold';
    if (n.status !== '결론') return 'wait';
    var t = n.todos || [];
    return t.length && t.every(function (x) { return x.done; }) ? 'done' : 'doing';
  }

  function todoMeta(text) {
    var s = String(text || ''), out = { text: s, owner: 'Claude', due: '' };
    var m = s.match(/\s*[(（]([^()（）]{1,60})[)）]\s*$/);
    if (!m) return out;
    var inner = m[1].trim(), o = inner.match(/담당\s*[:：]?\s*([^,，]+)/), d = inner.match(/기한\s*[:：]?\s*([^,，]+)/);
    if (!o && !d && NAMES.indexOf(inner) < 0) return out;
    out.text = s.slice(0, m.index).trim() || s;
    if (o) out.owner = o[1].trim(); else if (NAMES.indexOf(inner) >= 0) out.owner = inner;
    if (d) out.due = d[1].trim();
    return out;
  }
  function dueText(d) {
    var m = String(d || '').match(/^(?:\d{4}-)?(\d{1,2})[-\/.](\d{1,2})$/);
    return m ? Number(m[1]) + '월 ' + Number(m[2]) + '일까지' : (d ? d + '까지' : '');
  }

  function conclusion(text) {
    var out = { one: '', use: '', ask: '' }, key = 'one';
    String(text || '').replace(/\r\n?/g, '\n').split('\n').forEach(function (raw) {
      var line = raw.replace(/\*\*/g, ''), m;
      if ((m = line.match(/^\s*(?:한\s*줄\s*)?결론\s*[:：]\s*(.*)$/))) { key = 'one'; raw = m[1]; }
      else if ((m = line.match(/^\s*(?:하이탑에\s*)?쓸\s*곳\s*[:：]\s*(.*)$/))) { key = 'use'; raw = m[1]; }
      else if ((m = line.match(/^\s*(?:소장님이\s*)?정할\s*것\s*[:：]\s*(.*)$/))) { key = 'ask'; raw = m[1]; }
      out[key] += (out[key] ? '\n' : '') + raw;
    });
    // "○○를 의견보드에 저장했다." 는 결론이 아니라 저장 보고라서 화면에서만 뺍니다 (원문은 그대로).
    var cut = out.one.trim().replace(/^[^.\n]{0,80}의견\s*(?:정리\s*)?보드에\s*저장(?:했다|했어요|했습니다|함)\.\s*/, '');
    out.one = cut || out.one.trim(); out.use = out.use.trim(); out.ask = out.ask.trim();
    return out;
  }
  function waiting(notes) {
    return (notes || []).filter(function (n) { return stageOf(n) === 'wait'; }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)); });
  }
  root.HitopOpinion = { STAGES: STAGES, DECIDE: DECIDE, stageOf: stageOf, todoMeta: todoMeta, dueText: dueText, conclusion: conclusion, waiting: waiting };
})(typeof window !== 'undefined' ? window : globalThis);
