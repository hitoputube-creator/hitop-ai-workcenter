/* ============================================================================
 * 하이탑 콘텐츠 보드 · Google Apps Script 백엔드 (content-board.gs)
 * ----------------------------------------------------------------------------
 * - 별도 새 Apps Script 프로젝트에 붙여넣어 사용합니다 (기존 프로젝트 수정 금지).
 * - 저장소: 구글 스프레드시트 1개(카드목록 / 휴지통 / _폴더매핑) + 구글 드라이브 '콘텐츠보드' 폴더
 * - 폴더와 시트는 이름이 아니라 ID(ROOT_FOLDER_ID, SHEET_ID)로 저장·조회하므로
 *   나중에 드라이브에서 폴더를 옮기거나 이름을 바꿔도 그대로 작동합니다.
 * - 보안: doGet(URL 쿼리 토큰)을 차단하고 doPost(JSON 본문 토큰)만 허용합니다.
 * - 비밀값(BOARD_TOKEN, GEMINI_API_KEY)은 스크립트 속성에만 보관하며
 *   코드·로그·응답에 절대 노출하지 않습니다.
 * ============================================================================ */

var CB_PROP_ROOT_FOLDER_ID = 'ROOT_FOLDER_ID';
var CB_PROP_SHEET_ID = 'SHEET_ID';
var CB_PROP_TOKEN = 'BOARD_TOKEN';
var CB_PROP_GEMINI_KEY = 'GEMINI_API_KEY';
var CB_PROP_GEMINI_MODEL = 'GEMINI_MODEL';
var CB_PROP_REDRAFT_PREFIX = 'REDRAFT_ALLOW_';

var CB_DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
var CB_DRAFT_BATCH_LIMIT = 3; // 10분 트리거 1회 최대 처리 카드 수
var CB_DRAFT_MAX_ATTEMPTS = 3; // 최초 1회 + 자동 재시도 2회

var CB_MAIN_SHEET_NAME = '카드목록';
var CB_TRASH_SHEET_NAME = '휴지통';
var CB_FOLDER_MAP_SHEET_NAME = '_폴더매핑';

// 1단계 기본 17열 (순서 절대 변경 금지 — 기존 카드 호환 유지)
var CB_BASE_HEADERS = [
  'id',
  '소재제목',
  '출처링크',
  '분류',
  '한줄코멘트',
  '채널',
  '형식',
  '상태',
  '제목후보',
  '본문',
  '태그',
  '확인포인트',
  '이미지파일목록',
  '발행URL',
  '발행일',
  '생성일',
  '수정일'
];

// 2단계 확장 4열 (18~21열)
var CB_STAGE2_HEADERS = [
  'newsId',
  '추천이유',
  '키워드후보',
  '등록자'
];

// 3단계 확장 6열 (22~27열, 항상 기존 열 뒤에 추가)
var CB_STAGE3_HEADERS = [
  '초안상태',
  '초안오류',
  '이미지프롬프트',
  '참고출처',
  '이전초안',
  '초안완료일'
];

var CB_HEADERS = CB_BASE_HEADERS.concat(CB_STAGE2_HEADERS).concat(CB_STAGE3_HEADERS);

// 휴지통 시트는 기존 18열('삭제일') 위치를 유지하고 뒤에 확장 열 추가
var CB_TRASH_HEADERS = CB_BASE_HEADERS.concat(['삭제일']).concat(CB_STAGE2_HEADERS).concat(CB_STAGE3_HEADERS);

var CB_ALLOWED_STATUSES = ['소재 대기', '작업중', '발행 대기', '발행 완료'];
var CB_ALLOWED_CHANNELS = ['블로그', '스레드', '인스타', '페이스북', '유튜브'];
var CB_ALLOWED_FORMATS = ['글', '인포그래픽', '카드뉴스', '모션그래픽'];
var CB_ALLOWED_CREATORS = ['나', 'AI'];
var CB_ALLOWED_DRAFT_STATUSES = ['', '대기', '작성중', '완료', '실패'];

var CB_MAX_POST_BYTES = 12 * 1024 * 1024; // 이미지 base64 업로드 허용 (약 8MB 원본 파일 기준)
var CB_MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/**
 * 최초 1회 실행하는 초기 설정 함수.
 * - 드라이브 최상위에 '콘텐츠보드' 폴더 생성(이미 ROOT_FOLDER_ID가 있으면 재사용)
 * - 폴더 안에 '하이탑 콘텐츠 보드 DB' 시트 생성(이미 SHEET_ID가 있으면 재사용)
 * - 스크립트 속성에 ROOT_FOLDER_ID, SHEET_ID, BOARD_TOKEN 저장
 */
function setup() {
  var props = PropertiesService.getScriptProperties();

  // 1) 루트 폴더 준비 (ID 우선 조회 -> 없으면 최상위에 '콘텐츠보드' 생성)
  var rootFolder = null;
  var savedFolderId = props.getProperty(CB_PROP_ROOT_FOLDER_ID);
  if (savedFolderId) {
    try {
      var existingFolder = DriveApp.getFolderById(savedFolderId);
      if (existingFolder && !existingFolder.isTrashed()) {
        rootFolder = existingFolder;
      }
    } catch (e) {
      rootFolder = null;
    }
  }
  if (!rootFolder) {
    rootFolder = DriveApp.getRootFolder().createFolder('콘텐츠보드');
    props.setProperty(CB_PROP_ROOT_FOLDER_ID, rootFolder.getId());
  }

  // 2) 스프레드시트 준비 (ID 우선 조회 -> 없으면 생성 후 '콘텐츠보드' 폴더로 이동)
  var ss = null;
  var savedSheetId = props.getProperty(CB_PROP_SHEET_ID);
  if (savedSheetId) {
    try {
      ss = SpreadsheetApp.openById(savedSheetId);
    } catch (e) {
      ss = null;
    }
  }
  if (!ss) {
    ss = SpreadsheetApp.create('하이탑 콘텐츠 보드 DB');
    var ssFile = DriveApp.getFileById(ss.getId());
    ssFile.moveTo(rootFolder);
    props.setProperty(CB_PROP_SHEET_ID, ss.getId());
  }

  // 3) 시트 탭 및 헤더 초기화 (기존 열 보존 + 누락된 새 열 뒤에 추가)
  ensureSheets_(ss);

  // 4) 연결키(BOARD_TOKEN) 자동 생성 (이미 있으면 유지, 절대 로그 출력 금지)
  if (!props.getProperty(CB_PROP_TOKEN)) {
    var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    props.setProperty(CB_PROP_TOKEN, token);
  }

  Logger.log('초기 설정이 완료되었습니다.');
  Logger.log('콘텐츠보드 폴더 URL: ' + rootFolder.getUrl());
  Logger.log('스프레드시트 URL: ' + ss.getUrl());
  Logger.log('연결키(BOARD_TOKEN)는 [프로젝트 설정 > 스크립트 속성]에서 확인하세요.');
}

/**
 * 3단계 블로그 초안 자동 작성 10분 트리거 설치 함수 (1회 실행).
 * - 기존 processPendingDrafts 트리거를 정리해 중복 생성을 방지합니다.
 * - 실행 전 [프로젝트 설정 > 스크립트 속성]에 GEMINI_API_KEY를 등록해 두세요.
 */
function setupDraftTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'processPendingDrafts') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }

  ScriptApp.newTrigger('processPendingDrafts')
    .timeBased()
    .everyMinutes(10)
    .create();

  // 시트 3단계 열 헤더도 즉시 확장해 둠
  try {
    var ctx = openContext_();
    ensureSheets_(ctx.ss);
  } catch (e) {
    Logger.log('참고: 시트 헤더 사전 확인 중 오류(' + sanitizeErrMsg_(e) + ')');
  }

  var hasKey = Boolean(strVal_(PropertiesService.getScriptProperties().getProperty(CB_PROP_GEMINI_KEY)));
  Logger.log('10분 자동 초안 작성 트리거(processPendingDrafts)가 설치되었습니다.');
  Logger.log('GEMINI_API_KEY 등록 상태: ' + (hasKey ? '등록됨' : '미등록 — 프로젝트 설정 > 스크립트 속성에 GEMINI_API_KEY를 추가하세요.'));
}

