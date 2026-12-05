/* HiTop Action Hub: install and text/link share receiver, 2026-12-05. */
(() => {
  'use strict';
  let installPrompt = null;
  const draftKey = 'hitop_action_shared_draft_v1';
  const maxLength = 50000;
  const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const status = message => { const el = document.getElementById('pwaInstallStatus'); if (el) el.textContent = message; };
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault(); installPrompt = event;
    status('앱 설치가 준비되었습니다. 상단의 앱 설치 버튼을 눌러 주세요.');
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    status('앱이 설치되었습니다. 안드로이드에서는 스레드 공유 → 더보기에서 하이탑자료실을 찾아 주세요.');
  });
  function saveDraft(value) {
    try { value ? sessionStorage.setItem(draftKey, value) : sessionStorage.removeItem(draftKey); } catch (_) {}
  }
  function receiveShare() {
    const input = document.getElementById('smartInput');
    const notice = document.getElementById('sharedInputNotice');
    if (!input || !notice) return;
    const params = new URLSearchParams(location.search);
    let incoming = '';
    if (params.get('share') === '1') {
      const text = (params.get('text') || '').trim();
      const title = (params.get('title') || '').trim();
      const url = (params.get('url') || '').trim();
      const parts = [];
      if (title && !text.includes(title)) parts.push(title);
      if (text) parts.push(text);
      if (url && !text.includes(url) && !parts.includes(url)) parts.push(url);
      incoming = parts.join('\n\n').slice(0, maxLength);
      for (const key of ['share', 'title', 'text', 'url']) params.delete(key);
      const query = params.toString();
      history.replaceState(history.state, '', location.pathname + (query ? '?' + query : '') + location.hash);
    }
    if (!incoming) { try { incoming = sessionStorage.getItem(draftKey) || ''; } catch (_) {} }
    if (!incoming) return;
    input.value = input.value ? (input.value + '\n\n' + incoming).slice(0, maxLength) : incoming;
    saveDraft(input.value);
    notice.hidden = false;
    notice.textContent = '공유받은 링크·텍스트를 입력했습니다. 내용을 확인한 뒤 보내기를 누르세요. 링크의 본문은 자동 수집하지 않습니다.';
    input.addEventListener('input', () => { saveDraft(input.value); if (!input.value) notice.hidden = true; });
    document.getElementById('sendQueueBtn')?.addEventListener('click', () => {
      if (!input.value.trim()) { saveDraft(''); notice.hidden = true; }
    });
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        setTimeout(() => { if (!input.value.trim()) { saveDraft(''); notice.hidden = true; } }, 0);
      }
    });
  }
  function init() {
    const help = document.getElementById('pwaInstallHelp');
    document.getElementById('installActionHubBtn')?.addEventListener('click', async () => {
      if (installPrompt) {
        const prompt = installPrompt; installPrompt = null;
        try {
          await prompt.prompt();
          const choice = await prompt.userChoice;
          status(choice.outcome === 'accepted' ? '설치 처리 중입니다. 완료 후 스레드의 공유 메뉴를 다시 열어 주세요.' : '설치를 취소했습니다. 브라우저 메뉴에서도 앱을 설치할 수 있습니다.');
        } catch (_) { status('브라우저 메뉴의 앱 설치를 이용해 주세요.'); }
      }
      if (help) { help.open = true; help.scrollIntoView({ block: 'nearest' }); }
    });
    if (isStandalone()) status('설치된 앱으로 실행 중입니다. 공유 메뉴 노출 여부는 휴대폰 운영체제에 따라 다릅니다.');
    else if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
      status('아이폰은 웹앱 공유 수신을 지원하지 않습니다. 아래 단축어 연결 안내를 이용해 주세요.');
    } else status('안드로이드 Chrome에서 이 주소를 열고 앱으로 설치해야 공유 목록에 등록됩니다. 단순 바로가기는 제외됩니다.');
    if (location.protocol === 'https:' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('./action-hub-sw.js', { scope: './', updateViaCache: 'none' })
        .catch(() => status('앱 설치 준비에 실패했습니다. Chrome에서 새로고침해 주세요.'));
    }
    receiveShare();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})();
