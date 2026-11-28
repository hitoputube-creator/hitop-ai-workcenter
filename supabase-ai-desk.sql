-- ==========================================================================
-- 하이탑 AI 작업창 (ai-desk) — AI 전용 출입증
-- --------------------------------------------------------------------------
-- 원칙
--  · AI 계정은 hitop_approved_staff 에 넣지 않는다 → 기존 모든 표(고객·계약·
--    통화기록·업무일지 원본 등)와 비공개 저장소가 기존 잠금으로 자동 차단된다.
--  · AI는 아래 ai_* 보기(이름·전화 가림)와 ai_* 함수(쓰기)만 쓸 수 있다.
--  · 대표님·직원 계정과 기존 화면은 아무것도 바뀌지 않는다.
--  · 삭제 기능은 아예 없다.
-- 되돌리기: 맨 아래 ROLLBACK 블록 참고
-- ==========================================================================

-- 1) AI 출입증 명단 ---------------------------------------------------------
create table if not exists public.hitop_ai_agents (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  name       text not null unique,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.hitop_ai_agents enable row level security;
revoke all on public.hitop_ai_agents from anon, authenticated;

create or replace function public.is_hitop_ai_agent()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists(select 1 from public.hitop_ai_agents a
                     where a.user_id = auth.uid() and a.active) $$;

create or replace function public.hitop_ai_agent_name()
returns text language sql stable security definer set search_path = ''
as $$ select a.name from public.hitop_ai_agents a
      where a.user_id = auth.uid() and a.active $$;

-- 2) 가림 도구 --------------------------------------------------------------
create or replace function public.hitop_mask_name(p text)
returns text language sql immutable set search_path = ''
as $$
  select case
    when p is null or btrim(p) = '' then p
    when char_length(btrim(p)) = 1 then '*'
    when char_length(btrim(p)) = 2 then left(btrim(p),1) || '*'
    else left(btrim(p),1) || repeat('*', char_length(btrim(p)) - 2) || right(btrim(p),1)
  end $$;

create or replace function public.hitop_mask_phones(p text)
returns text language sql immutable set search_path = ''
as $$
  select case when p is null then null else
    regexp_replace(p,
      '(01[016789]|0[2-6][0-9]?)[- .)]?[0-9]{3,4}[- .]?([0-9]{4})',
      '\1-****-\2', 'g')
  end $$;

-- 3) AI가 읽는 보기 (가림 적용, AI 계정에게만 행이 나옴) ---------------------
create or replace view public.ai_listings with (security_barrier = true) as
select l.id, l.type, l.title, l.address, l.display_address, l.status,
       l.category1, l.category2, l.deal_type, l.sale_price, l.deposit, l.monthly_rent,
       l.area_m2, l.area_py, l.floor_info, l.zoning, l.stickers, l.image_urls,
       l.is_public, l.created_at, l.last_verified_at,
       public.hitop_mask_phones(l.description)        as description,
       public.hitop_mask_phones(l.detail_description) as detail_description,
       public.hitop_mask_name(coalesce(l.data->>'owner_name',''))      as owner_name_masked,
       public.hitop_mask_phones(coalesce(l.data->>'owner_phone1','')) as owner_phone_masked,
       public.hitop_mask_phones(
         (coalesce(l.data,'{}'::jsonb)
           - 'owner_contact' - 'owner_memo' - 'owner_name' - 'owner_phone1'
           - 'owner_phone2' - 'ownerCarrier' - 'ownerMemos' - 'privateDetailAddress'
           - 'additional_contacts' - 'quick_contact')::text
       )::jsonb as data
from public.listings l
where public.is_hitop_ai_agent();

create or replace view public.ai_work_diary with (security_barrier = true) as
select d.id, d.title, public.hitop_mask_phones(d.content) as content, d.status, d.tags,
       d.date, d.writer, d.sticker, d.record_type, d.priority, d.scheduled_at,
       d.completed_at, d.schedule_date, public.hitop_mask_phones(d.schedule_memo) as schedule_memo,
       d.relation_type, d.listing_id,
       public.hitop_mask_name(d.customer_name)    as customer_name,
       public.hitop_mask_phones(d.customer_phone) as customer_phone,
       d.created_at, d.updated_at
from public.work_diary d
where public.is_hitop_ai_agent();

create or replace view public.ai_consultations with (security_barrier = true) as
select c.id, c.inquiry_type, c.title,
       public.hitop_mask_name(c.name)     as name,
       public.hitop_mask_phones(c.phone)  as phone,
       public.hitop_mask_phones(c.message) as message,
       c.listing_id, c.listing_title, c.status, c.source, c.created_at, c.updated_at
