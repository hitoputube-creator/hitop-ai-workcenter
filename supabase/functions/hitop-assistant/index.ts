// 2026-12-11: 하이탑 AI 비서 서버는 종료했어요. 견적서·브리핑·잔금 알림은 Claude 듀엣이 맡아요.
// 예전 코드는 이 파일의 git 기록(커밋 이전 버전)과 reference/claude-quote 폴더에 남아 있어요.
Deno.serve(() => new Response(JSON.stringify({ ok: false, error: "retired", message: "하이탑 AI 비서는 종료됐어요. Claude 듀엣을 써 주세요." }), { status: 410, headers: { "Content-Type": "application/json; charset=utf-8" } }));
