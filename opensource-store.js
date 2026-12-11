/* 하이탑 오픈소스 게시판 저장소 연결 (구글 시트 '하이탑_오픈소스_DB' + Apps Script 웹앱)
 *
 * 연결키를 브라우저에 두지 않습니다. 업무센터 관리자 로그인(auth.js) 세션으로만 읽고 씁니다.
 * 다른 화면(예: AI 수집함)에서 쓰는 법:
 *   <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js"></script>
 *   <script src="auth.js"></script>
 *   <script src="opensource-store.js"></script>
 *   const r = await HitopOpenSourceStore.addItems([{ name, url, koTitle, category, highlight,
 *     summary, features: ['...'], howToUse, difficulty, date: 'YYYY-MM-DD', stars }], 'AI 수집함');
 *   // r.added = 새로 들어간 항목, r.skipped = 이미 있던 항목(같은 링크·같은 id)
 */
(function () {
  'use strict';

  // 소장님이 Apps Script 웹앱을 배포한 뒤 받은 /exec 주소
  const GAS_URL = 'https://script.google.com/macros/s/AKfycbxdZGI3cy-x8k-yM65nFJj6J_UKUsAGvsmrbT4OlALeJkp1zHdx33OTRANtNMnJw3oZ-A/exec';

  const URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;

  function isConfigured() {
    return URL_RE.test(GAS_URL);
  }

  async function accessToken() {
    if (typeof hitopWcAuthClient === 'undefined' || !hitopWcAuthClient || !hitopWcAuthClient.auth) {
      throw new Error('LOGIN_REQUIRED');
    }
    const { data } = await hitopWcAuthClient.auth.getSession();
    const token = data && data.session && data.session.access_token;
    if (!token) throw new Error('LOGIN_REQUIRED');
    return token;
  }

  async function call(action, payload, timeoutMs) {
    if (!isConfigured()) throw new Error('NOT_CONFIGURED');
    const token = await accessToken();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs || 35000) : null;
    try {
      const res = await fetch(GAS_URL, {
        method: 'POST',
        // text/plain 이라 브라우저 사전 확인(CORS preflight) 없이 Apps Script로 바로 감
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ action: action, accessToken: token }, payload || {})),
        signal: ctrl ? ctrl.signal : undefined,
        cache: 'no-store'
      });
      if (!res.ok) throw new Error('HTTP_' + res.status);
      const data = await res.json();
      if (!data || data.ok !== true) throw new Error((data && data.error) || 'FAILED');
      return data;
    } catch (err) {
      if (err && err.name === 'AbortError') throw new Error('TIMEOUT');
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  window.HitopOpenSourceStore = {
    get url() { return GAS_URL; },
    isConfigured: isConfigured,
    /** 전체 목록 { items, count, updatedAt, lastImportAt } */
    list: () => call('list', {}),
    /** 항목 추가 (최대 50개). addedBy: '직접 등록' · 'AI 수집함' 등 */
    addItems: (items, addedBy) => call('add', { items: items, addedBy: addedBy || '직접 등록' }),
    /** 직접 등록한 항목 삭제(시트에는 삭제 표시로 남음) */
    remove: (id) => call('remove', { id: id }),
    /** 매일 자동 수집 결과를 지금 바로 시트로 가져오기 */
    importNow: () => call('import', {}, 60000)
  };
})();
