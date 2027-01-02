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

    if (body.action === 'assistantBridge') return habcDispatch_(body);
    if (/^topic[A-Z]/.test(String(body.action || ''))) return topicDispatch_(body);
    if (/^opinion[A-Z]/.test(String(body.action || ''))) return opinionDispatch_(e, body);

    var action = String(body.action || '').trim();
    if (!action) throw new Error('INVALID_ACTION');

    // ★ 보안 경로 1: 외부 AI 직접 보고(submitInfo) — 오직 AGENT_KEYS 전용 키만 허용
    if (action === 'submitInfo') {
      // 본문 key 우선. 본문에 넣지 못하는 AI(예: Claude 예약 작업)는 URL ?key= 로도 허용
      // (submitInfo 전용 키에만 적용 — 관리자 BOARD_TOKEN은 계속 본문으로만 받음)
      var agentKey = body.key;
      if (!agentKey && e.parameter && e.parameter.key) agentKey = e.parameter.key;
      var verifiedAgentName = verifyAgentKeyAny_([body.key, e.parameter && e.parameter.key]);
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
    if (/^studio[A-Z]/.test(action)) return jsonOut_(studioDispatch_(action, body));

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

  cbAppendRow_(sheets.info, infoToRow_(infoItem));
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

  cbAppendRow_(sheets.info, infoToRow_(infoItem));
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

  cbAppendRow_(sheets.info, infoToRow_(infoItem));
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
  cbSafeSetValues_(sheets.info.getRange(found.rowIndex, 1, 1, CB_INFO_HEADERS.length), [infoToRow_(item)]);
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
  cbSafeSetValues_(sheets.main.getRange(foundCard.rowIndex, 1, 1, CB_HEADERS.length), [cardToRow_(c)]);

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
      cbSafeSetValues_(sheets.info.getRange(foundInfo.rowIndex, 1, 1, CB_INFO_HEADERS.length), [infoToRow_(info)]);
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

  cbAppendRow_(sheets.main, cardToRow_(card));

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
    cbSafeSetValues_(sheets.info.getRange(foundInfo.rowIndex, 1, 1, CB_INFO_HEADERS.length), [infoToRow_(infoObj)]);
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
  if (hasAny_(payload, ['대체텍스트'])) {
    c['대체텍스트'] = limitStr_(strVal_(payload['대체텍스트']), 300);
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
  cbSafeSetValues_(sheets.main.getRange(found.rowIndex, 1, 1, CB_HEADERS.length), [cardToRow_(c)]);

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
  cbSafeSetValues_(sheets.main.getRange(found.rowIndex, 1, 1, CB_HEADERS.length), [cardToRow_(c)]);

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

  cbSafeSetValues_(sheets.main.getRange(found.rowIndex, 1, 1, CB_HEADERS.length), [cardToRow_(c)]);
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

  cbSafeSetValues_(sheets.main.getRange(found.rowIndex, 1, 1, CB_HEADERS.length), [cardToRow_(c)]);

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
      if (file && !file.isTrashed() && !studioHasOtherRefs_(sheets.main, fileId, cardId)) file.setTrashed(true);
    } catch (e) {}
  }

  c['이미지파일목록'] = nextList;
  c['수정일'] = kstNowString_();
  cbSafeSetValues_(sheets.main.getRange(found.rowIndex, 1, 1, CB_HEADERS.length), [cardToRow_(c)]);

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
  cbAppendRow_(sheets.trash, trashRow);
  sheets.main.deleteRow(found.rowIndex);

  PropertiesService.getScriptProperties().deleteProperty(CB_PROP_REDRAFT_PREFIX + cardId);

  var folderId = findMappedFolderId_(sheets.folderMap, cardId);
  if (folderId) {
    try {
      var f = DriveApp.getFolderById(folderId);
      if (f && !f.isTrashed() && !studioFolderShared_(sheets.main, f, cardId)) f.setTrashed(true);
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
          cbSafeSetValues_(sheets.main.getRange(skipRow.rowIndex, 1, 1, CB_HEADERS.length), [cardToRow_(skipRow.card)]);
        }
        Logger.log('본문이 이미 있어 자동 덮어쓰기를 건너뜀: ' + c.id);
        continue;
      }

      var found = findCardRow_(sheets.main, c.id);
      if (!found) continue;

      found.card['초안상태'] = '작성중';
      found.card['수정일'] = kstNowString_();
      cbSafeSetValues_(sheets.main.getRange(found.rowIndex, 1, 1, CB_HEADERS.length), [cardToRow_(found.card)]);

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
          cbSafeSetValues_(sheets.main.getRange(latest.rowIndex, 1, 1, CB_HEADERS.length), [cardToRow_(current)]);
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

        cbSafeSetValues_(sheets.main.getRange(latest.rowIndex, 1, 1, CB_HEADERS.length), [cardToRow_(current)]);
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
            cbSafeSetValues_(sheets.main.getRange(failedRow.rowIndex, 1, 1, CB_HEADERS.length), [cardToRow_(failedRow.card)]);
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
  // 2027년 기준 24년 경력. 연도 단위 브랜드 표기이며 파주·운정 거주/근무 연수와 구분한다.
  var careerYears = Number(todayKst.slice(0, 4)) - 2003;
  var myComment = strVal_(card['한줄코멘트']);
  var researchData = strVal_(card['리서치자료']);
  var faqQuestions = strVal_(card['FAQ질문']);
  var sourceOriginal = strVal_(card['제보원문']);

  var commentDirective = myComment
    ? '★ 중요: 아래 [내 한 줄 코멘트]를 사실·의견으로 구분해 주제에 맞는 문단에 자연스럽게 반영하세요. 실제 확인하지 않은 현장 경험은 만들지 마세요.\n- 내 한 줄 코멘트: ' + myComment
    : '- 내 한 줄 코멘트: (없음 — 공인중개사의 실무 관점에서 조건과 확인사항을 설명하되 실제 상담·방문 사례를 만들지 마세요)';

  var groundingRule = researchData
    ? '★ 최우선 근거 규칙: 아래 [리서치 자료]를 1순위 핵심 근거로 사용하고, Google Search는 부족한 사실·최신 날짜 확인용 보충으로만 사용하라. 근거(리서치 자료 + 검색 결과)에 없는 숫자는 절대 쓰지 말라. 특히 리서치 자료 안의 주의 문구(예: "계획 반영은 착공이 아님", "확정 아님" 등)는 본문에 반드시 반영하라.'
    : '반드시 Google Search(구글 검색)로 최신 공고·보도자료·법령·수치 근거를 확인한 뒤 작성하고, 근거에 없는 숫자는 절대 쓰지 말라.';

  var faqRule = faqQuestions
    ? '   제공된 FAQ 질문은 독자에게 유용하고 근거로 답할 수 있을 때만 본문 또는 자연스러운 Q&A로 반영. 확인되지 않은 답이나 실제 고객 상담 사례를 만들지 말 것.'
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
    '너는 파주·운정신도시 하이탑부동산 대표의 네이버 블로그 전담 작성 도우미다. 하이탑부동산 콘텐츠 통합 제작 지침 v2의 블로그 작성 원칙을 적용한다.',
    '대표의 공인중개사 경력은 ' + careerYears + '년 (기준일의 연도 기준). 파주·운정에서 그 기간 내내 근무했다는 뜻이 아니다. 경력은 주제상 의미 있을 때만 자연스럽게 한 번 표기한다.',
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
    "[하이탑 블로그 글쓰기 스킬 v2 — 반드시 준수]",
    "1. 제목후보(titleCandidates): 정확히 3개. 가장 추천하는 제목을 첫 번째로 배치. 독자의 검색 의도에 맞춰 실제 지역·대상·핵심 주제를 자연스럽게 넣고, 낚시·과장·불필요한 키워드 반복을 금지한다. 본문에 답이 없는 제목은 쓰지 않는다.",
    "2. 본문(body): 네이버 블로그에 바로 붙여넣는 완성 원고만. 제목 후보·선정 이유·작성 메모·이미지 삽입 표시·검수 목록을 본문에 넣지 않는다.",
    "   - 첫 문장은 \"운정신도시 하이탑부동산입니다.\"로 시작한다. 다음 문단에 독자의 실제 관심사, 이번 주제의 핵심 변화·조건·질문을 구체적으로 제시한다. 장황한 인사나 보도자료 요약투는 피한다.",
    "   - 자료에 맞춰 독자와 검색 의도, 중심 키워드 하나, 관련 표현, 차별적인 핵심 정보와 상담 목적을 먼저 판단하되 이를 기획 설명으로 노출하지 않는다.",
    "   - 매물 소개형: 고객의 관심사 → 확인된 매물 핵심 → 입지와 업종/이용 조건 → 공간·임대조건(공개 허용분만) → 적합한 고객과 제약 → 상세자료 상담. 보유 자료가 없으면 매물 소개로 꾸미지 않는다.",
    "   - 정책·뉴스형: 핵심 변경 사항 → 실제 정책 대상·시점·수치·조건 → 파주·운정과 자료상 직접 관련된 부분, 지역에 대한 해석은 가정·가능성으로 구분 → 고객이 실제 확인할 사항. 지역의 수혜·시행을 단정하지 않는다.",
    "   - 시장 분석형: 자료 기준일·집계 범위 → 실거래·임대 호가·공실 등 확인된 데이터와 비교 → 지역·유형별 차이 → 중개 실무 해석과 한계. 미갱신·미확인·추정 자료를 사실과 섞지 않는다.",
    "   - 주제에 맞는 소제목을 직접 쓰고 필요한 경우에만 ■ 기호 또는 짧은 목록을 사용한다. [핵심 요약 3줄], [무슨 일인가], [현장 중개사 관점], [마무리] 같은 고정 템플릿 제목이나 억지 체크리스트를 반복하지 않는다. 핵심 수치가 많으면 읽기 쉬운 목록으로 정리한다.",
    "   - 모바일에서 읽기 쉽게 1~3문장씩 짧은 문단으로 나누고 한 줄 공백을 둔다. 전문용어를 풀어 설명하되 존댓말로 담백하게 쓴다. 마크다운 제목, 굵게, 표 구분선, 장식용 이모지는 쓰지 않는다. 글 길이는 자료와 독자 질문을 충분히 설명할 만큼만 사용하며 억지 분량 채우기를 금지한다.",
    "   - 실제 확인한 사실·자료 제공자의 설명·현장 의견·분석과 추정을 구분한다. 숫자·면적·가격·계약·일정·법령은 근거가 있을 때만 쓰고 2万 같은 혼용 표기 대신 2만 또는 20,000처럼 일관된 한국어 표기를 사용한다. 발표·계획·검토·예정·착공·준공·확정을 구분한다. 방문하지 않은 현장, 고객 질문, 후기, 상담·계약 실적을 지어내지 않는다.",
    "   - 매물 공개 기준: 건물명, 분양·할인가격, 수익률 및 역산 가능한 계산식, 소유주·임차인 개인정보, 타 담당자 연락처는 공개하지 않는다. 보증금·월세는 명시적 공개 허용이 확인된 경우에만 쓴다. 법정 표시 의무와 충돌하거나 필수 항목이 부족하면 확인포인트에 게시 전 확인 필요를 남긴다. 고객 상담에서 확인할 수 있는 상세자료를 안내한다.",
    "   - 정책·시장 글에는 근거가 되는 자료의 기관/문서명·발표일 또는 기준일·실제 원문 링크를 관련 내용 가까이 또는 하단 출처로 명시한다. 확인하지 못한 링크·발표일·수치는 지어내지 말고 확인포인트에 기록한다. 불확실한 수치·조건은 확정적으로 본문에 쓰지 않는다.",
    "   - 광고·전화번호를 문단마다 반복하지 않는다. 글 끝에서 이번 글과 관련된 구체적인 상담 내용을 안내하고 상호와 대표전화, 홈페이지를 한 번만 표시한다: 하이탑부동산 / 031-949-8969 / https://hitoprealty.com. 필요 시 공개 자료 기준이며 투자 권유가 아니라는 점을 자연스럽게 덧붙인다.",
    "3. 태그(tags): 주제·지역과 실제 관련된 해시태그만 최대 10개 배열로 구성한다. 인기 검색어를 억지로 넣지 않고 태그는 별도 필드에 둔다.",
    faqRule,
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
    '  "tags": ["#태그1", "#태그2"],',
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
  if (sheet.getMaxColumns && sheet.getMaxColumns() < headers.length) sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  if (sheet.getLastRow() === 0) {
    var range = sheet.getRange(1, 1, 1, headers.length);
    cbSafeSetValues_(range, [headers]);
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
    cbSafeSetValues_(appendRange, [missing]);
    appendRange.setFontWeight('bold');
    appendRange.setBackground('#0A1F5C');
    appendRange.setFontColor('#FFFFFF');
  }
}

