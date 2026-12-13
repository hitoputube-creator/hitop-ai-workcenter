/* ============================================================================
 * 하이탑 의견정리 보드 · 저장 (opinion-board.gs)  2026-12-13
 * ----------------------------------------------------------------------------
 * - '하이탑 콘텐츠 보드' Apps Script 프로젝트에 "새 파일"로 추가합니다.
 *   (기존 content-board.gs·topic-board.gs 내용은 그대로 둡니다)
 *
 *   content-board.gs 의 doPost 안, topic 줄 바로 아래에 한 줄:
 *   if (/^opinion[A-Z]/.test(String(body.action || ''))) return opinionDispatch_(e, body);
 *
 * - 하는 일: 자료실(내 자료 · AI가 올린 자료 · 오픈소스 5선 등)의 자료를 두고
 *   소장님·Claude·다른 AI들이 낸 의견을 날짜별 기록(회의록) 한 줄로 저장합니다.
 *   기록 한 줄 = 날짜 + 주제 + 관련 자료 + AI별 의견 + 결론 + 다음 할 일.
 * - 저장 위치: 같은 '하이탑 콘텐츠 보드 DB' 시트의 새 탭 '의견정리' (없으면 처음 부를 때 만듭니다).
 * - 자료 원문(자료실·수집함·정보함)은 건드리지 않습니다. 관련 자료는 제목·링크·출처키만 적습니다.
 * - 줄을 지우지 않습니다. '보관'은 상태만 바꿉니다.
 *
 * 열 순서 절대 변경 금지 (Claude가 구글 시트 연결로 열 위치로 읽고 씁니다):
 *   A id | B 날짜 | C 주제 | D 참여AI | E 의견 | F 결론 | G 다음할일 | H 관련자료 |
 *   I 상태 | J 태그 | K 작성자 | L 만든시각 | M 수정시각 | N requestId
 *
 *   E 의견   : AI별로 "[이름] 내용" 형식, 의견 사이는 빈 줄 한 줄.  예) [Claude] 이 자료는…\n\n[피클] 저는…
 *   G 다음할일: 한 줄에 하나. 끝난 일은 "[x] ", 남은 일은 "[ ] " 로 시작.
 *   H 관련자료: JSON 배열 [{"src":"mine|inbox|os|info|link","id":"…","title":"…","url":"https://…"}]
 *   I 상태   : 논의중 / 결론 / 보류 / 보관
 *
 * 서버 기능
 *   관리자 연결키(BOARD_TOKEN, 본문 token) 필요:
 *     opinionPing                       → {ok, service, version}
 *     opinionList                       → {ok, notes:[…]}   (보관 포함 전체, 새것부터)
 *     opinionSave  {note:{id?, baseUpdatedAt?, date, topic, opinions:[{ai,text}], conclusion, todos:[{text,done}],
 *                   links:[…], status, tags:[…]}, by}  → 새로 만들거나(id 없음) 고친 기록 {ok, note}
 *                   (고칠 때 baseUpdatedAt 이 지금 값과 다르면 SOURCE_CHANGED_CHECK_REQUIRED)
 *     opinionAdd   {id, ai, text, by}   → 그 기록에 의견 한 칸 덧붙이기 {ok, note}
 *     opinionTodo  {id, index, done}    → 할 일 하나 체크/해제 {ok, note}
 *     opinionStatus{id, status}         → 상태만 바꾸기 {ok, note}
 *   외부 AI 전용 키(정보함 submitInfo와 같은 키, 본문 key 또는 주소 ?key=):
 *     opinionSubmit {key, requestId, date, topic, opinion, conclusion?, todos?, links?, tags?, noteId?}
 *       → 같은 날짜·같은 주제(또는 noteId) 기록이 있으면 그 기록에 의견을 덧붙이고, 없으면 새 기록.
 *         의견에 붙는 AI 이름은 본문이 아니라 키에 묶인 이름만 씁니다. 같은 requestId 재전송은 무시.
 * ============================================================================ */

