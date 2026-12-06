하이탑 AI 자료보고 · Google Drive 연결

구조
GitHub Pages 게시판 → Supabase ai-reports 인증 게이트웨이 → Apps Script → Google Drive.
보고서는 Supabase DB에 저장하지 않습니다. Drive에 날짜별 폴더와 JSON 원본을 저장합니다.
출처 링크는 보고서에 저장하며 링크 대상 파일을 복제하거나 공개하지 않습니다.

1. Google Apps Script 준비 (Google 계정 소유자의 최초 권한 승인 필요)
https://script.google.com 에서 새 프로젝트를 만들고 Code.gs 내용을 붙여넣습니다.
프로젝트 시간대를 Asia/Seoul로 설정합니다.
setupReports 함수를 한 번 실행하고 Google Drive 접근을 승인합니다.
기존 업무센터 폴더 10BrzqM2FNIpk_M_XW3DVPjt-7V0k1Img 아래에
AI 자료보고 폴더가 생깁니다. 기존 파일·공유 권한은 변경하지 않습니다.
다른 저장 위치를 원하면 실행 전에 스크립트 속성 ROOT_FOLDER_ID를 지정합니다.
프로젝트 설정 > 스크립트 속성에서 ROOT_FOLDER_ID와 REPORTS_BRIDGE_TOKEN을 확인합니다.
REPORTS_BRIDGE_TOKEN은 서버 비밀값이므로 GitHub, 프론트 코드, 로그에 넣지 않습니다.

2. Apps Script 배포
배포 > 새 배포 > 웹 앱.
실행 사용자: 나. 액세스: 모든 사용자 (서버 게이트웨이 호출용).
이 URL 자체는 비밀 인증을 대체하지 않습니다. 모든 POST는 브리지 토큰으로 검증합니다.
생성된 https://script.google.com/macros/s/.../exec URL을 복사합니다.
코드 변경 때는 배포 관리에서 새 버전으로 업데이트합니다.

3. Supabase Edge Function 환경변수
GOOGLE_REPORTS_WEBAPP_URL = 위 /exec URL
GOOGLE_REPORTS_BRIDGE_TOKEN = Apps Script REPORTS_BRIDGE_TOKEN과 동일한 값
AI_REPORT_TOKENS = {"32자이상_무작위_AI별_토큰":"Claude","다른_32자이상_토큰":"Gemini"}
SUPABASE_URL / SUPABASE_ANON_KEY = Supabase 기본 제공 서버 환경변수
AI 토큰은 AI 실행환경에만 저장합니다. 브라우저에 저장하지 않습니다.
토큰은 자료 등록 전용이며 목록·보고서 본문 조회는 허용하지 않습니다.
각 AI의 agent 이름은 서버의 토큰 매핑값으로 고정됩니다.
토큰 폐기/회전은 AI_REPORT_TOKENS에서 해당 항목을 교체하면 됩니다.

4. Edge Function 배포
supabase/functions/ai-reports/index.ts를 ai-reports 함수로 배포합니다.
플랫폼 verify_jwt는 false로 설정해야 AI 전용 토큰도 함수에 도달합니다.
함수 내부에서 모든 요청을 직접 인증하므로 익명 접근은 허용되지 않습니다.
사용자 JWT는 /auth/v1/user로 실제 검증하고 사용자 권한으로 rpc/is_admin을 호출합니다.
is_admin()이 true인 기존 관리자만 수동 등록 및 날짜별 조회가 가능합니다.
service_role 키나 사용자 메타데이터는 권한 확인에 사용하지 않습니다.
브라우저 허용 Origin: https://hitoputube-creator.github.io

5. AI 등록 API
POST https://<project-ref>.supabase.co/functions/v1/ai-reports
Authorization: Bearer <AI 전용 토큰>
Content-Type: application/json
본문 예시 (token 값은 본문에 넣지 않음):
{
  "action": "create",
  "date": "2026-12-06",
  "requestId": "705bf795-8c7d-4d0c-806a-32a68c969562",
  "title": "운정 상가 시장 자료보고",
  "category": "시장조사",
  "summary": "오늘 확인한 주요 변화",
  "content": "보고서 본문",
  "sourceUrls": ["https://example.com/source"]
}
응답: {"ok":true,"id":"...","date":"2026-12-06","duplicate":false}
같은 날짜·requestId·내용으로 재시도하면 기존 결과를 사용합니다.
내용이 달라지면 REQUEST_ID_CONFLICT 오류입니다. 새 보고서는 새 requestId를 사용합니다.
날짜는 한국 업무일 기준 YYYY-MM-DD를 명시합니다. 자동 생성 AI는 Asia/Seoul 날짜를 사용합니다.
등록시각 createdAt은 UTC ISO 형식이며 게시판에서 한국 시간으로 표시합니다.

6. 조회 API (관리자 사용자 JWT 필요)
POST 동일 URL, 본문 {"action":"list","date":"2026-12-06"}.
최대 200개 파일을 스캔하고 createdAt 역순으로 반환합니다.
truncated:true이면 해당 날짜 폴더에서 전체 자료를 확인해야 합니다.
Drive의 파일 반복자 순서는 보장되지 않으므로 제한에 도달한 목록은 최신 200건을 보장하지 않습니다.
폴더가 없는 날짜는 빈 목록으로 반환하고 조회만으로 폴더를 생성하지 않습니다.
Drive 파일 링크는 기존 Google 계정의 공유 권한에 따라 열립니다.

제한 및 검증
제목 200자, AI명 80자, 분류 60자, 요약 1000자, 본문 50000자.
출처는 HTTPS 링크 최대 20개(각 2048자), 전체 요청 UTF-8 150000바이트 이하.
실제 존재하는 날짜만 허용하며 동시에 같은 requestId를 등록하면 LockService로 직렬화합니다.
GAS가 20초 내 잠금을 얻지 못하면 BUSY이며 같은 requestId로 재시도할 수 있습니다.
Drive 저장 실패 시 성공으로 표시하지 않습니다. 자동등록은 지수 백오프와 같은 requestId 재시도를 권장합니다.
현재 편집·삭제 API는 없습니다. 원본 보존을 위해 새 보고서로 정정합니다.

배포 후 필수 확인
관리자 조회/등록 성공 → Drive 날짜폴더 JSON 존재 확인 → 같은 요청 재시도 시 파일 중복 없음.
비관리자 JWT/익명 거부, AI 토큰 목록조회 거부, 존재하지 않는 날짜 거부,
허위 브리지 토큰 거부 및 Drive 연결이 끊긴 경우 오류 반환을 확인합니다.
실제 웹앱 URL·서버 비밀값 설정 및 Google 승인 전에는 저장 연결이 완료되지 않은 상태입니다.
