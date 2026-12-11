/**
 * 하이탑 스케줄러(관제탑) · 구글 캘린더 읽기 전용 다리
 *
 * 하는 일: 관제탑 화면이 보낸 로그인 표(JWT)로 Supabase rpc/is_admin 을 확인한 뒤,
 *          소장님 기본 캘린더(잔금일정)의 일정 제목·시간만 돌려줍니다.
 *          가족 캘린더·다른 캘린더는 읽지 않고, 일정을 만들거나 지우지 않습니다.
 *
 * 설치 (소장님 구글 계정, 처음 한 번)
 * 1) script.google.com > 새 프로젝트 > 이름 "하이탑 스케줄러 캘린더" > 이 파일 내용 전체 붙여넣기 > 저장
 * 2) 위 함수 선택에서 testCalendar 를 골라 실행 > 권한 허용 (실행 로그에 이번 달 일정 수가 나오면 정상)
 * 3) 배포 > 새 배포 > 유형: 웹 앱 > 실행 사용자: 나 / 액세스 권한: 모든 사용자 > 배포
 * 4) 나온 웹 앱 URL(…/exec)을 관제탑 화면 ⚙ 설정의 "구글 캘린더 주소"에 붙여 넣습니다.
 *    (주소는 비밀 값이 아니며, 소장님 로그인 없이는 아무것도 돌려주지 않습니다.)
 */

var SUPABASE_URL = 'https://xaxbkdnrzsghsabkdvzj.supabase.co';
// 공개용(anon) 키입니다. 업무센터 화면 코드에도 이미 들어 있는 값이며 비밀이 아닙니다.
var SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhheGJrZG5yenNnaHNhYmtkdnpqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQwNjc5NTIsImV4cCI6MjA4OTY0Mzk1Mn0.l27ZYQHLt48p7EQrZ8gbAOmJHvCfIur84CtgoWlA8Wg';
var MAX_DAYS = 100;
var MAX_EVENTS = 400;

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function sha256_(s) {
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  return d.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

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

function parseDay_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function fmt_(d) {
  return Utilities.formatDate(d, 'Asia/Seoul', "yyyy-MM-dd'T'HH:mm");
}

function readEvents_(from, to) {
  var cal = CalendarApp.getDefaultCalendar();
  var list = cal.getEvents(from, to).slice(0, MAX_EVENTS);
  return list.map(function (ev) {
    var all = ev.isAllDayEvent();
    var s = all ? ev.getAllDayStartDate() : ev.getStartTime();
    var e = all ? ev.getAllDayEndDate() : ev.getEndTime();
    return { title: String(ev.getTitle() || '').slice(0, 200), start: fmt_(s), end: fmt_(e), allDay: all };
  });
}

function doGet() {
  return json_({ ok: true, service: '하이탑 스케줄러 캘린더(읽기 전용)' });
}

function doPost(e) {
  try {
    var body = {};
    try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (x) { return json_({ ok: false, error: 'INVALID_JSON' }); }
    if (String(body.action || '') !== 'events') return json_({ ok: false, error: 'INVALID_ACTION' });
    if (!isAdmin_(body.auth)) return json_({ ok: false, error: 'NOT_ADMIN' });
    var from = parseDay_(body.from), to = parseDay_(body.to);
    if (!from || !to || to <= from) return json_({ ok: false, error: 'INVALID_RANGE' });
    if ((to - from) / 86400000 > MAX_DAYS) return json_({ ok: false, error: 'RANGE_TOO_LONG' });
    var cal = CalendarApp.getDefaultCalendar();
    return json_({ ok: true, calendar: cal.getName(), events: readEvents_(from, to) });
  } catch (err) {
    return json_({ ok: false, error: 'SERVER_ERROR' });
  }
}

function testCalendar() {
  var now = new Date();
  var from = new Date(now.getFullYear(), now.getMonth(), 1);
  var to = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  var ev = readEvents_(from, to);
  Logger.log('캘린더: ' + CalendarApp.getDefaultCalendar().getName() + ' · 이번 달 일정 ' + ev.length + '개');
}