var OB_SHEET_NAME = '의견정리';
var OB_HEADERS = ['id', '날짜', '주제', '참여AI', '의견', '결론', '다음할일', '관련자료', '상태', '태그', '작성자', '만든시각', '수정시각', 'requestId'];
var OB_STATUSES = ['논의중', '결론', '보류', '보관'];
var OB_SOURCES = ['mine', 'inbox', 'os', 'info', 'topic', 'link'];
var OB_MAX_TEXT = 8000;      // 의견 한 칸
var OB_MAX_CELL = 45000;     // 시트 칸 하나
var OB_MAX_OPINIONS = 40;
var OB_MAX_TODOS = 40;
var OB_MAX_LINKS = 20;
var OB_MAX_TAGS = 10;

function opinionDispatch_(e, body) {
  try {
    var action = String(body.action || '');
    if (action === 'opinionSubmit') {
      var agent = verifyAgentKeyAny_([body.key, e && e.parameter && e.parameter.key]);
      return obLocked_(function () { return obSubmit_(body, agent); });
    }
    verifyToken_(body && body.token);
    if (action === 'opinionPing') return jsonOut_({ ok: true, service: 'hitop-opinion-board', version: 1 });
    if (action === 'opinionList') return jsonOut_(obList_());
    if (action === 'opinionSave') return obLocked_(function () { return obSave_(body); });
    if (action === 'opinionAdd') return obLocked_(function () { return obAdd_(body); });
    if (action === 'opinionTodo') return obLocked_(function () { return obTodo_(body); });
    if (action === 'opinionStatus') return obLocked_(function () { return obStatus_(body); });
    throw new Error('INVALID_ACTION');
  } catch (err) {
    return jsonError_(err);
  }
}

function obLocked_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return jsonError_(new Error('BUSY'));
  try { return jsonOut_(fn()); } catch (err) { return jsonError_(err); } finally { lock.releaseLock(); }
}

/* ---------- 탭 ---------- */
function obSheet_() {
  var ctx = openContext_();
  var sh = ctx.ss.getSheetByName(OB_SHEET_NAME);
  if (!sh) sh = ctx.ss.insertSheet(OB_SHEET_NAME);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, OB_HEADERS.length).setValues([OB_HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange(1, 1, sh.getMaxRows(), OB_HEADERS.length).setNumberFormat('@');
  }
  return sh;
}

function obCell_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
  if (v === null || v === undefined) return '';
  return String(v).replace(/^'/, '');
}

function obDateCell_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd');
  return obCell_(v).slice(0, 10);
}

/* ---------- 칸 <-> 기록 ---------- */
function obParseOpinions_(text) {
  var out = [];
  var cur = null;
  String(text || '').replace(/\r\n?/g, '\n').split('\n').forEach(function (line) {
    var m = line.match(/^\[([^\]\n]{1,30})\]\s?(.*)$/);
    if (m) {
      if (cur) out.push(cur);
      cur = { ai: m[1].trim(), text: m[2] };
    } else if (cur) {
      cur.text += '\n' + line;
    } else if (line.trim()) {
      cur = { ai: '기타', text: line };
    }
  });
  if (cur) out.push(cur);
  return out.map(function (o) { return { ai: o.ai, text: o.text.replace(/\s+$/, '') }; }).filter(function (o) { return o.text; });
}

function obFormatOpinions_(list) {
  return list.map(function (o) { return '[' + o.ai + '] ' + o.text; }).join('\n\n');
}

function obParseTodos_(text) {
  return String(text || '').replace(/\r\n?/g, '\n').split('\n').map(function (line) {
    var t = line.trim();
    if (!t) return null;
    var m = t.match(/^(?:[-*•]\s*)?\[( |x|X|v|V)\]\s*(.*)$/);
    if (m) return { text: m[2].trim(), done: m[1] !== ' ' };
    return { text: t.replace(/^[-*•]\s*/, ''), done: false };
  }).filter(function (x) { return x && x.text; });
}

function obFormatTodos_(list) {
  return list.map(function (t) { return (t.done ? '[x] ' : '[ ] ') + t.text; }).join('\n');
}

