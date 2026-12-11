/**
 * 하이탑 오픈소스 게시판 저장소 (구글 시트 '하이탑_오픈소스_DB'에 묶인 Apps Script)
 *
 * - 시트 '오픈소스목록' 한 줄 = 오픈소스 항목 하나.
 * - 읽기/추가/삭제는 업무센터 관리자 로그인(Supabase 세션)을 확인한 뒤에만 됩니다.
 *   (Supabase에는 로그인 확인만 묻고, 자료는 저장하지 않습니다.)
 * - 매일 06시 GitHub Action이 만든 data/opensource-daily.json을 3시간마다 가져와
 *   시트에 없는 항목만 추가합니다. (GitHub 파일은 최근 90일만 보관, 시트는 계속 누적)
 * - 삭제는 직접 등록한 항목만, 줄을 지우지 않고 deleted=Y 표시(복구 가능).
 */

const OS_SHEET_NAME = '오픈소스목록';
const OS_COLUMNS = ['id', 'date', 'source', 'custom', 'name', 'url', 'stars', 'language', 'topics',
  'koTitle', 'category', 'highlight', 'summary', 'features', 'howToUse', 'difficulty',
  'addedAt', 'addedBy', 'deleted', 'deletedAt'];
const OS_DAILY_JSON_URL = 'https://raw.githubusercontent.com/hitoputube-creator/hitop-ai-workcenter/main/data/opensource-daily.json';
const OS_SUPABASE_URL = 'https://xaxbkdnrzsghsabkdvzj.supabase.co';
// 공개용(anon) 키. 브라우저 코드에도 들어 있는 값이라 비밀이 아닙니다.
const OS_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhheGJrZG5yenNnaHNhYmtkdnpqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQwNjc5NTIsImV4cCI6MjA4OTY0Mzk1Mn0.l27ZYQHLt48p7EQrZ8gbAOmJHvCfIur84CtgoWlA8Wg';
const OS_IMPORT_EVERY_MS = 3 * 60 * 60 * 1000;
const OS_MAX_ADD = 50;
const OS_LIMITS = { id: 120, name: 200, url: 2048, koTitle: 200, category: 60, highlight: 300, summary: 3000,
  features: 3000, howToUse: 3000, difficulty: 60, language: 60, topics: 400, source: 30, addedBy: 40 };

/** 처음 한 번 실행: 시트 준비 + 3시간마다 자동 가져오기 + 지금 바로 가져오기 */
function setupOpenSource() {
  osSheet_();
  const exists = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'importDailyOpenSource');
  if (!exists) ScriptApp.newTrigger('importDailyOpenSource').timeBased().everyHours(3).create();
  const result = importDailyOpenSource();
  Logger.log('준비 완료: ' + JSON.stringify(result));
  return result;
}

function doGet() {
  return osJson_({ ok: true, service: 'hitop-opensource', message: '오픈소스 저장소가 작동 중입니다.' });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return osJson_({ ok: false, error: 'BAD_JSON' });
  }
  try {
    const user = osVerifyUser_(body.accessToken);
    if (!user) return osJson_({ ok: false, error: 'UNAUTHORIZED' });
    switch (body.action) {
      case 'list': return osJson_(osList_());
      case 'add': return osJson_(osAdd_(body.items, body.addedBy));
      case 'remove': return osJson_(osRemove_(body.id));
      case 'import': return osJson_(importDailyOpenSource());
      default: return osJson_({ ok: false, error: 'UNKNOWN_ACTION' });
    }
  } catch (err) {
    return osJson_({ ok: false, error: String((err && err.message) || err).slice(0, 200) });
  }
}

/* ---------- 로그인 확인 (업무센터 관리자만) ---------- */
function osVerifyUser_(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 6000) return null;
  const cache = CacheService.getScriptCache();
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token, Utilities.Charset.UTF_8);
  const cacheKey = 'osu_' + digest.map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
  const hit = cache.get(cacheKey);
  if (hit) return JSON.parse(hit);

  const headers = { apikey: OS_SUPABASE_ANON_KEY, Authorization: 'Bearer ' + token };
  const userRes = UrlFetchApp.fetch(OS_SUPABASE_URL + '/auth/v1/user', { headers: headers, muteHttpExceptions: true });
  if (userRes.getResponseCode() !== 200) return null;
  const user = JSON.parse(userRes.getContentText() || '{}');
  if (!user || !user.id) return null;
  const adminRes = UrlFetchApp.fetch(OS_SUPABASE_URL + '/rest/v1/rpc/is_admin', {
    method: 'post', contentType: 'application/json', payload: '{}', headers: headers, muteHttpExceptions: true
  });
  if (adminRes.getResponseCode() !== 200 || JSON.parse(adminRes.getContentText() || 'false') !== true) return null;
  const info = { id: user.id };
  cache.put(cacheKey, JSON.stringify(info), 600);
  return info;
}

