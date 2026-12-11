/**
 * 하이탑 AI 수집함 · Google Apps Script 웹앱
 *
 * 뮤즈·하크·피클 같은 AI가 스레드·인스타·유튜브 자료를 정리해 올리는 검토 전 수집함입니다.
 * 자료는 구글 드라이브의 시트 '하이탑_AI수집함_DB'에만 저장합니다 (글자만, 이미지 없음).
 *
 * 보안
 * - 올리기(create)와 내가 올린 최근 글 보기(recent)는 AI별 비밀 코드가 맞을 때만 됩니다.
 *   코드 원문은 저장하지 않고 SHA-256 해시만 스크립트 속성에 둡니다.
 *   이 코드로는 수집함에 추가만 되고, 다른 게시판·고객 정보는 이 스크립트가 아예 열지 않습니다.
 * - 목록 보기·상태 바꾸기·코드 만들기는 하이탑 업무센터 관리자 로그인만 됩니다.
 *   화면이 보낸 로그인 표(JWT)로 Supabase rpc/is_admin 을 불러 확인합니다 (데이터는 Supabase에 저장 안 함).
 *
 * 설치 (소장님 구글 계정, 처음 한 번)
 * 1) script.google.com > 새 프로젝트 > 이 파일 내용 전체를 붙여넣기 > 저장
 * 2) 위 함수 선택에서 setupAiInbox 를 골라 실행 > 권한 허용 (이어서 testAiInbox 를 실행하면 저장이 되는지 확인합니다)
 * 3) 배포 > 새 배포 > 유형: 웹 앱 > 실행 사용자: 나 / 액세스 권한: 모든 사용자 > 배포
 * 4) 나온 웹 앱 URL(…/exec)을 Claude에게 알려 주면 화면과 연결합니다.
 * 코드를 고친 뒤에는 배포 관리 > 연필 > 버전: 새 버전 으로 같은 주소를 유지합니다.
 */

var INBOX_SHEET_NAME = '수집함';
var INBOX_FILE_NAME = '하이탑_AI수집함_DB';
var DEFAULT_SHEET_ID = '';  // 비워 두면 setupAiInbox 가 새 시트를 만들고 속성에 저장합니다.
var WORKCENTER_FOLDER_ID = '10BrzqM2FNIpk_M_XW3DVPjt-7V0k1Img';
var SUPABASE_URL = 'https://xaxbkdnrzsghsabkdvzj.supabase.co';
// 공개용(anon) 키입니다. 업무센터 화면 코드에도 이미 들어 있는 값이며 비밀이 아닙니다.
var SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhheGJrZG5yenNnaHNhYmtkdnpqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQwNjc5NTIsImV4cCI6MjA4OTY0Mzk1Mn0.l27ZYQHLt48p7EQrZ8gbAOmJHvCfIur84CtgoWlA8Wg';
var DAILY_LIMIT_PER_AI = 300;
var MAX_LIST = 800;

var HEADERS = ['id', '올린시각', '올린AI', '제목', '원문링크', '링크키', '플랫폼', '분야', '중요도',
  '요약', '댓글요점', '활용법', '주의', '상태', '검토시각', '올린경로', '요청ID'];
var COL = {};
HEADERS.forEach(function (h, i) { COL[h] = i; });

var STATUS = { new: '검토 대기', moved_my: '내 자료로 옮김', moved_os: '오픈소스로 옮김', discarded: '버림' };
var STATUS_CODE = {};
Object.keys(STATUS).forEach(function (k) { STATUS_CODE[STATUS[k]] = k; });

var CATEGORIES = {
  ai: 'AI·자동화', shorts: '숏폼·쇼츠', video: '영상·편집', image: '이미지·디자인', audio: '음성·BGM',
  marketing: '마케팅·SNS', realestate: '부동산·법령', prompt: '프롬프트·문서', ops: '운영·메모'
};

var LIMITS = { title: 200, sourceUrl: 2048, summary: 8000, comments: 6000, howToUse: 6000, caution: 3000, requestId: 80 };

/* ---------- 설치 ---------- */
function setupAiInbox() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('SHEET_ID') || DEFAULT_SHEET_ID;
  var ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create(INBOX_FILE_NAME);
    try {
      var file = DriveApp.getFileById(ss.getId());
      DriveApp.getFolderById(WORKCENTER_FOLDER_ID).addFile(file);
      DriveApp.getRootFolder().removeFile(file);
    } catch (e) { /* 폴더가 없으면 내 드라이브에 둡니다 */ }
  }
  props.setProperty('SHEET_ID', ss.getId());
  ensureSheet_(ss);
  if (!props.getProperty('AI_CODES')) props.setProperty('AI_CODES', '{}');
  Logger.log('AI 수집함 시트: ' + ss.getUrl());
  Logger.log('이제 배포 > 새 배포 > 웹 앱으로 배포하세요.');
}