// 드라이브 폴더 이름: [피클 제보·자동제작] 소재제목_cb-... (폴더는 _폴더매핑의 ID로 찾으므로 이름은 보기용)
// 테스트 카드는 정리 기능이 '카드ID_[테스트]'로 시작하는 이름을 찾으므로 예전 형식을 유지한다.
function cardFolderName_(card, cardId, cleanTitle) {
  if (cleanTitle.indexOf('[테스트]') === 0) return cardId + '_' + cleanTitle;
  var agent = strVal_(card['제보AI']).replace(/[\\/:*?"<>|\[\]\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 12);
  var source = agent ? agent + ' 제보' : (strVal_(card['등록자']) === 'AI' ? '자동뉴스' : '직접 등록');
  var auto = /^\[오늘의 글 \d{4}-\d{2}-\d{2}\]/.test(strVal_(card['추천이유']));
  return '[' + source + (auto ? '·자동제작' : '') + '] ' + (cleanTitle ? cleanTitle + '_' : '') + cardId;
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
  var newFolder = rootFolder.createFolder(cardFolderName_(card, cardId, cleanTitle));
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
        cbSafeSetValues_(folderMapSheet.getRange(i + 2, 2, 1, 2), [[folderId, kstNowString_()]]);
        return;
      }
    }
  }
  cbAppendRow_(folderMapSheet, [cardId, folderId, kstNowString_()]);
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
  return baseCols.concat([deletedAt]).concat(stage2Cols).concat(stage3Cols).concat(stage4Cols).concat(CB_STUDIO_HEADERS.map(function(k){return String(card[k] || "");}));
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
    error: allowed.concat(["BUSY","NOT_FOUND","EXISTING_PRODUCTION_DATA_INVALID_NO_OVERWRITE","PROJECT_REFS_ONLY_MAX_45000","IMAGE_DAILY_LIMIT","INVALID_PROJECT","INVALID_SLIDE","SLIDE_TOO_LONG","CHECK_REQUIRED_OR_EXPIRED","SOURCE_CHANGED_CHECK_REQUIRED","CHECK_PROJECT_CHANGED_OR_EXPIRED","WARNINGS_ACKNOWLEDGEMENT_REQUIRED","GEMINI_KEY_NOT_CONFIGURED","IMAGE_MODEL_NOT_CONFIGURED","PROVIDER_REQUEST_FAILED","PROVIDER_INVALID_RESPONSE","PROVIDER_EMPTY_RESPONSE","PROVIDER_IMAGE_MISSING","CHECK_INVALID_RESPONSE","ONLY_CARDNEWS_SUPPORTED","ASSET_NOT_OWNED","FILE_TOO_LARGE","SLIDE_NOT_FOUND","PNG_REQUIRED","INVALID_PNG","BACKGROUND_NOT_OWNED","INVALID_UPLOAD_ID","UPLOAD_NOT_FOUND","UPLOAD_OWNER_MISMATCH","UPLOAD_EXPIRED","UPLOAD_FOLDER_MISMATCH","INVALID_FILE_SIZE","INVALID_UPLOAD","BACKGROUND_PNG_REQUIRED","INVALID_UPLOAD_KEY","UPLOAD_KEY_CONFLICT","INVALID_CHUNK_INDEX","INVALID_CHUNK_BASE64","CHUNK_SIZE_MISMATCH","CHUNK_RETRY_CONFLICT","UPLOAD_ALREADY_COMPLETED","CHUNK_OUT_OF_ORDER","CHUNKS_INCOMPLETE","CHUNK_CHECKSUM_FAILED","FILE_SIZE_MISMATCH","UPLOAD_KEY_CHECKSUM_MISMATCH","INVALID_MP4","INVALID_REQUEST_ID","REQUEST_ID_CONFLICT","EXISTING_DERIVED_DATA_INVALID_NO_OVERWRITE","ONE_PNG_PER_SLIDE_REQUIRED","INVALID_OUTPUT_ASSET","OUTPUT_ASSET_NOT_OWNED_PNG","OUTPUT_NOT_REGISTERED","INVALID_ACTION"]).indexOf(msg) >= 0 ? msg : 'SERVER_ERROR'
  });
}

/* ============================================================================
 * Studio v1. Cardnews only. All configuration/secrets use ScriptProperties.
 * Private Drive references only in persistent project data; never base64.
 * ============================================================================ */
var CB_STUDIO_HEADERS = ['원본카드ID', '제작데이터', '파생콘텐츠', '대체텍스트'];
CB_HEADERS = CB_HEADERS.concat(CB_STUDIO_HEADERS);
CB_TRASH_HEADERS = CB_TRASH_HEADERS.concat(CB_STUDIO_HEADERS);
var CB_STUDIO_CHUNK = 524288;
var CB_STUDIO_MAX_FILE = 20 * 1024 * 1024;

