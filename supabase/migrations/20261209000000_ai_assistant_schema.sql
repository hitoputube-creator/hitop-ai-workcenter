-- 하이탑 AI 비서 챗봇 스키마 (신규 테이블·컬럼 추가 전용, 기존 데이터 삭제·변경 없음)
-- 대상 프로젝트: xaxbkdnrzsghsabkdvzj (하이탑)

begin;

-- 1. AI 비서 작업 로그 (변경 전/후 스냅샷 → 되돌리기 지원)
create table if not exists public.ai_assistant_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid default auth.uid(),
  user_email text,
  user_message text not null,
  action_type text not null,
  summary text not null,
  target_table text not null,
  target_id text,
  before_data jsonb,
  after_data jsonb,
  reverted_at timestamptz,
  reverted_by_log_id uuid references public.ai_assistant_logs(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists ai_assistant_logs_created_idx
  on public.ai_assistant_logs (created_at desc);
create index if not exists ai_assistant_logs_target_idx
  on public.ai_assistant_logs (target_table, target_id);

alter table public.ai_assistant_logs enable row level security;
revoke all on public.ai_assistant_logs from anon, authenticated;
grant select, insert, update on public.ai_assistant_logs to authenticated;

drop policy if exists admin_ai_assistant_logs on public.ai_assistant_logs;
create policy admin_ai_assistant_logs on public.ai_assistant_logs
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- 2. AI 비서 설정 (건물 별칭, 미리 알림 시점, 브리핑·텔레그램 설정)
create table if not exists public.ai_assistant_settings (
  key text primary key,
  aliases jsonb not null default '{"남광":"남광하우스토리"}'::jsonb,
  alert_rules jsonb not null default '{"balance_days":[3,1,0],"mid_payment_days":[3,1,0],"ad_end_days":[3],"warn_completed_live_ads":true,"telegram_enabled":false,"briefing_auto":true}'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);

drop trigger if exists ai_assistant_settings_updated_at on public.ai_assistant_settings;
create trigger ai_assistant_settings_updated_at
  before update on public.ai_assistant_settings
  for each row execute function public.set_updated_at();

alter table public.ai_assistant_settings enable row level security;
revoke all on public.ai_assistant_settings from anon, authenticated;
grant select, insert, update on public.ai_assistant_settings to authenticated;

drop policy if exists admin_ai_assistant_settings on public.ai_assistant_settings;
create policy admin_ai_assistant_settings on public.ai_assistant_settings
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

insert into public.ai_assistant_settings (key)
values ('default')
on conflict (key) do nothing;

-- 3. 계약관리 중도금 컬럼 추가 (기존 데이터 무영향, nullable)
alter table public.contracts
  add column if not exists mid_payment_date date,
  add column if not exists mid_payment_amount text;

create index if not exists contracts_mid_payment_date_idx
  on public.contracts (mid_payment_date)
  where deleted_at is null;

-- 4. 고객-매물 연결 테이블 (매물·고객 삭제 시에도 안내 이력 보존: ON DELETE SET NULL)
create table if not exists public.customer_listing_links (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customers(id) on delete set null,
  listing_id text references public.listings(id) on delete set null,
  customer_name_snapshot text,
  listing_title_snapshot text,
  linked_at date not null default ((now() at time zone 'Asia/Seoul')::date),
  status text not null default '후보' check (status in ('후보','안내함','관심','거절')),
  memo text,
  diary_id uuid references public.work_diary(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists customer_listing_links_active_pair_idx
  on public.customer_listing_links (customer_id, listing_id)
  where customer_id is not null and listing_id is not null;
create index if not exists customer_listing_links_customer_idx
  on public.customer_listing_links (customer_id);
create index if not exists customer_listing_links_listing_idx
  on public.customer_listing_links (listing_id);

drop trigger if exists customer_listing_links_updated_at on public.customer_listing_links;
create trigger customer_listing_links_updated_at
  before update on public.customer_listing_links
  for each row execute function public.set_updated_at();

alter table public.customer_listing_links enable row level security;
revoke all on public.customer_listing_links from anon, authenticated;
grant select, insert, update, delete on public.customer_listing_links to authenticated;

drop policy if exists admin_customer_listing_links on public.customer_listing_links;
create policy admin_customer_listing_links on public.customer_listing_links
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

commit;
