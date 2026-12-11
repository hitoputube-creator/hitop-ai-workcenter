-- 2026-12-11: 하이탑 AI 비서 종료. 아침 브리핑(08:30)·당일 잔금 알림(09:00) 예약 작업 해제.
-- 설정·기록 테이블(ai_assistant_settings, ai_assistant_logs)은 그대로 둠 (줄임말·알림 규칙 참고용).
do $$
begin
  perform cron.unschedule(jobname) from cron.job
   where jobname in ('hitop-assistant-morning-briefing', 'hitop-assistant-due-today');
end $$;