/* ============================================================================
 * HTTP 엔트리포인트 (POST 전용 — URL 쿼리 토큰 노출 차단)
 * ============================================================================ */

function doGet() {
  return jsonOut_({ ok: false, error: 'POST_REQUIRED' });
}

function doPost(e) {
  try {
    if (!e || !e.postData || typeof e.postData.contents !== 'string') {
      throw new Error('INVALID_REQUEST');
    }
    if (e.postData.contents.length > CB_MAX_POST_BYTES) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }

    var body;
    try {
      body = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      throw new Error('INVALID_JSON');
    }
    if (!body || typeof body !== 'object') {
      throw new Error('INVALID_REQUEST');
    }

    verifyToken_(body.token);

    var action = String(body.action || '').trim();
    if (!action) throw new Error('INVALID_ACTION');

    // 읽기 전용 액션은 잠금 없이 처리
    if (action === 'ping') return jsonOut_(handlePing_());
    if (action === 'list') return jsonOut_(handleList_(body));
    if (action === 'listNewsIds') return jsonOut_(handleListNewsIds_());
    if (action === 'get') return jsonOut_(handleGet_(body.id));
    if (action === 'getImage') return jsonOut_(handleGetImage_(body.fileId));

    // 쓰기 액션은 LockService로 동시성 보호
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) {
      throw new Error('BUSY');
    }
    try {
      if (action === 'create') return jsonOut_(handleCreate_(body));
      if (action === 'update') return jsonOut_(handleUpdate_(body));
      if (action === 'move') return jsonOut_(handleMove_(body));
      if (action === 'requestRedraft') return jsonOut_(handleRequestRedraft_(body));
      if (action === 'uploadImage') return jsonOut_(handleUploadImage_(body));
      if (action === 'deleteImage') return jsonOut_(handleDeleteImage_(body));
      if (action === 'delete') return jsonOut_(handleDelete_(body));
      throw new Error('INVALID_ACTION');
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return jsonError_(err);
  }
}

/* ============================================================================
 * 액션 핸들러
 * ============================================================================ */

function handlePing_() {
  var ctx = openContext_();
  var sheet = ensureSheets_(ctx.ss).main;
  var count = Math.max(0, sheet.getLastRow() - 1);
  return {
    ok: true,
    service: 'hitop-content-board',
    version: 'stage3',
    cardCount: count,
    folderId: ctx.rootFolder.getId(),
    folderName: ctx.rootFolder.getName(),
    folderUrl: ctx.rootFolder.getUrl(),
    sheetId: ctx.ss.getId(),
    sheetName: ctx.ss.getName(),
    sheetUrl: ctx.ss.getUrl(),
    serverTime: kstNowString_()
  };
}

function handleList_(filter) {
  var ctx = openContext_();
  var sheet = ensureSheets_(ctx.ss).main;
  var cards = readAllCards_(sheet);

  var statusFilter = strVal_(filter && (filter['상태'] || filter.status));
  var channelFilter = strVal_(filter && (filter['채널'] || filter.channel));
  var formatFilter = strVal_(filter && (filter['형식'] || filter.format));
  var creatorFilter = strVal_(filter && (filter['등록자'] || filter.createdBy));
  var query = strVal_(filter && (filter.q || filter.query)).toLowerCase();

  if (statusFilter || channelFilter || formatFilter || creatorFilter || query) {
    cards = cards.filter(function(c) {
      if (statusFilter && c['상태'] !== statusFilter) return false;
      if (channelFilter && c['채널'] !== channelFilter) return false;
      if (formatFilter && c['형식'] !== formatFilter) return false;
      if (creatorFilter && c['등록자'] !== creatorFilter) return false;
      if (query) {
        var hay = [
          c['소재제목'], c['분류'], c['한줄코멘트'], c['제목후보'],
          c['본문'], c['태그'], c['확인포인트'], c['출처링크'],
          c['추천이유'], c['키워드후보'], c['참고출처']
        ].join(' ').toLowerCase();
        if (hay.indexOf(query) === -1) return false;
      }
      return true;
    });
  }

  cards.sort(function(a, b) {
    var ta = String(a['수정일'] || a['생성일'] || '');
    var tb = String(b['수정일'] || b['생성일'] || '');
    return tb.localeCompare(ta);
  });

  return {
    ok: true,
    cards: cards,
    total: cards.length,
    folderUrl: ctx.rootFolder.getUrl(),
    sheetUrl: ctx.ss.getUrl()
  };
}

function handleListNewsIds_() {
  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);
  var today = kstTodayDate_();
  var newsIdMap = {};
  var titles = [];
  var todayAiCount = 0;

  var mainCards = readAllCards_(sheets.main);
  for (var i = 0; i < mainCards.length; i++) {
    var c = mainCards[i];
    if (c['newsId']) newsIdMap[c['newsId']] = true;
    if (c['소재제목']) titles.push(c['소재제목']);
    if (c['등록자'] === 'AI' && String(c['생성일'] || '').indexOf(today) === 0) {
      todayAiCount++;
    }
  }

  var trashInfo = readTrashNewsMeta_(sheets.trash);
  for (var j = 0; j < trashInfo.length; j++) {
    var t = trashInfo[j];
    if (t.newsId) newsIdMap[t.newsId] = true;
    if (t.title) titles.push(t.title);
    if (t.creator === 'AI' && String(t.createdAt || '').indexOf(today) === 0) {
      todayAiCount++;
    }
  }

  return {
    ok: true,
    newsIds: Object.keys(newsIdMap),
    titles: titles,
    todayAiCount: todayAiCount,
    today: today
  };
}

function handleGet_(id) {
  var cardId = strVal_(id);
  if (!cardId) throw new Error('MISSING_ID');
  var ctx = openContext_();
  var sheet = ensureSheets_(ctx.ss).main;
  var found = findCardRow_(sheet, cardId);
  if (!found) throw new Error('NOT_FOUND');
  return { ok: true, card: found.card };
}

