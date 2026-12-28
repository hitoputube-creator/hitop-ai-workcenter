# 하이탑 AI 업무센터 — 작업 규칙 (Claude Code·Codex 공통)

이 저장소를 고치는 AI는 작업 전에 이 파일을 먼저 읽는다. main 브랜치에 올리면 GitHub Pages로 바로 배포되므로, 이 파일도 누구나 볼 수 있다. **비밀값·고객 개인정보·계정 정보는 이 파일과 저장소 어디에도 적지 않는다.**

## 공통
- 다른 세션이 같은 파일을 고쳤을 수 있다. 항상 최신 main을 받은 뒤 그 위에 고친다.
- 화면(html)을 바꾸면 Playwright로 열어 콘솔 에러가 없는지, 휴대폰 폭 390px에서 깨지지 않는지 확인한 뒤 푸시한다.
- 하이탑 관련 이미지·영상·카드에는 하단에 "하이탑부동산 TEL 031-949-8969"를 넣는다.
- 색 조합 "네이비+골드"는 쓰지 않는다.
- 글에 없는 숫자를 만들지 않는다. 계획 단계 사업은 '추진 중·계획'으로 쓴다.

## 오늘의 글 자동 제작기
- 파일: `scripts/content-board-autopilot.mjs`, `scripts/content-board-derivatives.mjs`, `scripts/gemini-models.mjs`, `content-board.html`('오늘의 글' 화면), `.github/workflows/content-board-autopilot.yml`.
- 하루 1편, 게시는 소장님이 직접 한다. 자동 게시 기능을 넣지 않는다.
- 보드 연결 방식(list·move·update·uploadImage·getImage·studioUpload*)과 표식 규칙은 바꾸지 않는다.
  - '추천이유' 앞 `[오늘의 글 날짜]`·`[넘김 날짜]`
  - '대체텍스트' `AUTO:v1;cards=;mp4=;yt=`
  - 카드뉴스 파일 이름 `카드_`
- 바꾸기 전에 시험 제작을 한다: `npm install --no-save --no-package-lock @napi-rs/canvas@0.1 pretendard@1.3.9 ffmpeg-static@5` 후 composeImage·renderCardNews·renderShorts(withVoice:false)를 임시 사진으로 돌려 결과 이미지와 영상 프레임을 직접 열어 본다. 글자 잘림·깨진 기호(□)·겹침·빈 화면이 없을 때만 푸시한다.

## 공개 저장소 주의
- 고객 자료, 계약서, 신분증·등기부 사진은 저장소에 넣지 않는다. 저장소 밖에 둔다.