/* ---------- 시트 읽기/쓰기 ---------- */
function osSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(OS_SHEET_NAME);
  if (!sh) sh = ss.insertSheet(OS_SHEET_NAME, 0);
  const head = sh.getRange(1, 1, 1, OS_COLUMNS.length);
  const current = head.getDisplayValues()[0];
  if (current.join('') === '') {
    head.setNumberFormat('@').setValues([OS_COLUMNS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  } else if (OS_COLUMNS.some((c, i) => current[i] !== c)) {
    throw new Error('HEADER_MISMATCH');
  }
  return sh;
}

function osReadRows_(sh) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  const values = sh.getRange(2, 1, last - 1, OS_COLUMNS.length).getDisplayValues();
  return values.map((row, i) => {
    const o = { _row: i + 2 };
    OS_COLUMNS.forEach((c, j) => { o[c] = row[j]; });
    return o;
  }).filter(o => o.id);
}

function osRowToItem_(r) {
  return {
    id: r.id,
    date: r.date,
    source: r.source || 'github',
    custom: r.custom === 'Y',
    name: r.name,
    url: r.url,
    stars: Number(String(r.stars || '0').replace(/,/g, '')) || 0,
    language: r.language,
    topics: r.topics ? r.topics.split(',').map(s => s.trim()).filter(Boolean) : [],
    koTitle: r.koTitle,
    category: r.category,
    highlight: r.highlight,
    summary: r.summary,
    features: r.features ? r.features.split('\n').map(s => s.trim()).filter(Boolean) : [],
    howToUse: r.howToUse,
    difficulty: r.difficulty,
    addedAt: r.addedAt,
    addedBy: r.addedBy
  };
}

function osClean_(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}

function osItemToRow_(it, custom, addedBy) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(it.date || '')) ? String(it.date) : osToday_();
  const url = osClean_(it.url, OS_LIMITS.url);
  const topics = Array.isArray(it.topics) ? it.topics.join(', ') : it.topics;
  const features = Array.isArray(it.features) ? it.features.join('\n') : it.features;
  const o = {
    id: osClean_(it.id, OS_LIMITS.id),
    date: date,
    source: osClean_(it.source || (/huggingface\.co/i.test(url) ? 'huggingface' : 'github'), OS_LIMITS.source),
    custom: custom ? 'Y' : 'N',
    name: osClean_(it.name || it.koTitle, OS_LIMITS.name),
    url: /^https:\/\//i.test(url) ? url : '',
    stars: String(Math.max(0, Math.floor(Number(it.stars) || 0))),
    language: osClean_(it.language || 'Open Source', OS_LIMITS.language),
    topics: osClean_(topics, OS_LIMITS.topics),
    koTitle: osClean_(it.koTitle || it.name, OS_LIMITS.koTitle),
    category: osClean_(it.category || '오픈소스', OS_LIMITS.category),
    highlight: osClean_(it.highlight, OS_LIMITS.highlight),
    summary: osClean_(it.summary, OS_LIMITS.summary),
    features: osClean_(features, OS_LIMITS.features),
    howToUse: osClean_(it.howToUse, OS_LIMITS.howToUse),
    difficulty: osClean_(it.difficulty || '보통', OS_LIMITS.difficulty),
    addedAt: new Date().toISOString(),
    addedBy: osClean_(addedBy, OS_LIMITS.addedBy),
    deleted: '',
    deletedAt: ''
  };
  return OS_COLUMNS.map(c => o[c]);
}

function osAppendRows_(sh, rows) {
  if (!rows.length) return;
  const start = sh.getLastRow() + 1;
  sh.getRange(start, 1, rows.length, OS_COLUMNS.length).setNumberFormat('@').setValues(rows);
}

function osNormUrl_(u) {
  return String(u || '').trim().toLowerCase().replace(/\.git$/, '').replace(/\/+$/, '');
}

function osToday_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
}

function osWithLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('BUSY');
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ---------- 동작 ---------- */
function osList_() {
  const props = PropertiesService.getScriptProperties();
  const lastImport = Number(props.getProperty('OS_LAST_IMPORT_MS') || 0);
  if (Date.now() - lastImport > OS_IMPORT_EVERY_MS) {
    try { importDailyOpenSource(); } catch (err) { /* 가져오기 실패해도 목록은 보여줌 */ }
  }
  const items = osReadRows_(osSheet_()).filter(r => r.deleted !== 'Y').map(osRowToItem_);
  return {
    ok: true,
    items: items,
    count: items.length,
    updatedAt: props.getProperty('OS_DAILY_UPDATED_AT') || '',
    lastImportAt: props.getProperty('OS_LAST_IMPORT_AT') || ''
  };
}

/**
 * 항목 추가 (직접 등록 · AI 수집함에서 옮기기 · 브라우저에 있던 항목 옮기기).
 * 같은 id(삭제한 것 포함)나 같은 링크가 이미 있으면 건너뜁니다.
 */
