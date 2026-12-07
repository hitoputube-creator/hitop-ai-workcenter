/* ============================================================================
 * 하이탑 콘텐츠 보드 · Google Apps Script 백엔드 (content-board.gs)
 * ----------------------------------------------------------------------------
 * - 별도 새 Apps Script 프로젝트에 붙여넣어 사용합니다 (기존 프로젝트 수정 금지).
 * - 저장소: 구글 스프레드시트 1개(카드목록 / 휴지통 / _폴더매핑) + 구글 드라이브 '콘텐츠보드' 폴더
 * - 폴더와 시트는 이름이 아니라 ID(ROOT_FOLDER_ID, SHEET_ID)로 저장·조회하므로
 *   나중에 드라이브에서 폴더를 옮기거나 이름을 바꿔도 그대로 작동합니다.
 * - 보안: doGet(URL 쿼리 토큰)을 차단하고 doPost(JSON 본문 토큰)만 허용합니다.
 * - 비밀 토큰(BOARD_TOKEN)은 스크립트 속성에만 보관하며 로그·코드에 노출하지 않습니다.
 * ============================================================================ */

var CB_PROP_ROOT_FOLDER_ID = 'ROOT_FOLDER_ID';
var CB_PROP_SHEET_ID = 'SHEET_ID';
var CB_PROP_TOKEN = 'BOARD_TOKEN';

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

// 2단계 확장 4열 (항상 기존 열 뒤에 추가)
var CB_STAGE2_HEADERS = [
  'newsId',
  '추천이유',
  '키워드후보',
  '등록자'
];

var CB_HEADERS = CB_BASE_HEADERS.concat(CB_STAGE2_HEADERS);

// 휴지통 시트는 기존 18열('삭제일') 위치를 유지하고 뒤에 4열을 추가
var CB_TRASH_HEADERS = CB_BASE_HEADERS.concat(['삭제일']).concat(CB_STAGE2_HEADERS);

var CB_ALLOWED_STATUSES = ['소재 대기', '작업중', '발행 대기', '발행 완료'];
var CB_ALLOWED_CHANNELS = ['블로그', '스레드', '인스타', '페이스북', '유튜브'];
var CB_ALLOWED_FORMATS = ['글', '인포그래픽', '카드뉴스', '모션그래픽'];
var CB_ALLOWED_CREATORS = ['나', 'AI'];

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
    version: 'stage2',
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
          c['추천이유'], c['키워드후보']
        ].join(' ').toLowerCase();
        if (hay.indexOf(query) === -1) return false;
      }
      return true;
    });
  }

  // 최신 수정일 / 생성일 역순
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

/**
 * AI 자동 추천 중복 방지용 조회.
 * 카드목록 + 휴지통([패스]된 카드 포함) 양쪽의 newsId와 소재제목을 반환합니다.
 */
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
    '본문': limitStr_(strVal_(pick_(payload, ['본문', 'body'])), 45000),
    '태그': limitStr_(strVal_(pick_(payload, ['태그', 'tags'])), 1000),
    '확인포인트': limitStr_(strVal_(pick_(payload, ['확인포인트', 'checkPoints'])), 5000),
    '이미지파일목록': images,
    '발행URL': limitStr_(publishUrl, 2000),
    '발행일': limitStr_(publishDate, 40),
    '생성일': now,
    '수정일': now,
    'newsId': newsId,
    '추천이유': limitStr_(strVal_(pick_(payload, ['추천이유', 'recommendReason', 'reason'])), 1000),
    '키워드후보': limitStr_(normalizeKeywords_(pick_(payload, ['키워드후보', 'keywordCandidates', 'keywords'])), 1000),
    '등록자': creator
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
    c['확인포인트'] = limitStr_(strVal_(pick_(payload, ['확인포인트', 'checkPoints'])), 5000);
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

  if (hasAny_(body, ['발행URL', 'publishUrl'])) {
    c['발행URL'] = limitStr_(sanitizeUrl_(pick_(body, ['발행URL', 'publishUrl'])), 2000);
  }
  if (hasAny_(body, ['발행일', 'publishDate'])) {
    c['발행일'] = limitStr_(strVal_(pick_(body, ['발행일', 'publishDate'])), 40);
  }
  if (nextStatus === '발행 완료' && !c['발행일']) {
    c['발행일'] = kstTodayDate_();
  }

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

  // 보안: 이 보드의 카드에 등록된 파일 ID만 허용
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
    } catch (e) {
      // 이미 삭제되었거나 접근 불가한 경우 시트 목록만 정리
    }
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

  // 1) 휴지통 시트에 복사 (기존 18열 '삭제일' 유지 + 19~22열 2단계 필드 보존)
  var trashRow = cardToTrashRow_(found.card, kstNowString_());
  sheets.trash.appendRow(trashRow);

  // 2) 카드목록 시트에서 행 제거
  sheets.main.deleteRow(found.rowIndex);

  // 3) 카드별 드라이브 하위폴더도 드라이브 휴지통으로 이동 (ID로 조회)
  var folderId = findMappedFolderId_(sheets.folderMap, cardId);
  if (folderId) {
    try {
      var f = DriveApp.getFolderById(folderId);
      if (f && !f.isTrashed()) f.setTrashed(true);
    } catch (e) {
      // 폴더가 이미 휴지통에 있거나 없는 경우 무시
    }
  }

  return { ok: true, deletedId: cardId };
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
    } catch (e) {
      // 폴더를 찾지 못한 경우 새로 생성
    }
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
  return baseCols.concat([deletedAt]).concat(stage2Cols);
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