function ensureSheet_(ss) {
  var sh = ss.getSheetByName(INBOX_SHEET_NAME);
  if (!sh) {
    sh = ss.getSheets().length === 1 && ss.getSheets()[0].getLastRow() === 0
      ? ss.getSheets()[0].setName(INBOX_SHEET_NAME)
      : ss.insertSheet(INBOX_SHEET_NAME);
  }
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function getSheet_() {
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID') || DEFAULT_SHEET_ID;
  if (!id) throw new Error('NOT_SETUP');
  return ensureSheet_(SpreadsheetApp.openById(id));
}

/* ---------- 도구 ---------- */
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function sha256_(text) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function clean_(v, max) {
  if (v === undefined || v === null) return '';
  if (Object.prototype.toString.call(v) === '[object Array]') v = v.join('\n');
  var s = String(v).replace(/\r\n?/g, '\n').trim();
  // 시트가 수식으로 읽지 않도록 맨 앞 = + - @ 를 막습니다.
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s.length > max ? s.slice(0, max) : s;
}

function urlKey_(url) {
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

function platformOf_(key) {
  if (!key) return '';
  if (/^threads[:.]/.test(key)) return 'threads';
  if (/^instagram[:.]/.test(key)) return 'instagram';
  if (/^youtube[:.]/.test(key) || /^youtu\.be/.test(key)) return 'youtube';
  if (/^blog\.naver\.com/.test(key)) return 'blog';
  return 'web';
}

function categoryOf_(v) {
  var s = String(v || '').trim();
  if (!s) return '';
  if (CATEGORIES[s]) return CATEGORIES[s];
  var plain = s.replace(/[^가-힣A-Za-z]/g, '');
  for (var k in CATEGORIES) {
    if (CATEGORIES[k].replace(/[^가-힣A-Za-z]/g, '') === plain) return CATEGORIES[k];
  }
  return s.slice(0, 60);
}

function ratingOf_(v) {
  var s = String(v === undefined || v === null ? '' : v);
  var stars = (s.match(/★/g) || []).length;
  var n = stars || Math.round(Number(s.replace(/[^0-9.]/g, '')));
  if (!isFinite(n) || n < 1) return '';
  return Math.min(5, n);
}

/* 설치 확인: 시트에 테스트 글 한 줄을 넣었다가 바로 지웁니다. (편집기에서 실행) */
function testAiInbox() {
  var r = create_({ agent: '설치 테스트', title: '설치 확인용 테스트 글',
    sourceUrl: 'https://example.com/hitop-ai-inbox-selftest-' + Date.now(),
    summary: '자동 테스트', requestId: 'selftest-' + Date.now() }, 'paste');
  if (!r.ok) throw new Error('저장 실패: ' + r.error);
  var found = list_().items.some(function (x) { return x.id === r.id; });
  var d = deleteItem_({ id: r.id });
  if (!found || !d.ok) throw new Error('읽기 또는 지우기 실패');
  Logger.log('테스트 통과: 저장 → 읽기 → 지우기 모두 됐습니다. 시트에는 남은 것이 없습니다.');
}

/* ---------- 코드 (AI별) ---------- */
function loadCodes_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('AI_CODES') || '{}'); }
  catch (e) { return {}; }
}
function saveCodes_(codes) {
  PropertiesService.getScriptProperties().setProperty('AI_CODES', JSON.stringify(codes));
}
function agentForCode_(code) {
  code = String(code || '').trim();
  if (code.length < 20 || code.length > 200) return '';
  var entry = loadCodes_()[sha256_(code)];
  return entry && entry.agent ? entry.agent : '';
}
function newCode_() {
  var raw = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  return 'hitopai_' + sha256_(raw + Date.now()).slice(0, 40);
}

/* ---------- 관리자 확인 (업무센터 로그인) ---------- */
function isAdmin_(jwt) {
  jwt = String(jwt || '').trim();
  if (!/^[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+$/.test(jwt)) return false;
  var cache = CacheService.getScriptCache();
  var cacheKey = 'adm_' + sha256_(jwt).slice(0, 40);
  if (cache.get(cacheKey) === '1') return true;
  var res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/is_admin', {
    method: 'post', contentType: 'application/json', payload: '{}', muteHttpExceptions: true,
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + jwt }
  });
  var ok = res.getResponseCode() === 200 && String(res.getContentText()).trim() === 'true';
  if (ok) cache.put(cacheKey, '1', 300);
  return ok;
}