from public.consultations c
where public.is_hitop_ai_agent();

create or replace view public.ai_schedules with (security_barrier = true) as
select s.id, s.title, s.schedule_date, s.schedule_time, s.memo, s.is_done, s.created_at
from public.schedules s
where public.is_hitop_ai_agent();

create or replace view public.ai_private_notes with (security_barrier = true) as
select n.id, n.writer_name, n.title, n.category, n.status, n.priority, n.due_date,
       n.memo, n.next_action, n.created_at, n.updated_at
from public.private_notes n
where public.is_hitop_ai_agent();

revoke all on public.ai_listings, public.ai_work_diary, public.ai_consultations,
              public.ai_schedules, public.ai_private_notes from anon, public;
grant select on public.ai_listings, public.ai_work_diary, public.ai_consultations,
                public.ai_schedules, public.ai_private_notes to authenticated;

-- 4) AI가 쓰는 함수 (삭제 없음, 작성자 자동 기록) ----------------------------
create or replace function public.hitop_ai_require()
returns text language plpgsql stable security definer set search_path = ''
as $$
declare v text;
begin
  v := public.hitop_ai_agent_name();
  if v is null then raise exception 'AI 출입증이 없는 계정입니다' using errcode = '42501'; end if;
  return v;
end $$;

create or replace function public.ai_whoami()
returns text language sql stable security definer set search_path = ''
as $$ select public.hitop_ai_agent_name() $$;