function obParseLinks_(text) {
  var s = obCell_(text).trim();
  if (!s) return [];
  try {
    var arr = JSON.parse(s);
    return Array.isArray(arr) ? obCleanLinks_(arr) : [];
  } catch (e) {
    // 사람이 시트에 직접 "제목 | 링크" 로 적은 경우도 읽어 줍니다
    return obCleanLinks_(s.split('\n').map(function (line) {
      var p = line.split('|');
      var url = (line.match(/https?:\/\/[^\s|]+/) || [''])[0];
      return { src: 'link', title: p[0].trim(), url: url };
    }));
  }
}

function obCleanLinks_(arr) {
  var out = [];
  (arr || []).forEach(function (l) {
    if (!l || typeof l !== 'object' || out.length >= OB_MAX_LINKS) return;
    var src = OB_SOURCES.indexOf(String(l.src || '')) >= 0 ? String(l.src) : 'link';
    var url = sanitizeHttpsUrl_(l.url) || sanitizeUrl_(l.url);
    var title = limitStr_(strVal_(l.title), 300);
    var id = limitStr_(strVal_(l.id), 200);
    if (!title && !url) return;
    out.push({ src: src, id: id, title: title || url, url: url });
  });
  return out;
}

function obRowToNote_(r, rowNo) {
  var opinions = obParseOpinions_(obCell_(r[4]));
  return {
    id: obCell_(r[0]),
    date: obDateCell_(r[1]),
    topic: obCell_(r[2]),
    ais: obCell_(r[3]).split(/\s*,\s*/).filter(Boolean),
    opinions: opinions,
    conclusion: obCell_(r[5]),
    todos: obParseTodos_(obCell_(r[6])),
    links: obParseLinks_(r[7]),
    status: OB_STATUSES.indexOf(obCell_(r[8])) >= 0 ? obCell_(r[8]) : '논의중',
    tags: obCell_(r[9]).split(/\s*,\s*/).filter(Boolean),
    by: obCell_(r[10]),
    createdAt: obCell_(r[11]),
    updatedAt: obCell_(r[12]),
    requestId: obCell_(r[13]),
    row: rowNo
  };
}

function obNoteToRow_(n) {
  var ais = [];
  n.opinions.forEach(function (o) { if (ais.indexOf(o.ai) < 0) ais.push(o.ai); });
  (n.extraAis || []).forEach(function (a) { if (ais.indexOf(a) < 0) ais.push(a); });
  var row = [
    n.id, n.date, n.topic, ais.join(', '), obFormatOpinions_(n.opinions), n.conclusion,
    obFormatTodos_(n.todos), n.links.length ? JSON.stringify(n.links) : '', n.status, n.tags.join(', '),
    n.by, n.createdAt, n.updatedAt, n.requestId || ''
  ];
  for (var i = 0; i < row.length; i++) {
    if (typeof row[i] === 'string' && row[i].length > OB_MAX_CELL) throw new Error('CONTENT_TOO_LARGE');
  }
  return row;
}

function obReadAll_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, 1, last - 1, OB_HEADERS.length).getValues();
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    if (!obCell_(vals[i][0])) continue;
    out.push(obRowToNote_(vals[i], i + 2));
  }
  return out;
}

function obFind_(sh, id) {
  var all = obReadAll_(sh);
  for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
  throw new Error('NOT_FOUND');
}

function obWrite_(sh, note) {
  var row = obNoteToRow_(note);
  if (note.row) cbSafeSetValues_(sh.getRange(note.row, 1, 1, row.length), [row]);
  else cbAppendRow_(sh, row);
  var out = {};
  Object.keys(note).forEach(function (k) { if (k !== 'row' && k !== 'extraAis') out[k] = note[k]; });
  out.ais = row[3].split(/\s*,\s*/).filter(Boolean);
  return out;
}

/* ---------- 입력 다듬기 ---------- */
function obAiName_(v) {
  var s = strVal_(v).replace(/[\[\]\n\r,]/g, ' ').replace(/\s+/g, ' ').trim();
  return limitStr_(s, 30);
}

function obText_(v, max) {
  return limitStr_(String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim(), max || OB_MAX_TEXT);
}