function handleCreate_(body) {
  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);
  var payload = (body.card && typeof body.card === 'object') ? body.card : body;

  var title = strVal_(pick_(payload, ['소재제목', 'title']));
  if (!title) throw new Error('MISSING_TITLE');

  var newsId = limitStr_(strVal_(pick_(payload, ['newsId', 'news_id'])), 120);
  if (newsId && isNewsIdRecorded_(sheets.main, sheets.trash, newsId)) {
    return { ok: true, duplicate: true, newsId: newsId };
  }

  var now = kstNowString_();
  var id = strVal_(pick_(payload, ['id'])) || generateCardId_();
  if (findCardRow_(sheets.main, id)) {
    id = generateCardId_();
  }

  var status = normalizeEnum_(pick_(payload, ['상태', 'status']), CB_ALLOWED_STATUSES, '소재 대기');
  var channel = normalizeEnum_(pick_(payload, ['채널', 'channel']), CB_ALLOWED_CHANNELS, '블로그');
  var format = normalizeEnum_(pick_(payload, ['형식', 'format']), CB_ALLOWED_FORMATS, '글');
  var creator = normalizeEnum_(pick_(payload, ['등록자', 'createdBy']), CB_ALLOWED_CREATORS, '나');
  var draftStatus = normalizeEnum_(pick_(payload, ['초안상태', 'draftStatus']), CB_ALLOWED_DRAFT_STATUSES, '');
  var bodyText = limitStr_(strVal_(pick_(payload, ['본문', 'body'])), 45000);
  // 본문이 이미 있는 카드는 자동 초안 대기로 두지 않음
  if (bodyText && draftStatus === '대기') draftStatus = '';

  var images = normalizeImages_(pick_(payload, ['이미지파일목록', 'images']));
  var publishUrl = sanitizeUrl_(pick_(payload, ['발행URL', 'publishUrl']));
  var publishDate = strVal_(pick_(payload, ['발행일', 'publishDate']));
  if (status === '발행 완료' && !publishDate) {
    publishDate = kstTodayDate_();
  }

  var card = {
    'id': id,
    '소재제목': limitStr_(title, 300),
    '출처링크': limitStr_(sanitizeUrl_(pick_(payload, ['출처링크', 'sourceUrl'])), 2000),
    '분류': limitStr_(strVal_(pick_(payload, ['분류', 'category'])), 80),
    '한줄코멘트': limitStr_(strVal_(pick_(payload, ['한줄코멘트', 'comment'])), 1000),
    '채널': channel,
    '형식': format,
    '상태': status,
    '제목후보': limitStr_(strVal_(pick_(payload, ['제목후보', 'titleCandidates'])), 2000),
    '본문': bodyText,
    '태그': limitStr_(strVal_(pick_(payload, ['태그', 'tags'])), 1000),
    '확인포인트': limitStr_(strVal_(pick_(payload, ['확인포인트', 'checkPoints'])), 8000),
    '이미지파일목록': images,
    '발행URL': limitStr_(publishUrl, 2000),
    '발행일': limitStr_(publishDate, 40),
    '생성일': now,
    '수정일': now,
    'newsId': newsId,
    '추천이유': limitStr_(strVal_(pick_(payload, ['추천이유', 'recommendReason', 'reason'])), 1000),
    '키워드후보': limitStr_(normalizeKeywords_(pick_(payload, ['키워드후보', 'keywordCandidates', 'keywords'])), 1000),
    '등록자': creator,
    '초안상태': draftStatus,
    '초안오류': '',
    '이미지프롬프트': limitStr_(strVal_(pick_(payload, ['이미지프롬프트', 'imagePrompts'])), 8000),
    '참고출처': limitStr_(strVal_(pick_(payload, ['참고출처', 'references'])), 8000),
    '이전초안': limitStr_(strVal_(pick_(payload, ['이전초안', 'previousDraft'])), 45000),
    '초안완료일': limitStr_(strVal_(pick_(payload, ['초안완료일', 'draftCompletedAt'])), 40)
  };

  sheets.main.appendRow(cardToRow_(card));
  return { ok: true, duplicate: false, card: card };
}

function handleUpdate_(body) {
  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);
  var payload = (body.card && typeof body.card === 'object') ? body.card : body;
  var cardId = strVal_(body.id || payload.id);
  if (!cardId) throw new Error('MISSING_ID');

  var found = findCardRow_(sheets.main, cardId);
  if (!found) throw new Error('NOT_FOUND');

  var c = found.card;
  if (hasAny_(payload, ['소재제목', 'title'])) {
    var nextTitle = strVal_(pick_(payload, ['소재제목', 'title']));
    if (!nextTitle) throw new Error('MISSING_TITLE');
    c['소재제목'] = limitStr_(nextTitle, 300);
  }
  if (hasAny_(payload, ['출처링크', 'sourceUrl'])) {
    c['출처링크'] = limitStr_(sanitizeUrl_(pick_(payload, ['출처링크', 'sourceUrl'])), 2000);
  }
  if (hasAny_(payload, ['분류', 'category'])) {
    c['분류'] = limitStr_(strVal_(pick_(payload, ['분류', 'category'])), 80);
  }
  if (hasAny_(payload, ['한줄코멘트', 'comment'])) {
    c['한줄코멘트'] = limitStr_(strVal_(pick_(payload, ['한줄코멘트', 'comment'])), 1000);
  }
  if (hasAny_(payload, ['채널', 'channel'])) {
    c['채널'] = normalizeEnum_(pick_(payload, ['채널', 'channel']), CB_ALLOWED_CHANNELS, c['채널']);
  }
  if (hasAny_(payload, ['형식', 'format'])) {
    c['형식'] = normalizeEnum_(pick_(payload, ['형식', 'format']), CB_ALLOWED_FORMATS, c['형식']);
  }
  if (hasAny_(payload, ['상태', 'status'])) {
    c['상태'] = normalizeEnum_(pick_(payload, ['상태', 'status']), CB_ALLOWED_STATUSES, c['상태']);
  }
  if (hasAny_(payload, ['제목후보', 'titleCandidates'])) {
    c['제목후보'] = limitStr_(strVal_(pick_(payload, ['제목후보', 'titleCandidates'])), 2000);
  }
  if (hasAny_(payload, ['본문', 'body'])) {
    c['본문'] = limitStr_(strVal_(pick_(payload, ['본문', 'body'])), 45000);
  }
  if (hasAny_(payload, ['태그', 'tags'])) {
    c['태그'] = limitStr_(strVal_(pick_(payload, ['태그', 'tags'])), 1000);
  }
  if (hasAny_(payload, ['확인포인트', 'checkPoints'])) {
    c['확인포인트'] = limitStr_(strVal_(pick_(payload, ['확인포인트', 'checkPoints'])), 8000);
  }
  if (hasAny_(payload, ['이미지파일목록', 'images'])) {
    c['이미지파일목록'] = normalizeImages_(pick_(payload, ['이미지파일목록', 'images']));
  }
  if (hasAny_(payload, ['발행URL', 'publishUrl'])) {
    c['발행URL'] = limitStr_(sanitizeUrl_(pick_(payload, ['발행URL', 'publishUrl'])), 2000);
  }
  if (hasAny_(payload, ['발행일', 'publishDate'])) {
    c['발행일'] = limitStr_(strVal_(pick_(payload, ['발행일', 'publishDate'])), 40);
  }
  if (hasAny_(payload, ['추천이유', 'recommendReason', 'reason'])) {
    c['추천이유'] = limitStr_(strVal_(pick_(payload, ['추천이유', 'recommendReason', 'reason'])), 1000);
  }
  if (hasAny_(payload, ['키워드후보', 'keywordCandidates', 'keywords'])) {
    c['키워드후보'] = limitStr_(normalizeKeywords_(pick_(payload, ['키워드후보', 'keywordCandidates', 'keywords'])), 1000);
  }
  if (hasAny_(payload, ['이미지프롬프트', 'imagePrompts'])) {
    c['이미지프롬프트'] = limitStr_(strVal_(pick_(payload, ['이미지프롬프트', 'imagePrompts'])), 8000);
  }
  if (hasAny_(payload, ['참고출처', 'references'])) {
    c['참고출처'] = limitStr_(strVal_(pick_(payload, ['참고출처', 'references'])), 8000);
  }
  if (c['상태'] === '발행 완료' && !c['발행일']) {
    c['발행일'] = kstTodayDate_();
  }

  c['수정일'] = kstNowString_();
  sheets.main.getRange(found.rowIndex, 1, 1, CB_HEADERS.length).setValues([cardToRow_(c)]);

  return { ok: true, card: c };
}

function handleMove_(body) {
  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);
  var cardId = strVal_(body.id);
  if (!cardId) throw new Error('MISSING_ID');

  var nextStatus = strVal_(pick_(body, ['상태', 'status']));
  if (CB_ALLOWED_STATUSES.indexOf(nextStatus) === -1) {
    throw new Error('INVALID_STATUS');
  }

  var found = findCardRow_(sheets.main, cardId);
  if (!found) throw new Error('NOT_FOUND');

  var c = found.card;
  c['상태'] = nextStatus;

  if (hasAny_(body, ['한줄코멘트', 'comment'])) {
    c['한줄코멘트'] = limitStr_(strVal_(pick_(body, ['한줄코멘트', 'comment'])), 1000);
  }
  if (hasAny_(body, ['발행URL', 'publishUrl'])) {
    c['발행URL'] = limitStr_(sanitizeUrl_(pick_(body, ['발행URL', 'publishUrl'])), 2000);
  }
  if (hasAny_(body, ['발행일', 'publishDate'])) {
    c['발행일'] = limitStr_(strVal_(pick_(body, ['발행일', 'publishDate'])), 40);
  }
  if (nextStatus === '발행 완료' && !c['발행일']) {
    c['발행일'] = kstTodayDate_();
  }

  // [초안 요청] 처리 — 본문이 이미 채워진 카드는 절대 자동으로 덮어쓰지 않음
  var draftSkipped = '';
  var wantsDraft = body.requestDraft === true || strVal_(pick_(body, ['초안상태', 'draftStatus'])) === '대기';
  if (wantsDraft) {
    if (strVal_(c['본문'])) {
      draftSkipped = 'BODY_EXISTS';
    } else {
      c['초안상태'] = '대기';
      c['초안오류'] = '';
    }
  }

  c['수정일'] = kstNowString_();
  sheets.main.getRange(found.rowIndex, 1, 1, CB_HEADERS.length).setValues([cardToRow_(c)]);

  return { ok: true, card: c, draftSkipped: draftSkipped };
}

