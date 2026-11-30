/* 사무실 프로필 — 하이탑·케이탑 공통 정보 한 곳
 * 콘텐츠 스튜디오(AI 글쓰기)와 쇼츠 스튜디오가 함께 씀.
 * 공인중개사법 제18조의2 / 시행령 제17조의2 ①: 중개대상물 표시·광고에는
 *   중개사무소 명칭·소재지·연락처·등록번호, 개업공인중개사 성명을 밝혀야 함.
 * 값이 바뀌면 이 파일만 고치면 됨 (컨텐츠 제작실 index.html 의 OFFICES 와 같은 값).
 */
(function () {
  var OFFICES = {
    hitop: {
      key: "hitop",
      name: "하이탑부동산공인중개사사무소",
      short: "하이탑부동산",
      phone: "031-949-8969",
      rep: "주현희",
      addr: "경기도 파주시 책향기로 830, 1층",
      reg: "41480-2016-00026",
    },
    ktop: {
      key: "ktop",
      name: "케이탑부동산",
      short: "케이탑부동산",
      phone: "031-943-8000",
      rep: "주세진",
      addr: "경기 파주시 양지로 112 단지내상가 108",
      reg: "41480-2024-00005",
    },
  };

  function currentKey() {
    var q = null;
    try { q = new URLSearchParams(location.search).get("office"); } catch (e) {}
    return OFFICES[q] ? q : "hitop";
  }

  // 표시·광고 필수 명시사항 (매물 광고용) — 여러 줄
  function adBlock(o) {
    return [
      o.name,
      "소재지: " + o.addr,
      "대표 공인중개사: " + o.rep,
      "중개사무소 등록번호: " + o.reg,
      "전화: " + o.phone,
    ].join("\n");
  }

  // 한 줄짜리 (영상 끝 화면·짧은 글용)
  function adLine(o) {
    return o.short + " | " + o.addr + " | 대표 " + o.rep + " | 등록번호 " + o.reg + " | " + o.phone;
  }

  var key = currentKey();
  window.HITOP_OFFICE = {
    all: OFFICES,
    key: key,
    current: OFFICES[key],
    adBlock: function (o) { return adBlock(o || OFFICES[key]); },
    adLine: function (o) { return adLine(o || OFFICES[key]); },
  };
})();