function obOpinionText_(v) {
  // 다른 의견의 시작처럼 보이는 줄([이름] …)이 본문 안에 있으면 앞에 공백을 붙여 섞이지 않게 합니다
  return obText_(v).replace(/^\[/gm, ' [');
}

function obCleanOpinions_(arr) {
  var out = [];
  (Array.isArray(arr) ? arr : []).forEach(function (o) {
    if (!o || out.length >= OB_MAX_OPINIONS) return;
    var ai = obAiName_(o.ai) || '소장님';
    var text = obOpinionText_(o.text);
    if (text) out.push({ ai: ai, text: text });
  });
  return out;
}

function obCleanTodos_(arr) {
  var out = [];
  (Array.isArray(arr) ? arr : (typeof arr === 'string' ? obParseTodos_(arr) : [])).forEach(function (t) {
    if (!t || out.length >= OB_MAX_TODOS) return;
    var text = obText_(typeof t === 'string' ? t : t.text, 500).replace(/\n+/g, ' ');
    if (text) out.push({ text: text, done: !!(t && t.done === true) });
  });
  return out;
}

function obCleanTags_(arr) {
  var list = Array.isArray(arr) ? arr : String(arr || '').split(',');
  var out = [];
  list.forEach(function (t) {
    var s = limitStr_(strVal_(t).replace(/[,\n\r#]/g, ' ').trim(), 20);
    if (s && out.indexOf(s) < 0 && out.length < OB_MAX_TAGS) out.push(s);
  });
  return out;
}

function obNewId_() { return 'op-' + Date.now() + '-' + Utilities.getUuid().slice(0, 6); }

function obBy_(v) {
  var s = obAiName_(v);
  return s || '소장님';
}

/* ---------- 기능 ---------- */
function obList_() {
  var notes = obReadAll_(obSheet_()).map(function (n) { delete n.row; return n; });
  notes.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return a.createdAt < b.createdAt ? 1 : (a.createdAt > b.createdAt ? -1 : 0);
  });
  return { ok: true, notes: notes, statuses: OB_STATUSES };
}

function obSave_(body) {
  var src = body && body.note;
  if (!src || typeof src !== 'object') throw new Error('INVALID_REQUEST');
  var sh = obSheet_();
  var now = kstNowString_();
  var topic = obText_(src.topic, 200).replace(/\n+/g, ' ');
  if (!topic) throw new Error('MISSING_TITLE');
  var date = strVal_(src.date) || kstTodayDate_();
  if (!isValidDateStr_(date)) throw new Error('INVALID_DATE');
  var base = src.id ? obFind_(sh, strVal_(src.id)) : null;
  // 화면에서 연 뒤에 다른 AI가 의견을 덧붙였으면 덮어쓰지 않고 다시 불러오게 합니다
  if (base && strVal_(src.baseUpdatedAt) && strVal_(src.baseUpdatedAt) !== base.updatedAt) throw new Error('SOURCE_CHANGED_CHECK_REQUIRED');
  var note = {
    id: base ? base.id : obNewId_(),
    date: date,
    topic: topic,
    opinions: obCleanOpinions_(src.opinions),
    extraAis: (Array.isArray(src.ais) ? src.ais : []).map(obAiName_).filter(Boolean).slice(0, 15),
    conclusion: obText_(src.conclusion, OB_MAX_TEXT),
    todos: obCleanTodos_(src.todos),
    links: obCleanLinks_(src.links),
    status: OB_STATUSES.indexOf(strVal_(src.status)) >= 0 ? strVal_(src.status) : (base ? base.status : '논의중'),
    tags: obCleanTags_(src.tags),
    by: base ? base.by : obBy_(body.by),
    createdAt: base ? base.createdAt : now,
    updatedAt: now,
    requestId: base ? base.requestId : '',
    row: base ? base.row : 0
  };
  return { ok: true, note: obWrite_(sh, note) };
}

function obAdd_(body) {
  var sh = obSheet_();
  var note = obFind_(sh, strVal_(body.id));
  var text = obOpinionText_(body.text);
  if (!text) throw new Error('MISSING_TEXT');
  if (note.opinions.length >= OB_MAX_OPINIONS) throw new Error('CONTENT_TOO_LARGE');
  note.opinions.push({ ai: obAiName_(body.ai) || obBy_(body.by), text: text });
  note.updatedAt = kstNowString_();
  return { ok: true, note: obWrite_(sh, note) };
}

function obTodo_(body) {
  var sh = obSheet_();
  var note = obFind_(sh, strVal_(body.id));
  var i = Number(body.index);
  if (!(i >= 0 && i < note.todos.length && Math.floor(i) === i)) throw new Error('INVALID_REQUEST');
  note.todos[i].done = body.done === true;
  note.updatedAt = kstNowString_();
  return { ok: true, note: obWrite_(sh, note) };
}

function obStatus_(body) {
  var st = strVal_(body.status);
  if (OB_STATUSES.indexOf(st) < 0) throw new Error('INVALID_STATUS');
  var sh = obSheet_();
  var note = obFind_(sh, strVal_(body.id));
  note.status = st;
  note.updatedAt = kstNowString_();
  return { ok: true, note: obWrite_(sh, note) };
}

function obSubmit_(body, agent) {
  var requestId = strVal_(body.requestId);
  if (!/^[A-Za-z0-9_.:-]{8,100}$/.test(requestId)) throw new Error('INVALID_REQUEST_ID');
  var sh = obSheet_();
  var all = obReadAll_(sh);
  for (var i = 0; i < all.length; i++) {
    if (all[i].requestId && all[i].requestId.split(' ').indexOf(requestId) >= 0) {
      return { ok: true, duplicate: true, id: all[i].id };
    }
  }
  var text = obOpinionText_(body.opinion || body.text);
  if (!text) throw new Error('MISSING_TEXT');
  var topic = obText_(body.topic, 200).replace(/\n+/g, ' ');
  var date = strVal_(body.date) || kstTodayDate_();
  if (!isValidDateStr_(date)) throw new Error('INVALID_DATE');
  var now = kstNowString_();

  var target = null;
  var noteId = strVal_(body.noteId);
  for (var j = 0; j < all.length; j++) {
    if ((noteId && all[j].id === noteId) || (!noteId && topic && all[j].date === date && all[j].topic === topic)) { target = all[j]; break; }
  }
  if (noteId && !target) throw new Error('NOT_FOUND');
  if (!target && !topic) throw new Error('MISSING_TITLE');

  if (target) {
    if (target.opinions.length >= OB_MAX_OPINIONS) throw new Error('CONTENT_TOO_LARGE');
    target.opinions.push({ ai: agent, text: text });
    var moreTodos = obCleanTodos_(body.todos);
    target.todos = target.todos.concat(moreTodos).slice(0, OB_MAX_TODOS);
    target.links = obCleanLinks_(target.links.concat(obCleanLinks_(body.links)));
    var concl = obText_(body.conclusion, OB_MAX_TEXT);
    if (concl && !target.conclusion) target.conclusion = concl;
    else if (concl) target.opinions[target.opinions.length - 1].text += '\n(결론 제안) ' + concl;
    // requestId 는 여러 개를 공백으로 이어 붙여 재전송을 막습니다 (최근 2,000자만 남김)
    target.requestId = ((target.requestId ? target.requestId + ' ' : '') + requestId).slice(-2000);
    target.updatedAt = now;
    var saved = obWrite_(sh, target);
    return { ok: true, duplicate: false, id: saved.id, appended: true };
  }
  var note = {
    id: obNewId_(), date: date, topic: topic,
    opinions: [{ ai: agent, text: text }], extraAis: [],
    conclusion: obText_(body.conclusion, OB_MAX_TEXT),
    todos: obCleanTodos_(body.todos), links: obCleanLinks_(body.links),
    status: '논의중', tags: obCleanTags_(body.tags), by: agent,
    createdAt: now, updatedAt: now, requestId: requestId, row: 0
  };
  var made = obWrite_(sh, note);
  return { ok: true, duplicate: false, id: made.id, appended: false };
}

// 편집기에서 실행: '의견정리' 탭이 준비됐는지 확인
function testOpinionBoard() {
  var sh = obSheet_();
  Logger.log('의견정리 탭 준비 완료 (기록 ' + Math.max(0, sh.getLastRow() - 1) + '개)');
}
