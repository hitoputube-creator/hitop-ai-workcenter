// ===== 6자리 간편로그인 잠금 확인 =====
// 간편비밀번호를 등록한 기기는, 업무센터를 새로 열 때마다 6자리를 다시 입력해야 한다.
// (같은 탭에서 화면을 이동할 때는 다시 묻지 않는다.) 보호 페이지의 <head>에서 동기로 로드한다.
(function () {
  var DEVICE_KEY = "hitopPinDevice";
  var UNLOCK_KEY = "hitopPinUnlocked";
  function needsPin() {
    try {
      return !!localStorage.getItem(DEVICE_KEY) && sessionStorage.getItem(UNLOCK_KEY) !== "1";
    } catch (e) { return false; }
  }
  window.hitopPinGate = {
    DEVICE_KEY: DEVICE_KEY,
    needsPin: needsPin,
    unlock: function () { try { sessionStorage.setItem(UNLOCK_KEY, "1"); } catch (e) {} },
    lock: function () { try { sessionStorage.removeItem(UNLOCK_KEY); } catch (e) {} }
  };
  var script = document.currentScript;
  var loginUrl = script && script.getAttribute("data-login");
  if (loginUrl && needsPin() && location.protocol !== "file:") {
    var next = (script.getAttribute("data-next") || "index.html") + location.search;
    location.replace(loginUrl + "?redirect=" + encodeURIComponent(next));
  }
})();
