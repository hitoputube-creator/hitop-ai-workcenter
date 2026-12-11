/* 예전 AI 비서 위젯의 A4 세로 3장 견적서 화면·인쇄 부분 — 참고용 보관본 (페이지에 연결되지 않음) */
/* 원본: hitop-assistant-widget.js @ 3baaffa */

/* CSS lines from 70*/
      ".ha-brief-box,.ha-quote-box{margin-top:10px;border:1.5px solid #C9A84C;background:#FFFDF7;border-radius:12px;padding:11px 12px;display:grid;gap:8px}",
      ".ha-brief-head,.ha-quote-head{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}",
      ".ha-brief-badge,.ha-quote-badge{font-size:11px;font-weight:800;padding:3px 8px;border-radius:999px;background:#0A1F5C;color:#F6E2A6}",
      ".ha-qm-bar{background:#081840;color:#fff;padding:11px 16px;border-bottom:2px solid #C9A84C;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;flex:none}",
      ".ha-qm-bar-left{display:flex;align-items:center;gap:10px;flex-wrap:wrap}",
      ".ha-qm-bar-btns{display:flex;gap:7px;flex-wrap:wrap}",
      ".ha-qm-bar button{border-radius:8px;padding:7px 13px;font:700 12.5px inherit;cursor:pointer;border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.12);color:#fff}",
      ".ha-qm-bar button.primary{background:#C9A84C;color:#081840;border-color:#C9A84C}",
      ".ha-qm-body{flex:1;overflow-y:auto;padding:22px 14px;display:flex;flex-direction:column;align-items:center;gap:20px}",
        '<section class="est-page">',
        '  <div class="est-top">',
        '      <div class="est-kicker">' + esc(s.sheet_title) + '</div>',
        '      <h1 class="est-title">' + esc(p.title || "상업용 매물") + ' 견적서</h1>',
        '      <div class="est-sub">' + esc(subParts.join(" · ")) + '</div>',
        '  <div class="est-line"></div>',
        '  <div class="est-section">',
        '    <table class="est-table"><tbody>',
        '  <div class="est-section">',
        '    <table class="est-table"><tbody>',
        '  <div class="est-section">',
        '    <table class="est-table"><tbody>',
        '    <div class="vat-note">' + esc(vatNote) + '<br>※ 본 견적서는 상담 참고용이며, 최종 거래 조건은 계약서 기준입니다.</div>',
        '  <div class="est-footer">',
        '    <img class="est-logo-img" src="' + HITOP_LOGO_URL + '" alt="하이탑" onerror="this.style.display=\'none\'">',
        '    <div class="est-footer-text"><strong>' + esc(off.name) + '</strong> · ☎ <strong>' + esc(off.phone) + '</strong><br><span>' + esc(off.address) + ' · 대표 공인중개사 ' + esc(off.ceo) + ' · 등록번호 ' + esc(off.reg_no) + '</span></div>',
        '<section class="est-page">',
        '  <div class="est-top">',
        '      <div class="est-kicker">' + esc(cmp.sheet_title) + '</div>',
        '      <h1 class="est-title">' + esc(p.title || "상업용 매물") + ' 원 분양가 vs 할인 분양가 비교표</h1>',
        '      <div class="est-sub">' + esc([p.floor, (p.area_m2 || p.area_py) ? "전용 " + fmtAreaUi(p.area_m2, p.area_py) : "", p.business_type ? "업종: " + p.business_type : "", "작성일: " + (a.generated_date || kstTodayStr())].filter(Boolean).join(" · ")) + '</div>',
        '    <div class="est-disc-badge">총 할인 혜택<br><strong>' + esc(fmtManUi(cmp.discount_amount_man)) + ' (' + esc(Number(cmp.discount_rate_pct).toFixed(1)) + '%↓)</strong></div>',
        '  <div class="est-line"></div>',
        '  <div class="est-kpi-grid">',
        '    <div class="est-kpi"><small>할인 금액 / 할인율</small><strong>' + esc(fmtManUi(cmp.discount_amount_man)) + ' (' + esc(Number(cmp.discount_rate_pct).toFixed(1)) + '%)</strong></div>',
        '    <div class="est-kpi"><small>단순 수익률 상승</small><strong class="accent">' + esc(diffPctStr(cmp.base_yield_diff_pp)) + '</strong></div>',
        '    <div class="est-kpi"><small>실투자금 절감액</small><strong>' + esc(fmtManUi(cmp.cash_saving_man)) + '</strong></div>',
        '    <div class="est-kpi"><small>연 순수익 증가</small><strong class="accent">+' + esc(fmtManExact(cmp.annual_net_gain_man)) + '</strong></div>',
        '  <div class="est-section">',
        '    <table class="est-table cmp"><thead><tr><th>구분</th><th>① 원 분양가</th><th>② 할인 분양가</th><th>차이 / 혜택</th></tr></thead><tbody>',
        '    <div class="vat-note">※ 단순 수익률 = 연 월세 ÷ (분양·매매가 − 보증금) × 100 / 대출 포함 수익률 = (연 월세 − 연 이자) ÷ 실투자금 × 100.<br>※ 취득세·부가세·관리비 및 금융 조건에 따라 실제 수익률은 변동될 수 있습니다.</div>',
        '  <div class="est-footer">',
        '    <img class="est-logo-img" src="' + HITOP_LOGO_URL + '" alt="하이탑" onerror="this.style.display=\'none\'">',
        '    <div class="est-footer-text"><strong>' + esc(off.name) + '</strong> · ☎ <strong>' + esc(off.phone) + '</strong><br><span>' + esc(off.address) + ' · 대표 공인중개사 ' + esc(off.ceo) + ' · 등록번호 ' + esc(off.reg_no) + '</span></div>',
      "@page{size:A4 portrait;margin:12mm}",
      ".est-print-bar{position:sticky;top:0;z-index:10;background:#081840;color:#fff;padding:10px 18px;border-bottom:2px solid #C9A84C;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}",
      ".est-print-bar button{border-radius:8px;padding:7px 14px;font:700 13px inherit;cursor:pointer;border:1px solid rgba(255,255,255,.3);background:rgba(255,255,255,.12);color:#fff}",
      ".est-print-bar button.primary{background:#C9A84C;color:#081840;border-color:#C9A84C}",
      ".est-pages{padding:20px 12px;display:flex;flex-direction:column;align-items:center;gap:18px}",
      ".est-page{width:210mm;min-height:270mm;max-width:100%;background:#fff;padding:16mm 15mm 14mm;box-shadow:0 8px 28px rgba(0,0,0,.18);display:flex;flex-direction:column}",
      ".est-top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}",
      ".est-kicker{display:inline-block;font-size:11px;font-weight:800;color:#081840;background:#F6E2A6;padding:3px 9px;border-radius:999px;margin-bottom:6px}",
      ".est-title{font-size:21px;font-weight:900;letter-spacing:-0.3px;margin:0;color:#081840}",
      ".est-sub{margin-top:6px;font-size:12px;color:#475569;line-height:1.5}",
      ".est-disc-badge,.est-brand-tag{flex:none;text-align:right;background:#081840;color:#F6E2A6;border:1.5px solid #C9A84C;border-radius:10px;padding:8px 12px;font-size:11px;line-height:1.45}",
      ".est-disc-badge strong,.est-brand-tag strong{display:block;font-size:14px;color:#fff;margin-top:2px}",
      ".est-line{height:2px;background:linear-gradient(90deg,#081840,#C9A84C);margin:14px 0 16px}",
      ".est-kpi-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:14px}",
      ".est-kpi{border:1px solid #CBD2E1;background:#F8FAFC;border-radius:8px;padding:9px 10px}",
      ".est-kpi small{display:block;font-size:11px;color:#475569;font-weight:700}",
      ".est-kpi strong{display:block;margin-top:4px;font-size:14px;color:#081840}",
      ".est-kpi strong.accent{color:#B45309}",
      ".est-section{margin-top:14px}",
      ".est-section h3{margin:0 0 8px;font-size:13px;font-weight:900;color:#081840}",
      "table.est-table{width:100%;border-collapse:collapse;border:1px solid #779a94}",
      ".est-table th,.est-table td{font-size:12px;padding:8px 10px;border:1px solid #B7CCC7}",
      ".est-table th{background:#F3F7F6;text-align:left;color:#111;font-weight:800;width:40%}",
      ".est-table td{text-align:right;color:#111}",
      ".est-table.cmp th{width:auto}.est-table.cmp thead th{background:#081840;color:#fff;text-align:center}.est-table.cmp tbody th{width:28%}",
      ".est-table tr.hi td,.est-table tr.hi th{background:#FFFBEB}",
      ".est-table td.pos{color:#047857;font-weight:800}",
      ".vat-note{margin-top:10px;font-size:11px;color:#64748B;line-height:1.55}",
      ".est-footer{margin-top:auto;padding-top:14px;border-top:1.5px solid #081840;display:flex;align-items:center;justify-content:center;gap:10px;text-align:left}",
      ".est-logo-img{width:34px;height:34px;border-radius:8px;object-fit:cover}",
      ".est-footer-text{font-size:11.5px;color:#1E293B;line-height:1.5}.est-footer-text span{font-size:10.5px;color:#475569}",
      "@media print{body{background:#fff}.est-print-bar{display:none!important}.est-pages{padding:0;gap:0}.est-page{width:auto;min-height:265mm;padding:4mm 2mm;box-shadow:none;page-break-after:always;break-after:page}.est-page:last-child{page-break-after:auto;break-after:auto}table,tr,td,th{page-break-inside:avoid}}"
        '<div class="est-print-bar"><div><strong>📄 ' + esc(titleStr) + '</strong> · A4 세로 (' + selectedKeys.length + '장)' +
        '<div class="est-pages">' + pagesHtml + '</div>' +
        '<style>#hitopQuoteModal .est-page{min-height:auto;width:min(794px,100%);padding:34px 36px 26px;border-radius:8px}#hitopQuoteModal ' + scopedCss.replace(/(\.[a-zA-Z0-9_-]+|table\.est-table)/g, "#hitopQuoteModal $1").replace(/#hitopQuoteModal #hitopQuoteModal /g, "#hitopQuoteModal ") + '</style>',
        '<div class="ha-qm-bar">',
        '  <div class="ha-qm-bar-left"><strong>📄 A4 세로 견적서 미리보기</strong>' + checksHtml + '</div>',
        '  <div class="ha-qm-bar-btns">',
        '<div class="ha-qm-body" id="haQmBody"></div>'
        '<div class="ha-quote-head">',
        '  <span class="ha-quote-badge">📄 상업용 견적서 · A4 세로 (' + initSel.length + '장)</span>',

    // ===== 10·11·12단계: 손님용 정리본 · 매물 빠른 액션 · A4 3장 상업용 견적서 =====
    var HITOP_LOGO_URL = "https://hitoputube-creator.github.io/hitop-ai-workcenter/hitop-logo.png?v=20261201";

    function fmtManUi(n) {
      if (n === null || n === undefined || !isFinite(Number(n))) return "-";
      var v = Number(n);
      var sign = v < 0 ? "-" : "";
      var abs = Math.abs(Math.round(v));
      if (abs === 0) return "0원";
      var eok = Math.floor(abs / 10000);
      var rest = abs % 10000;
      if (eok > 0 && rest > 0) return sign + eok + "억 " + rest.toLocaleString("ko-KR") + "만원";
      if (eok > 0) return sign + eok + "억원";
      return sign + abs.toLocaleString("ko-KR") + "만원";
    }
    function fmtManExact(n) {
      if (n === null || n === undefined || !isFinite(Number(n))) return "-";
      var v = Number(n);
      if (Math.abs(v) < 0.005) return "0만원";
      return (v % 1 === 0 ? v.toLocaleString("ko-KR") : v.toLocaleString("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 2 })) + "만원";
    }
    function fmtPctUi(v) {
      if (v === null || v === undefined || !isFinite(Number(v))) return "-";
      return Number(v).toFixed(2) + "%";
    }
    function fmtAreaUi(m2, py) {
      var parts = [];
      if (m2) parts.push(Number(m2).toLocaleString("ko-KR", { maximumFractionDigits: 1 }) + "㎡");
      if (py) parts.push("약 " + Number(py).toLocaleString("ko-KR", { maximumFractionDigits: 1 }) + "평");
      return parts.join(" (") + (parts.length === 2 ? ")" : "") || "-";
    }

    function buildSingleQuoteSheetHtml(bundle, s) {
      var p = bundle.property || {};
      var a = bundle.assumptions || {};
      var off = bundle.office || { name: "하이탑부동산공인중개사사무소", address: "경기도 파주시 책향기로 830, 1층", ceo: "주현희", reg_no: "41480-2016-00026", phone: "031-949-8969" };
      var subParts = [];
      if (p.address) subParts.push(p.address);
      if (p.floor) subParts.push(p.floor);
      if (p.area_m2 || p.area_py) subParts.push("전용 " + fmtAreaUi(p.area_m2, p.area_py));
      if (p.supply_area_m2 || p.supply_area_py) subParts.push("분양 " + fmtAreaUi(p.supply_area_m2, p.supply_area_py));
      if (p.business_type) subParts.push("업종: " + p.business_type);
      subParts.push("작성일: " + (a.generated_date || kstTodayStr()));

      var vatText = s.vat_mode === "별도" ? fmtManExact(s.vat_man) + " (" + s.vat_rate + "%)" : s.vat_mode;
      var vatNote = s.vat_mode === "별도"
        ? "※ 상기 금액은 부가세(" + s.vat_rate + "%) 별도 기준입니다."
        : s.vat_mode === "포함"
          ? "※ 상기 금액은 부가세 포함 금액입니다."
          : "※ 부가세 적용 여부 및 취득세·대출 조건은 계약 조건과 금융기관 심사에 따라 달라질 수 있습니다.";

      return [
        '<section class="est-page">',
        '  <div class="est-top">',
        '    <div>',
        '      <div class="est-kicker">' + esc(s.sheet_title) + '</div>',
        '      <h1 class="est-title">' + esc(p.title || "상업용 매물") + ' 견적서</h1>',
        '      <div class="est-sub">' + esc(subParts.join(" · ")) + '</div>',
        '    </div>',
        s.discount_amount_man
          ? '    <div class="est-disc-badge">원 분양가 대비<br><strong>' + esc(fmtManUi(s.discount_amount_man)) + ' 할인 (' + esc(Number(s.discount_rate_pct || 0).toFixed(1)) + '%)</strong></div>'
          : '    <div class="est-brand-tag">하이탑부동산<br><strong>031-949-8969</strong></div>',
        '  </div>',
        '  <div class="est-line"></div>',
        '  <div class="est-section">',
        '    <h3>1. 가격 및 비용</h3>',
        '    <table class="est-table"><tbody>',
        '      <tr><th>거래유형 / 업종</th><td>' + esc((p.deal_type || "분양/매매") + (p.business_type ? " · " + p.business_type : "")) + '</td></tr>',
        '      <tr><th>' + esc(s.price_label) + '</th><td><strong>' + esc(fmtManUi(s.price_man)) + '</strong> (' + esc(fmtManExact(s.price_man)) + ')</td></tr>',
        '      <tr><th>부가세</th><td>' + esc(vatText) + '</td></tr>',
        '      <tr><th>취득세 (참고 · ' + esc(Number(s.acq_tax_rate).toFixed(1)) + '%)</th><td>' + esc(fmtManExact(s.acq_tax_man)) + '</td></tr>',
        '      <tr><th>임대조건 (보증금 / 월세)</th><td>' + esc(fmtManUi(s.deposit_man)) + ' / <strong>' + esc(fmtManExact(s.monthly_rent_man)) + '</strong></td></tr>',
        '      <tr><th>실투자금 (취득세·부대비용 별도)</th><td><strong>' + esc(fmtManUi(s.cash_required_man)) + '</strong></td></tr>',
        '    </tbody></table>',
        '  </div>',
        '  <div class="est-section">',
        '    <h3>2. 대출 및 이자 조건</h3>',
        '    <table class="est-table"><tbody>',
        '      <tr><th>대출비율 (LTV)</th><td>' + (s.loan_pct > 0 ? esc(s.loan_pct + "%") : "대출 미적용 (0%)") + '</td></tr>',
        '      <tr><th>예상 대출금</th><td>' + (s.loan_pct > 0 ? esc(fmtManUi(s.loan_man)) : "-") + '</td></tr>',
        '      <tr><th>적용 금리 (연)</th><td>' + (s.loan_pct > 0 ? esc(Number(s.loan_rate).toFixed(2) + "%") : "-") + '</td></tr>',
        '      <tr><th>월 예상 이자</th><td>' + (s.loan_pct > 0 ? esc(fmtManExact(s.monthly_interest_man)) : "-") + '</td></tr>',
        '    </tbody></table>',
        '  </div>',
        '  <div class="est-section">',
        '    <h3>3. 수익 분석</h3>',
        '    <table class="est-table"><tbody>',
        '      <tr><th>연 임대수익 (월세 × 12)</th><td>' + esc(fmtManExact(s.annual_rent_man)) + '</td></tr>',
        '      <tr><th>월 순수익 (월세 − 월 이자)</th><td>' + esc(fmtManExact(s.monthly_net_man)) + '</td></tr>',
        '      <tr><th>연 순수익</th><td><strong>' + esc(fmtManExact(s.annual_net_man)) + '</strong></td></tr>',
        '    </tbody></table>',
        '    <div class="yield-box">',
        '      <div class="yield-row"><div class="k">단순 수익률 <small>(연 월세 ÷ (가격 − 보증금))</small></div><div class="v big">' + esc(fmtPctUi(s.base_yield_pct)) + '</div></div>',
        s.loan_pct > 0
          ? '      <div class="yield-row"><div class="k">대출 포함 실투자금 수익률 <small>(대출 ' + esc(s.loan_pct) + '% · 금리 ' + esc(s.loan_rate) + '%)</small></div><div class="v big accent">' + esc(fmtPctUi(s.loan_yield_pct)) + '</div></div>'
          : '',
        '    </div>',
        '    <div class="vat-note">' + esc(vatNote) + '<br>※ 본 견적서는 상담 참고용이며, 최종 거래 조건은 계약서 기준입니다.</div>',
        '  </div>',
        '  <div class="est-footer">',
        '    <img class="est-logo-img" src="' + HITOP_LOGO_URL + '" alt="하이탑" onerror="this.style.display=\'none\'">',
        '    <div class="est-footer-text"><strong>' + esc(off.name) + '</strong> · ☎ <strong>' + esc(off.phone) + '</strong><br><span>' + esc(off.address) + ' · 대표 공인중개사 ' + esc(off.ceo) + ' · 등록번호 ' + esc(off.reg_no) + '</span></div>',
        '  </div>',
        '</section>'
      ].join("");
    }

    function buildCompareSheetHtml(bundle, cmp) {
      var p = bundle.property || {};
      var a = bundle.assumptions || {};
      var off = bundle.office || { name: "하이탑부동산공인중개사사무소", address: "경기도 파주시 책향기로 830, 1층", ceo: "주현희", reg_no: "41480-2016-00026", phone: "031-949-8969" };
      var o = cmp.original;
      var d = cmp.discount;
      function diffPctStr(v) {
        if (v === null || v === undefined) return "-";
        return (v >= 0 ? "+" : "") + Number(v).toFixed(2) + "%p";
      }
      return [
        '<section class="est-page">',
        '  <div class="est-top">',
        '    <div>',
        '      <div class="est-kicker">' + esc(cmp.sheet_title) + '</div>',
        '      <h1 class="est-title">' + esc(p.title || "상업용 매물") + ' 원 분양가 vs 할인 분양가 비교표</h1>',
        '      <div class="est-sub">' + esc([p.floor, (p.area_m2 || p.area_py) ? "전용 " + fmtAreaUi(p.area_m2, p.area_py) : "", p.business_type ? "업종: " + p.business_type : "", "작성일: " + (a.generated_date || kstTodayStr())].filter(Boolean).join(" · ")) + '</div>',
        '    </div>',
        '    <div class="est-disc-badge">총 할인 혜택<br><strong>' + esc(fmtManUi(cmp.discount_amount_man)) + ' (' + esc(Number(cmp.discount_rate_pct).toFixed(1)) + '%↓)</strong></div>',
        '  </div>',
        '  <div class="est-line"></div>',
        '  <div class="est-kpi-grid">',
        '    <div class="est-kpi"><small>할인 금액 / 할인율</small><strong>' + esc(fmtManUi(cmp.discount_amount_man)) + ' (' + esc(Number(cmp.discount_rate_pct).toFixed(1)) + '%)</strong></div>',
        '    <div class="est-kpi"><small>단순 수익률 상승</small><strong class="accent">' + esc(diffPctStr(cmp.base_yield_diff_pp)) + '</strong></div>',
        '    <div class="est-kpi"><small>실투자금 절감액</small><strong>' + esc(fmtManUi(cmp.cash_saving_man)) + '</strong></div>',
        '    <div class="est-kpi"><small>연 순수익 증가</small><strong class="accent">+' + esc(fmtManExact(cmp.annual_net_gain_man)) + '</strong></div>',
        '  </div>',
        '  <div class="est-section">',
        '    <h3>상세 항목별 비교 (대출 ' + esc(o.loan_pct) + '% · 금리 ' + esc(o.loan_rate) + '% 기준)</h3>',
        '    <table class="est-table cmp"><thead><tr><th>구분</th><th>① 원 분양가</th><th>② 할인 분양가</th><th>차이 / 혜택</th></tr></thead><tbody>',
        '      <tr><th>분양/매매가</th><td>' + esc(fmtManUi(o.price_man)) + '</td><td><strong>' + esc(fmtManUi(d.price_man)) + '</strong></td><td class="pos">-' + esc(fmtManUi(cmp.discount_amount_man)) + ' (' + esc(Number(cmp.discount_rate_pct).toFixed(1)) + '% 할인)</td></tr>',
        '      <tr><th>보증금 / 월세</th><td>' + esc(fmtManUi(o.deposit_man)) + ' / ' + esc(fmtManExact(o.monthly_rent_man)) + '</td><td>' + esc(fmtManUi(d.deposit_man)) + ' / ' + esc(fmtManExact(d.monthly_rent_man)) + '</td><td>동일</td></tr>',
        '      <tr><th>취득세 (' + esc(Number(o.acq_tax_rate).toFixed(1)) + '% 참고)</th><td>' + esc(fmtManExact(o.acq_tax_man)) + '</td><td>' + esc(fmtManExact(d.acq_tax_man)) + '</td><td class="pos">-' + esc(fmtManExact(cmp.acq_tax_saving_man)) + ' 절감</td></tr>',
        '      <tr><th>예상 대출금 (' + esc(o.loan_pct) + '%)</th><td>' + esc(fmtManUi(o.loan_man)) + '</td><td>' + esc(fmtManUi(d.loan_man)) + '</td><td>-' + esc(fmtManUi(cmp.loan_diff_man)) + '</td></tr>',
        '      <tr><th>실투자금 (취득세 별도)</th><td>' + esc(fmtManUi(o.cash_required_man)) + '</td><td><strong>' + esc(fmtManUi(d.cash_required_man)) + '</strong></td><td class="pos">-' + esc(fmtManUi(cmp.cash_saving_man)) + ' 절감</td></tr>',
        '      <tr><th>월 예상 이자</th><td>' + esc(fmtManExact(o.monthly_interest_man)) + '</td><td>' + esc(fmtManExact(d.monthly_interest_man)) + '</td><td class="pos">-' + esc(fmtManExact(cmp.monthly_interest_saving_man)) + '/월</td></tr>',
        '      <tr><th>월 순수익</th><td>' + esc(fmtManExact(o.monthly_net_man)) + '</td><td><strong>' + esc(fmtManExact(d.monthly_net_man)) + '</strong></td><td class="pos">+' + esc(fmtManExact(cmp.monthly_net_gain_man)) + '/월</td></tr>',
        '      <tr><th>연 순수익</th><td>' + esc(fmtManExact(o.annual_net_man)) + '</td><td><strong>' + esc(fmtManExact(d.annual_net_man)) + '</strong></td><td class="pos">+' + esc(fmtManExact(cmp.annual_net_gain_man)) + '/년</td></tr>',
        '      <tr class="hi"><th>단순 수익률</th><td>' + esc(fmtPctUi(o.base_yield_pct)) + '</td><td><strong>' + esc(fmtPctUi(d.base_yield_pct)) + '</strong></td><td class="pos"><strong>' + esc(diffPctStr(cmp.base_yield_diff_pp)) + '</strong></td></tr>',
        o.loan_pct > 0
          ? '      <tr class="hi"><th>대출 포함 실투자 수익률</th><td>' + esc(fmtPctUi(o.loan_yield_pct)) + '</td><td><strong>' + esc(fmtPctUi(d.loan_yield_pct)) + '</strong></td><td class="pos"><strong>' + esc(diffPctStr(cmp.loan_yield_diff_pp)) + '</strong></td></tr>'
          : '',
        '    </tbody></table>',
        '    <div class="vat-note">※ 단순 수익률 = 연 월세 ÷ (분양·매매가 − 보증금) × 100 / 대출 포함 수익률 = (연 월세 − 연 이자) ÷ 실투자금 × 100.<br>※ 취득세·부가세·관리비 및 금융 조건에 따라 실제 수익률은 변동될 수 있습니다.</div>',
        '  </div>',
        '  <div class="est-footer">',
        '    <img class="est-logo-img" src="' + HITOP_LOGO_URL + '" alt="하이탑" onerror="this.style.display=\'none\'">',
        '    <div class="est-footer-text"><strong>' + esc(off.name) + '</strong> · ☎ <strong>' + esc(off.phone) + '</strong><br><span>' + esc(off.address) + ' · 대표 공인중개사 ' + esc(off.ceo) + ' · 등록번호 ' + esc(off.reg_no) + '</span></div>',
        '  </div>',
        '</section>'
      ].join("");
    }

    var QUOTE_DOC_CSS = [
      "@page{size:A4 portrait;margin:12mm}",
      "*{box-sizing:border-box}",
      "body{margin:0;background:#E8ECF4;color:#111;font-family:Pretendard,'Noto Sans KR','Malgun Gothic',sans-serif}",
      ".est-print-bar{position:sticky;top:0;z-index:10;background:#081840;color:#fff;padding:10px 18px;border-bottom:2px solid #C9A84C;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}",
      ".est-print-bar button{border-radius:8px;padding:7px 14px;font:700 13px inherit;cursor:pointer;border:1px solid rgba(255,255,255,.3);background:rgba(255,255,255,.12);color:#fff}",
      ".est-print-bar button.primary{background:#C9A84C;color:#081840;border-color:#C9A84C}",
      ".est-pages{padding:20px 12px;display:flex;flex-direction:column;align-items:center;gap:18px}",
      ".est-page{width:210mm;min-height:270mm;max-width:100%;background:#fff;padding:16mm 15mm 14mm;box-shadow:0 8px 28px rgba(0,0,0,.18);display:flex;flex-direction:column}",
      ".est-top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}",
      ".est-kicker{display:inline-block;font-size:11px;font-weight:800;color:#081840;background:#F6E2A6;padding:3px 9px;border-radius:999px;margin-bottom:6px}",
      ".est-title{font-size:21px;font-weight:900;letter-spacing:-0.3px;margin:0;color:#081840}",
      ".est-sub{margin-top:6px;font-size:12px;color:#475569;line-height:1.5}",
      ".est-disc-badge,.est-brand-tag{flex:none;text-align:right;background:#081840;color:#F6E2A6;border:1.5px solid #C9A84C;border-radius:10px;padding:8px 12px;font-size:11px;line-height:1.45}",
      ".est-disc-badge strong,.est-brand-tag strong{display:block;font-size:14px;color:#fff;margin-top:2px}",
      ".est-line{height:2px;background:linear-gradient(90deg,#081840,#C9A84C);margin:14px 0 16px}",
      ".est-kpi-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:14px}",
      ".est-kpi{border:1px solid #CBD2E1;background:#F8FAFC;border-radius:8px;padding:9px 10px}",
      ".est-kpi small{display:block;font-size:11px;color:#475569;font-weight:700}",
      ".est-kpi strong{display:block;margin-top:4px;font-size:14px;color:#081840}",
      ".est-kpi strong.accent{color:#B45309}",
      ".est-section{margin-top:14px}",
      ".est-section h3{margin:0 0 8px;font-size:13px;font-weight:900;color:#081840}",
      "table.est-table{width:100%;border-collapse:collapse;border:1px solid #779a94}",
      ".est-table th,.est-table td{font-size:12px;padding:8px 10px;border:1px solid #B7CCC7}",
      ".est-table th{background:#F3F7F6;text-align:left;color:#111;font-weight:800;width:40%}",
      ".est-table td{text-align:right;color:#111}",
      ".est-table.cmp th{width:auto}.est-table.cmp thead th{background:#081840;color:#fff;text-align:center}.est-table.cmp tbody th{width:28%}",
      ".est-table tr.hi td,.est-table tr.hi th{background:#FFFBEB}",
      ".est-table td.pos{color:#047857;font-weight:800}",
      ".yield-box{border:1.5px solid #081840;border-top:none;background:#FFFDF7;padding:10px 14px}",
      ".yield-row{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid #E2E6F0;font-size:12.5px}",
      ".yield-row:last-child{border-bottom:none}",
      ".yield-row .k{color:#1E293B;font-weight:700}.yield-row .k small{font-weight:500;color:#64748B}",
      ".yield-row .v.big{font-size:18px;font-weight:900;color:#081840}.yield-row .v.big.accent{color:#B45309}",
      ".vat-note{margin-top:10px;font-size:11px;color:#64748B;line-height:1.55}",
      ".est-footer{margin-top:auto;padding-top:14px;border-top:1.5px solid #081840;display:flex;align-items:center;justify-content:center;gap:10px;text-align:left}",
      ".est-logo-img{width:34px;height:34px;border-radius:8px;object-fit:cover}",
      ".est-footer-text{font-size:11.5px;color:#1E293B;line-height:1.5}.est-footer-text span{font-size:10.5px;color:#475569}",
      "@media print{body{background:#fff}.est-print-bar{display:none!important}.est-pages{padding:0;gap:0}.est-page{width:auto;min-height:265mm;padding:4mm 2mm;box-shadow:none;page-break-after:always;break-after:page}.est-page:last-child{page-break-after:auto;break-after:auto}table,tr,td,th{page-break-inside:avoid}}"
    ].join("");

    function renderQuotePagesHtml(bundle, selectedKeys) {
      var pages = [];
      selectedKeys.forEach(function (k) {
        if (k === "original" && bundle.sheets && bundle.sheets.original) pages.push(buildSingleQuoteSheetHtml(bundle, bundle.sheets.original));
        if (k === "discount" && bundle.sheets && bundle.sheets.discount) pages.push(buildSingleQuoteSheetHtml(bundle, bundle.sheets.discount));
        if (k === "compare" && bundle.sheets && bundle.sheets.compare) pages.push(buildCompareSheetHtml(bundle, bundle.sheets.compare));
      });
      return pages.join("");
    }

    function openQuotePrintWindow(bundle, selectedKeys, isPdf) {
      if (!selectedKeys.length) return;
      var pagesHtml = renderQuotePagesHtml(bundle, selectedKeys);
      var titleStr = (bundle.property && bundle.property.title ? bundle.property.title : "하이탑") + " 견적서";
      var docHtml = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>' + esc(titleStr) + '</title>' +
        '<link rel="stylesheet" crossorigin href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.css">' +
        '<style>' + QUOTE_DOC_CSS + '</style></head><body>' +
        '<div class="est-print-bar"><div><strong>📄 ' + esc(titleStr) + '</strong> · A4 세로 (' + selectedKeys.length + '장)' +
        (isPdf ? ' · 인쇄 창에서 대상을 <strong>PDF로 저장</strong>으로 선택해 주세요' : '') + '</div>' +
        '<div style="display:flex;gap:8px"><button type="button" class="primary" onclick="window.print()">🖨️ 인쇄 / PDF 저장</button>' +
        '<button type="button" onclick="window.close()">닫기</button></div></div>' +
        '<div class="est-pages">' + pagesHtml + '</div>' +
        '<script>setTimeout(function(){window.print();},350);<\/script></body></html>';
      var w = window.open("", "_blank");
      if (w) {
        w.document.open();
        w.document.write(docHtml);
        w.document.close();
      } else {
        openQuotePreviewModal(bundle, selectedKeys);
      }
    }

    function openQuotePreviewModal(bundle, initialSelected) {
      var old = document.getElementById("hitopQuoteModal");
      if (old) old.remove();
      var avail = bundle.available_sheets || [];
      var selected = (initialSelected && initialSelected.length ? initialSelected : avail).slice();
      var labels = { original: "① 원 분양가 견적서", discount: "② 할인 분양가 견적서", compare: "③ 원 분양가 vs 할인 분양가 비교표" };

      var modal = document.createElement("div");
      modal.id = "hitopQuoteModal";
      var checksHtml = avail.map(function (k) {
        return '<label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer"><input type="checkbox" data-qsheet="' + k + '"' +
          (selected.indexOf(k) >= 0 ? " checked" : "") + '> ' + esc(labels[k] || k) + '</label>';
      }).join("");
      var scopedCss = QUOTE_DOC_CSS
        .replace(/@page\{[^}]+\}/g, "")
        .replace(/@media print\{[\s\S]*$/g, "")
        .replace(/body\{[^}]+\}/g, "")
        .replace(/\*\{box-sizing:border-box\}/g, "");
      modal.innerHTML = [
        '<style>#hitopQuoteModal .est-page{min-height:auto;width:min(794px,100%);padding:34px 36px 26px;border-radius:8px}#hitopQuoteModal ' + scopedCss.replace(/(\.[a-zA-Z0-9_-]+|table\.est-table)/g, "#hitopQuoteModal $1").replace(/#hitopQuoteModal #hitopQuoteModal /g, "#hitopQuoteModal ") + '</style>',
        '<div class="ha-qm-bar">',
        '  <div class="ha-qm-bar-left"><strong>📄 A4 세로 견적서 미리보기</strong>' + checksHtml + '</div>',
        '  <div class="ha-qm-bar-btns">',
        '    <button type="button" class="primary" data-qprint>🖨️ 인쇄</button>',
        '    <button type="button" class="primary" data-qpdf>📄 PDF 저장</button>',
        '    <button type="button" data-qclose>✕ 닫기</button>',
        '  </div>',
        '</div>',
        '<div class="ha-qm-body" id="haQmBody"></div>'
      ].join("");
      document.body.appendChild(modal);

      var bodyEl = modal.querySelector("#haQmBody");
      function getSelected() {
        return Array.prototype.map.call(modal.querySelectorAll("[data-qsheet]:checked"), function (el) { return el.getAttribute("data-qsheet"); });
      }
      function refresh() {
        var sel = getSelected();
        bodyEl.innerHTML = sel.length
          ? renderQuotePagesHtml(bundle, sel)
          : '<div style="color:#fff;padding:40px;font-weight:700">출력할 견적서 장을 1개 이상 선택해 주세요.</div>';
      }
      refresh();
      Array.prototype.forEach.call(modal.querySelectorAll("[data-qsheet]"), function (el) { el.addEventListener("change", refresh); });
      modal.querySelector("[data-qprint]").addEventListener("click", function () { openQuotePrintWindow(bundle, getSelected(), false); });
      modal.querySelector("[data-qpdf]").addEventListener("click", function () { openQuotePrintWindow(bundle, getSelected(), true); });
      modal.querySelector("[data-qclose]").addEventListener("click", function () { modal.remove(); });
    }

    function renderQuoteCard(parentEl, bundle) {
      var box = document.createElement("div");
      box.className = "ha-quote-box";
      var avail = bundle.available_sheets || [];
      var initSel = bundle.selected_sheets && bundle.selected_sheets.length ? bundle.selected_sheets : avail;
      var labels = { original: "① 원 분양가", discount: "② 할인 분양가", compare: "③ 비교표" };
      var checks = avail.map(function (k) {
        return '<label><input type="checkbox" data-csheet="' + k + '"' + (initSel.indexOf(k) >= 0 ? " checked" : "") + '> ' + esc(labels[k] || k) + '</label>';
      }).join("");
      box.innerHTML = [
        '<div class="ha-quote-head">',
        '  <span class="ha-quote-badge">📄 상업용 견적서 · A4 세로 (' + initSel.length + '장)</span>',
        '  <small style="color:#64748B;font-weight:700">소유주·내부메모 자동 제외</small>',
        '</div>',
        '<div style="font-weight:800;font-size:13.5px;color:#081840">' + esc((bundle.property && bundle.property.title) || "매물 견적서") + '</div>',
        '<div class="ha-sheet-checks">' + checks + '</div>',
        '<div class="ha-card-btns">',
        '  <button type="button" class="ha-save" data-preview>👁️ 미리보기</button>',
        '  <button type="button" data-print>🖨️ 인쇄</button>',
        '  <button type="button" data-pdf>📄 PDF 저장</button>',
        '</div>'
      ].join("");
      parentEl.appendChild(box);
      function curSel() {
        return Array.prototype.map.call(box.querySelectorAll("[data-csheet]:checked"), function (el) { return el.getAttribute("data-csheet"); });
      }
      box.querySelector("[data-preview]").addEventListener("click", function () { openQuotePreviewModal(bundle, curSel()); });
      box.querySelector("[data-print]").addEventListener("click", function () { openQuotePrintWindow(bundle, curSel(), false); });
      box.querySelector("[data-pdf]").addEventListener("click", function () { openQuotePrintWindow(bundle, curSel(), true); });
    }

