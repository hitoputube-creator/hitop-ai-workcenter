/* AI reports: private Drive storage. Never publish the bridge token. */
function setupReports() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('ROOT_FOLDER_ID')) {
    var parent = DriveApp.getFolderById('10BrzqM2FNIpk_M_XW3DVPjt-7V0k1Img');
    var folders = parent.getFoldersByName('AI 자료보고');
    var root = folders.hasNext() ? folders.next() : parent.createFolder('AI 자료보고');
    props.setProperty('ROOT_FOLDER_ID', root.getId());
  }
  if (!props.getProperty('REPORTS_BRIDGE_TOKEN')) {
    props.setProperty('REPORTS_BRIDGE_TOKEN', Utilities.getUuid() + Utilities.getUuid());
  }
  // Read the secret only in Project Settings > Script Properties, never in logs.
}

function doGet() {
  return reportsJson_({ok: false, error: 'POST required'});
}

function doPost(e) {
  try {
    if (!e || !e.postData || e.postData.contents.length > 150000) throw new Error('INVALID_REQUEST');
    var data = JSON.parse(e.postData.contents);
    var props = PropertiesService.getScriptProperties();
    var secret = props.getProperty('REPORTS_BRIDGE_TOKEN');
    if (!secret || !reportsEqual_(data.token, secret)) throw new Error('UNAUTHORIZED');
    if (!reportsDate_(data.date)) throw new Error('INVALID_DATE');
    var rootId = props.getProperty('ROOT_FOLDER_ID');
    if (!rootId) throw new Error('NOT_CONFIGURED');
    var root = DriveApp.getFolderById(rootId);
    if (data.action === 'list') return reportsJson_(reportsList_(root, data.date));
    if (data.action !== 'create') throw new Error('INVALID_ACTION');
    var report = reportsValidate_(data);
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) throw new Error('BUSY');
    try {
      var folders = root.getFoldersByName(report.date);
      var folder = folders.hasNext() ? folders.next() : root.createFolder(report.date);
      var filename = report.requestId + '.json';
      var existing = folder.getFilesByName(filename);
      if (existing.hasNext()) {
        var previous = existing.next();
        var saved = JSON.parse(previous.getBlob().getDataAsString('UTF-8'));
        if (saved.agent !== report.agent || saved.title !== report.title || saved.content !== report.content || saved.summary !== report.summary || saved.category !== report.category || JSON.stringify(saved.sourceUrls) !== JSON.stringify(report.sourceUrls)) throw new Error('REQUEST_ID_CONFLICT');
        saved.driveUrl = previous.getUrl();
        return reportsJson_({ok: true, report: saved, duplicate: true});
      }
      report.id = Utilities.getUuid();
      report.createdAt = new Date().toISOString();
      var file = folder.createFile(filename, JSON.stringify(report), MimeType.PLAIN_TEXT);
      report.driveUrl = file.getUrl();
      return reportsJson_({ok: true, report: report, duplicate: false});
    } finally { lock.releaseLock(); }
  } catch (err) {
    var allowed = ['INVALID_REQUEST','UNAUTHORIZED','INVALID_DATE','NOT_CONFIGURED','INVALID_ACTION','INVALID_REPORT','BUSY','REQUEST_ID_CONFLICT'];
    return reportsJson_({ok: false, error: allowed.indexOf(err.message) >= 0 ? err.message : 'STORAGE_ERROR'});
  }
}

function reportsList_(root, date) {
  var folders = root.getFoldersByName(date);
  if (!folders.hasNext()) return {ok: true, reports: [], truncated: false};
  var folder = folders.next();
  var files = folder.getFiles();
  var reports = [], scanned = 0;
  while (files.hasNext() && scanned < 200) {
    var file = files.next();
    scanned++;
    if (!/^[a-zA-Z0-9_-]{16,80}\.json$/.test(file.getName()) || file.getSize() > 150000) continue;
    try {
      var report = JSON.parse(file.getBlob().getDataAsString('UTF-8'));
      if (report.date !== date) continue;
      reportsValidate_(report);
      report.driveUrl = file.getUrl();
      reports.push(report);
    } catch (_) { /* Skip unrelated or corrupted files without leaking contents. */ }
  }
  reports.sort(function(a,b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  return {ok: true, reports: reports, truncated: files.hasNext(), folderUrl: folder.getUrl()};
}

function reportsValidate_(data) {
  function field(name, max, optional) {
    var value = data[name];
    if (optional && (value === undefined || value === null)) return '';
    if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) throw new Error('INVALID_REPORT');
    return value.trim();
  }
  var report = {
    requestId: field('requestId',80), date: data.date,
    title: field('title',200), agent: field('agent',80),
    category: field('category',60,true), summary: field('summary',1000,true),
    content: field('content',50000), sourceUrls: data.sourceUrls === undefined ? [] : data.sourceUrls
  };
  if (!reportsDate_(report.date) || !/^[a-zA-Z0-9_-]{16,80}$/.test(report.requestId) || !Array.isArray(report.sourceUrls) || report.sourceUrls.length > 20) throw new Error('INVALID_REPORT');
  report.sourceUrls.forEach(function(url) {
    if (typeof url !== 'string' || url.length > 2048 || !/^https:\/\/[^\s\/]+(?:\/[^\s]*)?$/i.test(url) || /[\u0000-\u001f\u007f]/.test(url)) throw new Error('INVALID_REPORT');
  });
  return report;
}

function reportsDate_(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  var d = new Date(value + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0,10) === value;
}

function reportsEqual_(a,b) {
  if (typeof a !== 'string' || a.length !== b.length) return false;
  var diff = 0;
  for (var i=0;i<b.length;i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function reportsJson_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
