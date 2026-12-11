# Claude가 대신 맡는 3장 견적서·잔금 알림 메모

2026-12-11, 예전 AI 비서 서버(hitop-assistant)와 텔레그램 아침 브리핑·잔금 알림을 끄고 Claude로 통일하면서 남긴 메모예요.
이 폴더의 코드 파일은 참고용이라 어디서도 실행되지 않아요.

## 1. 매물 정보가 있는 곳 (수파베이스)

- `listings`: 매물 한 건씩. 주요 칸은 `title, status, category1, category2, deal_type, sale_price, deposit, monthly_rent, area_m2, area_py, floor_info, display_address, address, resource_id, stickers, data`.
  - `data`(JSON) 안에 더 많은 값이 있어요: `presalePrice`(원 분양가, 원 단위), `salePrice`(매매·할인 분양가), `deposit`, `monthlyRent`, `complexName`(건물명), `ho`/`room`(호수), `floorInfo`, `supplyAreaPy`, `현업종`, `occupancy`, `import_unit_snapshot`(분양표에서 가져온 호실 값).
  - 금액 칸 단위: `listings`·`data` 금액은 원 단위, `import_unit_snapshot`·`buildings.units` 금액은 만 원 단위.
- `buildings`: 건물별 호실표. `name`, `units`(JSON 배열: `호수, 층, 분양금액, 현_매매가격, 현_보증금, 현_월세, 현업종, 분양_평, 전용_평, listing_id` 등), `sales_agent_name`.
- `drive_resources`: 건물 자료 폴더 링크(`name, url`).
- 값 고르는 순서: 원 분양가 = `data.presalePrice` → `import_unit_snapshot.분양금액` → `buildings.units.분양금액`. 할인(매매)가 = `data.salePrice` → `listings.sale_price` → `units.현_매매가격`. 보증금·월세도 같은 방식.
- 줄임말: `ai_assistant_settings` 테이블의 `key='default'` 줄, `aliases` 칸(JSON). 지금은 `남광 → 남광하우스토리` 하나. 검색어에 줄임말이 있으면 본이름으로 바꾼 검색어도 같이 찾아요.
- `[테스트]`가 들어간 매물은 빼요. `거래완료`·`보류` 상태도 손님용에서는 빼요.

## 2. 3장 견적서 계산 방식과 양식

계산 코드: `quote-calc-server.ts`의 `buildQuoteSheetCalc`, `toolGenerateQuote`. 화면·인쇄 코드: `quote-print-widget.js`.

기본값: 대출 60%, 금리 연 4.5%, 취득세 4.6%, 부가세 "해당없음"(별도면 10%).

한 장(원 분양가 또는 할인 분양가)마다, 금액은 만 원 단위:
- 부가세 = 가격 × 10% (부가세 별도일 때만)
- 총 매입가 = 가격 + 부가세
- 취득세 = 가격 × 취득세율
- 필요자금 합계 = 총 매입가 + 취득세  ← 취득세는 여기에만 넣어요
- 대출금 = 가격 × 대출비율, 월 이자 = 대출금 × 금리 ÷ 12
- 연 월세 = 월세 × 12, 월 순수익 = 월세 − 월 이자
- 실투자금 = 가격 − 대출금 − 보증금  ← 취득세는 빼요(1회성 비용)
- 단순 수익률 = 연 월세 ÷ (가격 − 보증금) × 100
- 대출 수익률 = (연 월세 − 연 이자) ÷ 실투자금 × 100

장 구성:
- ① 원 분양가 견적서, ② 할인 분양가 견적서(할인액·할인율 표시), ③ 두 가지 비교표(할인액, 취득세 절감, 대출 차이, 실투자금 절감, 월 이자 절감, 월·연 순수익 증가).
- 두 가격이 다 있을 때만 3장, 하나만 있으면 1장. 일치하는 매물이 여러 개면 호실을 먼저 고르게 해요.
- 하단: 하이탑부동산공인중개사사무소, 경기도 파주시 책향기로 830 1층, 대표 공인중개사 주현희, 등록번호 41480-2016-00026, 031-949-8969.
- 주석 문구: "본 견적서는 상담 참고용이며, 최종 거래 조건은 계약서 기준입니다."
- 예전 양식은 네이비+골드 색이었어요. 새로 만들 때는 그 색을 쓰지 않아요.
- 소유주·고객 정보, 가져온 사람, 내부 메모는 견적서에 넣지 않아요.

## 3. 9시 잔금 알림이 읽던 곳

- 테이블 `contracts` (`deleted_at`이 비어 있는 것만, 최근 400건).
- 잔금(입주)일 = `start_date` 칸. 중도금 = `mid_payment_date`, `mid_payment_amount`. 계약일 = `contract_date`.
- 표시: `location`(소재지), `amount`, `deal_type`(매매면 "잔금", 그 외 "입주/잔금").
- 알림 날짜 규칙: `ai_assistant_settings.alert_rules`(기본 잔금·중도금 3일 전, 1일 전, 당일). 9시 알림은 당일(D-Day)만 보냈어요.
- 아침 브리핑은 여기에 더해 `work_diary`(오늘 일정·어제 안 끝난 메모), 광고 종료 예정, 새 손님-매물 연결 후보를 묶었어요.
- 잔금을 등록하면 `work_diary`에 `sticker='잔금'` 일정도 자동으로 생겼어요. 관제탑 일정 탭은 이 일정을 보여줘요.
