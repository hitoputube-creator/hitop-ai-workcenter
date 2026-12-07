/* ============================================================================
 * 하이탑 콘텐츠 보드 · Google Apps Script 백엔드 (content-board.gs)
 * ----------------------------------------------------------------------------
 * - 별도 새 Apps Script 프로젝트에 붙여넣어 사용합니다 (기존 프로젝트 수정 금지).
 * - 저장소: 구글 스프레드시트 1개(카드목록 / 휴지통 / 정보함 / _폴더매핑) +
 *           구글 드라이브 '콘텐츠보드' 폴더 (모두 고유 ID로 조회)
 * - 보안:
 *   1) doGet(URL 쿼리 토큰) 차단, doPost(JSON 본문)만 허용
 *   2) 외부 AI 전용 키(AGENT_KEYS)는 오직 action='submitInfo'만 허용
 *      (list/get/update/move/delete 등 모든 관리 동작은 100% 거부)
 *   3) 관리자 BOARD_TOKEN, GEMINI_API_KEY, AGENT_KEYS는 스크립트 속성에만 보관
 * ============================================================================ */

var CB_PROP_ROOT_FOLDER_ID = 'ROOT_FOLDER_ID';
var CB_PROP_SHEET_ID = 'SHEET_ID';
var CB_PROP_TOKEN = 'BOARD_TOKEN';
var CB_PROP_GEMINI_KEY = 'GEMINI_API_KEY';
var CB_PROP_GEMINI_MODEL = 'GEMINI_MODEL';
var CB_PROP_AGENT_KEYS = 'AGENT_KEYS';
var CB_PROP_REDRAFT_PREFIX = 'REDRAFT_ALLOW_';

var CB_DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
var CB_DRAFT_BATCH_LIMIT = 3; // 10분 트리거 1회 최대 처리 카드 수
var CB_DRAFT_MAX_ATTEMPTS = 3; // 최초 1회 + 자동 재시도 2회

var CB_MAIN_SHEET_NAME = '카드목록';
var CB_TRASH_SHEET_NAME = '휴지통';
var CB_INFO_SHEET_NAME = '정보함';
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

// 3단계 확장 6열 (22~27열)
var CB_STAGE3_HEADERS = [
  '초안상태',
  '초안오류',
  '이미지프롬프트',
  '참고출처',
  '이전초안',
  '초안완료일'
];

// 4단계 확장 4열 (28~31열 — 항상 맨 뒤에만 추가)
var CB_STAGE4_HEADERS = [
  '제보AI',
  '제보원문',
  '리서치자료',
  'FAQ질문'
];

var CB_HEADERS = CB_BASE_HEADERS
  .concat(CB_STAGE2_HEADERS)
  .concat(CB_STAGE3_HEADERS)
  .concat(CB_STAGE4_HEADERS);

// 휴지통 시트는 기존 18열('삭제일') 위치를 유지하고 뒤에 확장 열 추가
var CB_TRASH_HEADERS = CB_BASE_HEADERS
  .concat(['삭제일'])
  .concat(CB_STAGE2_HEADERS)
  .concat(CB_STAGE3_HEADERS)
  .concat(CB_STAGE4_HEADERS);

// 4단계 정보함 시트 14열
var CB_INFO_HEADERS = [
  'id',
  'requestId',
  'date',
  'source',
  'type',
  'title',
  'summary',
  'itemsJson',
  'body',
  'questionsJson',
  'status',
  'linkedCardIds',
  'createdAt',
  'updatedAt'
];

var CB_ALLOWED_STATUSES = ['소재 대기', '작업중', '발행 대기', '발행 완료'];
var CB_ALLOWED_CHANNELS = ['블로그', '네이버카페', '스레드', '인스타', '페이스북', '유튜브'];
var CB_ALLOWED_FORMATS = ['글', '인포그래픽', '카드뉴스', '모션그래픽'];
var CB_ALLOWED_CREATORS = ['나', 'AI'];
var CB_ALLOWED_DRAFT_STATUSES = ['', '대기', '작성중', '완료', '실패'];
var CB_ALLOWED_INFO_TYPES = ['브리핑', '리서치', '원고'];
var CB_ALLOWED_INFO_STATUSES = ['활성', '보관', '숨김'];

var CB_MAX_POST_BYTES = 12 * 1024 * 1024;
var CB_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
var CB_MAX_INFO_CHARS = 50000;
var CB_MAX_INFO_ITEMS = 20;

/* ============================================================================
 * 초기 설정 & 트리거 & 외부 AI 전용 키 발급/폐기 함수
 * ============================================================================ */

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

  // 4) 관리자 연결키(BOARD_TOKEN) 자동 생성 (이미 있으면 유지, 절대 로그 출력 금지)
  if (!props.getProperty(CB_PROP_TOKEN)) {
    var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    props.setProperty(CB_PROP_TOKEN, token);
  }

  Logger.log('초기 설정이 완료되었습니다.');
  Logger.log('콘텐츠보드 폴더 URL: ' + rootFolder.getUrl());
  Logger.log('스프레드시트 URL: ' + ss.getUrl());
  Logger.log('연결키(BOARD_TOKEN)는 [프로젝트 설정 > 스크립트 속성]에서 확인하세요.');
}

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

/**
 * 외부 AI 전용 키 발급 함수 (어떤 AI 이름이든 생성 가능).
 * 예: createAgentKey('피클'), createAgentKey('하크'), createAgentKey('새AI이름')
 * - 기존에 같은 이름으로 발급된 키가 있으면 교체합니다.
 * - 새로 생성된 64자 키는 실행 로그에 지금 1회만 표시됩니다.
 */
function createAgentKey(name) {
  var agentName = strVal_(name);
  if (!agentName || agentName.length > 40) {
    throw new Error('올바른 AI 이름(1~40자)을 입력해 주세요. 예: createAgentKey("피클")');
  }

  var props = PropertiesService.getScriptProperties();
  var map = loadAgentKeysMap_(props);

  // 같은 이름의 이전 키는 정리(교체)
  var cleaned = {};
  var keys = Object.keys(map);
  for (var i = 0; i < keys.length; i++) {
    if (map[keys[i]] !== agentName) {
      cleaned[keys[i]] = map[keys[i]];
    }
  }

  var newKey = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  cleaned[newKey] = agentName;
  props.setProperty(CB_PROP_AGENT_KEYS, JSON.stringify(cleaned));

  // 정보함 시트도 미리 준비
  try {
    var ctx = openContext_();
    ensureSheets_(ctx.ss);
  } catch (e) {}

  Logger.log('======================================================');
  Logger.log('[' + agentName + '] 외부 AI 전용 키가 발급되었습니다.');
  Logger.log('아래 키는 지금 1회만 표시됩니다. 복사해서 안내문에 붙여넣으세요:');
  Logger.log(newKey);
  Logger.log('권한: submitInfo(정보함 제출) 전용 — 다른 모든 동작은 차단됨');
  Logger.log('======================================================');
  return newKey;
}