/* ---------- 입구 ---------- */
function doGet() {
  return json_({
    ok: true, service: '하이탑 AI 수집함',
    how: 'POST (Content-Type: text/plain 또는 application/json) {"action":"create","code":"AI별 비밀코드","title":"제목","sourceUrl":"https://...","category":"AI·자동화","rating":4,"summary":"요약","comments":"댓글 요점","howToUse":"활용법","caution":"주의"}',
    note: '이 주소는 수집함에 추가만 합니다. 비밀 코드는 소장님께 받으세요.'
  });
}

function doPost(e) {
  var body = {};
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '';
    if (raw.length > 80000) return json_({ ok: false, error: 'REQUEST_TOO_LARGE' });
    body = raw ? JSON.parse(raw) : {};
    if (!body || typeof body !== 'object') throw new Error('x');
  } catch (err) {
    if (e && e.parameter && e.parameter.code) body = e.parameter;
    else return json_({ ok: false, error: 'INVALID_REQUEST' });
  }
  var action = String(body.action || 'create');
  try {
    if (action === 'create') return json_(create_(body, String(body.via || '') === 'api' ? 'api' : 'page'));
    if (action === 'recent') return json_(recent_(body));
    if (!isAdmin_(body.auth)) return json_({ ok: false, error: 'NOT_ADMIN' });
    if (action === 'list') return json_(list_());
    if (action === 'setStatus') return json_(setStatus_(body));
    if (action === 'paste') return json_(create_(body, 'paste'));
    if (action === 'agents') return json_(agents_());
    if (action === 'issueCode') return json_(issueCode_(body));
    if (action === 'removeCode') return json_(removeCode_(body));
    if (action === 'delete') return json_(deleteItem_(body));
    return json_({ ok: false, error: 'UNKNOWN_ACTION' });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err).slice(0, 120) });
  }
}

/* ---------- 동작 ---------- */
function create_(body, via) {
  var agent = via === 'paste' ? clean_(body.agent || '소장님', 40) : agentForCode_(body.code);
  if (!agent) return { ok: false, error: 'BAD_CODE' };
  var item = body.item && typeof body.item === 'object' ? body.item : body;
  var title = clean_(item.title, LIMITS.title);
  if (!title) return { ok: false, error: 'TITLE_REQUIRED' };
  var url = String(item.sourceUrl || item.url || item.source || '').trim();
  if (url && (!/^https?:\/\/[^\s\/]+/i.test(url) || /\s/.test(url) || url.length > LIMITS.sourceUrl)) {
    return { ok: false, error: 'BAD_URL' };
  }
  var key = urlKey_(url);
  var reqId = clean_(item.requestId, LIMITS.requestId);

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = getSheet_();
    var last = sh.getLastRow();
    var rows = last > 1 ? sh.getRange(2, 1, last - 1, HEADERS.length).getValues() : [];
    var dayAgo = Date.now() - 86400000;
    var todayCount = 0;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (key && r[COL['링크키']] === key) {
        return { ok: true, duplicate: true, id: r[COL.id], status: STATUS_CODE[r[COL['상태']]] || 'new' };
      }
      if (reqId && r[COL['요청ID']] === reqId && r[COL['올린AI']] === agent) {
        return { ok: true, duplicate: true, id: r[COL.id], status: STATUS_CODE[r[COL['상태']]] || 'new' };
      }
      if (r[COL['올린AI']] === agent && new Date(r[COL['올린시각']]).getTime() > dayAgo) todayCount++;
    }
    if (via !== 'paste' && todayCount >= DAILY_LIMIT_PER_AI) return { ok: false, error: 'DAILY_LIMIT' };
    var id = 'ai-' + Date.now() + '-' + Utilities.getUuid().slice(0, 6);
    var row = [];
    row[COL.id] = id;
    row[COL['올린시각']] = new Date();
    row[COL['올린AI']] = agent;
    row[COL['제목']] = title;
    row[COL['원문링크']] = url;
    row[COL['링크키']] = key;
    row[COL['플랫폼']] = platformOf_(key);
    row[COL['분야']] = categoryOf_(item.category);
    row[COL['중요도']] = ratingOf_(item.rating);
    row[COL['요약']] = clean_(item.summary, LIMITS.summary);
    row[COL['댓글요점']] = clean_(item.comments, LIMITS.comments);
    row[COL['활용법']] = clean_(item.howToUse || item.ideas, LIMITS.howToUse);
    row[COL['주의']] = clean_(item.caution, LIMITS.caution);
    row[COL['상태']] = STATUS.new;
    row[COL['검토시각']] = '';
    row[COL['올린경로']] = via;
    row[COL['요청ID']] = reqId;
    sh.appendRow(row);
    return { ok: true, duplicate: false, id: id, agent: agent, status: 'new' };
  } finally {
    lock.releaseLock();
  }
}

