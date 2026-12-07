/* HiTop Action Hub: persistent credential sync (localStorage + IndexedDB + Supabase account + #setup link) */
(() => {
  'use strict';

  const SUPABASE_URL = 'https://xaxbkdnrzsghsabkdvzj.supabase.co';
  const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhheGJrZG5yenNnaHNhYmtkdnpqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQwNjc5NTIsImV4cCI6MjA4OTY0Mzk1Mn0.l27ZYQHLt48p7EQrZ8gbAOmJHvCfIur84CtgoWlA8Wg';

  const KEY_GAS_URL = 'hitop_gas_url';
  const KEY_SYNC_TOKEN = 'hitop_action_sync_token_v1';
  const KEY_GEMINI = 'hitop_gemini_key';

  const IDB_NAME = 'hitop_action_hub_vault';
  const IDB_STORE = 'kv';
  const IDB_KEY = 'creds_v1';

  let sbClient = null;

  function getSupabaseClient() {
    if (sbClient) return sbClient;
    try {
      if (window.supabase && typeof window.supabase.createClient === 'function') {
        sbClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
      }
    } catch {}
    return sbClient;
  }

  function isValidGasUrl(url) {
    if (typeof url !== 'string') return false;
    const trimmed = url.trim();
    return /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(trimmed);
  }

  function normalizeCreds(raw, defaultGasUrl) {
    const obj = raw && typeof raw === 'object' ? raw : {};
    const gas = typeof obj.gasUrl === 'string' && obj.gasUrl.trim()
      ? obj.gasUrl.trim()
      : (defaultGasUrl || '');
    const token = typeof obj.syncToken === 'string' ? obj.syncToken.trim() : '';
    const gemini = typeof obj.geminiKey === 'string' ? obj.geminiKey.trim() : '';
    return { gasUrl: gas, syncToken: token, geminiKey: gemini };
  }

  function readLocal(defaultGasUrl) {
    try {
      return normalizeCreds({
        gasUrl: localStorage.getItem(KEY_GAS_URL) || defaultGasUrl || '',
        syncToken: localStorage.getItem(KEY_SYNC_TOKEN) || '',
        geminiKey: localStorage.getItem(KEY_GEMINI) || ''
      }, defaultGasUrl);
    } catch {
      return normalizeCreds({}, defaultGasUrl);
    }
  }

  function writeLocalOnly(creds, options = {}) {
    const allowClear = Boolean(options.allowClear);
    try {
      if (creds.gasUrl) localStorage.setItem(KEY_GAS_URL, creds.gasUrl);
      if (typeof creds.syncToken === 'string' && (creds.syncToken || allowClear)) {
        localStorage.setItem(KEY_SYNC_TOKEN, creds.syncToken);
      }
      if (typeof creds.geminiKey === 'string' && (creds.geminiKey || allowClear)) {
        localStorage.setItem(KEY_GEMINI, creds.geminiKey);
      }
    } catch {}
  }

  function openVaultDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('no_idb'));
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; reject(new Error('idb_timeout')); }
      }, 2000);
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = () => {
          if (settled) { try { req.result.close(); } catch {} return; }
          settled = true;
          clearTimeout(timer);
          resolve(req.result);
        };
        req.onerror = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(req.error || new Error('idb_error'));
        };
      } catch (err) {
        if (!settled) { settled = true; clearTimeout(timer); reject(err); }
      }
    });
  }

  async function readIdb(defaultGasUrl) {
    let db;
    try {
      db = await openVaultDb();
      return await new Promise(resolve => {
        try {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
          req.onsuccess = () => resolve(req.result ? normalizeCreds(req.result, defaultGasUrl) : null);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    } catch {
      return null;
    } finally {
      if (db) { try { db.close(); } catch {} }
    }
  }

  async function writeIdb(creds) {
    let db;
    try {
      db = await openVaultDb();
      await new Promise(resolve => {
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put({
            gasUrl: creds.gasUrl || '',
            syncToken: creds.syncToken || '',
            geminiKey: creds.geminiKey || '',
            updatedAt: Date.now()
          }, IDB_KEY);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch {
          resolve(false);
        }
      });
    } catch {
      return false;
    } finally {
      if (db) { try { db.close(); } catch {} }
    }
  }

  function base64UrlEncode(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function base64UrlDecode(token) {
    let b64 = String(token || '').replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const binary = atob(b64);
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }

  function consumeSetupHash(defaultGasUrl) {
    const rawHash = location.hash || '';
    if (!rawHash || !rawHash.includes('setup=')) return { applied: false };
    try {
      const hashBody = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
      const params = new URLSearchParams(hashBody);
      const encoded = params.get('setup');
      if (!encoded) return { applied: false };

      const parsed = JSON.parse(base64UrlDecode(encoded));
      if (!parsed || typeof parsed !== 'object') return { applied: false };

      const current = readLocal(defaultGasUrl);
      const nextGas = isValidGasUrl(parsed.u) ? parsed.u.trim() : current.gasUrl;
      const nextToken = typeof parsed.t === 'string' && parsed.t.trim() ? parsed.t.trim() : current.syncToken;
      const nextGemini = typeof parsed.g === 'string' && parsed.g.trim() ? parsed.g.trim() : current.geminiKey;

      const creds = normalizeCreds({ gasUrl: nextGas, syncToken: nextToken, geminiKey: nextGemini }, defaultGasUrl);
      writeLocalOnly(creds);
      writeIdb(creds).catch(() => {});

      params.delete('setup');
      const restHash = params.toString();
      history.replaceState(history.state, '', location.pathname + location.search + (restHash ? '#' + restHash : ''));
      return { applied: true, ...creds };
    } catch {
      return { applied: false };
    }
  }

  function buildSetupLink(creds, targetFile) {
    const payload = {};
    if (creds.gasUrl && isValidGasUrl(creds.gasUrl)) payload.u = creds.gasUrl.trim();
    if (creds.syncToken && creds.syncToken.trim()) payload.t = creds.syncToken.trim();
    if (creds.geminiKey && creds.geminiKey.trim()) payload.g = creds.geminiKey.trim();
    const encoded = base64UrlEncode(JSON.stringify(payload));
    const basePath = location.pathname.replace(/[^/]*$/, '');
    const file = targetFile || 'action-hub.html';
    return `${location.origin}${basePath}${file}#setup=${encoded}`;
  }

  async function getCloudState(defaultGasUrl) {
    const client = getSupabaseClient();
    if (!client) return { signedIn: false, email: '', creds: null };
    try {
      const { data: sessData } = await client.auth.getSession();
      if (!sessData || !sessData.session) return { signedIn: false, email: '', creds: null };
      const { data: userData, error } = await client.auth.getUser();
      const user = (!error && userData && userData.user) ? userData.user : sessData.session.user;
      if (!user) return { signedIn: false, email: '', creds: null };
      const meta = user.user_metadata && typeof user.user_metadata.action_hub === 'object'
        ? user.user_metadata.action_hub
        : null;
      return {
        signedIn: true,
        email: user.email || '',
        creds: meta ? normalizeCreds(meta, defaultGasUrl) : null
      };
    } catch {
      return { signedIn: false, email: '', creds: null };
    }
  }

  async function pushToCloud(creds, defaultGasUrl, options = {}) {
    const client = getSupabaseClient();
    if (!client) return false;
    try {
      const state = await getCloudState(defaultGasUrl);
      if (!state.signedIn) return false;
      const existing = state.creds || normalizeCreds({}, defaultGasUrl);
      const allowClear = Boolean(options.allowClear);
      const nextToken = (creds.syncToken || '').trim();
      const nextGemini = (creds.geminiKey || '').trim();

      const next = {
        gasUrl: (creds.gasUrl && isValidGasUrl(creds.gasUrl)) ? creds.gasUrl.trim() : existing.gasUrl,
        syncToken: nextToken || (allowClear ? '' : existing.syncToken),
        geminiKey: nextGemini || (allowClear ? '' : existing.geminiKey),
        updatedAt: Date.now()
      };

      const unchanged =
        existing.gasUrl === next.gasUrl &&
        existing.syncToken === next.syncToken &&
        existing.geminiKey === next.geminiKey;
      if (unchanged) return true;

      const { error } = await client.auth.updateUser({
        data: { action_hub: next }
      });
      return !error;
    } catch {
      return false;
    }
  }

  async function persistAll(creds, defaultGasUrl, options = {}) {
    const normalized = normalizeCreds(creds, defaultGasUrl);
    writeLocalOnly(normalized);
    await writeIdb(normalized);
    const cloudSaved = await pushToCloud(normalized, defaultGasUrl, options);
    return { ...normalized, cloudSaved };
  }

  async function bootstrap(defaultGasUrl) {
    const hashResult = consumeSetupHash(defaultGasUrl);
    let current = readLocal(defaultGasUrl);
    let fromIdb = false;
    let fromCloud = false;

    if (!current.syncToken || !current.geminiKey) {
      const idbCreds = await readIdb(defaultGasUrl);
      if (idbCreds) {
        let changed = false;
        if (!current.syncToken && idbCreds.syncToken) { current.syncToken = idbCreds.syncToken; changed = true; }
        if (!current.geminiKey && idbCreds.geminiKey) { current.geminiKey = idbCreds.geminiKey; changed = true; }
        if ((!current.gasUrl || current.gasUrl === defaultGasUrl) && isValidGasUrl(idbCreds.gasUrl)) {
          current.gasUrl = idbCreds.gasUrl;
          changed = true;
        }
        if (changed) {
          fromIdb = true;
          writeLocalOnly(current);
        }
      }
    }

    const cloud = await getCloudState(defaultGasUrl);
    let cloudHasToken = Boolean(cloud.creds && cloud.creds.syncToken);
    let cloudHasGemini = Boolean(cloud.creds && cloud.creds.geminiKey);
    if (cloud.signedIn) {
      if (cloud.creds) {
        let changed = false;
        if (!current.syncToken && cloud.creds.syncToken) { current.syncToken = cloud.creds.syncToken; changed = true; }
        if (!current.geminiKey && cloud.creds.geminiKey) { current.geminiKey = cloud.creds.geminiKey; changed = true; }
        if ((!current.gasUrl || current.gasUrl === defaultGasUrl) && isValidGasUrl(cloud.creds.gasUrl)) {
          current.gasUrl = cloud.creds.gasUrl;
          changed = true;
        }
        if (changed) {
          fromCloud = true;
          writeLocalOnly(current);
          writeIdb(current).catch(() => {});
        }
      }

      const needsCloudBackfill =
        (current.syncToken && !cloudHasToken) ||
        (current.geminiKey && !cloudHasGemini) ||
        hashResult.applied;

      if (needsCloudBackfill) {
        const pushed = await pushToCloud(current, defaultGasUrl).catch(() => false);
        if (pushed) {
          if (current.syncToken) cloudHasToken = true;
          if (current.geminiKey) cloudHasGemini = true;
        }
      }
    } else if (current.syncToken || current.geminiKey) {
      writeIdb(current).catch(() => {});
    }

    return {
      ...current,
      signedIn: cloud.signedIn,
      email: cloud.email,
      cloudHasToken,
      cloudHasGemini,
      fromHash: hashResult.applied,
      fromIdb,
      fromCloud
    };
  }

  function loginUrlForCurrentPage() {
    const file = location.pathname.split('/').pop() || 'action-hub.html';
    const next = encodeURIComponent(file + location.search);
    return './login.html?redirect=' + next;
  }

  window.HitopHubSync = {
    bootstrap,
    persistAll,
    pushToCloud,
    getCloudState,
    readLocal,
    writeIdb,
    buildSetupLink,
    consumeSetupHash,
    loginUrlForCurrentPage
  };
})();