/**
 * 외부 AI 전용 키 폐기 함수.
 * 예: revokeAgentKey('피클')
 */
function revokeAgentKey(name) {
  var agentName = strVal_(name);
  if (!agentName) {
    throw new Error('폐기할 AI 이름을 입력해 주세요. 예: revokeAgentKey("피클")');
  }

  var props = PropertiesService.getScriptProperties();
  var map = loadAgentKeysMap_(props);
  var next = {};
  var removed = 0;
  var keys = Object.keys(map);
  for (var i = 0; i < keys.length; i++) {
    if (map[keys[i]] === agentName) {
      removed++;
    } else {
      next[keys[i]] = map[keys[i]];
    }
  }
  props.setProperty(CB_PROP_AGENT_KEYS, JSON.stringify(next));
  Logger.log('[' + agentName + '] 전용 키 ' + removed + '건을 폐기했습니다.');
  return removed;
}

// Apps Script 상단 드롭다운에서 인자 없이 바로 클릭해 실행할 수 있는 도우미 함수들
function createPickleKey() { return createAgentKey('피클'); }
function createHarkKey() { return createAgentKey('하크'); }
function createClaudeKey() { return createAgentKey('Claude'); }
function revokeClaudeKey() { return revokeAgentKey('Claude'); }
function revokePickleKey() { return revokeAgentKey('피클'); }
function revokeHarkKey() { return revokeAgentKey('하크'); }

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

    var action = String(body.action || '').trim();
    if (!action) throw new Error('INVALID_ACTION');

    // ★ 보안 경로 1: 외부 AI 직접 보고(submitInfo) — 오직 AGENT_KEYS 전용 키만 허용
    if (action === 'submitInfo') {
      // 본문 key 우선. 본문에 넣지 못하는 AI(예: Claude 예약 작업)는 URL ?key= 로도 허용
      // (submitInfo 전용 키에만 적용 — 관리자 BOARD_TOKEN은 계속 본문으로만 받음)
      var agentKey = body.key;
      if (!agentKey && e.parameter && e.parameter.key) agentKey = e.parameter.key;
      var verifiedAgentName = verifyAgentKey_(agentKey);
      var infoLock = LockService.getScriptLock();
      if (!infoLock.tryLock(20000)) throw new Error('BUSY');
      try {
        return jsonOut_(handleSubmitInfo_(body, verifiedAgentName));
      } finally {
        infoLock.releaseLock();
      }
    }

    // ★ 보안 경로 2: 그 외 모든 동작 — 오직 관리자 BOARD_TOKEN만 허용
    // (외부 AI 전용 키를 token이나 key로 보내도 100% UNAUTHORIZED 거부)
    verifyToken_(body.token);

    // 읽기 / 파싱 액션 (잠금 불필요)
    if (action === 'ping') return jsonOut_(handlePing_());
    if (action === 'list') return jsonOut_(handleList_(body));
    if (action === 'listNewsIds') return jsonOut_(handleListNewsIds_());
    if (action === 'get') return jsonOut_(handleGet_(body.id));
    if (action === 'getImage') return jsonOut_(handleGetImage_(body.fileId));
    if (action === 'listInfo') return jsonOut_(handleListInfo_(body));
    if (action === 'parsePastedInfo') return jsonOut_(handleParsePastedInfo_(body));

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
      if (action === 'createInfo') return jsonOut_(handleCreateInfo_(body));
      if (action === 'saveHomepageNews') return jsonOut_(handleSaveHomepageNews_(body));
      if (action === 'updateInfoStatus') return jsonOut_(handleUpdateInfoStatus_(body));
      if (action === 'attachResearch') return jsonOut_(handleAttachResearch_(body));
      throw new Error('INVALID_ACTION');
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return jsonError_(err);
  }
}

/* ============================================================================
 * 4단계: 정보함 & 외부 AI 직접 보고 핸들러
 * ============================================================================ */

function handleSubmitInfo_(body, verifiedAgentName) {
  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);

  var validated = validateInfoPayload_(body, true);

  // 같은 requestId 재전송은 중복 저장하지 않음
  var existing = findInfoByRequestId_(sheets.info, validated.requestId);
  if (existing) {
    return {
      ok: true,
      duplicate: true,
      id: existing.item.id,
      requestId: validated.requestId,
      source: existing.item.source
    };
  }

  var now = kstNowString_();
  var infoItem = {
    id: generateInfoId_(),
    requestId: validated.requestId,
    date: validated.date,
    source: verifiedAgentName, // ★ 본문이 아니라 전용 키 매핑 이름만 신뢰
    type: validated.type,
    title: validated.title,
    summary: validated.summary,
    items: validated.items,
    body: validated.body,
    questions: validated.questions,
    status: '활성',
    linkedCardIds: [],
    createdAt: now,
    updatedAt: now
  };

  sheets.info.appendRow(infoToRow_(infoItem));
  return {
    ok: true,
    duplicate: false,
    id: infoItem.id,
    requestId: infoItem.requestId,
    source: infoItem.source,
    date: infoItem.date,
    type: infoItem.type
  };
}

function handleCreateInfo_(body) {
  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);

  var payload = (body.info && typeof body.info === 'object') ? body.info : body;
  if (!strVal_(payload.requestId)) {
    payload = Object.assign({}, payload, { requestId: 'manual-' + Date.now() + '-' + Utilities.getUuid().slice(0, 8) });
  }
  var validated = validateInfoPayload_(payload, false);

  var existing = findInfoByRequestId_(sheets.info, validated.requestId);
  if (existing) {
    return { ok: true, duplicate: true, item: existing.item };
  }

  var now = kstNowString_();
  var infoItem = {
    id: generateInfoId_(),
    requestId: validated.requestId,
    date: validated.date,
    source: '직접',
    type: validated.type,
    title: validated.title,
    summary: validated.summary,
    items: validated.items,
    body: validated.body,
    questions: validated.questions,
    status: '활성',
    linkedCardIds: [],
    createdAt: now,
    updatedAt: now
  };

  sheets.info.appendRow(infoToRow_(infoItem));
  return { ok: true, duplicate: false, item: infoItem };
}

/**
 * 5단계: 홈페이지 부동산정보(info.html) 전용 단건 뉴스 담기 핸들러.
 * - 관리자 BOARD_TOKEN 검증(보안 경로 2)과 LockService 안에서만 실행됩니다.
 * - 외부 AI 전용 키(AGENT_KEYS)로는 절대 호출할 수 없습니다.
 * - 이 액션은 뉴스 1건 저장(출처 링크 중복 차단 포함) 외 다른 동작을 수행하지 않습니다.
 */