/**
 * [AI 다시 쓰기] 버튼 전용 핸들러.
 * - 기존 초안 내용을 '이전초안' 열에 타임스탬프와 함께 백업합니다.
 * - 이 카드는 명시적 다시 쓰기 허용 플래그(REDRAFT_ALLOW_<id>)를 켜고 초안상태='대기'로 전환합니다.
 */
function handleRequestRedraft_(body) {
  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);
  var cardId = strVal_(body.id);
  if (!cardId) throw new Error('MISSING_ID');

  var found = findCardRow_(sheets.main, cardId);
  if (!found) throw new Error('NOT_FOUND');

  var c = found.card;
  if (hasAny_(body, ['한줄코멘트', 'comment'])) {
    c['한줄코멘트'] = limitStr_(strVal_(pick_(body, ['한줄코멘트', 'comment'])), 1000);
  }

  var hasExistingContent = Boolean(
    strVal_(c['제목후보']) || strVal_(c['본문']) || strVal_(c['태그']) ||
    strVal_(c['확인포인트']) || strVal_(c['이미지프롬프트']) || strVal_(c['참고출처'])
  );

  if (hasExistingContent) {
    var snapshotParts = ['=== 이전 초안 백업 (' + kstNowString_() + ') ==='];
    if (strVal_(c['제목후보'])) snapshotParts.push('[제목 후보]\n' + c['제목후보']);
    if (strVal_(c['본문'])) snapshotParts.push('[본문]\n' + c['본문']);
    if (strVal_(c['태그'])) snapshotParts.push('[태그]\n' + c['태그']);
    if (strVal_(c['확인포인트'])) snapshotParts.push('[확인 포인트]\n' + c['확인포인트']);
    if (strVal_(c['이미지프롬프트'])) snapshotParts.push('[이미지 프롬프트]\n' + c['이미지프롬프트']);
    if (strVal_(c['참고출처'])) snapshotParts.push('[참고 출처]\n' + c['참고출처']);

    var snapshot = snapshotParts.join('\n\n');
    var prev = strVal_(c['이전초안']);
    c['이전초안'] = limitStr_(prev ? (snapshot + '\n\n' + prev) : snapshot, 45000);
  }

  // 명시적 다시 쓰기만 기존 본문 덮어쓰기를 허용
  PropertiesService.getScriptProperties().setProperty(CB_PROP_REDRAFT_PREFIX + cardId, '1');

  if (c['상태'] === '소재 대기') {
    c['상태'] = '작업중';
  }
  c['초안상태'] = '대기';
  c['초안오류'] = '';
  c['수정일'] = kstNowString_();

  sheets.main.getRange(found.rowIndex, 1, 1, CB_HEADERS.length).setValues([cardToRow_(c)]);
  return { ok: true, card: c };
}

function handleUploadImage_(body) {
  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);
  var cardId = strVal_(body.id);
  if (!cardId) throw new Error('MISSING_ID');

  var found = findCardRow_(sheets.main, cardId);
  if (!found) throw new Error('NOT_FOUND');

  var rawBase64 = strVal_(body.base64Data || body.data);
  if (!rawBase64) throw new Error('MISSING_FILE_DATA');
  var commaIdx = rawBase64.indexOf(',');
  if (rawBase64.indexOf('data:') === 0 && commaIdx > -1) {
    rawBase64 = rawBase64.slice(commaIdx + 1);
  }

  var bytes;
  try {
    bytes = Utilities.base64Decode(rawBase64);
  } catch (e) {
    throw new Error('INVALID_BASE64');
  }
  if (!bytes || bytes.length === 0) throw new Error('MISSING_FILE_DATA');
  if (bytes.length > CB_MAX_IMAGE_BYTES) throw new Error('IMAGE_TOO_LARGE');

  var mimeType = strVal_(body.mimeType) || 'image/jpeg';
  if (!/^image\/(jpeg|jpg|png|webp|gif)$/i.test(mimeType)) {
    throw new Error('INVALID_IMAGE_TYPE');
  }

  var rawName = strVal_(body.fileName) || ('image_' + Date.now() + '.jpg');
  var safeName = rawName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120);

  var cardFolder = getOrCreateCardFolder_(ctx.rootFolder, sheets.folderMap, found.card);
  var blob = Utilities.newBlob(bytes, mimeType, safeName);
  var file = cardFolder.createFile(blob);
  var fileId = file.getId();

  var imgMeta = {
    fileId: fileId,
    name: file.getName(),
    mimeType: mimeType,
    size: bytes.length,
    driveUrl: file.getUrl(),
    downloadUrl: 'https://drive.google.com/uc?export=download&id=' + fileId,
    folderUrl: cardFolder.getUrl(),
    uploadedAt: kstNowString_()
  };

  var c = found.card;
  var list = Array.isArray(c['이미지파일목록']) ? c['이미지파일목록'] : [];
  list.push(imgMeta);
  c['이미지파일목록'] = list;
  c['수정일'] = kstNowString_();

  sheets.main.getRange(found.rowIndex, 1, 1, CB_HEADERS.length).setValues([cardToRow_(c)]);

  return {
    ok: true,
    image: imgMeta,
    card: c
  };
}

function handleGetImage_(fileId) {
  var id = strVal_(fileId);
  if (!id || !/^[A-Za-z0-9_-]{10,120}$/.test(id)) throw new Error('INVALID_FILE_ID');

  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);

  if (!isRegisteredImageFile_(sheets.main, id)) {
    throw new Error('NOT_FOUND');
  }

  var file;
  try {
    file = DriveApp.getFileById(id);
  } catch (e) {
    throw new Error('NOT_FOUND');
  }
  if (!file || file.isTrashed()) throw new Error('NOT_FOUND');

  var blob = file.getBlob();
  var bytes = blob.getBytes();
  if (bytes.length > CB_MAX_IMAGE_BYTES) throw new Error('IMAGE_TOO_LARGE');

  var mimeType = blob.getContentType() || 'image/jpeg';
  return {
    ok: true,
    fileId: id,
    name: file.getName(),
    mimeType: mimeType,
    dataUrl: 'data:' + mimeType + ';base64,' + Utilities.base64Encode(bytes)
  };
}

function handleDeleteImage_(body) {
  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);
  var cardId = strVal_(body.id);
  var fileId = strVal_(body.fileId);
  if (!cardId || !fileId) throw new Error('MISSING_ID');

  var found = findCardRow_(sheets.main, cardId);
  if (!found) throw new Error('NOT_FOUND');

  var c = found.card;
  var list = Array.isArray(c['이미지파일목록']) ? c['이미지파일목록'] : [];
  var existed = false;
  var nextList = list.filter(function(item) {
    if (item && item.fileId === fileId) {
      existed = true;
      return false;
    }
    return true;
  });

  if (existed) {
    try {
      var file = DriveApp.getFileById(fileId);
      if (file && !file.isTrashed()) file.setTrashed(true);
    } catch (e) {}
  }

  c['이미지파일목록'] = nextList;
  c['수정일'] = kstNowString_();
  sheets.main.getRange(found.rowIndex, 1, 1, CB_HEADERS.length).setValues([cardToRow_(c)]);

  return { ok: true, card: c };
}

