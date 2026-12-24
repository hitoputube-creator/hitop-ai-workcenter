-- 나두한다 AI 작업실(ai-dreamteam.html): 주제 하나 = 한 줄.
-- 글자와 상태만 저장한다. 영상·이미지는 구글 드라이브에 두고 파일 ID만 적는다.
create table if not exists public.nadu_contents (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  topic text not null,
  status text not null default 'making' check (status in ('making','ready','done','archived')),
  reason text not null default '',
  worker text not null default '클로드',
  work_note text not null default '',
  checked_on date,
  video jsonb not null default '{}'::jsonb,
  threads jsonb not null default '{}'::jsonb,
  blog jsonb not null default '{}'::jsonb,
  sources jsonb not null default '[]'::jsonb,
  channels jsonb not null default '{}'::jsonb,
  rewrite_hint text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  done_at timestamptz
);
create index if not exists nadu_contents_status_idx on public.nadu_contents (status, updated_at desc);
alter table public.nadu_contents enable row level security;
drop policy if exists "admin all nadu contents" on public.nadu_contents;
create policy "admin all nadu contents" on public.nadu_contents for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.nadu_contents from anon;
grant select, insert, update, delete on public.nadu_contents to authenticated;
