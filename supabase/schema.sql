create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('income', 'expense', 'transfer', 'goal_contribution')),
  wallet text not null check (wallet in ('mpesa', 'cash')),
  to_wallet text check (to_wallet in ('mpesa', 'cash')),
  fee numeric(12,2) not null default 0,
  item text not null,
  amount numeric(12,2) not null check (amount > 0),
  category text not null,
  tx_date date not null,
  recurring_id uuid,
  created_at timestamptz not null default now()
);

create table if not exists public.recurring_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  amount numeric(12,2) not null check (amount > 0),
  type text not null check (type in ('income', 'expense')),
  wallet text not null check (wallet in ('mpesa', 'cash')),
  category text not null,
  frequency text not null check (frequency in ('daily', 'weekly', 'monthly')),
  next_due_date date not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.budgets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  overall_budget numeric(12,2) not null default 35000,
  category_budgets jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.loans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  lender text not null,
  principal numeric(12,2) not null check (principal > 0),
  fees numeric(12,2) not null default 0,
  repaid numeric(12,2) not null default 0,
  due_date date,
  status text not null default 'active' check (status in ('active', 'paid')),
  created_at timestamptz not null default now()
);

create table if not exists public.savings_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  target_amount numeric(12,2) not null check (target_amount > 0),
  saved_amount numeric(12,2) not null default 0,
  target_date date,
  created_at timestamptz not null default now()
);

-- 365 adaptive savings tracker (merged from the savings tracker app)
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

alter table public.transactions enable row level security;
alter table public.recurring_rules enable row level security;
alter table public.budgets enable row level security;
alter table public.loans enable row level security;
alter table public.savings_goals enable row level security;
alter table public.savings_config enable row level security;
alter table public.savings_entries enable row level security;

create policy "Own transactions" on public.transactions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Own recurring_rules" on public.recurring_rules
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Own budgets" on public.budgets
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Own loans" on public.loans
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Own savings_goals" on public.savings_goals
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Own savings_config" on public.savings_config
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Own savings_entries" on public.savings_entries
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Table privileges. RLS policies only filter rows that the role is already
-- allowed to touch, so these grants are required or every request fails
-- with 42501 "permission denied for table ...".
grant usage on schema public to anon, authenticated;

grant select, insert, update, delete on public.transactions    to authenticated;
grant select, insert, update, delete on public.recurring_rules to authenticated;
grant select, insert, update, delete on public.budgets         to authenticated;
grant select, insert, update, delete on public.loans           to authenticated;
grant select, insert, update, delete on public.savings_goals   to authenticated;
grant select, insert, update, delete on public.savings_config  to authenticated;
grant select, insert, update, delete on public.savings_entries to authenticated;

alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;