function handleSaveHomepageNews_(body) {
  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);

  var news = (body && body.news && typeof body.news === 'object' && !Array.isArray(body.news))
    ? body.news
    : body;
  if (!news || typeof news !== 'object' || Array.isArray(news)) {
    throw new Error('INVALID_REQUEST');
  }

  var title = limitStr_(strVal_(pick_(news, ['title', '제목'])), 300);
  if (!title) throw new Error('MISSING_TITLE');

  var sourceUrl = sanitizeHttpsUrl_(pick_(news, ['sourceUrl', 'url', '출처링크']));
  if (!sourceUrl) throw new Error('INVALID_SOURCE_URL');

  var normalizedUrl = normalizeComparableUrl_(sourceUrl);

  // 출처 링크 기준 중복 저장 방지 (이미 정보함에 같은 링크가 있으면 새 행 추가 안 함)
  var existing = findInfoBySourceUrl_(sheets.info, normalizedUrl);
  if (existing) {
    return {
      ok: true,
      duplicate: true,
      id: existing.item.id,
      source: existing.item.source,
      sourceUrl: sourceUrl
    };
  }

  var dateStr = normalizeHomepageNewsDate_(pick_(news, ['date', '날짜']));
  var press = limitStr_(strVal_(pick_(news, ['press', 'publisher', 'media', 'source', '언론사'])), 80);
  var category = limitStr_(strVal_(pick_(news, ['category', '분류'])), 80);
  var rawSummary = limitStr_(strVal_(pick_(news, ['summary', '요약'])), 1500);

  var metaParts = [];
  if (category) metaParts.push(category);
  if (press) metaParts.push(press);
  var metaLine = metaParts.join(' · ');

  var summaryText = rawSummary;
  if (rawSummary && metaLine && rawSummary.indexOf(press) === -1 && press) {
    summaryText = metaLine + ' — ' + rawSummary;
  } else if (!rawSummary) {
    summaryText = metaLine || '홈페이지 부동산정보에서 담은 뉴스';
  }
  summaryText = limitStr_(summaryText, 1500);

  var now = kstNowString_();
  var digestBytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, normalizedUrl);
  var urlHash = Utilities.base64EncodeWebSafe(digestBytes).replace(/=+$/, '').slice(0, 24);
  var infoItem = {
    id: generateInfoId_(),
    requestId: 'homepage-' + urlHash,
    date: dateStr,
    source: '홈페이지 뉴스',
    type: '뉴스',
    title: title,
    summary: summaryText,
    items: [{
      title: title,
      summary: summaryText,
      date: dateStr,
      sourceUrl: sourceUrl,
      unverified: ''
    }],
    body: '',
    questions: [],
    status: '활성',
    linkedCardIds: [],
    createdAt: now,
    updatedAt: now
  };

  sheets.info.appendRow(infoToRow_(infoItem));
  return {
    ok: true,
    duplicate: false,
    id: infoItem.id,
    source: infoItem.source,
    sourceUrl: sourceUrl
  };
}

function handleListInfo_() {
  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);
  var items = readAllInfo_(sheets.info);

  items.sort(function(a, b) {
    var da = String(a.date || '');
    var db = String(b.date || '');
    if (db !== da) return db.localeCompare(da);
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });

  return {
    ok: true,
    items: items,
    total: items.length
  };
}

function handleUpdateInfoStatus_(body) {
  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);
  var infoId = strVal_(body.id);
  if (!infoId) throw new Error('MISSING_ID');

  var found = findInfoRow_(sheets.info, infoId);
  if (!found) throw new Error('NOT_FOUND');

  var item = found.item;
  if (hasAny_(body, ['status', '상태'])) {
    var nextStatus = strVal_(pick_(body, ['status', '상태']));
    if (CB_ALLOWED_INFO_STATUSES.indexOf(nextStatus) === -1) {
      throw new Error('INVALID_STATUS');
    }
    item.status = nextStatus;
  }

  if (body.addLinkedCard && typeof body.addLinkedCard === 'object') {
    var list = Array.isArray(item.linkedCardIds) ? item.linkedCardIds : [];
    var entry = {
      cardId: strVal_(body.addLinkedCard.cardId),
      itemIndex: typeof body.addLinkedCard.itemIndex === 'number' ? body.addLinkedCard.itemIndex : -1,
      mode: strVal_(body.addLinkedCard.mode) || 'card',
      linkedAt: kstNowString_()
    };
    if (entry.cardId) {
      var existsLink = false;
      for (var li = 0; li < list.length; li++) {
        var cur = list[li];
        if (cur && cur.cardId === entry.cardId && Number(cur.itemIndex) === entry.itemIndex && (cur.mode || 'card') === entry.mode) {
          existsLink = true;
          break;
        }
      }
      if (!existsLink) {
        list.push(entry);
        item.linkedCardIds = list;
      }
    }
  }

  item.updatedAt = kstNowString_();
  sheets.info.getRange(found.rowIndex, 1, 1, CB_INFO_HEADERS.length).setValues([infoToRow_(item)]);
  return { ok: true, item: item };
}

function handleAttachResearch_(body) {
  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);
  var cardId = strVal_(body.cardId || body.id);
  if (!cardId) throw new Error('MISSING_ID');

  var foundCard = findCardRow_(sheets.main, cardId);
  if (!foundCard) throw new Error('NOT_FOUND');

  var c = foundCard.card;
  var researchText = strVal_(body.researchText || body.body);
  var questionsText = normalizeLinesField_(body.questions);
  var unverifiedText = normalizeLinesField_(body.unverified);
  var sourceAgent = strVal_(body.sourceAgent);
  var infoId = strVal_(body.infoId);
  var infoTitle = strVal_(body.infoTitle);

  if (researchText) {
    var header = '=== 리서치 첨부 (' + kstTodayDate_() + (sourceAgent ? ' · ' + sourceAgent : '') + (infoTitle ? ' · ' + infoTitle : '') + ') ===\n';
    var prevRes = strVal_(c['리서치자료']);
    c['리서치자료'] = limitStr_(prevRes ? (prevRes + '\n\n' + header + researchText) : (header + researchText), 45000);
  }
  if (questionsText) {
    var prevFaq = strVal_(c['FAQ질문']);
    c['FAQ질문'] = limitStr_(prevFaq ? (prevFaq + '\n' + questionsText) : questionsText, 8000);
  }
  if (unverifiedText) {
    var formattedUnv = unverifiedText.split('\n').map(function(l) {
      var s = l.trim();
      if (!s) return '';
      return s.indexOf('⚠️ 제보 AI 미확인') >= 0 ? s : ('- ⚠️ 제보 AI 미확인: ' + s);
    }).filter(Boolean).join('\n');
    if (formattedUnv) {
      var prevCp = strVal_(c['확인포인트']);
      c['확인포인트'] = limitStr_(prevCp ? (prevCp + '\n' + formattedUnv) : formattedUnv, 8000);
    }
  }
  if (sourceAgent && sourceAgent !== '직접' && sourceAgent !== '자동뉴스' && sourceAgent !== '홈페이지 뉴스' && !strVal_(c['제보AI'])) {
    c['제보AI'] = limitStr_(sourceAgent, 40);
  }

  c['수정일'] = kstNowString_();
  sheets.main.getRange(foundCard.rowIndex, 1, 1, CB_HEADERS.length).setValues([cardToRow_(c)]);

  // 정보함 항목에도 연결 기록 남기기
  var updatedInfo = null;
  if (infoId) {
    var foundInfo = findInfoRow_(sheets.info, infoId);
    if (foundInfo) {
      var info = foundInfo.item;
      var linked = Array.isArray(info.linkedCardIds) ? info.linkedCardIds : [];
      linked.push({ cardId: cardId, itemIndex: -1, mode: 'research', linkedAt: kstNowString_() });
      info.linkedCardIds = linked;
      info.updatedAt = kstNowString_();
      sheets.info.getRange(foundInfo.rowIndex, 1, 1, CB_INFO_HEADERS.length).setValues([infoToRow_(info)]);
      updatedInfo = info;
    }
  }

  return { ok: true, card: c, info: updatedInfo };
}