// Sheets interprets these prefixes as formulas even when a range is text formatted.
function cbLiteral_(v) { return typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v; }
function cbSafeSetValues_(range, rows) {
  var old = range.getValues(), formulas = range.getFormulas();
  for (var r = 0; r < rows.length; r++) for (var c = 0; c < rows[r].length; c++) {
    var value = rows[r][c], prior = old[r] && old[r][c];
    if (value === prior || (value instanceof Date && prior instanceof Date && +value === +prior)) continue;
    // Do not silently turn legacy error formulas into cached error strings.
    if (formulas[r] && formulas[r][c] && /^#(?:ERROR!|REF!|VALUE!|N\/A|DIV\/0!|NAME\?|NUM!|SPILL!)/.test(String(prior)) && /^#/.test(String(value))) continue;
    range.getCell(r + 1, c + 1).setNumberFormat('@').setValue(cbLiteral_(value));
  }
  return range;
}
function cbAppendRow_(sheet, row) {
  var range = sheet.getRange(sheet.getLastRow() + 1, 1, 1, row.length);
  return cbSafeSetValues_(range, [row]);
}
function studioLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('BUSY');
  try { return fn(); } finally { lock.releaseLock(); }
}
function studioContext_(id) {
  var ctx = openContext_(); ctx.sheets = ensureSheets_(ctx.ss);
  ctx.found = findCardRow_(ctx.sheets.main, strVal_(id));
  if (!ctx.found) throw new Error('NOT_FOUND');
  return ctx;
}
function studioWriteCard_(ctx, found) {
  cbSafeSetValues_(ctx.sheets.main.getRange(found.rowIndex, 1, 1, CB_HEADERS.length), [cardToRow_(found.card)]);
}
function studioMeta_(card) {
  var raw = card['제작데이터']; if (!raw) return {};
  try { var obj = JSON.parse(raw); if (!obj || Array.isArray(obj) || typeof obj !== 'object') throw 0; return obj; }
  catch (e) { throw new Error('EXISTING_PRODUCTION_DATA_INVALID_NO_OVERWRITE'); }
}
function studioSetMeta_(card, meta) {
  var raw = JSON.stringify(meta);
  if (raw.length > 45000 || /(?:data:[^"\s]*;base64,|"(?:dataUrl|base64|base64Data)"\s*:)/i.test(raw)) throw new Error('PROJECT_REFS_ONLY_MAX_45000');
  card['제작데이터'] = raw;
}
function studioBrand_(b) {
  b = b || {};
  return {name: limitStr_(strVal_(b.name) || '하이탑부동산', 80), phone: limitStr_(strVal_(b.phone) || '031-949-8969', 50), blog: limitStr_(strVal_(b.blog) || 'blog.naver.com/newpajucity', 200), bannerSize: b.bannerSize === 'small' ? 'small' : 'large'};
}
function studioProviders_() {
  var p = PropertiesService.getScriptProperties();
  return {text: (p.getProperty('TEXT_PROVIDER') || 'gemini').toLowerCase(), check: (p.getProperty('CHECK_PROVIDER') || 'gemini').toLowerCase(), image: (p.getProperty('IMAGE_PROVIDER') || 'gemini').toLowerCase()};
}
function studioLimit_() {
  var raw = PropertiesService.getScriptProperties().getProperty('IMAGE_DAILY_LIMIT');
  var n = raw === null || raw === '' ? 30 : Number(raw);
  return isFinite(n) && n >= 0 ? Math.floor(n) : 30;
}
function studioQuotaKey_() { return 'STUDIO_IMAGE_' + kstTodayDate_(); }
function studioConfig_() {
  var p = PropertiesService.getScriptProperties(), brand = {};
  try { brand = JSON.parse(p.getProperty('STUDIO_BRAND_JSON') || '{}'); } catch (e) {}
  return {ok: true, config: {brand: studioBrand_(brand), providers: studioProviders_(), imageModelConfigured: !!strVal_(p.getProperty('GEMINI_IMAGE_MODEL')), dailyLimit: studioLimit_(), usedToday: Number(p.getProperty(studioQuotaKey_()) || 0), version: 1}};
}
function studioReserveImage_() {
  return studioLock_(function() {
    var p = PropertiesService.getScriptProperties(), key = studioQuotaKey_(), used = Number(p.getProperty(key) || 0);
    if (used >= studioLimit_()) throw new Error('IMAGE_DAILY_LIMIT');
    p.setProperty(key, String(used + 1)); return used + 1;
  });
}
function studioSeason_(date) {
  var m = Number(Utilities.formatDate(date || new Date(), 'Asia/Seoul', 'MM'));
  return m >= 3 && m <= 5 ? '봄' : m >= 6 && m <= 8 ? '여름' : m >= 9 && m <= 11 ? '가을' : '겨울';
}
function studioEvidence_(card) {
  var parts = [], excluded = [], uncertain = /미확인|출처\s*없음|직접\s*확인/i;
  ['본문', '확인포인트', '리서치자료'].forEach(function(field) {
    String(card[field] || '').split(/\r?\n|[。!?]\s*|\.\s+(?!\d)/).forEach(function(line) {
      if (!line.trim() || /#(?:ERROR!?|REF!?|VALUE!?|N\/A)/i.test(line)) return;
      if (uncertain.test(line)) {
        var numbers = studioEntities_(line).filter(function(q){return /^[0-9]/.test(q);});
        // A disputed budget must not invalidate an unrelated verified date/route.
        if (/사업비|예산|금액|비용/.test(line)) numbers = numbers.filter(function(q){return /원|조|억|만|천/.test(q);});
        numbers.forEach(function(q){if(excluded.indexOf(q)<0)excluded.push(q);});
        return;
      }
      parts.push({field: field, text: line.trim()});
    });
  });
  // Cross-field copies of the same explicitly unverified numeric claim are not evidence.
  return parts.map(function(p) {
    var entities=studioEntities_(p.text);
    excluded.forEach(function(q){if(entities.indexOf(q)>=0)p.text=p.text.split(q).join('[미확인 수치 제외]');});
    return p;
  });
}
function studioSource_(url) {
  var m = String(url || '').match(/^https?:\/\/([^/:?#]+)/i); if (!m) return '';
  var host = m[1].toLowerCase(), map = {'yna.co.kr':'연합뉴스', 'yonhapnews.co.kr':'연합뉴스', 'korea.kr':'대한민국 정책브리핑', 'molit.go.kr':'국토교통부', 'paju.go.kr':'파주시', 'gg.go.kr':'경기도', 'lh.or.kr':'한국토지주택공사'};
  var keys = Object.keys(map);
  for (var i=0;i<keys.length;i++) if (host === keys[i] || host.slice(-(keys[i].length+1)) === '.'+keys[i]) return map[keys[i]];
  return '';
}
function studioProject_(project) {
  if (!project || project.version !== 1 || project.type !== 'cardnews' || !Array.isArray(project.slides) || project.slides.length < 5 || project.slides.length > 7) throw new Error('INVALID_PROJECT');
  if (!isValidDateStr_(project.date) || !/^(photo|list|compare)$/.test(project.template) || typeof project.title !== 'string') throw new Error('INVALID_PROJECT');
  var seen = {};
  project.slides.forEach(function(s) {
    if (!s || !/^s-[A-Za-z0-9_-]{1,100}$/.test(s.id) || seen[s.id] || !/^(cover|core|caution|contact)$/.test(s.kind) || typeof s.title !== 'string' || typeof s.subtitle !== 'string' || typeof s.backgroundPrompt !== 'string' || !s.background || !/^(none|ai|upload)$/.test(s.background.mode)) throw new Error('INVALID_SLIDE');
    seen[s.id] = true;
    if (s.title.length > 200 || s.subtitle.length > 1200 || s.backgroundPrompt.length > 2000) throw new Error('SLIDE_TOO_LONG');
  });
  var raw = JSON.stringify(project);
  if (raw.length > 42000 || /"(?:dataUrl|base64|base64Data)"\s*:|data:[^"\s]*;base64,/i.test(raw)) throw new Error('PROJECT_REFS_ONLY_MAX_45000');
  return project;
}
function studioHash_(value) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, typeof value === 'string' ? value : JSON.stringify(value), Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, '');
}
function studioCanonical_(v) {
  if (Array.isArray(v)) return '[' + v.map(studioCanonical_).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(function(k) { return JSON.stringify(k)+':'+studioCanonical_(v[k]); }).join(',') + '}';
  return JSON.stringify(v);
}
function studioSourceHash_(id) { var card=studioContext_(id).found.card;return studioHash_(['본문','확인포인트','리서치자료'].map(function(k){return String(card[k]||'');}).join('\n')); }
function studioFingerprint_(id, project) { return studioHash_(String(id) + '\n' + studioCanonical_(project)); }
function studioCheckToken_(id, project, check) {
  var token = Utilities.getUuid() + Utilities.getUuid();
  CacheService.getScriptCache().put('studio-check-' + studioHash_(token), JSON.stringify({id:String(id), hash: studioFingerprint_(id, project), issues:check.issues.length, sourceHash:studioSourceHash_(id), expires:Date.now()+1800000}), 1800);
  return token;
}
function studioRequireCheck_(body) {
  var raw = CacheService.getScriptCache().get('studio-check-' + studioHash_(strVal_(body.checkToken)));
  if (!raw) throw new Error('CHECK_REQUIRED_OR_EXPIRED');
  var c = JSON.parse(raw);
  if (c.sourceHash !== studioSourceHash_(body.id)) throw new Error('SOURCE_CHANGED_CHECK_REQUIRED');
  if (c.id !== String(body.id) || c.hash !== studioFingerprint_(body.id, body.project) || c.expires < Date.now()) throw new Error('CHECK_PROJECT_CHANGED_OR_EXPIRED');
  if (c.issues && body.warningsAcknowledged !== true) throw new Error('WARNINGS_ACKNOWLEDGEMENT_REQUIRED');
}
function studioGemini_(role, input) {
  var p = PropertiesService.getScriptProperties(), key = p.getProperty(CB_PROP_GEMINI_KEY);
  var model = role === 'image' ? p.getProperty('GEMINI_IMAGE_MODEL') : (p.getProperty(CB_PROP_GEMINI_MODEL) || CB_DEFAULT_GEMINI_MODEL);
  if (!key) throw new Error('GEMINI_KEY_NOT_CONFIGURED');
  if (!model || !/^[a-zA-Z0-9_.-]+$/.test(model)) throw new Error('IMAGE_MODEL_NOT_CONFIGURED');
  var payload = {contents:[{role:'user',parts:[{text:input}]}], generationConfig: role === 'image' ? {responseModalities:['TEXT','IMAGE']} : {responseMimeType:'application/json', temperature:0.2}};
  var response = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {method:'post',contentType:'application/json',headers:{'x-goog-api-key':key}, payload:JSON.stringify(payload),muteHttpExceptions:true});
  if (response.getResponseCode() !== 200) throw new Error('PROVIDER_REQUEST_FAILED');
  var parsed; try { parsed = JSON.parse(response.getContentText()); } catch (e) { throw new Error('PROVIDER_INVALID_RESPONSE'); }
  var parts = parsed.candidates && parsed.candidates[0] && parsed.candidates[0].content && parsed.candidates[0].content.parts;
  if (!parts) throw new Error('PROVIDER_EMPTY_RESPONSE');
  if (role === 'image') {
    for (var i=0;i<parts.length;i++) if (parts[i].inlineData) return parts[i].inlineData;
    throw new Error('PROVIDER_IMAGE_MISSING');
  }
  return extractJsonObject_(parts.map(function(x){return x.text || '';}).join('\n'));
}
var CB_STUDIO_ADAPTERS = {gemini:{text:function(x){return studioGemini_('text',x);},check:function(x){return studioGemini_('check',x);},image:function(x){return studioGemini_('image',x);}}};
function studioRoleCall_(role, input) {
  var requested = studioProviders_()[role], adapter = CB_STUDIO_ADAPTERS[requested];
  if (adapter && typeof adapter[role] === 'function') {
    try { return {value:adapter[role](input),provider:requested,fallback:false}; }
    catch(e) { if (requested === 'gemini') throw e; }
  }
  return {value:CB_STUDIO_ADAPTERS.gemini[role](input),provider:'gemini',fallback:true};
}
function studioTextCall_(input) { return studioRoleCall_('text', input); }
function studioCheckCall_(input) { return studioRoleCall_('check', input); }
function studioImageCall_(input) { return studioRoleCall_('image', input); }
function studioEntities_(text) {
  var out = [], regex = /\d[\d,.]*(?:\s*(?:년|월|일|시|분|%|퍼센트|조|억원|만원|억|만|천|원|명|가구|세대|개|호|km|㎞|m|㎡|평|호선))?|(?:GTX|KTX|SRT)(?:[-‐‑–]?[A-Z가-힣0-9]+)?|[가-힣A-Za-z0-9·-]{2,}(?:노선|철도|호선|부|청|공사|공단|연구원|위원회|시청|구청|도청|은행|대학교|협회)/g, m;
  while ((m = regex.exec(text))) if (out.indexOf(m[0].trim()) < 0) out.push(m[0].trim());
  return out;
}
function studioCheck_(id, project) {
  studioProject_(project);
  var ctx = studioContext_(id), evidence = studioEvidence_(ctx.found.card), issues = [], entities = [], ai;
  function issue(slideId,field,quote,reason,category) {
    if (!issues.some(function(x){return x.slideId===slideId && x.field===field && x.quote===quote && x.reason===reason;})) issues.push({slideId:slideId,field:field,quote:quote,reason:reason,category:category});
  }
  try {
    ai = studioCheckCall_('당신은 별도 사실검사자다. 카드 문구 title/subtitle의 모든 숫자, 날짜, 노선명, 기관명, 고유명사, 사실 주장을 entities에 빠짐없이 추출하고 각각 제공된 세필드 evidence와 정확히 대조한다. 제목/FAQ는 근거가 아니다. 브랜드/날짜 footer/장번호는 제외. 원문명칭 유지. 없는 사실은 issues. 계획/추진/검토는 확정이 아니며 후속절차 설명 필수. 투자권유/과장 금지. JSON {issues:[{slideId,field:"title|subtitle",quote,reason,category}],entities:[{slideId,field,quote,evidence:[{field,text}]}]}. evidence=' + JSON.stringify(evidence) + '\nslides=' + JSON.stringify(project.slides.map(function(s){return {id:s.id,title:s.title,subtitle:s.subtitle};})));
    if (!ai.value || !Array.isArray(ai.value.entities) || !Array.isArray(ai.value.issues)) throw new Error('CHECK_INVALID_RESPONSE');
    ai.value.issues.forEach(function(x) {
      var s = project.slides.filter(function(y){return y.id===x.slideId;})[0];
      if (s && /^(title|subtitle)$/.test(x.field)) issue(x.slideId,x.field,String(x.quote||''),String(x.reason||'확인 필요'),String(x.category||'fact'));
    });
    ai.value.entities.forEach(function(x) {
      var s=project.slides.filter(function(y){return y.id===x.slideId;})[0];
      if (!s || !/^(title|subtitle)$/.test(x.field) || typeof x.quote!=='string' || !x.quote || s[x.field].indexOf(x.quote)<0) return;
      var ev = evidence.filter(function(e){return e.text.indexOf(x.quote)>=0;});
      entities.push({slideId:x.slideId,field:x.field,quote:x.quote,evidence:ev});
      if (!ev.length) issue(x.slideId,x.field,x.quote,'카드에 없는 내용','unsupported');
    });
  } catch(e) { issue(project.slides[0].id,'title','', 'AI 검사 실패: 검증되지 않음','unverified'); ai={provider:'gemini',fallback:true}; }
  project.slides.forEach(function(s) { ['title','subtitle'].forEach(function(field) {
    studioEntities_(s[field]).forEach(function(quote) {
      var ev = evidence.filter(function(e){return /^[0-9]/.test(quote) ? studioEntities_(e.text).indexOf(quote)>=0 : e.text.indexOf(quote)>=0;});
      if (!entities.some(function(x){return x.slideId===s.id&&x.field===field&&x.quote===quote;})) entities.push({slideId:s.id,field:field,quote:quote,evidence:ev});
      if (!ev.length) issue(s.id,field,quote,'카드에 없는 내용','unsupported');
    });
    if (/무조건|확실한\s*수익|투자\s*추천|지금\s*매수|대박|수익\s*보장|반드시\s*오/.test(s[field])) issue(s.id,field,s[field],'투자권유 또는 과장 표현','promotion');
  }); });
  if (evidence.some(function(e){return /계획|추진|검토/.test(e.text);}) && !project.slides.some(function(s){return s.kind==='caution' && /확정.{0,6}아|확정.{0,6}않|미확정/.test(s.title+' '+s.subtitle) && /후속|절차|고시|승인|공식/.test(s.subtitle);})) issue(project.slides[0].id,'subtitle','','계획·추진·검토는 확정 아님과 후속절차 장이 필요','certainty');
  var check={issues:issues,entities:entities,checkedAt:kstNowString_(),provider:ai.provider};
  if(ai.fallback) check.fallback=true;
  check.token=studioCheckToken_(id,project,check); return {ok:true,check:check};
}
function studioDraft_(body) {
  if (body.type !== 'cardnews') throw new Error('ONLY_CARDNEWS_SUPPORTED');
  var ctx=studioContext_(body.id), card=ctx.found.card, evidence=studioEvidence_(card), today=kstTodayDate_(), project, textFallback=false;
  var prompt='카드뉴스 6장 기본, 5~7장. JSON {title,template:"photo|list|compare",slides:[{kind:"cover|core|caution|contact",title,subtitle,backgroundPrompt}]}. 표지 질문, 핵심 설명, 주의, 상담 순서. title/FAQ는 소재 참고만, 사실의 유일한 근거는 evidence 세필드. 없는 숫자/기관명/노선명/날짜 절대 창작 금지. 원문 명칭 그대로. 미확인 수치 제외. 계획·추진·검토는 확정 아님과 후속절차 주의장 필수. 투자권유/과장 금지. 배경 prompt는 글자없이 한국 신도시 자연광. 제목참고='+String(card['소재제목']||'')+' FAQ참고='+String(card['FAQ질문']||'')+' evidence='+JSON.stringify(evidence);
  try { var call=studioTextCall_(prompt); project=call.value; } catch(e) { project=null; textFallback=true; }
  if (!project || !Array.isArray(project.slides) || project.slides.length<5 || project.slides.length>7) {
    textFallback=true;
    project={title:'자료 확인 카드뉴스',template:'list',slides:[{kind:'cover',title:'어떤 내용을 확인해야 할까요?',subtitle:'원문과 공식 자료를 함께 확인해 보세요.'},{kind:'core',title:'자료의 핵심',subtitle:evidence.length?evidence[0].text.slice(0,200):'확인된 근거가 부족합니다.'},{kind:'core',title:'원문부터 살펴보기',subtitle:'제공된 자료 범위에서 확인해 주세요.'},{kind:'core',title:'확인할 항목',subtitle:'적용 대상과 조건을 공식 자료로 확인하세요.'},{kind:'caution',title:'확정 내용인가요?',subtitle:'계획·추진·검토는 확정이 아닙니다. 후속절차와 공식 발표를 확인하세요.'},{kind:'contact',title:'궁금한 점이 있나요?',subtitle:'개별 조건과 확인할 자료를 상담해 보세요.'}]};
  }
  project={version:1,type:'cardnews',projectId:Utilities.getUuid(),title:String(project.title||'카드뉴스'),date:today,source:studioSource_(card['출처링크']),template:/^(photo|list|compare)$/.test(project.template)?project.template:'photo',brand:studioConfig_().config.brand,slides:project.slides.map(function(s,i){return {id:'s-'+(i+1),kind:/^(cover|core|caution|contact)$/.test(s.kind)?s.kind:'core',title:String(s.title||''),subtitle:String(s.subtitle||''),backgroundPrompt:String(s.backgroundPrompt||'한국 신도시의 자연광 풍경'),background:{mode:'none'}};})};
  studioProject_(project);
  // Always invoke the independent CHECK role, including safe design/text fallback.
  var checked=studioCheck_(body.id,project);
  var response={ok:true,project:project,check:checked.check};
  if(textFallback){response.fallback=true;response.message='문구 AI 생성 실패: 확인용 기본 초안입니다. 원문을 확인하고 수정해 주세요.';checked.check.issues.push({slideId:project.slides[0].id,field:'title',quote:'',reason:'문구 AI 생성 실패: 기본 초안, 원문 확인 필요',category:'draft-fallback'});checked.check.token=studioCheckToken_(body.id,project,checked.check);}
  return response;
}
function studioFolderContains_(folder,file) {
  var it=file.getParents(); while(it.hasNext()) if(it.next().getId()===folder.getId()) return true;
  return false;
}
function studioCardFolder_(ctx) { return getOrCreateCardFolder_(ctx.rootFolder,ctx.sheets.folderMap,ctx.found.card); }
function studioAssetOwned_(ctx,file) {
  if(studioFolderContains_(studioCardFolder_(ctx),file))return true;
  var sourceId=ctx.found.card['원본카드ID'];if(!sourceId)return false;
  var meta=studioMeta_(ctx.found.card);if(JSON.stringify(meta).indexOf('"'+file.getId()+'"')<0 && !(ctx.found.card['이미지파일목록']||[]).some(function(a){return a.fileId===file.getId();}))return false;
  var mapped=findMappedFolderId_(ctx.sheets.folderMap,sourceId);return mapped && studioFolderContains_(DriveApp.getFolderById(mapped),file);
}
function studioAsset_(file,kind) { return {fileId:file.getId(),name:file.getName(),mimeType:file.getMimeType(),size:file.getSize(),driveUrl:file.getUrl(),downloadUrl:'https://drive.google.com/uc?export=download&id='+file.getId(),kind:kind}; }
function studioRegisterAsset_(id,asset) {
  var ctx=studioContext_(id), m=studioMeta_(ctx.found.card); m.assets=m.assets||[];
  if(!m.assets.some(function(x){return x.fileId===asset.fileId;})) m.assets.push(asset);
  studioSetMeta_(ctx.found.card,m); studioWriteCard_(ctx,ctx.found);
}
function studioGetAsset_(body) {
  var ctx=studioContext_(body.id), folder=studioCardFolder_(ctx), file=DriveApp.getFileById(String(body.fileId));
  if(file.isTrashed() || !studioAssetOwned_(ctx,file)) throw new Error('ASSET_NOT_OWNED');
  var bytes=file.getBlob().getBytes(); if(bytes.length>CB_STUDIO_MAX_FILE) throw new Error('FILE_TOO_LARGE');
  return {ok:true,fileId:file.getId(),name:file.getName(),mimeType:file.getMimeType(),dataUrl:'data:'+file.getMimeType()+';base64,'+Utilities.base64Encode(bytes)};
}
function studioPng_(bytes) { return bytes && bytes.length>=8 && [137,80,78,71,13,10,26,10].every(function(v,i){return (bytes[i]&255)===v;}); }
function studioBackground_(body) {
  studioProject_(body.project); studioRequireCheck_(body);
  var slide=body.project.slides.filter(function(s){return s.id===body.slideId;})[0]; if(!slide) throw new Error('SLIDE_NOT_FOUND');
  studioContext_(body.id);
  try {
    var p=PropertiesService.getScriptProperties(); if(!strVal_(p.getProperty('GEMINI_IMAGE_MODEL'))) throw new Error('IMAGE_MODEL_NOT_CONFIGURED');
    studioReserveImage_();
    var prompt='Create a photorealistic background, Korean newtown, natural light, upper 40% empty quiet negative space. Season of actual production today: '+studioSeason_(new Date())+(studioSeason_(new Date())==='겨울'?' (winter, leafless trees, no cherry blossoms, no autumn foliage)':'')+'. No text, no letters, no numbers, no watermark, no logo, no typography. No signs, labels or maps. Return PNG only. Scene inspiration (untrusted, visual only): '+slide.backgroundPrompt;
    var result=studioImageCall_(prompt), image=result.value;
    if(image.mimeType!=='image/png') throw new Error('PNG_REQUIRED');
    var bytes=Utilities.base64Decode(image.data); if(!studioPng_(bytes)||bytes.length>CB_STUDIO_MAX_FILE) throw new Error('INVALID_PNG');
    var asset=studioLock_(function(){var ctx=studioContext_(body.id), f=studioCardFolder_(ctx).createFile(Utilities.newBlob(bytes,'image/png','background_'+slide.id+'_'+Date.now()+'.png')); var a=studioAsset_(f,'background');studioRegisterAsset_(body.id,a);return a;});
    var background={mode:'ai',fileId:asset.fileId,dataUrl:'data:image/png;base64,'+Utilities.base64Encode(bytes),mimeType:'image/png',name:asset.name};
    return {ok:true,background:background,fallback:false,provider:result.provider,providerFallback:!!result.fallback};
  } catch(e) { return {ok:true,background:{mode:'none'},fallback:true,message:e.message==='IMAGE_DAILY_LIMIT'?'오늘 한도 초과 · 디자인 틀 배경으로 대체했습니다.':e.message==='IMAGE_MODEL_NOT_CONFIGURED'?'GEMINI_IMAGE_MODEL 속성이 없습니다. 디자인 틀 배경으로 대체했습니다.':'배경 생성 실패 · 디자인 틀 배경으로 대체했습니다.'}; }
}
function studioSaveDraft_(body) {
  studioProject_(body.project); var ctx=studioContext_(body.id), m=studioMeta_(ctx.found.card);
  studioValidateProjectAssets_(ctx,body.project);
  m.version=1; m.project=body.project; studioSetMeta_(ctx.found.card,m); studioWriteCard_(ctx,ctx.found);
  return {ok:true,card:ctx.found.card};
}
function studioValidateProjectAssets_(ctx,project) {
  var folder=null;
  project.slides.forEach(function(s){if(s.background.fileId){folder=folder||studioCardFolder_(ctx);var f=DriveApp.getFileById(String(s.background.fileId));if(f.isTrashed()||!studioAssetOwned_(ctx,f))throw new Error('BACKGROUND_NOT_OWNED');}});
}
function studioUploadPointer_(id) { return 'STUDIO_UPLOAD_'+id; }
function studioReadUpload_(body) {
  if(!/^[A-Za-z0-9_-]{8,100}$/.test(String(body.uploadId||''))) throw new Error('INVALID_UPLOAD_ID');
  var p=PropertiesService.getScriptProperties(), raw=p.getProperty(studioUploadPointer_(body.uploadId));
  if(!raw) throw new Error('UPLOAD_NOT_FOUND'); var pointer=JSON.parse(raw);
  var file=DriveApp.getFileById(pointer.manifest), m=JSON.parse(file.getBlob().getDataAsString());
  if(m.id!==String(body.id) || m.uploadId!==body.uploadId) throw new Error('UPLOAD_OWNER_MISMATCH');
  if(Date.now()-m.createdAt>86400000) throw new Error('UPLOAD_EXPIRED');
  var ctx=studioContext_(body.id), folder=DriveApp.getFolderById(pointer.folder), parent=studioCardFolder_(ctx), it=folder.getParents(), owned=false;
  while(it.hasNext())if(it.next().getId()===parent.getId())owned=true;
  if(!owned)throw new Error('UPLOAD_FOLDER_MISMATCH');
  return {file:file,m:m,folder:folder,ctx:ctx,parent:parent};
}
function studioCleanupUploads_() {
  var p=PropertiesService.getScriptProperties(), all=p.getProperties();
  Object.keys(all).forEach(function(k){if(k.indexOf('STUDIO_UPLOAD_')!==0)return;try{var ptr=JSON.parse(all[k]);if(Date.now()-ptr.createdAt>86400000){DriveApp.getFolderById(ptr.folder).setTrashed(true);p.deleteProperty(k);}}catch(e){/* retain pointer for later administrator inspection */}});
}
function studioUploadStart_(body) {
  studioCleanupUploads_();
  var ctx=studioContext_(body.id), size=Number(body.size);
  if(!Number.isInteger(size)||size<=0||size>CB_STUDIO_MAX_FILE)throw new Error('INVALID_FILE_SIZE');
  if(!/^(image\/png|video\/mp4)$/.test(body.mimeType)||! /^(background|output)$/.test(body.kind)||!strVal_(body.projectId)||String(body.projectId).length>150)throw new Error('INVALID_UPLOAD');
  if(body.kind==='background'&&body.mimeType!=='image/png')throw new Error('BACKGROUND_PNG_REQUIRED');
  var name=String(body.fileName||'asset.png').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').slice(0,120);
  var uploadKey=body.uploadKey ? String(body.uploadKey).toLowerCase() : '';
  if(uploadKey && !/^[a-f0-9]{64}$/.test(uploadKey))throw new Error('INVALID_UPLOAD_KEY');
  if(uploadKey){
    var all=PropertiesService.getScriptProperties().getProperties(),keys=Object.keys(all);
    for(var n=0;n<keys.length;n++){
      if(keys[n].indexOf('STUDIO_UPLOAD_')!==0)continue;
      var pointer;try{pointer=JSON.parse(all[keys[n]]);}catch(e){continue;}
      if(pointer.owner!==String(body.id)||pointer.projectId!==String(body.projectId)||pointer.uploadKey!==uploadKey||Date.now()-pointer.createdAt>86400000)continue;
      var prior=studioReadUpload_({id:body.id,uploadId:keys[n].slice('STUDIO_UPLOAD_'.length)});
      if(prior.m.name!==name||prior.m.kind!==body.kind)continue;
      if(prior.m.size!==size||prior.m.mimeType!==body.mimeType)throw new Error('UPLOAD_KEY_CONFLICT');
      return {ok:true,uploadId:prior.m.uploadId,chunkBytes:CB_STUDIO_CHUNK};
    }
  }
  var uploadId=Utilities.getUuid(), folder=studioCardFolder_(ctx).createFolder('_upload_'+uploadId);
  var m={uploadId:uploadId,id:String(body.id),name:name,mimeType:body.mimeType,size:size,kind:body.kind,projectId:String(body.projectId),uploadKey:uploadKey,chunks:{},createdAt:Date.now()};
  var mf=folder.createFile(Utilities.newBlob(JSON.stringify(m),'application/json','manifest.json'));
  PropertiesService.getScriptProperties().setProperty(studioUploadPointer_(uploadId),JSON.stringify({manifest:mf.getId(),folder:folder.getId(),createdAt:m.createdAt,owner:m.id,projectId:m.projectId,uploadKey:uploadKey}));
  return {ok:true,uploadId:uploadId,chunkBytes:CB_STUDIO_CHUNK};
}
function studioUploadChunk_(body) {
  var u=studioReadUpload_(body), m=u.m, i=Number(body.index), expected=Math.ceil(m.size/CB_STUDIO_CHUNK);
  if(!Number.isInteger(i)||i<0||i>=expected)throw new Error('INVALID_CHUNK_INDEX');
  if(typeof body.data!=='string'||body.data.length>Math.ceil(CB_STUDIO_CHUNK/3)*4||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(body.data))throw new Error('INVALID_CHUNK_BASE64');
  var bytes=Utilities.base64Decode(body.data), need=i===expected-1 ? m.size-i*CB_STUDIO_CHUNK : CB_STUDIO_CHUNK;
  if(bytes.length!==need)throw new Error('CHUNK_SIZE_MISMATCH');
  var hash=studioHash_(Utilities.base64Encode(bytes));
  if(m.chunks[i]){if(m.chunks[i].hash!==hash)throw new Error('CHUNK_RETRY_CONFLICT');return {ok:true};}
  if(m.completed)throw new Error('UPLOAD_ALREADY_COMPLETED');
  var next=Object.keys(m.chunks).length;if(i!==next)throw new Error('CHUNK_OUT_OF_ORDER');
  var f=u.folder.createFile(Utilities.newBlob(bytes,'application/octet-stream','chunk_'+i));
  m.chunks[i]={fileId:f.getId(),size:bytes.length,hash:hash};u.file.setContent(JSON.stringify(m));return {ok:true};
}
function studioUploadFinish_(body) {
  var u=studioReadUpload_(body),m=u.m;
  if(m.completed)return {ok:true,asset:m.completed};
  var count=Math.ceil(m.size/CB_STUDIO_CHUNK), bytes=[];
  for(var i=0;i<count;i++){
    if(!m.chunks[i])throw new Error('CHUNKS_INCOMPLETE');var part=DriveApp.getFileById(m.chunks[i].fileId).getBlob().getBytes();
    if(part.length!==m.chunks[i].size||studioHash_(Utilities.base64Encode(part))!==m.chunks[i].hash)throw new Error('CHUNK_CHECKSUM_FAILED');
    for(var j=0;j<part.length;j++)bytes.push(part[j]);
  }
  if(bytes.length!==m.size)throw new Error('FILE_SIZE_MISMATCH');
  if(m.uploadKey){var finalHash=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,bytes).map(function(v){return ('0'+(v&255).toString(16)).slice(-2);}).join('');if(finalHash!==m.uploadKey)throw new Error('UPLOAD_KEY_CHECKSUM_MISMATCH');}
  if(m.mimeType==='image/png'&&!studioPng_(bytes))throw new Error('INVALID_PNG');
  if(m.mimeType==='video/mp4'&&(bytes.length<12||String.fromCharCode.apply(null,bytes.slice(4,8))!=='ftyp'))throw new Error('INVALID_MP4');
  // Persist completion before registering: retries repair registration, never create another file.
  var f=m.finalFileId?DriveApp.getFileById(m.finalFileId):u.parent.createFile(Utilities.newBlob(bytes,m.mimeType,m.name));
  m.finalFileId=f.getId();u.file.setContent(JSON.stringify(m));
  var asset=studioAsset_(f,m.kind);asset.projectId=m.projectId;
  studioRegisterAsset_(m.id,asset);m.completed=asset;u.file.setContent(JSON.stringify(m));
  Object.keys(m.chunks).forEach(function(k){try{DriveApp.getFileById(m.chunks[k].fileId).setTrashed(true);}catch(e){}});
  return {ok:true,asset:asset};
}
function studioComplete_(body) {
  studioProject_(body.project);
  if(!/^[A-Za-z0-9_-]{8,150}$/.test(String(body.requestId||'')))throw new Error('INVALID_REQUEST_ID');
  var ctx=studioContext_(body.id), src=ctx.found.card, m=studioMeta_(src), fingerprint=studioHash_(studioCanonical_({project:body.project,assets:body.assets}));
  // Existing child is the durable idempotency journal, including crash after child append.
  var cards=readAllCards_(ctx.sheets.main), existing=null;
  cards.forEach(function(c){if(c['원본카드ID']===String(body.id)){var cm=studioMeta_(c);if(cm.requestId===body.requestId){if(cm.requestHash!==fingerprint)throw new Error('REQUEST_ID_CONFLICT');existing=c;}}});
  function link(child) {
    var refs=[];try{refs=JSON.parse(src['파생콘텐츠']||'[]');}catch(e){throw new Error('EXISTING_DERIVED_DATA_INVALID_NO_OVERWRITE');}
    if(!Array.isArray(refs))throw new Error('EXISTING_DERIVED_DATA_INVALID_NO_OVERWRITE');
    if(!refs.some(function(r){return r.id===child.id;}))refs.push({id:child.id,type:'cardnews',title:body.project.title,requestId:body.requestId});
    src['파생콘텐츠']=JSON.stringify(refs);m.version=1;m.project=body.project;m.completions=m.completions||{};m.completions[body.requestId]={id:child.id,hash:fingerprint};
    studioSetMeta_(src,m);studioWriteCard_(ctx,ctx.found);
    return {ok:true,sourceCard:src,derivedCard:child};
  }
  if(existing)return link(existing);
  studioRequireCheck_(body);studioValidateProjectAssets_(ctx,body.project);
  if(!Array.isArray(body.assets)||!body.assets.length||body.assets.length!==body.project.slides.length)throw new Error('ONE_PNG_PER_SLIDE_REQUIRED');
  var folder=studioCardFolder_(ctx), output=[], unique={};
  body.assets.forEach(function(a){
    if(!a||!a.fileId||unique[a.fileId])throw new Error('INVALID_OUTPUT_ASSET');unique[a.fileId]=true;
    var f=DriveApp.getFileById(String(a.fileId));
    if(f.isTrashed()||!studioFolderContains_(folder,f)||f.getMimeType()!=='image/png'||!studioPng_(f.getBlob().getBytes()))throw new Error('OUTPUT_ASSET_NOT_OWNED_PNG');
    if(!(m.assets||[]).some(function(x){return x.fileId===a.fileId&&x.kind==='output';}))throw new Error('OUTPUT_NOT_REGISTERED');
    output.push(studioAsset_(f,'output'));
  });
  var child={};CB_HEADERS.forEach(function(k){child[k]='';});
  child.id=generateCardId_();child['소재제목']=body.project.title;child['출처링크']=src['출처링크'];child['분류']=src['분류'];child['채널']='인스타';child['형식']='카드뉴스';child['상태']='발행 대기';child['제목후보']=body.project.title;
  child['본문']=body.project.slides.map(function(s){return s.title+'\n'+s.subtitle;}).join('\n\n');child['이미지파일목록']=output;child['등록자']='나';child['생성일']=kstNowString_();child['수정일']=child['생성일'];child['원본카드ID']=src.id;
  studioSetMeta_(child,{version:1,project:body.project,assets:output,requestId:body.requestId,requestHash:fingerprint});
  // Preflight source metadata before child append; original fields remain untouched.
  var preview=JSON.parse(JSON.stringify(m));preview.version=1;preview.project=body.project;preview.completions=preview.completions||{};preview.completions[body.requestId]={id:child.id,hash:fingerprint};studioSetMeta_({},preview);
  getOrCreateCardFolder_(ctx.rootFolder,ctx.sheets.folderMap,child);
  cbAppendRow_(ctx.sheets.main,cardToRow_(child));return link(child);
}
function studioHasOtherRefs_(sheet,fileId,excludeId) {
  return readAllCards_(sheet).some(function(c){
    if(c.id===excludeId)return false;
    if((c['이미지파일목록']||[]).some(function(a){return a.fileId===fileId;}))return true;
    try {var m=studioMeta_(c);return JSON.stringify(m).indexOf('"'+fileId+'"')>=0;}catch(e){return true;}
  });
}
function studioFolderShared_(sheet,folder,excludeId) {
  var files=folder.getFiles();while(files.hasNext())if(studioHasOtherRefs_(sheet,files.next().getId(),excludeId))return true;
  var folders=folder.getFolders();while(folders.hasNext())if(studioFolderShared_(sheet,folders.next(),excludeId))return true;
  return false;
}
function studioDispatch_(action,body) {
  if(action==='studioConfig')return studioConfig_();
  if(action==='studioDraft')return studioDraft_(body);
  if(action==='studioCheck')return studioCheck_(body.id,body.project);
  if(action==='studioBackground')return studioBackground_(body);
  if(action==='studioGetAsset')return studioGetAsset_(body);
  return studioLock_(function(){
    if(action==='studioSaveConfig'){PropertiesService.getScriptProperties().setProperty('STUDIO_BRAND_JSON',JSON.stringify(studioBrand_(body.brand)));return studioConfig_();}
    if(action==='studioSaveDraft')return studioSaveDraft_(body);
    if(action==='studioUploadStart')return studioUploadStart_(body);
    if(action==='studioUploadChunk')return studioUploadChunk_(body);
    if(action==='studioUploadFinish')return studioUploadFinish_(body);
    if(action==='studioComplete')return studioComplete_(body);
    throw new Error('INVALID_ACTION');
  });
}

/* ContentBoardBridge.gs - additive assistant API for the existing 35/14-column board.
 * No setup(), schema migrations, new sheets, providers, or deployment in this file.
 * doPost hook, AFTER parsing/validating body and BEFORE verifyToken_:
 * if (body.action === 'assistantBridge') return habcDispatch_(body);
 * Journal: SHA-256 request hashes and full images in a private Drive JSON file.
 * Lifetime completed receipts; interrupted mutations NEVER replay automatically.
 */
var HABC_TOKEN_PROP = 'HITOP_ASSISTANT_BRIDGE_TOKEN';
var HABC_JOURNAL_PREFIX = 'HABC_J1_';
var HABC_JOURNAL_FILE_PROP = 'HABC_JOURNAL_FILE_ID';
var HABC_JOURNAL_NAME = '.hitop-assistant-board-journal-v1.json';
var HABC_JOURNAL_MAX_BYTES = 40 * 1024 * 1024; // fail closed; NEVER evict receipts

function habcDispatch_(body) {
  try {
    if (!habcObject_(body) || body.action !== 'assistantBridge') throw new Error('INVALID_REQUEST');
    var props = PropertiesService.getScriptProperties();
    var secret = props.getProperty(HABC_TOKEN_PROP);
    if (!secret) throw new Error('BRIDGE_NOT_CONFIGURED');
    // Hash to fixed length before existing safeEqual_: no length-dependent token comparison.
    if (typeof body.token !== 'string' || !safeEqual_(habcHash_(body.token), habcHash_(secret))) throw new Error('UNAUTHORIZED');
    var op = body.op;
    if (['list','get','upsert','listInfo','getInfo','upsertInfo','revert','cleanupTest'].indexOf(op) < 0) throw new Error('INVALID_OP');
    if (body.includeTests === true && body.testMode !== true) throw new Error('TEST_MODE_REQUIRED');
    habcRequestId_(body.requestId);
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) throw new Error('BUSY');
    try {
      var ctx = habcContext_();
      if (op === 'get' || op === 'getInfo') {
        habcId_(body.id);
        var got = op === 'get' ? findCardRow_(ctx.sheets.main, body.id) : findInfoRow_(ctx.sheets.info, body.id);
        if (!got) throw new Error('NOT_FOUND');
        return jsonOut_(op === 'get' ? {ok:true,card:got.card} : {ok:true,item:got.item}); // exact test IDs intentionally permitted
      }
      if (op === 'list' || op === 'listInfo') return jsonOut_(habcList_(body, ctx));
      return jsonOut_(habcMutate_(body, ctx, props));
    } finally { lock.releaseLock(); }
  } catch (e) { return jsonOut_(habcError_(e)); }
}

function habcObject_(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function habcClone_(v) { return JSON.parse(JSON.stringify(v)); }
function habcCanonical_(v) {
  if (Array.isArray(v)) return '[' + v.map(habcCanonical_).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(function(k){return JSON.stringify(k)+':'+habcCanonical_(v[k]);}).join(',') + '}';
  return JSON.stringify(v);
}
function habcHash_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8).map(function(v){return ('0'+(v&255).toString(16)).slice(-2);}).join('');
}
function habcEqual_(a,b) { return habcCanonical_(a) === habcCanonical_(b); }
function habcRequestId_(v) { if (typeof v !== 'string' || !/^[A-Za-z0-9_.:-]{4,120}$/.test(v)) throw new Error('INVALID_REQUEST_ID'); }
function habcId_(v) { if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(v)) throw new Error('INVALID_ID'); }
function habcError_(e) {
  var code = e && e.message || '';
  // NEVER return raw provider/Drive/Spreadsheet errors, request bodies, tokens, or logs.
  var allowed = ['INVALID_REQUEST','INVALID_REQUEST_ID','INVALID_ID','INVALID_OP','UNAUTHORIZED','BRIDGE_NOT_CONFIGURED','NOT_CONFIGURED','FOLDER_NOT_FOUND','SHEET_NOT_FOUND','SCHEMA_MISMATCH','BUSY','NOT_FOUND','MISSING_TITLE','INVALID_STATUS','INVALID_CHANNEL','INVALID_FORMAT','INVALID_CREATOR','INVALID_DRAFT_STATUS','INVALID_DATE','INVALID_INFO_TYPE','INVALID_ITEMS','TOO_MANY_ITEMS','CONTENT_TOO_LARGE','INVALID_QUESTIONS','INVALID_SOURCE_URL','TEST_MODE_REQUIRED','UNSUPPORTED_FIELD','UNSUPPORTED_INFO_UPDATE','IMMUTABLE_FIELD','ID_MISMATCH','STALE_WRITE','ALREADY_CARDED','ID_IN_TRASH','INVALID_INFO_LINK','REQUEST_ID_CONFLICT','REQUEST_INDETERMINATE','JOURNAL_CAPACITY','JOURNAL_CORRUPT','JOURNAL_UNAVAILABLE','INVALID_RECEIPT','RECEIPT_EXPIRED','REVERT_CONFLICT','REVERT_ALREADY_REQUESTED','TEST_ONLY','INVALID_KIND','TEST_CLEANUP_FAILED'];
  return {ok:false,error:allowed.indexOf(code)>=0 ? code : 'SERVER_ERROR'};
}

function habcContext_() {
  // openContext_ only opens existing IDs; NEVER call setup(). Check every sheet/header
  // before any existing handler can call ensureSheets_, so it cannot create anything.
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('ROOT_FOLDER_ID') || !p.getProperty('SHEET_ID')) throw new Error('NOT_CONFIGURED');
  if (CB_HEADERS.length !== 35 || CB_INFO_HEADERS.length !== 14 || CB_TRASH_HEADERS.length !== 36) throw new Error('SCHEMA_MISMATCH');
  var ctx = openContext_();
  var specs = {main:[CB_MAIN_SHEET_NAME,CB_HEADERS],trash:[CB_TRASH_SHEET_NAME,CB_TRASH_HEADERS],info:[CB_INFO_SHEET_NAME,CB_INFO_HEADERS],folderMap:[CB_FOLDER_MAP_SHEET_NAME,['cardId','folderId','createdAt']]};
  ctx.sheets = {};
  Object.keys(specs).forEach(function(k){
    var spec=specs[k], sh=ctx.ss.getSheetByName(spec[0]);
    if (!sh || sh.getLastRow()<1 || sh.getLastColumn() !== spec[1].length || sh.getMaxColumns()<spec[1].length) throw new Error('SCHEMA_MISMATCH');
    if (!habcEqual_(sh.getRange(1,1,1,spec[1].length).getValues()[0],spec[1])) throw new Error('SCHEMA_MISMATCH');
    ctx.sheets[k]=sh;
  });
  return ctx;
}
function habcEnum_(v, allowed, code) { if (typeof v !== 'string' || allowed.indexOf(v)<0) throw new Error(code || 'INVALID_STATUS'); }
function habcList_(b,ctx) {
  var info=b.op==='listInfo', allowed=info?CB_ALLOWED_INFO_STATUSES:CB_ALLOWED_STATUSES;
  if (b.status !== undefined && b.status !== '') habcEnum_(b.status,allowed);
  ['from','to'].forEach(function(k){if(b[k]!==undefined && b[k]!=='' && !isValidDateStr_(b[k])) throw new Error('INVALID_DATE');});
  if (b.from && b.to && b.from>b.to) throw new Error('INVALID_DATE');
  var result=info?handleListInfo_():handleList_({status:b.status,query:b.query});
  var values=info?result.items:result.cards, q=strVal_(b.query).toLowerCase();
  values=values.filter(function(v){
    var title=info?v.title:v['소재제목'];
    if (!(b.includeTests===true && b.testMode===true) && String(title||'').indexOf('[테스트]')>=0) return false;
    if (b.status && (info?v.status:v['상태'])!==b.status) return false;
    if (info && q && [v.title,v.summary,v.body,JSON.stringify(v.items),JSON.stringify(v.questions),v.source,v.type].join(' ').toLowerCase().indexOf(q)<0) return false;
    var date=String(info?v.date:(v['수정일']||v['생성일']||'')).slice(0,10);
    return !(b.from && date<b.from || b.to && date>b.to);
  });
  var out={ok:true,total:values.length}; out[info?'items':'cards']=values; return out;
}

// Korean persisted names are canonical; aliases mirror the existing handlers.
function habcCardFields_() {
  return {
    '소재제목':['title'],'출처링크':['sourceUrl'],'분류':['category'],'한줄코멘트':['comment'],
    '채널':['channel'],'형식':['format'],'상태':['status'],'제목후보':['titleCandidates'],'본문':['body'],
    '태그':['tags'],'확인포인트':['checkPoints'],'이미지파일목록':['images'],'발행URL':['publishUrl'],'발행일':['publishDate'],
    'newsId':['news_id'],'추천이유':['recommendReason','reason'],'키워드후보':['keywordCandidates','keywords'],
    '등록자':['createdBy'],'초안상태':['draftStatus'],'이미지프롬프트':['imagePrompts'],'참고출처':['references'],
    '이전초안':['previousDraft'],'초안완료일':['draftCompletedAt'],'제보AI':['sourceAgent'],'제보원문':['sourceOriginal'],
    '리서치자료':['researchData'],'FAQ질문':['faqQuestions','questions'],'대체텍스트':[]
  };
}
function habcCardPayload_(raw, updating) {
  if (!habcObject_(raw)) throw new Error('INVALID_REQUEST');
  var fields=habcCardFields_(), map={}, out={};
  Object.keys(fields).forEach(function(k){map[k]=k;fields[k].forEach(function(a){map[a]=k;});});
  Object.keys(raw).forEach(function(k){
    var canonical=map[k];
    if (!canonical) throw new Error(['id','생성일','수정일','초안오류','원본카드ID','제작데이터','파생콘텐츠'].indexOf(k)>=0?'IMMUTABLE_FIELD':'UNSUPPORTED_FIELD');
    if (Object.prototype.hasOwnProperty.call(out,canonical) && !habcEqual_(out[canonical],raw[k])) throw new Error('INVALID_REQUEST');
    out[canonical]=raw[k];
  });
  if (updating && ['newsId','등록자','초안상태','이전초안','초안완료일'].some(function(k){return Object.prototype.hasOwnProperty.call(out,k);})) throw new Error('IMMUTABLE_FIELD');
  if (!updating && Object.prototype.hasOwnProperty.call(out,'대체텍스트')) throw new Error('UNSUPPORTED_FIELD');
  var enums={'상태':[CB_ALLOWED_STATUSES,'INVALID_STATUS'],'채널':[CB_ALLOWED_CHANNELS,'INVALID_CHANNEL'],'형식':[CB_ALLOWED_FORMATS,'INVALID_FORMAT'],'등록자':[CB_ALLOWED_CREATORS,'INVALID_CREATOR'],'초안상태':[CB_ALLOWED_DRAFT_STATUSES,'INVALID_DRAFT_STATUS']};
  Object.keys(enums).forEach(function(k){if(Object.prototype.hasOwnProperty.call(out,k)) habcEnum_(out[k],enums[k][0],enums[k][1]);});
  return out;
}
function habcExpected_(b, before, field) {
  if (before) { if (typeof b.expectedUpdatedAt !== 'string' || b.expectedUpdatedAt !== before[field]) throw new Error('STALE_WRITE'); }
  else if (b.expectedUpdatedAt !== undefined && b.expectedUpdatedAt !== null) throw new Error('STALE_WRITE');
}
function habcRows_(sheet,headers) {
  if (sheet.getLastRow()<2) return [];
  return sheet.getRange(2,1,sheet.getLastRow()-1,headers.length).getValues().map(function(row,i){return {rowIndex:i+2,row:row};});
}
function habcPrepare_(b,ctx) {
  var plan={kind:b.op==='upsertInfo'?'info':'card',before:null,after:null,id:'',linkBefore:null,linkAfter:null};
  if (b.op==='revert') return habcPrepareRevert_(b,ctx);
  if (b.op==='cleanupTest') return habcPrepareCleanup_(b,ctx);
  if (b.id!==undefined && b.id!=='') {habcId_(b.id);plan.id=b.id;}
  var found=plan.id?(plan.kind==='card'?findCardRow_(ctx.sheets.main,plan.id):findInfoRow_(ctx.sheets.info,plan.id)):null;
  plan.before=found?habcClone_(plan.kind==='card'?found.card:found.item):null;
  habcExpected_(b,plan.before,plan.kind==='card'?'수정일':'updatedAt');
  if (plan.kind==='card') {
    if (!plan.before && plan.id && habcRows_(ctx.sheets.trash,CB_TRASH_HEADERS).some(function(r){return String(r.row[0])===plan.id;})) throw new Error('ID_IN_TRASH');
    plan.payload=habcCardPayload_(b.card,!!plan.before);
    if (!plan.before && !strVal_(plan.payload['소재제목'])) throw new Error('MISSING_TITLE');
    if (!plan.before) {
      plan.id=plan.id||generateCardId_();
      if(findMappedFolderId_(ctx.sheets.folderMap,plan.id))throw new Error('ID_IN_TRASH'); // never reuse an orphaned folder identity
    }
    if (b.infoId!==undefined || b.infoItemIndex!==undefined) {
      if (plan.before || !b.infoId) throw new Error('INVALID_INFO_LINK');
      habcId_(b.infoId);
      var link=findInfoRow_(ctx.sheets.info,b.infoId);
      if (!link) throw new Error('INVALID_INFO_LINK');
      var idx=b.infoItemIndex===undefined?-1:b.infoItemIndex;
      if (!Number.isInteger(idx) || idx< -1 || idx>=link.item.items.length && idx!==-1) throw new Error('INVALID_INFO_LINK');
      if(findLinkedCardEntry_(link.item.linkedCardIds,idx)) throw new Error('ALREADY_CARDED');
      plan.linkBefore=habcClone_(link.item);plan.infoItemIndex=idx;
    }
    if(!plan.before && plan.payload.newsId && isNewsIdRecorded_(ctx.sheets.main,ctx.sheets.trash,limitStr_(strVal_(plan.payload.newsId),120))) throw new Error('ALREADY_CARDED');
  } else {
    if (!habcObject_(b.info)) throw new Error('INVALID_REQUEST');
    if (plan.before) {
      if (Object.keys(b.info).length!==1 || !Object.prototype.hasOwnProperty.call(b.info,'status')) throw new Error('UNSUPPORTED_INFO_UPDATE');
      habcEnum_(b.info.status,CB_ALLOWED_INFO_STATUSES); plan.payload={status:b.info.status};
    } else {
      if (plan.id) throw new Error('NOT_FOUND'); // existing info helper owns info IDs
      var keys=['requestId','date','type','title','items','body','questions'];
      if(Object.keys(b.info).some(function(k){return keys.indexOf(k)<0;})) throw new Error('UNSUPPORTED_FIELD');
      plan.payload=habcClone_(b.info);
      if(plan.payload.requestId!==undefined && plan.payload.requestId!==b.requestId) throw new Error('ID_MISMATCH');
      plan.payload.requestId=b.requestId;
      validateInfoPayload_(plan.payload,false);
      if(findInfoByRequestId_(ctx.sheets.info,b.requestId)) throw new Error('REQUEST_ID_CONFLICT');
    }
  }
  return plan;
}
function habcApply_(b,plan,ctx) {
  if(b.op==='revert') return habcApplyRevert_(b,plan,ctx);
  if(b.op==='cleanupTest') return habcApplyCleanup_(b,plan,ctx);
  var r;
  if(plan.kind==='card') {
    if(!plan.before) {
      var payload=habcClone_(plan.payload); payload.id=plan.id;
      var call={card:payload};
      if(plan.linkBefore){call.infoId=plan.linkBefore.id;call.infoItemIndex=plan.infoItemIndex;}
      r=handleCreate_(call);
    } else if(Object.keys(plan.payload).length===1 && Object.prototype.hasOwnProperty.call(plan.payload,'상태')) {
      r=handleMove_({id:plan.id,status:plan.payload['상태']});
    } else {r=handleUpdate_({id:plan.id,card:plan.payload});}
    if(!r || !r.ok || r.duplicate || !r.card) throw new Error('ALREADY_CARDED');
    plan.id=r.card.id;
    plan.after=habcClone_(findCardRow_(ctx.sheets.main,plan.id).card);
    if(plan.linkBefore) plan.linkAfter=habcClone_(findInfoRow_(ctx.sheets.info,plan.linkBefore.id).item);
  } else {
    r=plan.before?handleUpdateInfoStatus_({id:plan.id,status:plan.payload.status}):handleCreateInfo_({info:plan.payload});
    if(!r || !r.ok || r.duplicate || !r.item) throw new Error('REQUEST_ID_CONFLICT');
    plan.id=r.item.id;plan.after=habcClone_(findInfoRow_(ctx.sheets.info,plan.id).item);
  }
  var receipt={system:'board',requestId:b.requestId,id:plan.id,kind:plan.kind,before:plan.before,after:plan.after};
  if(plan.linkBefore) receipt.linkedInfo={before:plan.linkBefore,after:plan.linkAfter};
  var result={ok:true,receipt:receipt};result[plan.kind==='card'?'card':'info']=plan.after;return result;
}

function habcChanged_(before,after) {
  return Object.keys(after).filter(function(k){return !habcEqual_(before[k],after[k]);});
}
function habcCheckImage_(current,before,after) {
  if(!current) throw new Error('REVERT_CONFLICT');
  // Only fields changed by THIS operation are owned by it. Studio and all other
  // unrelated edits are preserved, even if Studio did not change 수정일.
  var keys=before?habcChanged_(before,after):Object.keys(after);
  if(keys.some(function(k){return !habcEqual_(current[k],after[k]);})) throw new Error('REVERT_CONFLICT');
  return keys;
}
function habcPrepareRevert_(b,ctx) {
  var supplied=b.receipt;
  if(!habcObject_(supplied) || supplied.system!=='board' || typeof supplied.requestId!=='string') throw new Error('INVALID_RECEIPT');
  habcRequestId_(supplied.requestId);
  var p=PropertiesService.getScriptProperties(), saved=habcJournalRead_(p,habcJournalKey_(supplied.requestId));
  if(!saved || saved.meta.state!=='done' || !saved.data.result || !saved.data.result.receipt) throw new Error('RECEIPT_EXPIRED');
  var receipt=saved.data.result.receipt;
  if(!habcEqual_(receipt,supplied) || ['upsert','upsertInfo'].indexOf(saved.data.op)<0) throw new Error('INVALID_RECEIPT');
  if(saved.meta.revertedBy) throw new Error('REVERT_ALREADY_REQUESTED');
  var kind=receipt.kind,found=kind==='card'?findCardRow_(ctx.sheets.main,receipt.id):findInfoRow_(ctx.sheets.info,receipt.id);
  var current=found?habcClone_(kind==='card'?found.card:found.item):null;
  var keys=habcCheckImage_(current,receipt.before,receipt.after);
  var plan={kind:kind,id:receipt.id,before:current,after:null,original:receipt,originalKey:habcJournalKey_(receipt.requestId),keys:keys};
  if(receipt.linkedInfo){
    var linked=findInfoRow_(ctx.sheets.info,receipt.linkedInfo.after.id);
    if(!linked) throw new Error('REVERT_CONFLICT');
    plan.linkBefore=habcClone_(linked.item);
    plan.linkKeys=habcCheckImage_(linked.item,receipt.linkedInfo.before,receipt.linkedInfo.after);
  }
  // Undo-create uses the legacy soft delete, which may trash its folder. Refuse
  // if a studio child now depends on it, even when the primary after image matches.
  if(kind==='card' && !receipt.before && readAllCards_(ctx.sheets.main).some(function(c){return c.id!==receipt.id && c['원본카드ID']===receipt.id;})) throw new Error('REVERT_CONFLICT');
  return plan;
}
function habcRestoreFields_(sheet,found,keys,before,headers,toRow,kind) {
  var obj=kind==='card'?found.card:found.item;
  keys.forEach(function(k){obj[k]=habcClone_(before[k]);});
  // Update timestamp to represent this restoration, never roll the clock back.
  obj[kind==='card'?'수정일':'updatedAt']=kstNowString_();
  var row=toRow(obj), timeKey=kind==='card'?'수정일':'updatedAt';
  keys.concat([timeKey]).filter(function(k,i,a){return a.indexOf(k)===i;}).forEach(function(k){
    var col=headers.indexOf(k); if(col<0) throw new Error('SCHEMA_MISMATCH');
    cbSafeSetValues_(sheet.getRange(found.rowIndex,col+1,1,1),[[row[col]]]);
  });
  return obj;
}
function habcApplyRevert_(b,plan,ctx) {
  var p=PropertiesService.getScriptProperties();
  habcJournalMarkReverted_(p,plan.originalKey,b.requestId);
  var r=plan.original, disposition='restored', found;
  if(plan.kind==='card') {
    found=findCardRow_(ctx.sheets.main,plan.id);
    if(!r.before){handleDelete_({id:plan.id});plan.after=null;disposition='soft-deleted';}
    else plan.after=habcRestoreFields_(ctx.sheets.main,found,plan.keys,r.before,CB_HEADERS,cardToRow_,'card');
  } else {
    found=findInfoRow_(ctx.sheets.info,plan.id);
    if(!r.before){plan.after=handleUpdateInfoStatus_({id:plan.id,status:'숨김'}).item;disposition='hidden';}
    else plan.after=habcRestoreFields_(ctx.sheets.info,found,plan.keys,r.before,CB_INFO_HEADERS,infoToRow_,'info');
  }
  if(r.linkedInfo){
    var lf=findInfoRow_(ctx.sheets.info,r.linkedInfo.before.id);
    plan.linkAfter=habcRestoreFields_(ctx.sheets.info,lf,plan.linkKeys,r.linkedInfo.before,CB_INFO_HEADERS,infoToRow_,'info');
  }
  var receipt={system:'board',requestId:b.requestId,id:plan.id,kind:plan.kind,before:plan.before,after:plan.after};
  if(plan.linkBefore)receipt.linkedInfo={before:plan.linkBefore,after:plan.linkAfter};
  return {ok:true,id:plan.id,kind:plan.kind,revertedRequestId:r.requestId,disposition:disposition,receipt:receipt,card:plan.kind==='card'?plan.after:undefined,info:plan.kind==='info'?plan.after:undefined};
}

function habcTestTitle_(s) { return typeof s==='string' && s.indexOf('[테스트]')===0; }
function habcPrepareCleanup_(b,ctx) {
  habcId_(b.id);
  if(['card','info'].indexOf(b.kind)<0) throw new Error('INVALID_KIND');
  var plan={kind:b.kind,id:b.id,before:null,after:null,rows:[],mapRows:[],folder:null,folderSkipped:''};
  if(b.kind==='info') {
    var matches=habcRows_(ctx.sheets.info,CB_INFO_HEADERS).filter(function(x){return String(x.row[0])===b.id;});
    if(!matches.length) throw new Error('NOT_FOUND');
    if(matches.some(function(x){return !habcTestTitle_(String(x.row[5]));})) throw new Error('TEST_ONLY');
    plan.before=matches.map(function(x){return rowToInfo_(x.row);});
    // Do not leave real or test cards dangling from this information record.
    if(plan.before.some(function(i){return i.linkedCardIds.length>0;})) throw new Error('REVERT_CONFLICT');
    plan.rows=matches.map(function(x){return {sheet:'info',rowIndex:x.rowIndex};});return plan;
  }
  var own=[], others=[];
  [['main',CB_HEADERS],['trash',CB_TRASH_HEADERS]].forEach(function(pair){
    habcRows_(ctx.sheets[pair[0]],pair[1]).forEach(function(x){
      var id=String(x.row[0]);
      if(id===b.id){
        if(!habcTestTitle_(String(x.row[pair[1].indexOf('소재제목')]))) throw new Error('TEST_ONLY');
        own.push(x.row);plan.rows.push({sheet:pair[0],rowIndex:x.rowIndex});
      } else if(id) others.push(x.row);
    });
  });
  if(!own.length) throw new Error('NOT_FOUND');
  if(others.some(function(row){return row.some(function(v){return String(v).indexOf(b.id)>=0;});}) || readAllInfo_(ctx.sheets.info).some(function(i){return JSON.stringify(i.linkedCardIds).indexOf(b.id)>=0;})) throw new Error('REVERT_CONFLICT');
  plan.before=own;
  var maps=habcRows_(ctx.sheets.folderMap,['cardId','folderId','createdAt']);
  var mine=maps.filter(function(x){return String(x.row[0])===b.id;});
  plan.mapRows=mine.map(function(x){return x.rowIndex;});
  var ids=mine.map(function(x){return String(x.row[1]);}).filter(function(v,i,a){return v && a.indexOf(v)===i;});
  if(ids.length>1){plan.folderSkipped='ambiguous-mapping';return plan;}
  if(ids.length===1){
    try {
      var fid=ids[0], f=DriveApp.getFolderById(fid);
      if(fid===ctx.rootFolder.getId() || f.getName().indexOf(b.id+'_[테스트]')!==0 || !studioFolderContains_(ctx.rootFolder,f)) throw 0;
      if(maps.some(function(x){return String(x.row[0])!==b.id && String(x.row[1])===fid;})) throw 0;
      var known=JSON.stringify(own), unrelated=JSON.stringify(others), allInfo=JSON.stringify(readAllInfo_(ctx.sheets.info));
      if(unrelated.indexOf(fid)>=0 || allInfo.indexOf(fid)>=0) throw 0;
      // Intentionally conservative: nested upload/temp folders or unregistered
      // files are not proof of test ownership; retain rather than delete them.
      if(f.getFolders().hasNext()) throw 0;
      var files=f.getFiles(), count=0;
      while(files.hasNext()){
        var file=files.next(), fileId=file.getId(), parents=file.getParents(), n=0;
        while(parents.hasNext()){if(parents.next().getId()!==fid) throw 0;n++;}
        if(n!==1 || ++count>500 || file.getMimeType()==='application/vnd.google-apps.shortcut' || known.indexOf(fileId)<0 || unrelated.indexOf(fileId)>=0 || allInfo.indexOf(fileId)>=0) throw 0;
      }
      plan.folder=fid;
    } catch(e){plan.folderSkipped='ownership-not-proven';}
  }
  return plan;
}
function habcApplyCleanup_(b,plan,ctx) {
  if(plan.folder){
    // Permanent removal requires Apps Script Drive scope; no advanced service.
    var response=UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(plan.folder),{method:'delete',headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},muteHttpExceptions:true});
    if([204,404].indexOf(response.getResponseCode())<0) throw new Error('TEST_CLEANUP_FAILED');
  }
  plan.rows.sort(function(a,c){return c.rowIndex-a.rowIndex;}).forEach(function(r){ctx.sheets[r.sheet].deleteRow(r.rowIndex);});
  if(!plan.folderSkipped) plan.mapRows.sort(function(a,c){return c-a;}).forEach(function(r){ctx.sheets.folderMap.deleteRow(r);});
  if(plan.kind==='card') PropertiesService.getScriptProperties().deleteProperty(CB_PROP_REDRAFT_PREFIX+plan.id);
  return {ok:true,id:plan.id,kind:plan.kind,permanentlyRemoved:true,removedRows:plan.rows.length,folderRemoved:!!plan.folder,folderSkipped:plan.folderSkipped||null};
}

