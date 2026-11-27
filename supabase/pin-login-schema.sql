-- 업무센터 6자리 간편로그인: 등록 기기 저장소와 확인 함수.
-- 브라우저(anon, authenticated)는 접근할 수 없고 pin-login Edge Function(service_role)만 사용한다.
create table if not exists public.hitop_pin_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  secret_hash text not null,
  pin_hash text not null,
  pw_fingerprint text not null,
  failed_count integer not null default 0,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index if not exists hitop_pin_devices_user_idx on public.hitop_pin_devices (user_id);
alter table public.hitop_pin_devices enable row level security;
revoke all on public.hitop_pin_devices from public, anon, authenticated;
grant select, insert, update, delete on public.hitop_pin_devices to service_role;

create or replace function public.hitop_pin_register(p_user uuid, p_secret_hash text, p_pin text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_pw text; v_id uuid;
begin
  if p_pin is null or p_pin !~ '^[0-9]{6}$' then raise exception 'invalid pin'; end if;
  select coalesce(encrypted_password, '') into v_pw from auth.users where id = p_user;
  if not found then raise exception 'unknown user'; end if;
  insert into public.hitop_pin_devices (user_id, secret_hash, pin_hash, pw_fingerprint)
  values (p_user, p_secret_hash,
          extensions.crypt(p_pin, extensions.gen_salt('bf', 10)),
          encode(extensions.digest(v_pw, 'sha256'), 'hex'))
  returning id into v_id;
  -- 한 계정당 최근 등록 10대까지만 유지한다.
  delete from public.hitop_pin_devices where user_id = p_user and id not in (
    select id from public.hitop_pin_devices where user_id = p_user order by created_at desc limit 10);
  return v_id;
end $$;

create or replace function public.hitop_pin_verify(p_device uuid, p_secret_hash text, p_pin text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare d public.hitop_pin_devices; u record; v_failed integer;
begin
  -- 행 잠금으로 동시에 여러 번 시도해도 실패 횟수가 정확히 쌓인다.
  select * into d from public.hitop_pin_devices where id = p_device for update;
  if not found or d.secret_hash is distinct from p_secret_hash then
    return jsonb_build_object('status', 'unknown');
  end if;
  select email, coalesce(encrypted_password, '') as pw, banned_until, deleted_at
    into u from auth.users where id = d.user_id;
  if not found or u.deleted_at is not null or coalesce(u.banned_until > now(), false)
     or d.pw_fingerprint <> encode(extensions.digest(u.pw, 'sha256'), 'hex') then
    delete from public.hitop_pin_devices where id = d.id;
    return jsonb_build_object('status', 'revoked');
  end if;
  if extensions.crypt(coalesce(p_pin, ''), d.pin_hash) = d.pin_hash then
    update public.hitop_pin_devices set failed_count = 0, last_used_at = now() where id = d.id;
    return jsonb_build_object('status', 'ok', 'email', u.email);
  end if;
  v_failed := d.failed_count + 1;
  if v_failed >= 5 then
    delete from public.hitop_pin_devices where id = d.id;
    return jsonb_build_object('status', 'locked');
  end if;
  update public.hitop_pin_devices set failed_count = v_failed where id = d.id;
  return jsonb_build_object('status', 'wrong', 'remaining', 5 - v_failed);
end $$;

revoke all on function public.hitop_pin_register(uuid, text, text) from public, anon, authenticated;
revoke all on function public.hitop_pin_verify(uuid, text, text) from public, anon, authenticated;
grant execute on function public.hitop_pin_register(uuid, text, text) to service_role;
grant execute on function public.hitop_pin_verify(uuid, text, text) to service_role;