/**
 * [📥 붙여넣기] 텍스트를 Gemini로 submitInfo 형식으로 구조화 (미리보기용).
 * - "글에 있는 내용만 옮기고, 없으면 빈칸, 새로 지어내거나 고쳐 쓰지 말 것"
 * - 실패 시 첫 줄=제목, 링크=출처, 나머지=본문으로 안전하게 단순 처리
 */
function handleParsePastedInfo_(body) {
  var rawText = String(body.rawText || '').trim();
  if (!rawText) throw new Error('MISSING_TEXT');
  if (rawText.length > CB_MAX_INFO_CHARS) throw new Error('CONTENT_TOO_LARGE');

  var props = PropertiesService.getScriptProperties();
  var apiKey = strVal_(props.getProperty(CB_PROP_GEMINI_KEY));
  var model = strVal_(props.getProperty(CB_PROP_GEMINI_MODEL)) || CB_DEFAULT_GEMINI_MODEL;

  if (!apiKey) {
    return { ok: true, usedAi: false, parsed: fallbackParsePastedInfo_(rawText) };
  }

  var prompt = [
    '너는 텍스트 구조화 도구다. 아래 사용자가 붙여넣은 글을 JSON 형식으로 항목만 나누어 옮겨라.',
    '★ 절대 규칙:',
    '1. 글에 실제로 있는 내용만 그대로 옮기고, 없는 항목은 빈 문자열("") 또는 빈 배열([])로 비워 두어라.',
    '2. 내용을 새로 지어내거나 추측하거나 문장을 임의로 고쳐 쓰지 말 것.',
    '3. sourceUrl에는 글에 실제로 적힌 https:// 주소만 넣고, 없으면 빈 문자열("")로 두어라.',
    '4. type은 글 성격에 맞게 "브리핑", "리서치", "원고" 중 1개 선택 (여러 항목 목록이면 "브리핑", 분석·조사 자료면 "리서치", 완성 글이면 "원고").',
    '5. date는 글에 날짜가 있으면 "YYYY-MM-DD", 없으면 "' + kstTodayDate_() + '".',
    '6. items는 최대 20개까지. 단순 긴 글(리서치·원고)이면 items는 비우고 body에 원문을 그대로 넣어라.',
    '',
    '반드시 아래 순수 JSON 객체 1개만 반환:',
    '{',
    '  "date": "YYYY-MM-DD",',
    '  "type": "브리핑 | 리서치 | 원고",',
    '  "title": "제목",',
    '  "items": [{"title": "", "summary": "", "date": "", "sourceUrl": "", "unverified": ""}],',
    '  "body": "전체 본문(선택)",',
    '  "questions": ["글에 있는 질문들(선택)"]',
    '}',
    '',
    '[붙여넣은 원문]',
    rawText
  ].join('\n');

  try {
    var endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
    var res = UrlFetchApp.fetch(endpoint, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': apiKey },
      payload: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.0,
          maxOutputTokens: 8192
        }
      }),
      muteHttpExceptions: true
    });
    if (res.getResponseCode() < 200 || res.getResponseCode() >= 300) {
      throw new Error('HTTP ' + res.getResponseCode());
    }
    var data = JSON.parse(res.getContentText('UTF-8'));
    var txt = (data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts || [])
      .filter(function(p) { return !p.thought && typeof p.text === 'string'; })
      .map(function(p) { return p.text; })
      .join('\n');
    var obj = extractJsonObject_(txt);

    // 파싱 결과 안전 정제
    var safeDate = isValidDateStr_(obj.date) ? String(obj.date).trim() : kstTodayDate_();
    var safeType = CB_ALLOWED_INFO_TYPES.indexOf(strVal_(obj.type)) >= 0 ? strVal_(obj.type) : '브리핑';
    var safeTitle = limitStr_(strVal_(obj.title) || fallbackParsePastedInfo_(rawText).title, 300);
    var safeItems = Array.isArray(obj.items) ? obj.items.slice(0, CB_MAX_INFO_ITEMS).map(function(it) {
      return {
        title: limitStr_(strVal_(it && it.title), 300),
        summary: limitStr_(strVal_(it && it.summary), 3000),
        date: limitStr_(strVal_(it && it.date), 40),
        sourceUrl: sanitizeHttpsUrl_(it && it.sourceUrl),
        unverified: limitStr_(strVal_(it && it.unverified), 1000)
      };
    }).filter(function(it) { return Boolean(it.title || it.summary || it.sourceUrl); }) : [];
    var safeBody = limitStr_(strVal_(obj.body), 45000);
    var safeQuestions = Array.isArray(obj.questions)
      ? obj.questions.map(function(q) { return strVal_(q); }).filter(Boolean).slice(0, 20)
      : [];

    return {
      ok: true,
      usedAi: true,
      parsed: {
        date: safeDate,
        type: safeType,
        title: safeTitle,
        items: safeItems,
        body: safeBody,
        questions: safeQuestions
      }
    };
  } catch (err) {
    return {
      ok: true,
      usedAi: false,
      fallbackReason: sanitizeErrMsg_(err),
      parsed: fallbackParsePastedInfo_(rawText)
    };
  }
}