function handleDelete_(body) {
  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);
  var cardId = strVal_(body.id);
  if (!cardId) throw new Error('MISSING_ID');

  var found = findCardRow_(sheets.main, cardId);
  if (!found) throw new Error('NOT_FOUND');

  var trashRow = cardToTrashRow_(found.card, kstNowString_());
  sheets.trash.appendRow(trashRow);
  sheets.main.deleteRow(found.rowIndex);

  PropertiesService.getScriptProperties().deleteProperty(CB_PROP_REDRAFT_PREFIX + cardId);

  var folderId = findMappedFolderId_(sheets.folderMap, cardId);
  if (folderId) {
    try {
      var f = DriveApp.getFolderById(folderId);
      if (f && !f.isTrashed()) f.setTrashed(true);
    } catch (e) {}
  }

  return { ok: true, deletedId: cardId };
}

/* ============================================================================
 * 3단계: 제미나이 블로그 초안 자동 작성 배치 (10분 트리거 · 1회 최대 3장)
 * ============================================================================ */

function processPendingDrafts() {
  var props = PropertiesService.getScriptProperties();
  var apiKey = strVal_(props.getProperty(CB_PROP_GEMINI_KEY));
  var model = strVal_(props.getProperty(CB_PROP_GEMINI_MODEL)) || CB_DEFAULT_GEMINI_MODEL;

  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);

  // 1) 짧은 잠금으로 처리할 카드 최대 3장 선점 (상태 -> '작성중')
  var claimed = [];
  var claimLock = LockService.getScriptLock();
  if (!claimLock.tryLock(15000)) {
    Logger.log('다른 작업이 실행 중이어서 이번 주기를 건너뜁니다.');
    return;
  }
  try {
    var allCards = readAllCards_(sheets.main);
    var nowMs = Date.now();

    for (var i = 0; i < allCards.length && claimed.length < CB_DRAFT_BATCH_LIMIT; i++) {
      var c = allCards[i];
      var dStatus = strVal_(c['초안상태']);
      var failCount = extractFailCount_(c['초안오류']);
      var eligible = false;

      if (dStatus === '대기') {
        eligible = true;
      } else if (dStatus === '실패' && failCount < CB_DRAFT_MAX_ATTEMPTS) {
        eligible = true;
      } else if (dStatus === '작성중' && isStaleWriting_(c['수정일'], nowMs) && failCount < CB_DRAFT_MAX_ATTEMPTS) {
        eligible = true;
      }

      if (!eligible) continue;

      // 본문 보호: 이미 본문이 채워져 있고 [AI 다시 쓰기] 플래그가 없으면 절대 덮어쓰지 않음
      var allowRedraft = props.getProperty(CB_PROP_REDRAFT_PREFIX + c.id) === '1';
      if (strVal_(c['본문']) && !allowRedraft) {
        var skipRow = findCardRow_(sheets.main, c.id);
        if (skipRow) {
          skipRow.card['초안상태'] = '';
          skipRow.card['초안오류'] = '';
          skipRow.card['수정일'] = kstNowString_();
          sheets.main.getRange(skipRow.rowIndex, 1, 1, CB_HEADERS.length).setValues([cardToRow_(skipRow.card)]);
        }
        Logger.log('본문이 이미 있어 자동 덮어쓰기를 건너뜀: ' + c.id);
        continue;
      }

      var found = findCardRow_(sheets.main, c.id);
      if (!found) continue;

      found.card['초안상태'] = '작성중';
      found.card['수정일'] = kstNowString_();
      sheets.main.getRange(found.rowIndex, 1, 1, CB_HEADERS.length).setValues([cardToRow_(found.card)]);

      claimed.push({
        card: found.card,
        prevFailCount: failCount,
        allowRedraft: allowRedraft
      });
    }
  } finally {
    claimLock.releaseLock();
  }

  if (!claimed.length) {
    Logger.log('처리할 초안 대기 카드가 없습니다.');
    return;
  }

  Logger.log('초안 자동 작성 대상 ' + claimed.length + '건 처리 시작 (모델: ' + model + ')');

  // 2) 잠금 없이 Gemini + Google Search Grounding 호출 후 카드별 결과 저장
  for (var k = 0; k < claimed.length; k++) {
    var job = claimed[k];
    var target = job.card;

    try {
      if (!apiKey) {
        throw new Error('스크립트 속성 GEMINI_API_KEY가 등록되지 않았습니다.');
      }

      var draft = callGeminiBlogDraft_(target, apiKey, model);

      var saveLock = LockService.getScriptLock();
      if (!saveLock.tryLock(20000)) throw new Error('시트 저장 잠금 시간 초과');
      try {
        var latest = findCardRow_(sheets.main, target.id);
        if (!latest) {
          Logger.log('카드가 삭제되어 저장 생략: ' + target.id);
          continue;
        }
        var current = latest.card;
        // 최종 저장 직전에도 기존 본문 보호 재검증
        if (strVal_(current['본문']) && !job.allowRedraft) {
          Logger.log('저장 직전 본문 존재 확인 — 덮어쓰기 중단: ' + target.id);
          current['초안상태'] = '';
          current['초안오류'] = '';
          sheets.main.getRange(latest.rowIndex, 1, 1, CB_HEADERS.length).setValues([cardToRow_(current)]);
          continue;
        }

        var doneTime = kstNowString_();
        current['제목후보'] = limitStr_(draft.titleCandidates, 2000);
        current['본문'] = limitStr_(draft.body, 45000);
        current['태그'] = limitStr_(draft.tags, 1000);
        current['확인포인트'] = limitStr_(draft.checkPoints, 8000);
        current['이미지프롬프트'] = limitStr_(draft.imagePrompts, 8000);
        current['참고출처'] = limitStr_(draft.references, 8000);
        current['초안상태'] = '완료';
        current['초안오류'] = '';
        current['초안완료일'] = doneTime;
        current['수정일'] = doneTime;

        sheets.main.getRange(latest.rowIndex, 1, 1, CB_HEADERS.length).setValues([cardToRow_(current)]);
        props.deleteProperty(CB_PROP_REDRAFT_PREFIX + target.id);
        Logger.log('초안 작성 완료: ' + target.id + ' (' + target['소재제목'] + ')');
      } finally {
        saveLock.releaseLock();
      }
    } catch (err) {
      var nextFailCount = job.prevFailCount + 1;
      var safeReason = sanitizeErrMsg_(err);
      var suffix = nextFailCount < CB_DRAFT_MAX_ATTEMPTS ? ' · 자동 재시도 예정' : ' · 자동 재시도 종료';
      var errLabel = '[실패 ' + nextFailCount + '/' + CB_DRAFT_MAX_ATTEMPTS + suffix + '] ' + safeReason;

      var failLock = LockService.getScriptLock();
      if (failLock.tryLock(15000)) {
        try {
          var failedRow = findCardRow_(sheets.main, target.id);
          if (failedRow) {
            failedRow.card['초안상태'] = '실패';
            failedRow.card['초안오류'] = limitStr_(errLabel, 1000);
            failedRow.card['수정일'] = kstNowString_();
            sheets.main.getRange(failedRow.rowIndex, 1, 1, CB_HEADERS.length).setValues([cardToRow_(failedRow.card)]);
          }
        } finally {
          failLock.releaseLock();
        }
      }
      Logger.log('초안 작성 실패: ' + target.id + ' / ' + errLabel);
    }
  }
}