function osAdd_(items, addedBy) {
  if (!Array.isArray(items) || !items.length) return { ok: false, error: 'NO_ITEMS' };
  if (items.length > OS_MAX_ADD) return { ok: false, error: 'TOO_MANY' };
  const label = osClean_(addedBy || '직접 등록', OS_LIMITS.addedBy);
  return osWithLock_(() => {
    const sh = osSheet_();
    const existing = osReadRows_(sh);
    const ids = new Set(existing.map(r => r.id));
    const urls = new Set(existing.filter(r => r.deleted !== 'Y' && r.url).map(r => osNormUrl_(r.url)));
    const rows = [];
    const added = [];
    const skipped = [];
    items.forEach((raw, i) => {
      const it = raw && typeof raw === 'object' ? raw : {};
      const name = osClean_(it.name || it.koTitle, OS_LIMITS.name);
      if (!name) { skipped.push({ id: '', name: '', reason: 'NO_NAME' }); return; }
      let id = osClean_(it.id, OS_LIMITS.id);
      if (!/^[A-Za-z0-9_.:-]{1,120}$/.test(id)) {
        const d = /^\d{4}-\d{2}-\d{2}$/.test(String(it.date || '')) ? it.date : osToday_();
        id = d + '_custom_' + Date.now() + '_' + (i + 1);
      }
      if (ids.has(id)) { skipped.push({ id: id, name: name, reason: 'DUPLICATE_ID' }); return; }
      const nu = osNormUrl_(it.url);
      if (nu && urls.has(nu)) { skipped.push({ id: id, name: name, reason: 'DUPLICATE_URL' }); return; }
      const row = osItemToRow_(Object.assign({}, it, { id: id }), true, label);
      rows.push(row);
      ids.add(id);
      if (nu) urls.add(nu);
      const obj = {};
      OS_COLUMNS.forEach((c, j) => { obj[c] = row[j]; });
      added.push(osRowToItem_(obj));
    });
    osAppendRows_(sh, rows);
    return { ok: true, added: added, skipped: skipped };
  });
}

/** 직접 등록한 항목만 삭제 표시 (줄은 남겨 둠, deleted 칸을 비우면 복구) */
function osRemove_(id) {
  const target = osClean_(id, OS_LIMITS.id);
  if (!target) return { ok: false, error: 'NO_ID' };
  return osWithLock_(() => {
    const sh = osSheet_();
    const row = osReadRows_(sh).find(r => r.id === target);
    if (!row) return { ok: false, error: 'NOT_FOUND' };
    if (row.custom !== 'Y') return { ok: false, error: 'NOT_CUSTOM' };
    const col = OS_COLUMNS.indexOf('deleted') + 1;
    sh.getRange(row._row, col, 1, 2).setNumberFormat('@').setValues([['Y', new Date().toISOString()]]);
    return { ok: true, id: target };
  });
}

/** 매일 자동 수집 결과(GitHub 파일)에서 시트에 없는 항목만 추가 */
function importDailyOpenSource() {
  const res = UrlFetchApp.fetch(OS_DAILY_JSON_URL + '?t=' + Date.now(), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return { ok: false, error: 'FETCH_' + res.getResponseCode() };
  const db = JSON.parse(res.getContentText() || '{}');
  const days = Array.isArray(db.days) ? db.days : [];
  return osWithLock_(() => {
    const sh = osSheet_();
    const byId = new Map(osReadRows_(sh).map(r => [r.id, r]));
    const rows = [];
    let replaced = 0;
    days.slice().reverse().forEach(day => {
      (day.items || []).forEach(it => {
        if (!it || !it.id) return;
        const id = String(it.id);
        const item = Object.assign({}, it, { date: it.date || day.date });
        const old = byId.get(id);
        if (old) {
          // 같은 날 자동 수집을 다시 돌려 같은 번호에 다른 항목이 들어온 경우만 덮어씀
          if (old.custom !== 'Y' && old.deleted !== 'Y' && osNormUrl_(old.url) !== osNormUrl_(item.url)) {
            const row = osItemToRow_(item, false, '매일 자동 수집(다시 수집)');
            sh.getRange(old._row, 1, 1, OS_COLUMNS.length).setNumberFormat('@').setValues([row]);
            replaced++;
          }
          return;
        }
        byId.set(id, { id: id });
        rows.push(osItemToRow_(item, false, '매일 자동 수집'));
      });
    });
    osAppendRows_(sh, rows);
    const props = PropertiesService.getScriptProperties();
    props.setProperty('OS_LAST_IMPORT_MS', String(Date.now()));
    props.setProperty('OS_LAST_IMPORT_AT', new Date().toISOString());
    if (db.updatedAt) props.setProperty('OS_DAILY_UPDATED_AT', String(db.updatedAt));
    return { ok: true, added: rows.length, replaced: replaced };
  });
}

function osJson_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
