/* ============================================================================
 * 하이탑 소재 게시판 · 표시 저장 (topic-board.gs)
 * ----------------------------------------------------------------------------
 * - '하이탑 콘텐츠 보드' Apps Script 프로젝트에 "새 파일"로 추가합니다.
 *   (기존 content-board.gs 내용은 그대로 두고, doPost 안에 아래 한 줄만 넣습니다)
 *
 *   doPost 안, assistantBridge 줄 바로 아래:
 *   if (/^topic[A-Z]/.test(String(body.action || ''))) return topicDispatch_(body);
 *
 * - 하는 일: 소재 게시판(topic-board.html)에서 소재마다 붙이는 표시만 저장합니다.
 *   상태(대기 / 선택됨 / 지난 소재 / 숨김), 칸(파주시 뉴스 / 법령 정보 / 부동산 소식 / 공고 / 기타),
 *   메모, 선택한 날, 누가 바꿨는지.
 * - 저장 위치: 같은 '하이탑 콘텐츠 보드 DB' 시트의 새 탭 '소재게시판' (처음 부를 때 자동으로 만듭니다).
 * - 소재 원문(정보함·AI 수집함)은 건드리지 않습니다. 이 탭은 표시만 담습니다.
 * - 관리자 연결키(BOARD_TOKEN)가 있어야만 됩니다. 외부 AI 전용 키로는 안 됩니다.
 * - Claude는 구글 시트 연결로 이 탭을 직접 읽고 씁니다 (열 순서를 바꾸지 마세요).
 * ============================================================================ */