function rowToItem_(r) {
  var t = r[COL['올린시각']];
  var rv = r[COL['검토시각']];
  return {
    id: String(r[COL.id]), createdAt: t instanceof Date ? t.toISOString() : String(t || ''),
    agent: String(r[COL['올린AI']] || ''), title: String(r[COL['제목']] || ''),
    sourceUrl: String(r[COL['원문링크']] || ''), sourceKey: String(r[COL['링크키']] || ''),
    platform: String(r[COL['플랫폼']] || ''), category: String(r[COL['분야']] || ''),
    rating: Number(r[COL['중요도']]) || 0, summary: String(r[COL['요약']] || ''),
    comments: String(r[COL['댓글요점']] || ''), howToUse: String(r[COL['활용법']] || ''),
    caution: String(r[COL['주의']] || ''),
    status: STATUS_CODE[r[COL['상태']]] || 'new',
    reviewedAt: rv instanceof Date ? rv.toISOString() : String(rv || ''),
    via: String(r[COL['올린경로']] || '')
  };
}

function recent_(body) {
  var agent = agentForCode_(body.code);
  if (!agent) return { ok: false, error: 'BAD_CODE' };
  var sh = getSheet_();
  var last = sh.getLastRow();
  var rows = last > 1 ? sh.getRange(2, 1, last - 1, HEADERS.length).getValues() : [];
  var out = [];
  for (var i = rows.length - 1; i >= 0 && out.length < 20; i--) {
    if (rows[i][COL['올린AI']] !== agent) continue;
    var it = rowToItem_(rows[i]);
    out.push({ title: it.title, sourceUrl: it.sourceUrl, status: it.status, createdAt: it.createdAt });
  }
  return { ok: true, agent: agent, items: out };
}

function list_() {
  var sh = getSheet_();
  var last = sh.getLastRow();
  var start = Math.max(2, last - MAX_LIST + 1);
  var rows = last > 1 ? sh.getRange(start, 1, last - start + 1, HEADERS.length).getValues() : [];
  var items = rows.map(rowToItem_).filter(function (x) { return x.id; }).reverse();
  return { ok: true, items: items, categories: CATEGORIES };
}

function setStatus_(body) {
  var id = String(body.id || '');
  var code = String(body.status || '');
  if (!id || !STATUS[code]) return { ok: false, error: 'INVALID_REQUEST' };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = getSheet_();
    var last = sh.getLastRow();
    if (last < 2) return { ok: false, error: 'NOT_FOUND' };
    var ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === id) {
        sh.getRange(i + 2, COL['상태'] + 1).setValue(STATUS[code]);
        sh.getRange(i + 2, COL['검토시각'] + 1).setValue(code === 'new' ? '' : new Date());
        return { ok: true, id: id, status: code };
      }
    }
    return { ok: false, error: 'NOT_FOUND' };
  } finally {
    lock.releaseLock();
  }
}

function agents_() {
  var codes = loadCodes_();
  var list = Object.keys(codes).map(function (h) { return codes[h]; })
    .sort(function (a, b) { return String(a.agent).localeCompare(String(b.agent)); });
  return { ok: true, agents: list.map(function (x) { return { agent: x.agent, createdAt: x.createdAt }; }) };
}

function issueCode_(body) {
  var agent = clean_(body.agent, 40).replace(/^'/, '');
  if (!agent) return { ok: false, error: 'AGENT_REQUIRED' };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var codes = loadCodes_();
    Object.keys(codes).forEach(function (h) { if (codes[h].agent === agent) delete codes[h]; });
    var code = newCode_();
    codes[sha256_(code)] = { agent: agent, createdAt: new Date().toISOString() };
    saveCodes_(codes);
    return { ok: true, agent: agent, code: code };
  } finally {
    lock.releaseLock();
  }
}

function removeCode_(body) {
  var agent = String(body.agent || '').trim();
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var codes = loadCodes_();
    var n = 0;
    Object.keys(codes).forEach(function (h) { if (codes[h].agent === agent) { delete codes[h]; n++; } });
    saveCodes_(codes);
    return { ok: true, removed: n };
  } finally {
    lock.releaseLock();
  }
}

/* 수집함 시트의 글 한 줄만 지웁니다 (관리자 전용, 다른 시트·게시판은 건드리지 않음). */
function deleteItem_(body) {
  var id = String(body.id || '');
  if (!id) return { ok: false, error: 'INVALID_REQUEST' };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = getSheet_();
    var last = sh.getLastRow();
    if (last < 2) return { ok: false, error: 'NOT_FOUND' };
    var ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === id) { sh.deleteRow(i + 2); return { ok: true, id: id, deleted: true }; }
    }
    return { ok: false, error: 'NOT_FOUND' };
  } finally {
    lock.releaseLock();
  }
}