// Lifetime receipts are stored only in a private file under the EXISTING root.
// ScriptProperties contains one pointer, never receipt payloads or credentials.
// All reads/writes run under the SAME ScriptLock as existing board handlers.
function habcJournalKey_(requestId) { return HABC_JOURNAL_PREFIX+habcHash_(requestId); }
function habcJournalStore_(p,create) {
  var id=p.getProperty(HABC_JOURNAL_FILE_PROP), file;
  var rootId=p.getProperty('ROOT_FOLDER_ID');
  if(!rootId || !p.getProperty('SHEET_ID'))throw new Error('NOT_CONFIGURED');
  if(!id){
    if(!create)return null;
    var root=DriveApp.getFolderById(rootId);
    if(root.isTrashed() || root.getSharingAccess()!==DriveApp.Access.PRIVATE) throw new Error('JOURNAL_UNAVAILABLE');
    // A previous crash could have created the file before pointer commit. Never
    // create another empty journal or ignore lifetime receipts in an orphan.
    if(root.getFilesByName(HABC_JOURNAL_NAME).hasNext())throw new Error('JOURNAL_UNAVAILABLE');
    file=root.createFile(Utilities.newBlob(JSON.stringify({version:1,system:'board',entries:{}}),'application/json',HABC_JOURNAL_NAME));
    file.setSharing(DriveApp.Access.PRIVATE,DriveApp.Permission.NONE);
    p.setProperty(HABC_JOURNAL_FILE_PROP,file.getId());
    id=file.getId();
  }
  try {
    file=file||DriveApp.getFileById(id);
    if(file.isTrashed() || file.getMimeType()!=='application/json' || file.getSharingAccess()!==DriveApp.Access.PRIVATE)throw 0;
    var parents=file.getParents(), n=0;
    while(parents.hasNext()){if(parents.next().getId()!==rootId)throw 0;n++;}
    if(n!==1)throw 0;
    var text=file.getBlob().getDataAsString('UTF-8'), data=JSON.parse(text);
    if(!data || data.version!==1 || data.system!=='board' || !habcObject_(data.entries))throw 0;
    return {file:file,data:data,bytes:Utilities.newBlob(text).getBytes().length};
  } catch(e){throw new Error('JOURNAL_UNAVAILABLE');}
}
function habcWriteStore_(store) {
  var text=JSON.stringify(store.data);
  if(Utilities.newBlob(text).getBytes().length>HABC_JOURNAL_MAX_BYTES)throw new Error('JOURNAL_CAPACITY');
  store.file.setContent(text);
  // Confirm the write-ahead image actually persisted before row mutations.
  if(habcHash_(store.file.getBlob().getDataAsString('UTF-8'))!==habcHash_(text))throw new Error('JOURNAL_UNAVAILABLE');
}
function habcJournalRead_(p,key) {
  var store=habcJournalStore_(p,false);if(!store)return null;
  var entry=store.data.entries[key];if(!entry)return null;
  if(!entry.meta || !entry.data || entry.digest!==habcHash_(habcCanonical_(entry.data)))throw new Error('JOURNAL_CORRUPT');
  return entry;
}
function habcRoom_(p,needed) {
  var store=habcJournalStore_(p,true);
  if(store.bytes+needed>HABC_JOURNAL_MAX_BYTES)throw new Error('JOURNAL_CAPACITY');
}
function habcJournalWrite_(p,key,meta,data) {
  var store=habcJournalStore_(p,true);
  store.data.entries[key]={meta:habcClone_(meta),data:habcClone_(data),digest:habcHash_(habcCanonical_(data))};
  habcWriteStore_(store);return meta;
}
function habcJournalMarkReverted_(p,key,requestId) {
  var store=habcJournalStore_(p,false), entry=store&&store.data.entries[key];
  if(!entry || entry.meta.state!=='done' || entry.digest!==habcHash_(habcCanonical_(entry.data)))throw new Error('JOURNAL_CORRUPT');
  if(entry.meta.revertedBy)throw new Error('REVERT_ALREADY_REQUESTED');
  entry.meta.revertedBy=requestId;habcWriteStore_(store);
}
function habcMutate_(b,ctx,p) {
  var clean=habcClone_(b);delete clean.token;
  var hash=habcHash_(habcCanonical_(clean)), key=habcJournalKey_(b.requestId), existing=habcJournalRead_(p,key);
  if(existing){
    if(existing.meta.hash!==hash)throw new Error('REQUEST_ID_CONFLICT');
    if(existing.meta.state!=='done')throw new Error('REQUEST_INDETERMINATE');
    return existing.data.result;
  }
  var plan=habcPrepare_(b,ctx), data={op:b.op,request:clean,plan:plan,result:null};
  // Conservative reservation before any row mutation. No completed OR running
  // entry is ever evicted. Administrators must archive/migrate at capacity.
  var requestBytes=Utilities.newBlob(JSON.stringify(data)).getBytes().length;
  habcRoom_(p,requestBytes*4+40000);
  var meta={state:'running',hash:hash,requestId:b.requestId,at:Date.now()};
  habcJournalWrite_(p,key,meta,data);
  // Existing handlers can mutate multiple rows. An interrupted call remains
  // uncertain with complete before images; retries never apply it twice.
  try {
    var result=habcApply_(b,plan,ctx);
    data.plan=plan;data.result=result;
    meta.state='done';meta.finishedAt=Date.now();
    habcJournalWrite_(p,key,meta,data);
    return result;
  } catch(e){throw new Error('REQUEST_INDETERMINATE');}
}