var TB_SHEET_NAME = '소재게시판';
// 열 순서 절대 변경 금지 (Claude가 열 위치로 읽고 씁니다)
var TB_HEADERS = ['topicKey', '상태', '분류', '메모', '선택일', '수정일', '수정자'];
var TB_STATUSES = ['대기', '선택됨', '지난 소재', '숨김'];
var TB_CATEGORIES = ['', '파주시 뉴스', '법령 정보', '부동산 소식', '공고', '기타'];
var TB_EDITORS = ['소장님', 'Claude'];
var TB_KEY_RE = /^(info|inbox|news):[A-Za-z0-9_.:#-]{1,160}$/;
var TB_MAX_BATCH = 50;

function topicDispatch_(body) {
  try {
    verifyToken_(body && body.token);
    var action = String(body.action || '');
    if (action === 'topicPing') return jsonOut_({ ok: true, service: 'hitop-topic-board', version: 1 });
    if (action === 'topicMarks') return jsonOut_(tbList_());
    if (action === 'topicSetMark') {
      var lock = LockService.getScriptLock();
      if (!lock.tryLock(20000)) throw new Error('BUSY');
      try {
        return jsonOut_(tbSet_(body));
      } finally {
        lock.releaseLock();
      }
    }
    throw new Error('INVALID_ACTION');
  } catch (err) {
    return jsonError_(err);
  }
}

function tbSheet_() {
  var ctx = openContext_();
  var sh = ctx.ss.getSheetByName(TB_SHEET_NAME);
  if (!sh) sh = ctx.ss.insertSheet(TB_SHEET_NAME);
  if (sh.getLastRow() === 0) {
    var head = sh.getRange(1, 1, 1, TB_HEADERS.length);
    head.setValues([TB_HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange(1, 1, sh.getMaxRows(), TB_HEADERS.length).setNumberFormat('@');
  }
  return sh;
}

function tbCell_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
  return v === null || v === undefined ? '' : String(v);
}

function tbRowToMark_(r) {
  return {
    key: tbCell_(r[0]),
    status: tbCell_(r[1]),
    category: tbCell_(r[2]),
    memo: tbCell_(r[3]).replace(/^'/, ''),
    selectedAt: tbCell_(r[4]),
    updatedAt: tbCell_(r[5]),
    by: tbCell_(r[6])
  };
}

function tbList_() {
  var sh = tbSheet_();
  var last = sh.getLastRow();
  var marks = [];
  if (last >= 2) {
    var rows = sh.getRange(2, 1, last - 1, TB_HEADERS.length).getValues();
    for (var i = 0; i < rows.length; i++) {
      var m = tbRowToMark_(rows[i]);
      if (m.key) marks.push(m);
    }
  }
  return { ok: true, marks: marks, statuses: TB_STATUSES, categories: TB_CATEGORIES.slice(1) };
}

function tbSet_(body) {
  var list = Array.isArray(body.marks) ? body.marks : [body];
  if (!list.length || list.length > TB_MAX_BATCH) throw new Error('INVALID_REQUEST');

  var sh = tbSheet_();
  var last = sh.getLastRow();
  var keys = last >= 2 ? sh.getRange(2, 1, last - 1, 1).getValues() : [];
  var rowOf = {};
  for (var i = 0; i < keys.length; i++) {
    var k = tbCell_(keys[i][0]);
    if (k) rowOf[k] = i + 2;
  }

  var editor = TB_EDITORS.indexOf(strVal_(body.by)) >= 0 ? strVal_(body.by) : '소장님';
  var now = kstNowString_();
  var saved = [];

  for (var j = 0; j < list.length; j++) {
    var p = list[j];
    if (!p || typeof p !== 'object') throw new Error('INVALID_REQUEST');
    var key = strVal_(p.key);
    if (!TB_KEY_RE.test(key)) throw new Error('MISSING_ID');
    var hasStatus = Object.prototype.hasOwnProperty.call(p, 'status');
    var hasCat = Object.prototype.hasOwnProperty.call(p, 'category');
    var hasMemo = Object.prototype.hasOwnProperty.call(p, 'memo');
    if (hasStatus && strVal_(p.status) !== '' && TB_STATUSES.indexOf(strVal_(p.status)) < 0) throw new Error('INVALID_STATUS');
    if (hasCat && TB_CATEGORIES.indexOf(strVal_(p.category)) < 0) throw new Error('INVALID_REQUEST');

    var rowIdx = rowOf[key];
    var cur = rowIdx
      ? tbRowToMark_(sh.getRange(rowIdx, 1, 1, TB_HEADERS.length).getValues()[0])
      : { key: key, status: '', category: '', memo: '', selectedAt: '', updatedAt: '', by: '' };

    if (hasStatus) {
      var next = strVal_(p.status);
      if (next === '선택됨' && cur.status !== '선택됨') cur.selectedAt = now;
      if (next !== '선택됨') cur.selectedAt = '';
      cur.status = next;
    }
    if (hasCat) cur.category = strVal_(p.category);
    if (hasMemo) cur.memo = limitStr_(strVal_(p.memo), 1000);
    cur.updatedAt = now;
    cur.by = editor;

    var row = [cur.key, cur.status, cur.category, cur.memo, cur.selectedAt, cur.updatedAt, cur.by];
    if (rowIdx) {
      cbSafeSetValues_(sh.getRange(rowIdx, 1, 1, TB_HEADERS.length), [row]);
    } else {
      cbAppendRow_(sh, row);
      rowOf[key] = sh.getLastRow();
    }
    saved.push(cur);
  }
  return { ok: true, marks: saved };
}

// 편집기에서 실행해 보는 확인용 (탭을 만들고 개수만 로그에 남깁니다. 기존 자료는 바꾸지 않습니다)
function testTopicBoard() {
  var r = tbList_();
  Logger.log('소재게시판 탭 준비 완료. 저장된 표시 ' + r.marks.length + '건');
}

/* ============================================================================
 * 정보함 보고 키 확인 (하크 UNAUTHORIZED 대응, 2026-12-12)
 * ----------------------------------------------------------------------------
 * - 외부 AI 키를 본문 "key"와 주소 ?key= 두 곳에서 모두 받아 봅니다.
 *   (예전에는 본문에 key가 있으면 주소의 key는 보지 않아서, 본문에 낡은 값이
 *    남아 있으면 주소에 맞는 키가 있어도 UNAUTHORIZED가 났습니다)
 * - 키 앞뒤 공백·줄바꿈은 떼고 비교합니다.
 * - 실패하면 마지막 실패 기록(시각·키가 어디에 있었는지·길이)만 남깁니다. 키 값은 남기지 않습니다.
 * - content-board.gs doPost 안의
 *     var verifiedAgentName = verifyAgentKey_(agentKey);
 *   줄을
 *     var verifiedAgentName = verifyAgentKeyAny_([body.key, e.parameter && e.parameter.key]);
 *   로 바꿔서 씁니다.
 * ============================================================================ */
var TB_PROP_AUTH_FAIL = 'LAST_AGENT_AUTH_FAIL';

function verifyAgentKeyAny_(candidates) {
  var tried = [];
  for (var i = 0; i < candidates.length; i++) {
    var k = String(candidates[i] == null ? '' : candidates[i]).trim();
    if (!k) { tried.push(''); continue; }
    tried.push(k);
    try {
      return verifyAgentKey_(k);
    } catch (err) {
      // 다음 후보로
    }
  }
  try {
    var where = ['body', 'url'];
    var info = { at: kstNowString_() };
    for (var j = 0; j < tried.length; j++) {
      info[where[j] || ('k' + j)] = tried[j] ? ('있음 ' + tried[j].length + '자') : '없음';
    }
    PropertiesService.getScriptProperties().setProperty(TB_PROP_AUTH_FAIL, JSON.stringify(info));
  } catch (e) {}
  throw new Error('UNAUTHORIZED');
}

// 편집기에서 실행: AI별 키가 몇 개 있는지, 마지막 보고 날짜, 마지막 실패 기록을 로그로 보여 줍니다 (키 값은 안 보여 줌)
function checkAgentKeys() {
  var props = PropertiesService.getScriptProperties();
  var map = loadAgentKeysMap_(props);
  var count = {};
  Object.keys(map).forEach(function (k) {
    var name = strVal_(map[k]);
    count[name] = count[name] || { n: 0, len: [] };
    count[name].n++;
    count[name].len.push(k.length);
  });
  Logger.log('--- 등록된 외부 AI 키 ---');
  Object.keys(count).forEach(function (name) {
    Logger.log(name + ': ' + count[name].n + '개 (길이 ' + count[name].len.join(', ') + '자)');
  });
  if (!count['하크']) Logger.log('하크 키가 없어요 → createHarkKey 를 실행해 새 키를 받아 하크에게 주세요.');

  try {
    var ctx = openContext_();
    var sheets = ensureSheets_(ctx.ss);
    var items = readAllInfo_(sheets.info);
    var last = {};
    items.forEach(function (it) {
      var s = strVal_(it.source) || '?';
      var d = String(it.createdAt || it.date || '');
      if (!last[s] || d > last[s]) last[s] = d;
    });
    Logger.log('--- 정보함 마지막 보고 ---');
    Object.keys(last).forEach(function (s) { Logger.log(s + ': ' + last[s]); });
  } catch (e) {
    Logger.log('정보함 읽기 실패: ' + e.message);
  }
  Logger.log('--- 마지막 키 실패 ---');
  Logger.log(props.getProperty(TB_PROP_AUTH_FAIL) || '기록 없음');
}
