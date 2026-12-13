-- ============================================================================
-- READ-ONLY DIAGNOSTIC for "permission denied for table ..." (code 42501)
-- Run this whole file in the Supabase SQL Editor and send back the result
-- table. It changes nothing.
--
-- Important: check that the project in the dashboard URL is the same one the
-- app uses. The app points at project ref: sijyiyldcizwjtxlzhsy
-- ============================================================================

-- 1. Which database and role is the SQL Editor using?
select current_database() as database_name,
       current_user      as sql_editor_role,
       current_setting('server_version') as postgres_version;

-- 2. Which tables exist in the public schema, who owns them, is RLS on?
select tablename            as table_name,
       tableowner           as owner,
       rowsecurity          as rls_enabled
from pg_tables
where schemaname = 'public'
order by tablename;

-- 3. Which roles have which table privileges? (this is the key result)
select table_name,
       grantee,
       string_agg(privilege_type, ', ' order by privilege_type) as privileges
from information_schema.role_table_grants
where table_schema = 'public'
  and grantee in ('anon', 'authenticated', 'service_role')
group by table_name, grantee
order by table_name, grantee;

-- 4. Do the RLS policies exist?
select tablename as table_name,
       policyname as policy_name,
       cmd,
       roles
from pg_policies
where schemaname = 'public'
order by tablename, policyname;