function buildBlogDraftPrompt_(card) {
  var todayKst = kstTodayDate_();
  var myComment = strVal_(card['한줄코멘트']);
  var commentDirective = myComment
    ? '★ 중요: 아래 [내 한 줄 코멘트]를 글의 핵심 관점으로 삼아 "현장 중개사 관점" 섹션에 자연스럽게 녹여 쓰세요.\n- 내 한 줄 코멘트: ' + myComment
    : '- 내 한 줄 코멘트: (없음 — 파주·운정 23년차 공인중개사 관점에서 실무 포인트를 담백하게 정리하세요)';

  return [
    '너는 경기도 파주·운정신도시 23년차 공인중개사이자 "하이탑부동산" 대표의 네이버 블로그 전담 작성 도우미다.',
    '반드시 Google Search(구글 검색)로 최신 공고·보도자료·법령·수치 근거를 확인한 뒤 작성하라.',
    '기준일: ' + todayKst,
    '',
    '[입력 소재]',
    '- 소재제목: ' + strVal_(card['소재제목']),
    '- 출처링크: ' + (strVal_(card['출처링크']) || '(없음)'),
    '- 분류: ' + (strVal_(card['분류']) || '부동산'),
    '- 추천이유: ' + (strVal_(card['추천이유']) || '(없음)'),
    '- 키워드후보: ' + (strVal_(card['키워드후보']) || '(없음)'),
    commentDirective,
    '',
    '[작성 규칙 — 반드시 모두 준수]',
    '1. 제목후보(titleCandidates): 3개 배열. 지역 + 주제 + 조건이 들어간 검색 친화적 롱테일 제목 (예: "운정 상가 임대 2026년 공실 현황과 체크포인트"). 낚시성·특수문자 남발 금지.',
    '2. 본문(body): 공백 포함 1,500~2,000자. 마크다운 기호(#, **, *)는 쓰지 말고 네이버 블로그에 바로 붙여넣을 수 있는 깔끔한 일반 텍스트와 짧은 소제목으로 작성. 반드시 아래 6단계 순서를 지킬 것:',
    '   ① 핵심 요약 3줄 (글 맨 앞에 결론부터 3줄로 정리)',
    '   ② 무슨 일인가 (확인된 사실·일정·수치)',
    '   ③ 파주·운정에 미치는 영향 (지역 실수요·상가·토지·전월세 관점)',
    '   ④ 현장 중개사 관점 (내 한 줄 코멘트가 있으면 이를 글의 핵심 관점으로 반영)',
    '   ⑤ 손님이 확인할 체크리스트 (실제로 확인해야 할 항목 3~5개)',
    '   ⑥ 마무리 + "하이탑부동산 031-949-8969" 상담 안내 및 공개 자료 기반 정보 안내(투자 권유 아님)',
    '3. 태그(tags): 15~20개 배열 (예: "#파주부동산", "#운정신도시", ...).',
    '4. 확인포인트(checkPoints): 본문에 들어간 숫자·날짜·법령·세율·추정 표현을 하나씩 뽑아 배열로 정리.',
    '   - 검색으로 출처를 찾은 항목: "내용 → 출처URL"',
    '   - 출처를 찾지 못했거나 추정이 들어간 항목: "내용 → ⚠️ 출처 없음 — 직접 확인 필요"',
    '5. 이미지프롬프트(imagePrompts): 총 3개 객체 배열 (썸네일 1개 + 본문 이미지 2개).',
    '   - 각 항목: { "role": "썸네일" | "본문 이미지 1" | "본문 이미지 2", "koDesc": "한글 설명", "enPrompt": "영문 이미지 생성 프롬프트" }',
    '   - 필수 제약: 이미지 안에 글자·숫자·로고·간판 텍스트를 절대 넣지 말 것 ("no text, no letters, no numbers, no watermark, no typography" 명시).',
    '   - 필수 제약: 네이비+골드 색상 조합을 절대 쓰지 말 것 (따뜻한 자연광, 우드·아이보리·소프트 그린·스카이 블루 등 담백한 톤 사용).',
    '6. 절대 금지:',
    '   - 원문 기사 문장을 그대로 복사·짜깁기하기',
    '   - "무조건", "확정 수익", "100% 보장", "대박" 같은 과장·투자 권유 표현',
    '   - 출처 없는 숫자를 단정적으로 서술하기',
    '   - 특정 아파트 단지·상가·개인을 비방하거나 깎아내리기',
    '',
    '[출력 형식]',
    '반드시 아래 JSON 객체 1개만 순수하게 출력하세요 (설명 문장 금지):',
    '{',
    '  "titleCandidates": ["제목1", "제목2", "제목3"],',
    '  "body": "1500~2000자 본문",',
    '  "tags": ["#태그1", "#태그2", "...15~20개"],',
    '  "checkPoints": ["수치/법령 내용 → https://출처URL", "추정 표현 → ⚠️ 출처 없음 — 직접 확인 필요"],',
    '  "imagePrompts": [',
    '    {"role": "썸네일", "koDesc": "한글 설명", "enPrompt": "English prompt, no text, no letters, no watermark..."},',
    '    {"role": "본문 이미지 1", "koDesc": "한글 설명", "enPrompt": "English prompt, no text, no letters, no watermark..."},',
    '    {"role": "본문 이미지 2", "koDesc": "한글 설명", "enPrompt": "English prompt, no text, no letters, no watermark..."}',
    '  ]',
    '}'
  ].join('\n');
}

function callGeminiBlogDraft_(card, apiKey, model) {
  var endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  var prompt = buildBlogDraftPrompt_(card);

  var payload = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    tools: [{ google_search: {} }],
    generationConfig: {
      temperature: 0.35,
      maxOutputTokens: 8192
    }
  };

  var res = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': apiKey },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  var code = res.getResponseCode();
  var text = res.getContentText('UTF-8');
  if (code < 200 || code >= 300) {
    var apiErrMsg = 'Gemini API HTTP ' + code;
    try {
      var errObj = JSON.parse(text);
      if (errObj && errObj.error && errObj.error.message) {
        apiErrMsg += ': ' + String(errObj.error.message).slice(0, 180);
      }
    } catch (e) {}
    throw new Error(apiErrMsg);
  }

  var data = JSON.parse(text);
  var cand = data && data.candidates && data.candidates[0];
  if (!cand || !cand.content || !Array.isArray(cand.content.parts)) {
    throw new Error('Gemini 응답에 본문이 없습니다.');
  }

  var rawText = cand.content.parts
    .filter(function(p) { return !p.thought && typeof p.text === 'string'; })
    .map(function(p) { return p.text; })
    .join('\n')
    .trim();

  var parsed = extractJsonObject_(rawText);
  if (!parsed || !strVal_(parsed.body)) {
    throw new Error('Gemini 응답 JSON 파싱 실패 (본문 누락)');
  }

  // 제목후보 3개 포맷팅
  var titlesArr = Array.isArray(parsed.titleCandidates)
    ? parsed.titleCandidates.map(function(s) { return strVal_(s); }).filter(Boolean).slice(0, 5)
    : (strVal_(parsed.titleCandidates) ? [strVal_(parsed.titleCandidates)] : []);
  var titleText = titlesArr.map(function(t, idx) { return (idx + 1) + '. ' + t; }).join('\n');

  // 태그 15~20개 포맷팅
  var tagsArr = Array.isArray(parsed.tags)
    ? parsed.tags.map(function(t) {
        var s = strVal_(t).replace(/\s+/g, '');
        if (!s) return '';
        return s.charAt(0) === '#' ? s : ('#' + s);
      }).filter(Boolean)
    : (strVal_(parsed.tags) ? [strVal_(parsed.tags)] : []);
  var tagsText = tagsArr.join(' ');

  // 확인포인트 포맷팅
  var cpArr = Array.isArray(parsed.checkPoints)
    ? parsed.checkPoints.map(function(item) {
        if (typeof item === 'string') return strVal_(item);
        if (item && typeof item === 'object') {
          var content = strVal_(item.content || item.claim || item.item);
          var src = strVal_(item.source || item.url);
          return content ? (content + ' → ' + (src || '⚠️ 출처 없음 — 직접 확인 필요')) : '';
        }
        return '';
      }).filter(Boolean)
    : (strVal_(parsed.checkPoints) ? [strVal_(parsed.checkPoints)] : []);
  var checkPointsText = cpArr.map(function(line) {
    return line.indexOf('- ') === 0 ? line : ('- ' + line);
  }).join('\n');

  // 이미지 프롬프트 3개 포맷팅
  var imgArr = Array.isArray(parsed.imagePrompts) ? parsed.imagePrompts : [];
  var imgLines = [];
  for (var i = 0; i < imgArr.length; i++) {
    var ip = imgArr[i];
    if (typeof ip === 'string' && ip.trim()) {
      imgLines.push((i + 1) + '. ' + ip.trim());
    } else if (ip && typeof ip === 'object') {
      var role = strVal_(ip.role || ip.type) || (i === 0 ? '썸네일' : ('본문 이미지 ' + i));
      var ko = strVal_(ip.koDesc || ip.ko || ip.description);
      var en = strVal_(ip.enPrompt || ip.en || ip.prompt);
      var block = '[' + role + ']';
      if (ko) block += '\n설명: ' + ko;
      if (en) block += '\nPrompt: ' + en;
      imgLines.push(block);
    }
  }
  var imagePromptsText = imgLines.join('\n\n');

  // Google Search Grounding 출처 + 원본 출처링크 통합 -> 참고출처
  var refLines = [];
  var seenUrls = {};
  var origUrl = sanitizeUrl_(card['출처링크']);
  if (origUrl) {
    seenUrls[origUrl] = true;
    refLines.push('- [원본 소재 링크] ' + origUrl);
  }
  var chunks = (cand.groundingMetadata && Array.isArray(cand.groundingMetadata.groundingChunks))
    ? cand.groundingMetadata.groundingChunks
    : [];
  for (var j = 0; j < chunks.length; j++) {
    var web = chunks[j] && chunks[j].web;
    var u = web && sanitizeUrl_(web.uri);
    var t = web && strVal_(web.title);
    if (u && !seenUrls[u]) {
      seenUrls[u] = true;
      refLines.push('- ' + (t ? ('[' + t + '] ') : '') + u);
    }
  }
  var referencesText = refLines.join('\n');

  return {
    titleCandidates: titleText,
    body: strVal_(parsed.body),
    tags: tagsText,
    checkPoints: checkPointsText,
    imagePrompts: imagePromptsText,
    references: referencesText
  };
}

