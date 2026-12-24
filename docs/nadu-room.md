# 나두한다 AI 작업실 (ai-dreamteam.html)

주제 하나가 Supabase `public.nadu_contents` 한 줄이다. 예전 AI 드림팀 화면은 `ai-dreamteam-old.html`에 보관한다.

## 순서
1. 주제는 AI가 조회수 전망을 보고 고른다. 먼저 `nadu_contents` 전체와 `data/content-calendar-feed.json`의 `nadu` 글을 읽어 이미 올린 주제는 뺀다.
2. 만들기 시작하면 `status='making'`으로 한 줄을 넣는다. 24시간 동안 바뀐 것이 없으면 화면에 "멈춤"으로 나온다.
3. 완성되면 `status='ready'`로 바꾼다. 하이탑 상호·전화번호는 어디에도 넣지 않는다.
4. 영상은 `video.approved_at`이 있을 때만 Buffer에 예약한다. `video.fix_note`가 있으면 고친 뒤 비운다.
5. 예약하면 `channels.shorts|reels|fb`를 `{"state":"scheduled","date":"YYYY-MM-DD"}`로, 실제로 올라간 것을 보면 `posted`와 `url`로 바꾼다. 콘텐츠 달력(`content_calendar_posts`)에도 기록한다.
6. 여섯 채널이 모두 `posted`나 `skip`이면 `status='done'`, `done_at`을 넣는다. 화면에서 누르면 저절로 된다.

## 칸
- `video`: `driveId`(구글 드라이브 파일 ID), `approved_at`, `fix_note`, `captions{shorts_title,shorts,reels,fb}`, `known_titles[]`
- `threads`: `post`, `replies[]`
- `blog`: `title`, `titles[]`(첫 번째가 추천), `keyword`, `body`, `tags`, `images[{name,prompt}]`, `checks[]`, `views`, `views_on`
- `blog.body` 표기: `## 소제목`, `- `, `1. `, `**굵게**`, `| 표 |`, `[이미지1]`
- `channels.<채널>.state`: `todo` `scheduled` `posted` `skip` `none`(예전 기록 없음). `auto:false`면 자동으로 찾지 않는다.

영상과 이미지는 Supabase가 아니라 구글 드라이브에 둔다.
