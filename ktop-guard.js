/* 케이탑 업무센터 로그인 확인 (2026-12-24)
 * 케이탑 매물관리와 같은 주소(hitoputube-creator.github.io)라서 그 로그인을 그대로 쓴다.
 * 1) 로그인 기록이 없으면 바로 케이탑 로그인 화면으로 보낸다.
 * 2) 기록이 있으면 서버에서 유효한지, 케이탑 사용자인지 확인한 뒤 화면을 보여준다.
 * 하이탑 관리자는 로그인 화면이 하이탑 로그인을 확인해 자동으로 들여보낸다. */
(function () {
  'use strict';
  var REF = 'enefadyhmhfphtochlku', KEY = 'sb_publishable__8Ru0l0wfQo8e5Ljq1ZQ7Q_LYtCAP-p';
  var LOGIN = 'https://hitoputube-creator.github.io/haitop-realty-system/login.html?office=ktop';
  var STORE = 'sb-' + REF + '-auth-token';
  function toLogin() { location.replace(LOGIN + '&redirect=ktop-workcenter'); }

  var css = document.createElement('style');
  css.textContent = 'body{visibility:hidden}';
  document.head.appendChild(css);
  function show() { css.remove(); }

  var has = false;
  try { has = !!localStorage.getItem(STORE); } catch (e) {}
  if (!has) { toLogin(); return; }

  var client = null;
  var lib = document.createElement('script');
  lib.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js';
  lib.onload = function () { check().catch(show); };
  lib.onerror = show; // 인터넷 문제로 확인을 못 하면 로그인 기록이 있는 사람은 막지 않는다
  document.head.appendChild(lib);

  async function check() {
    client = window.supabase.createClient('https://' + REF + '.supabase.co', KEY);
    var s = await client.auth.getSession();
    if (!s.data.session) { toLogin(); return; }
    var u = await client.auth.getUser();
    if (u.error) {
      if (u.error.status === 401 || u.error.status === 403) { toLogin(); return; }
      show(); return;
    }
    var m = await client.from('office_members').select('email').eq('email', u.data.user.email.toLowerCase());
    if (!m.error && !m.data.length) { toLogin(); return; }
    show();
    client.auth.onAuthStateChange(function (ev) { if (ev === 'SIGNED_OUT') location.replace(LOGIN); });
  }

  document.addEventListener('DOMContentLoaded', function () {
    var b = document.getElementById('logoutBtn');
    if (!b) return;
    b.addEventListener('click', async function () {
      b.disabled = true; b.textContent = '로그아웃 중…';
      try { if (client) await client.auth.signOut(); } catch (e) {}
      try { localStorage.removeItem(STORE); } catch (e) {}
      location.replace(LOGIN); // redirect 표시를 빼서 관리자 자동 로그인이 다시 걸리지 않게 한다
    });
  });
})();
