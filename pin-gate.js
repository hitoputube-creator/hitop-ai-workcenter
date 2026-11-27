// ===== 6자리 간편로그인 잠금 확인 =====
// 간편비밀번호를 등록한 기기는 6자리를 한 번 입력하면 같은 브라우저의 모든 탭·하이탑 프로그램에서
// 다시 묻지 않는다. 브라우저를 닫았거나 12시간이 지나면 다시 입력한다.
// 보호 페이지의 <head>에서 동기로 로드한다.
(function () {
  var DEVICE_KEY = "hitopPinDevice";
  var UNLOCK_KEY = "hitopPinUnlocked";
  var MAX_AGE_MS = 12 * 60 * 60 * 1000;
  // 만료일 없는(세션) 쿠키: 탭끼리 공유되고 브라우저를 닫으면 사라진다.
  function writeCookie(value, extra) {
    document.cookie = UNLOCK_KEY + "=" + value + "; path=/; SameSite=Lax" +
      (location.protocol === "https:" ? "; Secure" : "") + (extra || "");
  }
  function unlocked() {
    var m = document.cookie.match(new RegExp("(?:^|; )" + UNLOCK_KEY + "=(\\d+)"));
    var age = m ? Date.now() - Number(m[1]) : -1;
    return age >= 0 && age < MAX_AGE_MS;
  }
  function needsPin() {
    try {
      return !!localStorage.getItem(DEVICE_KEY) && !unlocked();
    } catch (e) { return false; }
  }
  window.hitopPinGate = {
    DEVICE_KEY: DEVICE_KEY,
    needsPin: needsPin,
    unlock: function () { writeCookie(Date.now()); },
    lock: function () { writeCookie("", "; Max-Age=0"); }
  };
  var script = document.currentScript;
  var loginUrl = script && script.getAttribute("data-login");
  if (loginUrl && needsPin() && location.protocol !== "file:") {
    var next = (script.getAttribute("data-next") || "index.html") + location.search;
    location.replace(loginUrl + "?redirect=" + encodeURIComponent(next));
  }
})();
