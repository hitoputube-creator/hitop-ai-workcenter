-- 8단계: 텔레그램 아침 브리핑 / 당일 잔금·중도금 알림 예약 발송 (사전 제시용 — 승인 후 적용)
-- 대상 프로젝트: xaxbkdnrzsghsabkdvzj (하이탑)
-- 기존 상담의뢰 봇(Vault: telegram_consult_bot_token)과 같은 채팅방을 재사용한다. 토큰·채팅방 번호는 이 파일에 적지 않는다.
-- 안전장치: ai_assistant_settings.alert_rules.telegram_enabled 가 true 일 때만 실제 발송된다(기본 false).

begin;

-- 1. 같은 채팅방 재사용: 기존 notify_consult_telegram() 트리거 함수에 들어 있는 chat_id를 Vault로 복사 (출력 없음)
do $$
declare v_chat text;
begin
  if not exists (select 1 from vault.secrets where name = 'telegram_consult_chat_id') then
    select (regexp_match(prosrc, '''chat_id'',\s*(-?[0-9]+)'))[1] into v_chat
      from pg_proc where proname = 'notify_consult_telegram' limit 1;
    if v_chat is null then
      raise exception 'notify_consult_telegram() 에서 chat_id를 찾지 못했습니다';
    end if;
    perform vault.create_secret(v_chat, 'telegram_consult_chat_id', 'hitop consult alert chat id (브리핑 재사용)');
  end if;

  -- 2. pg_cron → Edge Function 인증용 비밀값 (랜덤 생성, 어디에도 출력하지 않음)
  if not exists (select 1 from vault.secrets where name = 'hitop_assistant_cron_secret') then
    perform vault.create_secret(encode(gen_random_bytes(32), 'hex'), 'hitop_assistant_cron_secret', 'hitop-assistant cron 인증');
  end if;
end $$;

-- 3. Edge Function(service_role) 전용 조회 함수
create or replace function public.verify_hitop_cron_secret(p_secret text)
returns boolean
language sql security definer set search_path = public, vault
as $$
  select coalesce((select decrypted_secret = p_secret
                     from vault.decrypted_secrets
                    where name = 'hitop_assistant_cron_secret' limit 1), false);
$$;

create or replace function public.get_hitop_briefing_telegram_target()
returns table(token text, chat_id text)
language sql security definer set search_path = public, vault
as $$
  select (select decrypted_secret from vault.decrypted_secrets where name = 'telegram_consult_bot_token' limit 1),
         (select decrypted_secret from vault.decrypted_secrets where name = 'telegram_consult_chat_id' limit 1);
$$;

revoke all on function public.verify_hitop_cron_secret(text) from public, anon, authenticated;
revoke all on function public.get_hitop_briefing_telegram_target() from public, anon, authenticated;
grant execute on function public.verify_hitop_cron_secret(text) to service_role;
grant execute on function public.get_hitop_briefing_telegram_target() to service_role;

-- 4. 예약 호출 함수 (pg_cron은 UTC 기준)
create or replace function public.call_hitop_assistant_cron(p_kind text)
returns void
language plpgsql security definer set search_path = public, vault, net
as $$
declare v_secret text;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'hitop_assistant_cron_secret' limit 1;
  if v_secret is null then return; end if;
  perform net.http_post(
    url := 'https://xaxbkdnrzsghsabkdvzj.supabase.co/functions/v1/hitop-assistant',
    body := jsonb_build_object('kind', p_kind),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret)
  );
end $$;
revoke all on function public.call_hitop_assistant_cron(text) from public, anon, authenticated;

-- 5. 예약: 08:30 KST = 23:30 UTC(전날), 09:00 KST = 00:00 UTC
select cron.schedule('hitop-assistant-morning-briefing', '30 23 * * *', $$select public.call_hitop_assistant_cron('morning')$$);
select cron.schedule('hitop-assistant-due-today',        '0 0 * * *',   $$select public.call_hitop_assistant_cron('due_today')$$);

commit;

-- 되돌리기(예약 해제): select cron.unschedule('hitop-assistant-morning-briefing'); select cron.unschedule('hitop-assistant-due-today');
