-- ============================================================================
-- 365 Adaptive Savings Tracker -> merged into PesaPulse
-- Run this whole file once in the Supabase dashboard -> SQL Editor.
-- It is safe to run more than once.
-- ============================================================================

create table if not exists public.savings_config (
  user_id uuid primary key references auth.users(id) on delete cascade,
  year int not null,
  mode text not null default 'forward' check (mode in ('forward', 'reverse')),
  currency text not null default 'KES' check (currency in ('KES', 'USD', 'EUR', 'GBP')),
  unit numeric(12,2) not null default 10 check (unit > 0),
  ref_date date not null,
  catchup_window int not null default 14,
  updated_at timestamptz not null default now()
);

create table if not exists public.savings_entries (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  amount numeric(12,2) not null default 0 check (amount >= 0),
  note text not null default '',
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);

alter table public.savings_config enable row level security;
alter table public.savings_entries enable row level security;

drop policy if exists "Own savings_config" on public.savings_config;
create policy "Own savings_config" on public.savings_config
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Own savings_entries" on public.savings_entries;
create policy "Own savings_entries" on public.savings_entries
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.savings_config  to authenticated;
grant select, insert, update, delete on public.savings_entries to authenticated;

alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;