-- 업무일지 새 글
create or replace function public.ai_add_diary(
  p_title text, p_content text, p_date date default null,
  p_status text default 'normal', p_listing_id text default null,
  p_schedule_date date default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_name text := public.hitop_ai_require(); v_id uuid;
begin
  if coalesce(btrim(p_content),'') = '' then raise exception '내용이 비었습니다'; end if;
  insert into public.work_diary(title, content, status, date, writer, listing_id, schedule_date)
  values (nullif(btrim(p_title),''), p_content,
          coalesce(nullif(p_status,''),'normal'),
          coalesce(p_date, (now() at time zone 'Asia/Seoul')::date),
          v_name, nullif(p_listing_id,''), p_schedule_date)
  returning id into v_id;
  return v_id;
end $$;

-- 자기가 쓴 업무일지의 상태만 변경
create or replace function public.ai_set_diary_status(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_name text := public.hitop_ai_require();
begin
  update public.work_diary set status = p_status,
         completed_at = case when p_status = 'done' then now() else null end
   where id = p_id and writer = v_name;
  if not found then raise exception '내가 쓴 업무일지만 바꿀 수 있습니다'; end if;
end $$;

-- 일정
create or replace function public.ai_add_schedule(
  p_title text, p_date date, p_time time default null, p_memo text default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_name text := public.hitop_ai_require(); v_id uuid;
begin
  if coalesce(btrim(p_title),'') = '' or p_date is null then raise exception '제목과 날짜가 필요합니다'; end if;
  insert into public.schedules(title, schedule_date, schedule_time, memo)
  values (p_title, p_date, p_time,
          concat_ws(' ', nullif(btrim(p_memo),''), '(' || v_name || ' 등록)'))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.ai_set_schedule_done(p_id uuid, p_done boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.hitop_ai_require();
  update public.schedules set is_done = p_done where id = p_id;
  if not found then raise exception '일정을 찾지 못했습니다'; end if;
end $$;

-- 개인일지 (읽기·쓰기 모두 허용, 삭제 없음)
create or replace function public.ai_add_note(
  p_title text, p_memo text, p_category text default '개인적인기록',
  p_status text default '예정', p_priority text default '보통',
  p_due_date date default null, p_next_action text default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_name text := public.hitop_ai_require(); v_owner uuid; v_id uuid;
begin
  if coalesce(btrim(p_title),'') = '' then raise exception '제목이 필요합니다'; end if;
  select a.user_id into v_owner from public.admin_users a order by a.created_at limit 1;
  insert into public.private_notes(user_id, writer_name, title, category, status, priority, due_date, memo, next_action)
  values (v_owner, v_name, p_title, coalesce(nullif(p_category,''),'개인적인기록'),
          coalesce(nullif(p_status,''),'예정'), coalesce(nullif(p_priority,''),'보통'),
          p_due_date, p_memo, p_next_action)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.ai_update_note(
  p_id uuid, p_title text default null, p_memo text default null,
  p_status text default null, p_priority text default null,
  p_due_date date default null, p_next_action text default null)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.hitop_ai_require();
  update public.private_notes set
     title       = coalesce(nullif(btrim(p_title),''), title),
     memo        = coalesce(p_memo, memo),
     status      = coalesce(nullif(p_status,''), status),
     priority    = coalesce(nullif(p_priority,''), priority),
     due_date    = coalesce(p_due_date, due_date),
     next_action = coalesce(p_next_action, next_action)
   where id = p_id;
  if not found then raise exception '개인일지를 찾지 못했습니다'; end if;
end $$;

-- 매물 새로 접수 (원본 매물표가 아니라 '매물 접수함'에 들어감 → 대표님이 확인 후 등록)
create or replace function public.ai_add_listing_intake(
  p_title text, p_address text default null, p_category1 text default null,
  p_category2 text default null, p_deal_type text default null,
  p_sale_price text default null, p_deposit text default null,
  p_monthly_rent text default null, p_area_m2 numeric default null,
  p_floor_info text default null, p_detail text default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_name text := public.hitop_ai_require(); v_id uuid;
begin
  if coalesce(btrim(p_title),'') = '' then raise exception '매물 제목이 필요합니다'; end if;
  insert into public.listing_intakes(status, category1, category2, deal_type, title, address,
         sale_price, deposit, monthly_rent, area_m2, floor_info, detail_description, ai_confidence_note)
  values ('pending', p_category1, p_category2, p_deal_type, p_title, p_address,
          p_sale_price, p_deposit, p_monthly_rent, p_area_m2, p_floor_info,
          public.hitop_mask_phones(p_detail),
          '[' || v_name || '] ' || coalesce(p_note,''))
  returning id into v_id;
  return v_id;
end $$;

-- 실행 권한: 로그인한 계정만 (함수 안에서 AI 출입증을 다시 확인)
revoke all on function public.ai_whoami(), public.ai_add_diary(text,text,date,text,text,date),
  public.ai_set_diary_status(uuid,text), public.ai_add_schedule(text,date,time,text),
  public.ai_set_schedule_done(uuid,boolean),
  public.ai_add_note(text,text,text,text,text,date,text),
  public.ai_update_note(uuid,text,text,text,text,date,text),
  public.ai_add_listing_intake(text,text,text,text,text,text,text,text,numeric,text,text,text),
  public.hitop_ai_require(), public.is_hitop_ai_agent(), public.hitop_ai_agent_name()
  from public, anon;
grant execute on function public.ai_whoami(), public.ai_add_diary(text,text,date,text,text,date),
  public.ai_set_diary_status(uuid,text), public.ai_add_schedule(text,date,time,text),
  public.ai_set_schedule_done(uuid,boolean),
  public.ai_add_note(text,text,text,text,text,date,text),
  public.ai_update_note(uuid,text,text,text,text,date,text),
  public.ai_add_listing_intake(text,text,text,text,text,text,text,text,numeric,text,text,text),
  public.hitop_ai_require(), public.is_hitop_ai_agent(), public.hitop_ai_agent_name()
  to authenticated;

-- ==========================================================================
-- AI 출입증 발급 (Supabase 대시보드에서 계정을 만든 뒤 실행)
--   insert into public.hitop_ai_agents(user_id, name)
--   select id, '피클' from auth.users where email = 'hh720403+pickle@gmail.com';
-- 출입증 회수:  update public.hitop_ai_agents set active = false where name = '피클';
-- ==========================================================================
-- ROLLBACK (AI 작업창 전체 걷어내기)
--   drop view if exists public.ai_listings, public.ai_work_diary, public.ai_consultations,
--                       public.ai_schedules, public.ai_private_notes;
--   drop function if exists public.ai_whoami(), public.ai_add_diary(text,text,date,text,text,date),
--     public.ai_set_diary_status(uuid,text), public.ai_add_schedule(text,date,time,text),
--     public.ai_set_schedule_done(uuid,boolean), public.ai_add_note(text,text,text,text,text,date,text),
--     public.ai_update_note(uuid,text,text,text,text,date,text),
--     public.ai_add_listing_intake(text,text,text,text,text,text,text,text,numeric,text,text,text),
--     public.hitop_ai_require(), public.hitop_mask_name(text), public.hitop_mask_phones(text);
--   drop function if exists public.is_hitop_ai_agent(), public.hitop_ai_agent_name();
--   drop table if exists public.hitop_ai_agents;
-- ==========================================================================