function fallbackParsePastedInfo_(rawText) {
  var lines = String(rawText || '').replace(/\r\n?/g, '\n').split('\n');
  var firstIdx = -1;
  for (var i = 0; i < lines.length; i++) {
    if (lines[i].trim()) { firstIdx = i; break; }
  }
  var title = firstIdx >= 0 ? lines[firstIdx].trim().slice(0, 120) : '직접 붙여넣은 자료';
  var rest = firstIdx >= 0 ? lines.slice(firstIdx + 1).join('\n').trim() : rawText;
  var urlMatch = rawText.match(/https:\/\/[^\s<)"'\]>]+/i);
  var foundUrl = urlMatch ? sanitizeHttpsUrl_(urlMatch[0].replace(/[.,;!?]+$/, '')) : '';

  return {
    date: kstTodayDate_(),
    type: '리서치',
    title: title,
    items: foundUrl ? [{ title: title, summary: rest.slice(0, 300), date: kstTodayDate_(), sourceUrl: foundUrl, unverified: '' }] : [],
    body: rest || rawText,
    questions: []
  };
}

function validateInfoPayload_(body, strictExternal) {
  var requestId = strVal_(body.requestId);
  if (!requestId || requestId.length < 4 || requestId.length > 120 || !/^[A-Za-z0-9_.:-]+$/.test(requestId)) {
    throw new Error('INVALID_REQUEST_ID');
  }

  var dateStr = strVal_(body.date) || kstTodayDate_();
  if (!isValidDateStr_(dateStr)) {
    throw new Error('INVALID_DATE');
  }

  var type = strVal_(body.type);
  if (CB_ALLOWED_INFO_TYPES.indexOf(type) === -1) {
    throw new Error('INVALID_INFO_TYPE');
  }

  var title = strVal_(body.title);
  if (!title) throw new Error('MISSING_TITLE');
  if (title.length > 300) title = title.slice(0, 300);

  var rawItems = body.items === undefined || body.items === null ? [] : body.items;
  if (!Array.isArray(rawItems)) throw new Error('INVALID_ITEMS');
  if (rawItems.length > CB_MAX_INFO_ITEMS) throw new Error('TOO_MANY_ITEMS');

  var cleanItems = [];
  for (var i = 0; i < rawItems.length; i++) {
    var it = rawItems[i];
    if (!it || typeof it !== 'object') throw new Error('INVALID_ITEMS');
    var rawUrl = strVal_(it.sourceUrl);
    var cleanUrl = '';
    if (rawUrl) {
      cleanUrl = sanitizeHttpsUrl_(rawUrl);
      if (!cleanUrl) {
        if (strictExternal) throw new Error('INVALID_SOURCE_URL');
      }
    }
    cleanItems.push({
      title: limitStr_(strVal_(it.title), 300),
      summary: limitStr_(strVal_(it.summary), 4000),
      date: limitStr_(strVal_(it.date), 40),
      sourceUrl: cleanUrl,
      unverified: limitStr_(strVal_(it.unverified), 1500)
    });
  }

  var bodyText = strVal_(body.body);
  var rawQuestions = body.questions === undefined || body.questions === null ? [] : body.questions;
  if (!Array.isArray(rawQuestions)) throw new Error('INVALID_QUESTIONS');
  var cleanQuestions = rawQuestions
    .slice(0, 20)
    .map(function(q) { return limitStr_(strVal_(q), 300); })
    .filter(Boolean);

  // 전체 1건 최대 50,000자 제한
  var totalChars = title.length + bodyText.length + JSON.stringify(cleanItems).length + JSON.stringify(cleanQuestions).length;
  if (totalChars > CB_MAX_INFO_CHARS) {
    throw new Error('CONTENT_TOO_LARGE');
  }

  var summary = '';
  if (cleanItems.length && cleanItems[0].summary) {
    summary = cleanItems[0].summary;
    if (cleanItems.length > 1) summary = '항목 ' + cleanItems.length + '건 · ' + summary;
  } else if (cleanItems.length && cleanItems[0].title) {
    summary = '항목 ' + cleanItems.length + '건 · ' + cleanItems[0].title;
  } else if (bodyText) {
    summary = bodyText.replace(/\s+/g, ' ').slice(0, 220);
  }
  summary = limitStr_(summary, 300);

  return {
    requestId: requestId,
    date: dateStr,
    type: type,
    title: title,
    summary: summary,
    items: cleanItems,
    body: bodyText,
    questions: cleanQuestions
  };
}

/* ============================================================================
 * 기존 카드 액션 핸들러 (1~3단계 유지 + 4단계 필드 연동)
 * ============================================================================ */

function handlePing_() {
  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);
  var count = Math.max(0, sheets.main.getLastRow() - 1);
  var infoCount = Math.max(0, sheets.info.getLastRow() - 1);
  return {
    ok: true,
    service: 'hitop-content-board',
    version: 'stage4',
    cardCount: count,
    infoCount: infoCount,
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
          c['추천이유'], c['키워드후보'], c['참고출처'],
          c['제보AI'], c['리서치자료'], c['FAQ질문']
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
    return { ok: true, duplicate: true, reason: 'ALREADY_CARDED', newsId: newsId };
  }

  // 5단계: 정보함 항목에서 카드로 만들 때 중복 생성 서버 측 원자적 차단 (LockService 내부)
  var infoId = strVal_(pick_(body, ['infoId']) !== undefined ? pick_(body, ['infoId']) : pick_(payload, ['infoId']));
  var rawInfoItemIdx = pick_(body, ['infoItemIndex']) !== undefined ? pick_(body, ['infoItemIndex']) : pick_(payload, ['infoItemIndex']);
  var infoItemIndex = (rawInfoItemIdx !== undefined && rawInfoItemIdx !== null && rawInfoItemIdx !== '') ? Number(rawInfoItemIdx) : -1;
  if (isNaN(infoItemIndex)) infoItemIndex = -1;

  var foundInfo = null;
  if (infoId) {
    foundInfo = findInfoRow_(sheets.info, infoId);
    if (foundInfo) {
      var existingCardLink = findLinkedCardEntry_(foundInfo.item.linkedCardIds, infoItemIndex);
      if (existingCardLink) {
        return {
          ok: true,
          duplicate: true,
          reason: 'ALREADY_CARDED',
          existingCardId: existingCardLink.cardId || '',
          info: foundInfo.item
        };
      }
    }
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
    '초안완료일': limitStr_(strVal_(pick_(payload, ['초안완료일', 'draftCompletedAt'])), 40),
    '제보AI': limitStr_(strVal_(pick_(payload, ['제보AI', 'sourceAgent'])), 40),
    '제보원문': limitStr_(strVal_(pick_(payload, ['제보원문', 'sourceOriginal'])), 45000),
    '리서치자료': limitStr_(strVal_(pick_(payload, ['리서치자료', 'researchData'])), 45000),
    'FAQ질문': limitStr_(normalizeLinesField_(pick_(payload, ['FAQ질문', 'faqQuestions', 'questions'])), 8000)
  };

  sheets.main.appendRow(cardToRow_(card));

  var updatedInfo = null;
  if (foundInfo) {
    var infoObj = foundInfo.item;
    var linked = Array.isArray(infoObj.linkedCardIds) ? infoObj.linkedCardIds : [];
    linked.push({
      cardId: card.id,
      itemIndex: infoItemIndex,
      mode: 'card',
      linkedAt: now
    });
    infoObj.linkedCardIds = linked;
    infoObj.updatedAt = now;
    sheets.info.getRange(foundInfo.rowIndex, 1, 1, CB_INFO_HEADERS.length).setValues([infoToRow_(infoObj)]);
    updatedInfo = infoObj;
  }

  return { ok: true, duplicate: false, card: card, info: updatedInfo };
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
  if (hasAny_(payload, ['제보AI', 'sourceAgent'])) {
    c['제보AI'] = limitStr_(strVal_(pick_(payload, ['제보AI', 'sourceAgent'])), 40);
  }
  if (hasAny_(payload, ['제보원문', 'sourceOriginal'])) {
    c['제보원문'] = limitStr_(strVal_(pick_(payload, ['제보원문', 'sourceOriginal'])), 45000);
  }
  if (hasAny_(payload, ['리서치자료', 'researchData'])) {
    c['리서치자료'] = limitStr_(strVal_(pick_(payload, ['리서치자료', 'researchData'])), 45000);
  }
  if (hasAny_(payload, ['FAQ질문', 'faqQuestions', 'questions'])) {
    c['FAQ질문'] = limitStr_(normalizeLinesField_(pick_(payload, ['FAQ질문', 'faqQuestions', 'questions'])), 8000);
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

  return { ok: true, image: imgMeta, card: c };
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
 * 3~4단계: 제미나이 블로그 초안 자동 작성 배치 (10분 트리거 · 1회 최대 3장)
 * ============================================================================ */

function processPendingDrafts() {
  var props = PropertiesService.getScriptProperties();
  var apiKey = strVal_(props.getProperty(CB_PROP_GEMINI_KEY));
  var model = strVal_(props.getProperty(CB_PROP_GEMINI_MODEL)) || CB_DEFAULT_GEMINI_MODEL;

  var ctx = openContext_();
  var sheets = ensureSheets_(ctx.ss);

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
        // 기존 확인포인트에 '⚠️ 제보 AI 미확인' 항목이 있었다면 앞에 보존
        var existingUnverified = extractPreservedUnverified_(current['확인포인트']);
        var mergedCheckPoints = existingUnverified
          ? (existingUnverified + '\n' + draft.checkPoints)
          : draft.checkPoints;
        current['확인포인트'] = limitStr_(mergedCheckPoints, 8000);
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

function extractPreservedUnverified_(existingCheckPoints) {
  var lines = String(existingCheckPoints || '').split('\n');
  var kept = [];
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i].trim();
    if (l.indexOf('제보 AI 미확인') >= 0) kept.push(l);
  }
  return kept.join('\n');
}

function buildBlogDraftPrompt_(card) {
  var todayKst = kstTodayDate_();
  var myComment = strVal_(card['한줄코멘트']);
  var researchData = strVal_(card['리서치자료']);
  var faqQuestions = strVal_(card['FAQ질문']);
  var sourceOriginal = strVal_(card['제보원문']);

  var commentDirective = myComment
    ? '★ 중요: 아래 [내 한 줄 코멘트]를 글의 핵심 관점으로 삼아 "현장 중개사 관점" 섹션에 자연스럽게 녹여 쓰세요.\n- 내 한 줄 코멘트: ' + myComment
    : '- 내 한 줄 코멘트: (없음 — 파주·운정 23년차 공인중개사 관점에서 실무 포인트를 담백하게 정리하세요)';

  var groundingRule = researchData
    ? '★ 최우선 근거 규칙: 아래 [리서치 자료]를 1순위 핵심 근거로 사용하고, Google Search는 부족한 사실·최신 날짜 확인용 보충으로만 사용하라. 근거(리서치 자료 + 검색 결과)에 없는 숫자는 절대 쓰지 말라. 특히 리서치 자료 안의 주의 문구(예: "계획 반영은 착공이 아님", "확정 아님" 등)는 본문에 반드시 반영하라.'
    : '반드시 Google Search(구글 검색)로 최신 공고·보도자료·법령·수치 근거를 확인한 뒤 작성하고, 근거에 없는 숫자는 절대 쓰지 말라.';

  var faqRule = faqQuestions
    ? '   ⑤-2 자주 묻는 질문 (상담 안내 바로 앞에 Q&A 3~5개 섹션 필수 — 아래 [FAQ 질문]을 우선 반영해 2~3문장씩 정확히 답변)'
    : '';

  var extraBlocks = [];
  if (researchData) {
    extraBlocks.push('');
    extraBlocks.push('[리서치 자료 — 1순위 핵심 근거]');
    extraBlocks.push(limitStr_(researchData, 14000));
  }
  if (sourceOriginal && !researchData) {
    extraBlocks.push('');
    extraBlocks.push('[제보 요약 원문 — 참고용, 문장 복사 금지]');
    extraBlocks.push(limitStr_(sourceOriginal, 4000));
  }
  if (faqQuestions) {
    extraBlocks.push('');
    extraBlocks.push('[FAQ 질문 — 자주 묻는 질문 섹션에 반영]');
    extraBlocks.push(limitStr_(faqQuestions, 2500));
  }

  return [
    '너는 경기도 파주·운정신도시 23년차 공인중개사이자 "하이탑부동산" 대표의 네이버 블로그 전담 작성 도우미다.',
    groundingRule,
    '기준일: ' + todayKst,
    '',
    '[입력 소재]',
    '- 소재제목: ' + strVal_(card['소재제목']),
    '- 출처링크: ' + (strVal_(card['출처링크']) || '(없음)'),
    '- 분류: ' + (strVal_(card['분류']) || '부동산'),
    '- 추천이유: ' + (strVal_(card['추천이유']) || '(없음)'),
    '- 키워드후보: ' + (strVal_(card['키워드후보']) || '(없음)'),
    commentDirective
  ].concat(extraBlocks).concat([
    '',
    '[작성 규칙 — 반드시 모두 준수]',
    '1. 제목후보(titleCandidates): 3개 배열. 지역 + 주제 + 조건이 들어간 검색 친화적 롱테일 제목 (예: "운정 상가 임대 2026년 공실 현황과 체크포인트"). 낚시성·특수문자 남발 금지.',
    '2. 본문(body): 공백 포함 1,500~2,000자(FAQ 포함 시 최대 2,400자). 마크다운 기호(#, **, *)는 쓰지 말고 네이버 블로그에 바로 붙여넣을 수 있는 깔끔한 일반 텍스트와 짧은 소제목으로 작성. 반드시 아래 순서를 지킬 것:',
    '   ① 핵심 요약 3줄 (글 맨 앞에 결론부터 3줄로 정리)',
    '   ② 무슨 일인가 (확인된 사실·일정·수치 — 근거에 없는 숫자 금지, 리서치 주의 문구 반드시 반영)',
    '   ③ 파주·운정에 미치는 영향 (지역 실수요·상가·토지·전월세 관점)',
    '   ④ 현장 중개사 관점 (내 한 줄 코멘트가 있으면 이를 글의 핵심 관점으로 반영)',
    '   ⑤ 손님이 확인할 체크리스트 (실제로 확인해야 할 항목 3~5개)',
    faqRule,
    '   ⑥ 마무리 + "하이탑부동산 031-949-8969" 상담 안내 및 공개 자료 기반 정보 안내(투자 권유 아님)',
    '3. 태그(tags): 15~20개 배열 (예: "#파주부동산", "#운정신도시", ...).',
    '4. 확인포인트(checkPoints): 본문에 들어간 숫자·날짜·법령·세율·추정 표현을 하나씩 뽑아 배열로 정리.',
    '   - 근거로 출처를 찾은 항목: "내용 → 출처URL"',
    '   - 출처를 찾지 못했거나 추정이 들어간 항목: "내용 → ⚠️ 출처 없음 — 직접 확인 필요"',
    '5. 이미지프롬프트(imagePrompts): 총 3개 객체 배열 (썸네일 1개 + 본문 이미지 2개).',
    '   - 각 항목: { "role": "썸네일" | "본문 이미지 1" | "본문 이미지 2", "koDesc": "한글 설명", "enPrompt": "영문 이미지 생성 프롬프트" }',
    '   - 필수 제약: 이미지 안에 글자·숫자·로고·간판 텍스트를 절대 넣지 말 것 ("no text, no letters, no numbers, no watermark, no typography" 명시).',
    '   - 필수 제약: 네이비+골드 색상 조합을 절대 쓰지 말 것 (따뜻한 자연광, 우드·아이보리·소프트 그린·스카이 블루 등 담백한 톤 사용).',
    '6. 절대 금지:',
    '   - 원문 기사 문장을 그대로 복사·짜깁기하기',
    '   - "무조건", "확정 수익", "100% 보장", "대박" 같은 과장·투자 권유 표현',
    '   - 근거(리서치 자료·구글 검색)에 없는 숫자를 단정적으로 서술하기',
    '   - 특정 아파트 단지·상가·개인을 비방하거나 깎아내리기',
    '',
    '[출력 형식]',
    '반드시 아래 JSON 객체 1개만 순수하게 출력하세요 (설명 문장 금지):',
    '{',
    '  "titleCandidates": ["제목1", "제목2", "제목3"],',
    '  "body": "본문",',
    '  "tags": ["#태그1", "#태그2", "...15~20개"],',
    '  "checkPoints": ["수치/법령 내용 → https://출처URL", "추정 표현 → ⚠️ 출처 없음 — 직접 확인 필요"],',
    '  "imagePrompts": [',
    '    {"role": "썸네일", "koDesc": "한글 설명", "enPrompt": "English prompt, no text, no letters, no watermark..."},',
    '    {"role": "본문 이미지 1", "koDesc": "한글 설명", "enPrompt": "English prompt, no text, no letters, no watermark..."},',
    '    {"role": "본문 이미지 2", "koDesc": "한글 설명", "enPrompt": "English prompt, no text, no letters, no watermark..."}',
    '  ]',
    '}'
  ]).filter(function(line) { return line !== null && line !== undefined; }).join('\n');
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

  var titlesArr = Array.isArray(parsed.titleCandidates)
    ? parsed.titleCandidates.map(function(s) { return strVal_(s); }).filter(Boolean).slice(0, 5)
    : (strVal_(parsed.titleCandidates) ? [strVal_(parsed.titleCandidates)] : []);
  var titleText = titlesArr.map(function(t, idx) { return (idx + 1) + '. ' + t; }).join('\n');

  var tagsArr = Array.isArray(parsed.tags)
    ? parsed.tags.map(function(t) {
        var s = strVal_(t).replace(/\s+/g, '');
        if (!s) return '';
        return s.charAt(0) === '#' ? s : ('#' + s);
      }).filter(Boolean)
    : (strVal_(parsed.tags) ? [strVal_(parsed.tags)] : []);
  var tagsText = tagsArr.join(' ');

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

  var info = ss.getSheetByName(CB_INFO_SHEET_NAME);
  if (!info) {
    info = ss.insertSheet(CB_INFO_SHEET_NAME);
  }
  ensureHeaders_(info, CB_INFO_HEADERS);

  var folderMap = ss.getSheetByName(CB_FOLDER_MAP_SHEET_NAME);
  if (!folderMap) {
    folderMap = ss.insertSheet(CB_FOLDER_MAP_SHEET_NAME);
    folderMap.hideSheet();
  }
  ensureHeaders_(folderMap, ['cardId', 'folderId', 'createdAt']);

  return { main: main, trash: trash, info: info, folderMap: folderMap };
}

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

function readAllInfo_(infoSheet) {
  var lastRow = infoSheet.getLastRow();
  if (lastRow < 2) return [];
  var values = infoSheet.getRange(2, 1, lastRow - 1, CB_INFO_HEADERS.length).getValues();
  var list = [];
  for (var i = 0; i < values.length; i++) {
    if (!strVal_(values[i][0])) continue;
    list.push(rowToInfo_(values[i]));
  }
  return list;
}

function findInfoRow_(infoSheet, infoId) {
  var lastRow = infoSheet.getLastRow();
  if (lastRow < 2) return null;
  var values = infoSheet.getRange(2, 1, lastRow - 1, CB_INFO_HEADERS.length).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0]) === String(infoId)) {
      return { rowIndex: i + 2, item: rowToInfo_(values[i]) };
    }
  }
  return null;
}

