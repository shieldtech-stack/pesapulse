-- ============================================================================
-- FIX: "Loading data failed: permission denied for table transactions"
--      (Postgres code 42501)
--
-- Cause: the tables exist and the RLS policies are correct, but the
-- `authenticated` role was never granted table privileges. RLS can only
-- filter rows that a role is already allowed to touch, so every request
-- fails before RLS runs.
--
-- Why the earlier version did not help:
--   A plain `grant ... on public.savings_config` fails when that table does
--   not exist yet. The Supabase SQL Editor sends the whole file as one
--   transaction, so one failing line rolls back every grant before it.
--   This version skips tables that do not exist and never fails.
--
-- Run this whole file once in the Supabase dashboard -> SQL Editor:
-- https://supabase.com/dashboard/project/sijyiyldcizwjtxlzhsy/sql/new
-- It is safe to run more than once.
-- ============================================================================

grant usage on schema public to anon, authenticated;

do $$
declare
  t text;
  tbls text[] := array[
    'transactions',
    'recurring_rules',
    'budgets',
    'loans',
    'savings_goals',
    'savings_config',
    'savings_entries'
  ];
begin
  foreach t in array tbls loop
    if to_regclass('public.' || t) is null then
      raise notice 'Skipped public.% (table does not exist)', t;
      continue;
    end if;

    execute format(
      'grant select, insert, update, delete on public.%I to authenticated', t
    );
    raise notice 'Granted on public.%', t;
  end loop;
end
$$;

-- Keep the same rights for tables created later in this schema.
alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;

alter default privileges in schema public
  grant usage, select on sequences to authenticated;

-- RLS still keeps every user's rows private (policies use auth.uid() = user_id).

-- ----------------------------------------------------------------------------
-- CHECK: every existing table must show all four privileges for authenticated.
-- ----------------------------------------------------------------------------
select g.table_name,
       g.grantee,
       string_agg(g.privilege_type, ', ' order by g.privilege_type) as privileges
from information_schema.role_table_grants g
where g.table_schema = 'public'
  and g.grantee = 'authenticated'
  and g.table_name in ('transactions', 'recurring_rules', 'budgets', 'loans',
                       'savings_goals', 'savings_config', 'savings_entries')
group by g.table_name, g.grantee
order by g.table_name;