function extractJsonObject_(rawText) {
  var s = String(rawText || '').trim();
  if (!s) throw new Error('빈 응답');

  // ```json ... ``` 코드블록 제거
  var fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence && fence[1]) {
    s = fence[1].trim();
  }

  try {
    return JSON.parse(s);
  } catch (e) {}

  var first = s.indexOf('{');
  var last = s.lastIndexOf('}');
  if (first >= 0 && last > first) {
    return JSON.parse(s.slice(first, last + 1));
  }
  throw new Error('JSON 객체 추출 실패');
}

function extractFailCount_(errText) {
  var m = String(errText || '').match(/\[실패\s*(\d+)\s*\/\s*\d+/);
  return m ? Number(m[1]) || 0 : 0;
}

function isStaleWriting_(updatedStr, nowMs) {
  var s = strVal_(updatedStr);
  if (!s) return true;
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return false;
  var iso = m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + (m[6] || '00') + '+09:00';
  var ts = Date.parse(iso);
  if (isNaN(ts)) return false;
  return (nowMs - ts) > 20 * 60 * 1000;
}

function sanitizeErrMsg_(err) {
  var msg = (err && err.message) ? String(err.message) : String(err || '알 수 없는 오류');
  return msg
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
    .replace(/key=[^&\s]+/gi, 'key=[REDACTED]')
    .slice(0, 300);
}

/* ============================================================================
 * 내부 헬퍼 (ID 기반 폴더·시트 조회, 무손실 헤더 확장, 인증, 파싱)
 * ============================================================================ */

function openContext_() {
  var props = PropertiesService.getScriptProperties();
  var rootFolderId = props.getProperty(CB_PROP_ROOT_FOLDER_ID);
  var sheetId = props.getProperty(CB_PROP_SHEET_ID);
  if (!rootFolderId || !sheetId) {
    throw new Error('NOT_CONFIGURED');
  }

  var rootFolder, ss;
  try {
    rootFolder = DriveApp.getFolderById(rootFolderId);
  } catch (e) {
    throw new Error('FOLDER_NOT_FOUND');
  }
  if (!rootFolder || rootFolder.isTrashed()) {
    throw new Error('FOLDER_NOT_FOUND');
  }

  try {
    ss = SpreadsheetApp.openById(sheetId);
  } catch (e) {
    throw new Error('SHEET_NOT_FOUND');
  }

  return { rootFolder: rootFolder, ss: ss };
}

function ensureSheets_(ss) {
  var main = ss.getSheetByName(CB_MAIN_SHEET_NAME);
  if (!main) {
    var first = ss.getSheets()[0];
    if (first && first.getLastRow() === 0) {
      first.setName(CB_MAIN_SHEET_NAME);
      main = first;
    } else {
      main = ss.insertSheet(CB_MAIN_SHEET_NAME);
    }
  }
  ensureHeaders_(main, CB_HEADERS);

  var trash = ss.getSheetByName(CB_TRASH_SHEET_NAME);
  if (!trash) {
    trash = ss.insertSheet(CB_TRASH_SHEET_NAME);
  }
  ensureHeaders_(trash, CB_TRASH_HEADERS);

  var folderMap = ss.getSheetByName(CB_FOLDER_MAP_SHEET_NAME);
  if (!folderMap) {
    folderMap = ss.insertSheet(CB_FOLDER_MAP_SHEET_NAME);
    folderMap.hideSheet();
  }
  ensureHeaders_(folderMap, ['cardId', 'folderId', 'createdAt']);

  return { main: main, trash: trash, folderMap: folderMap };
}

/**
 * 기존 시트 데이터를 깨뜨리지 않고 헤더를 초기화하거나 누락된 뒷열만 안전하게 덧붙입니다.
 */
function ensureHeaders_(sheet, headers) {
  if (sheet.getLastRow() === 0) {
    var range = sheet.getRange(1, 1, 1, headers.length);
    range.setValues([headers]);
    range.setFontWeight('bold');
    range.setBackground('#0A1F5C');
    range.setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
    return;
  }

  var currentCols = sheet.getLastColumn();
  if (currentCols < headers.length) {
    var missing = headers.slice(currentCols);
    var appendRange = sheet.getRange(1, currentCols + 1, 1, missing.length);
    appendRange.setValues([missing]);
    appendRange.setFontWeight('bold');
    appendRange.setBackground('#0A1F5C');
    appendRange.setFontColor('#FFFFFF');
  }
}

function getOrCreateCardFolder_(rootFolder, folderMapSheet, card) {
  var cardId = card.id;
  var mappedId = findMappedFolderId_(folderMapSheet, cardId);
  if (mappedId) {
    try {
      var existing = DriveApp.getFolderById(mappedId);
      if (existing && !existing.isTrashed()) {
        return existing;
      }
    } catch (e) {}
  }

  var cleanTitle = String(card['소재제목'] || '카드')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
  var folderName = cardId + (cleanTitle ? '_' + cleanTitle : '');
  var newFolder = rootFolder.createFolder(folderName);
  upsertMappedFolderId_(folderMapSheet, cardId, newFolder.getId());
  return newFolder;
}

function findMappedFolderId_(folderMapSheet, cardId) {
  var lastRow = folderMapSheet.getLastRow();
  if (lastRow < 2) return '';
  var rows = folderMapSheet.getRange(2, 1, lastRow - 1, 2).getValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]) === String(cardId)) {
      return String(rows[i][1] || '');
    }
  }
  return '';
}

function upsertMappedFolderId_(folderMapSheet, cardId, folderId) {
  var lastRow = folderMapSheet.getLastRow();
  if (lastRow >= 2) {
    var rows = folderMapSheet.getRange(2, 1, lastRow - 1, 2).getValues();
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][0]) === String(cardId)) {
        folderMapSheet.getRange(i + 2, 2, 1, 2).setValues([[folderId, kstNowString_()]]);
        return;
      }
    }
  }
  folderMapSheet.appendRow([cardId, folderId, kstNowString_()]);
}

function readAllCards_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  var values = sheet.getRange(2, 1, lastRow - 1, CB_HEADERS.length).getValues();
  var cards = [];
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    if (!strVal_(row[0])) continue;
    cards.push(rowToCard_(row));
  }
  return cards;
}

