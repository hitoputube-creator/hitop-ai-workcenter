/* ============================================================================
 * 하이탑 콘텐츠 보드 · 제미나이 공장·창고 시트 가져오기 (gemini-import.gs)
 * ----------------------------------------------------------------------------
 * - '하이탑 콘텐츠 보드' Apps Script 프로젝트에 "새 파일"로 추가합니다.
 *   (Code.gs = content-board.gs 의 함수들을 그대로 씁니다)
 * - 하는 일: 제미나이 에이전트가 매일 줄을 추가하는 구글 시트
 *   '하이탑_제미나이_공장창고'(첫 번째 탭)를 읽어서,
 *   '게시판반영' 칸이 빈 줄을 정보함에 출처 '제미나이'로 넣고 그 칸에 결과를 적습니다.
 *   → 소재 게시판의 '공장·창고' 칸에 보입니다 (topic-board-rules.js 에서 제미나이 = 공장·창고).
 * - 규칙: 출처링크(https)가 없거나 잘못된 줄은 넣지 않고 '제외: 이유'를 적습니다.
 *         정보함에 이미 같은 링크가 있으면 '제외: 이미 있음'.
 * - 설치: 편집기에서 setupGeminiImportTrigger 를 한 번 실행 → 1시간마다 자동 실행.
 *         바로 한 번 돌리려면 importGeminiFactory 실행.
 * - 시트 칸 순서는 이름으로 찾습니다: 날짜, 머리표, 제목, 요약, 출처링크, 확인필요, 게시판반영
 * ============================================================================ */

var GF_SHEET_ID = '1vkvXlViqyHZFyECcleDz7vvDfIBi41HB6kCms0Cir3w';
var GF_AGENT_NAME = '제미나이';
var GF_COLS = { date: '날짜', tag: '머리표', title: '제목', summary: '요약', url: '출처링크', unverified: '확인필요', done: '게시판반영' };

function importGeminiFactory() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) { Logger.log('다른 작업이 실행 중이라 다음에 다시 시도합니다.'); return; }
  try {
    var src = SpreadsheetApp.openById(GF_SHEET_ID).getSheets()[0];
    var values = src.getDataRange().getValues();
    if (values.length < 2) { Logger.log('새 줄 없음'); return { added: 0 }; }

    var head = values[0].map(function (h) { return String(h).trim(); });
    var col = {};
    Object.keys(GF_COLS).forEach(function (k) { col[k] = head.indexOf(GF_COLS[k]); });
    if (col.title < 0 || col.url < 0 || col.done < 0) throw new Error('시트 1행 칸 이름이 바뀌었어요 (제목·출처링크·게시판반영 필요)');

    var ctx = openContext_();
    var sheets = ensureSheets_(ctx.ss);
    var today = kstTodayDate_();
    var picked = [], marks = [], seenInRun = {};

    for (var r = 1; r < values.length; r++) {
      var row = values[r];
      if (strVal_(row[col.done])) continue;              // 이미 처리한 줄
      var title = strVal_(row[col.title]);
      if (!title) continue;                              // 빈 줄
      var url = sanitizeHttpsUrl_(strVal_(row[col.url]));
      var why = '';
      if (!url) why = '제외: 출처링크 없음/잘못됨';
      else {
        var norm = normalizeComparableUrl_(url);
        if (seenInRun[norm] || findInfoBySourceUrl_(sheets.info, norm)) why = '제외: 이미 있음';
        seenInRun[norm] = 1;
      }
      if (why) { marks.push({ r: r, text: why }); continue; }

      var tag = col.tag >= 0 ? strVal_(row[col.tag]) : '';
      if (tag && !/^\[/.test(tag)) tag = '[' + tag + ']';
      if (tag && title.indexOf(tag) !== 0) title = tag + ' ' + title;
      picked.push({
        r: r,
        item: {
          title: title,
          summary: col.summary >= 0 ? strVal_(row[col.summary]) : '',
          date: col.date >= 0 ? gfDate_(row[col.date]) : '',
          sourceUrl: url,
          unverified: col.unverified >= 0 ? strVal_(row[col.unverified]) : ''
        }
      });
    }

    // 정보함 한 묶음에 최대 CB_MAX_INFO_ITEMS 건씩
    var stamp = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyyMMdd-HHmm');
    for (var b = 0; b * CB_MAX_INFO_ITEMS < picked.length; b++) {
      var chunk = picked.slice(b * CB_MAX_INFO_ITEMS, (b + 1) * CB_MAX_INFO_ITEMS);
      var res = handleSubmitInfo_({
        action: 'submitInfo',
        requestId: 'gemini-' + stamp + '-' + (b + 1),
        date: today,
        type: '브리핑',
        title: '[공장·창고] 제미나이 소식 ' + chunk.length + '건 (' + today + ')',
        items: chunk.map(function (x) { return x.item; }),
        body: '제미나이 에이전트가 시트에 올린 경기 북부 공장·창고 소식을 자동으로 옮겼어요.',
        questions: []
      }, GF_AGENT_NAME);
      chunk.forEach(function (x) { marks.push({ r: x.r, text: '반영됨 ' + kstNowString_() + ' · ' + res.id }); });
    }

    marks.forEach(function (m) { src.getRange(m.r + 1, col.done + 1).setValue(m.text); });
    Logger.log('[제미나이 가져오기] 추가 ' + picked.length + '건, 제외 ' + (marks.length - picked.length) + '건');
    return { added: picked.length, skipped: marks.length - picked.length };
  } finally {
    lock.releaseLock();
  }
}

function gfDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd');
  var m = String(v || '').match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : '';
}

function setupGeminiImportTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'importGeminiFactory') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('importGeminiFactory').timeBased().everyHours(1).create();
  Logger.log('1시간마다 제미나이 시트 가져오기 트리거를 설치했어요.');
  return importGeminiFactory();
}