function findInfoByRequestId_(infoSheet, requestId) {
  var lastRow = infoSheet.getLastRow();
  if (lastRow < 2) return null;
  var values = infoSheet.getRange(2, 1, lastRow - 1, CB_INFO_HEADERS.length).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][1]) === String(requestId)) {
      return { rowIndex: i + 2, item: rowToInfo_(values[i]) };
    }
  }
  return null;
}

function normalizeComparableUrl_(url) {
  var s = strVal_(url);
  if (!s) return '';
  var m = s.match(/^(https:\/\/)([^\/\?#]+)(.*)$/i);
  if (!m) return s;
  return 'https://' + m[2].toLowerCase() + (m[3] || '');
}

function findInfoBySourceUrl_(infoSheet, normalizedUrl) {
  if (!normalizedUrl) return null;
  var lastRow = infoSheet.getLastRow();
  if (lastRow < 2) return null;
  var values = infoSheet.getRange(2, 1, lastRow - 1, CB_INFO_HEADERS.length).getValues();
  for (var i = 0; i < values.length; i++) {
    if (!strVal_(values[i][0])) continue;
    var item = rowToInfo_(values[i]);
    var subItems = Array.isArray(item.items) ? item.items : [];
    for (var j = 0; j < subItems.length; j++) {
      var u = subItems[j] && subItems[j].sourceUrl ? normalizeComparableUrl_(subItems[j].sourceUrl) : '';
      if (u && u === normalizedUrl) {
        return { rowIndex: i + 2, item: item };
      }
    }
  }
  return null;
}

function findLinkedCardEntry_(linkedCardIds, itemIndex) {
  if (!Array.isArray(linkedCardIds)) return null;
  for (var i = 0; i < linkedCardIds.length; i++) {
    var entry = linkedCardIds[i];
    if (!entry || typeof entry !== 'object') continue;
    var mode = strVal_(entry.mode) || 'card';
    if (mode !== 'card') continue;
    var eIdx = typeof entry.itemIndex === 'number' ? entry.itemIndex : Number(entry.itemIndex);
    if (isNaN(eIdx)) eIdx = -1;
    if (eIdx === -1 || itemIndex === -1 || eIdx === itemIndex) {
      return entry;
    }
  }
  return null;
}

function normalizeHomepageNewsDate_(raw) {
  var s = strVal_(raw);
  if (!s) return kstTodayDate_();
  if (isValidDateStr_(s)) return s;
  var ymdMatch = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
  if (ymdMatch && s.indexOf('T') === -1) {
    var cand = ymdMatch[1] + '-' + ('0' + ymdMatch[2]).slice(-2) + '-' + ('0' + ymdMatch[3]).slice(-2);
    if (isValidDateStr_(cand)) return cand;
  }
  var parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    return Utilities.formatDate(parsed, 'Asia/Seoul', 'yyyy-MM-dd');
  }
  throw new Error('INVALID_DATE');
}

function rowToInfo_(row) {
  function cellStr(idx) {
    var v = idx < row.length ? row[idx] : '';
    if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
    return v === null || v === undefined ? '' : String(v);
  }
  function parseArr(raw) {
    try { var p = JSON.parse(raw); return Array.isArray(p) ? p : []; } catch (e) { return []; }
  }
  var dateVal = cellStr(2);
  if (dateVal.length > 10 && /^\d{4}-\d{2}-\d{2}/.test(dateVal)) dateVal = dateVal.slice(0, 10);
  return {
    id: cellStr(0),
    requestId: cellStr(1),
    date: dateVal,
    source: cellStr(3),
    type: cellStr(4),
    title: cellStr(5),
    summary: cellStr(6),
    items: parseArr(cellStr(7)),
    body: cellStr(8),
    questions: parseArr(cellStr(9)),
    status: cellStr(10) || '활성',
    linkedCardIds: parseArr(cellStr(11)),
    createdAt: cellStr(12),
    updatedAt: cellStr(13)
  };
}

function infoToRow_(item) {
  return [
    String(item.id || ''),
    String(item.requestId || ''),
    String(item.date || ''),
    String(item.source || ''),
    String(item.type || ''),
    String(item.title || ''),
    String(item.summary || ''),
    JSON.stringify(Array.isArray(item.items) ? item.items : []),
    String(item.body || ''),
    JSON.stringify(Array.isArray(item.questions) ? item.questions : []),
    String(item.status || '활성'),
    JSON.stringify(Array.isArray(item.linkedCardIds) ? item.linkedCardIds : []),
    String(item.createdAt || ''),
    String(item.updatedAt || '')
  ];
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
  var stage4Cols = CB_STAGE4_HEADERS.map(function(key) {
    var val = card[key];
    return val === null || val === undefined ? '' : String(val);
  });
  return baseCols.concat([deletedAt]).concat(stage2Cols).concat(stage3Cols).concat(stage4Cols);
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

function normalizeLinesField_(val) {
  if (Array.isArray(val)) {
    return val
      .map(function(x) { return strVal_(x); })
      .filter(function(x) { return Boolean(x); })
      .join('\n');
  }
  return strVal_(val);
}

function loadAgentKeysMap_(props) {
  var raw = props.getProperty(CB_PROP_AGENT_KEYS);
  if (!raw) return {};
  try {
    var parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
  } catch (e) {
    return {};
  }
}

function verifyAgentKey_(providedKey) {
  var keyStr = String(providedKey || '');
  if (!keyStr) throw new Error('UNAUTHORIZED');
  var props = PropertiesService.getScriptProperties();
  var map = loadAgentKeysMap_(props);
  var storedKeys = Object.keys(map);
  var matchedAgent = '';
  for (var i = 0; i < storedKeys.length; i++) {
    var candidate = storedKeys[i];
    if (safeEqual_(keyStr, candidate) && strVal_(map[candidate])) {
      matchedAgent = strVal_(map[candidate]);
    }
  }
  if (!matchedAgent) throw new Error('UNAUTHORIZED');
  return matchedAgent;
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

function generateInfoId_() {
  return 'info-' + Date.now() + '-' + Utilities.getUuid().slice(0, 6);
}

function kstNowString_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
}

function kstTodayDate_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
}

function isValidDateStr_(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  var d = new Date(value + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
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
  if (/^https?:\/\/[^\s]+$/i.test(s) && !/[\u0000-\u001f\u007f]/.test(s)) return s;
  return '';
}

function sanitizeHttpsUrl_(v) {
  var s = strVal_(v);
  if (!s) return '';
  if (/^https:\/\/[^\s\/]+(?:\/[^\s]*)?$/i.test(s) && !/[\u0000-\u001f\u007f]/.test(s) && s.length <= 2048) return s;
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
    'CONTENT_TOO_LARGE',
    'UNAUTHORIZED',
    'NOT_CONFIGURED',
    'FOLDER_NOT_FOUND',
    'SHEET_NOT_FOUND',
    'INVALID_ACTION',
    'MISSING_ID',
    'MISSING_TITLE',
    'MISSING_TEXT',
    'INVALID_STATUS',
    'INVALID_REQUEST_ID',
    'INVALID_DATE',
    'INVALID_INFO_TYPE',
    'INVALID_ITEMS',
    'TOO_MANY_ITEMS',
    'INVALID_SOURCE_URL',
    'INVALID_QUESTIONS',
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