function readTrashNewsMeta_(trashSheet) {
  var lastRow = trashSheet.getLastRow();
  if (lastRow < 2) return [];
  var values = trashSheet.getRange(2, 1, lastRow - 1, CB_TRASH_HEADERS.length).getValues();
  var titleIdx = CB_TRASH_HEADERS.indexOf('소재제목');
  var createdIdx = CB_TRASH_HEADERS.indexOf('생성일');
  var newsIdIdx = CB_TRASH_HEADERS.indexOf('newsId');
  var creatorIdx = CB_TRASH_HEADERS.indexOf('등록자');
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    if (!strVal_(r[0])) continue;
    var createdRaw = r[createdIdx];
    var createdStr = createdRaw instanceof Date
      ? Utilities.formatDate(createdRaw, 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss')
      : strVal_(createdRaw);
    out.push({
      title: strVal_(r[titleIdx]),
      newsId: strVal_(r[newsIdIdx]),
      creator: strVal_(r[creatorIdx]) || '나',
      createdAt: createdStr
    });
  }
  return out;
}

function isNewsIdRecorded_(mainSheet, trashSheet, newsId) {
  if (!newsId) return false;
  var mainCards = readAllCards_(mainSheet);
  for (var i = 0; i < mainCards.length; i++) {
    if (mainCards[i]['newsId'] === newsId) return true;
  }
  var trashInfo = readTrashNewsMeta_(trashSheet);
  for (var j = 0; j < trashInfo.length; j++) {
    if (trashInfo[j].newsId === newsId) return true;
  }
  return false;
}

function findCardRow_(sheet, cardId) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  var values = sheet.getRange(2, 1, lastRow - 1, CB_HEADERS.length).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0]) === String(cardId)) {
      return {
        rowIndex: i + 2,
        card: rowToCard_(values[i])
      };
    }
  }
  return null;
}

function isRegisteredImageFile_(sheet, fileId) {
  var cards = readAllCards_(sheet);
  for (var i = 0; i < cards.length; i++) {
    var imgs = cards[i]['이미지파일목록'] || [];
    for (var j = 0; j < imgs.length; j++) {
      if (imgs[j] && imgs[j].fileId === fileId) return true;
    }
  }
  return false;
}

function rowToCard_(row) {
  var card = {};
  for (var i = 0; i < CB_HEADERS.length; i++) {
    var key = CB_HEADERS[i];
    var val = i < row.length ? row[i] : '';
    if (key === '이미지파일목록') {
      card[key] = parseImagesCell_(val);
    } else if (val instanceof Date) {
      card[key] = Utilities.formatDate(val, 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
    } else {
      card[key] = val === null || val === undefined ? '' : String(val);
    }
  }
  if (!card['등록자']) card['등록자'] = '나';
  return card;
}

function cardToRow_(card) {
  return CB_HEADERS.map(function(key) {
    if (key === '이미지파일목록') {
      var list = normalizeImages_(card[key]);
      return list.length ? JSON.stringify(list) : '[]';
    }
    if (key === '등록자') {
      return card[key] || '나';
    }
    var val = card[key];
    return val === null || val === undefined ? '' : String(val);
  });
}

function cardToTrashRow_(card, deletedAt) {
  var baseCols = CB_BASE_HEADERS.map(function(key) {
    if (key === '이미지파일목록') {
      var list = normalizeImages_(card[key]);
      return list.length ? JSON.stringify(list) : '[]';
    }
    var val = card[key];
    return val === null || val === undefined ? '' : String(val);
  });
  var stage2Cols = CB_STAGE2_HEADERS.map(function(key) {
    if (key === '등록자') return card[key] || '나';
    var val = card[key];
    return val === null || val === undefined ? '' : String(val);
  });
  var stage3Cols = CB_STAGE3_HEADERS.map(function(key) {
    var val = card[key];
    return val === null || val === undefined ? '' : String(val);
  });
  return baseCols.concat([deletedAt]).concat(stage2Cols).concat(stage3Cols);
}

function parseImagesCell_(val) {
  if (Array.isArray(val)) return normalizeImages_(val);
  var raw = strVal_(val);
  if (!raw) return [];
  try {
    var parsed = JSON.parse(raw);
    return normalizeImages_(parsed);
  } catch (e) {
    return [];
  }
}

function normalizeImages_(val) {
  if (!Array.isArray(val)) return [];
  var out = [];
  for (var i = 0; i < val.length; i++) {
    var item = val[i];
    if (typeof item === 'string' && item.trim()) {
      out.push({ fileId: '', name: '이미지', driveUrl: item.trim(), downloadUrl: item.trim() });
    } else if (item && typeof item === 'object') {
      out.push({
        fileId: strVal_(item.fileId),
        name: strVal_(item.name) || '이미지',
        mimeType: strVal_(item.mimeType) || 'image/jpeg',
        size: Number(item.size) || 0,
        driveUrl: strVal_(item.driveUrl),
        downloadUrl: strVal_(item.downloadUrl) || (item.fileId ? ('https://drive.google.com/uc?export=download&id=' + item.fileId) : strVal_(item.driveUrl)),
        folderUrl: strVal_(item.folderUrl),
        uploadedAt: strVal_(item.uploadedAt)
      });
    }
  }
  return out;
}

function normalizeKeywords_(val) {
  if (Array.isArray(val)) {
    return val
      .map(function(x) { return strVal_(x); })
      .filter(function(x) { return Boolean(x); })
      .join(', ');
  }
  return strVal_(val);
}

function verifyToken_(token) {
  var secret = PropertiesService.getScriptProperties().getProperty(CB_PROP_TOKEN);
  if (!secret) throw new Error('NOT_CONFIGURED');
  if (!safeEqual_(String(token || ''), String(secret))) {
    throw new Error('UNAUTHORIZED');
  }
}

function safeEqual_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || a.length === 0) {
    return false;
  }
  var diff = 0;
  for (var i = 0; i < b.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function generateCardId_() {
  return 'cb-' + Date.now() + '-' + Utilities.getUuid().slice(0, 6);
}

function kstNowString_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
}

function kstTodayDate_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
}

function strVal_(v) {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

function limitStr_(s, maxLen) {
  var str = String(s || '');
  return str.length > maxLen ? str.slice(0, maxLen) : str;
}

function sanitizeUrl_(v) {
  var s = strVal_(v);
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

function pick_(obj, keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (var i = 0; i < keys.length; i++) {
    if (Object.prototype.hasOwnProperty.call(obj, keys[i]) && obj[keys[i]] !== undefined && obj[keys[i]] !== null) {
      return obj[keys[i]];
    }
  }
  return undefined;
}

function hasAny_(obj, keys) {
  if (!obj || typeof obj !== 'object') return false;
  for (var i = 0; i < keys.length; i++) {
    if (Object.prototype.hasOwnProperty.call(obj, keys[i])) return true;
  }
  return false;
}

function normalizeEnum_(val, allowed, fallback) {
  var s = strVal_(val);
  return allowed.indexOf(s) >= 0 ? s : fallback;
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function jsonError_(err) {
  var msg = (err && err.message) ? String(err.message) : 'SERVER_ERROR';
  var allowed = [
    'POST_REQUIRED',
    'INVALID_REQUEST',
    'INVALID_JSON',
    'PAYLOAD_TOO_LARGE',
    'UNAUTHORIZED',
    'NOT_CONFIGURED',
    'FOLDER_NOT_FOUND',
    'SHEET_NOT_FOUND',
    'INVALID_ACTION',
    'MISSING_ID',
    'MISSING_TITLE',
    'INVALID_STATUS',
    'NOT_FOUND',
    'MISSING_FILE_DATA',
    'INVALID_BASE64',
    'IMAGE_TOO_LARGE',
    'INVALID_IMAGE_TYPE',
    'INVALID_FILE_ID',
    'BUSY'
  ];
  return jsonOut_({
    ok: false,
    error: allowed.indexOf(msg) >= 0 ? msg : 'SERVER_ERROR'
  });
}
