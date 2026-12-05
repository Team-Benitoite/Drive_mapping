-- Run once for both new and existing projects, before deploying the login page.
begin;

create schema if not exists private;
create table if not exists private.login_handoffs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  wait_key uuid not null unique,
  confirm_key uuid unique,
  auth_code text,
  expires_at timestamptz not null
);
alter table private.login_handoffs enable row level security;
revoke all on private.login_handoffs from public, anon, authenticated;

create or replace function public.begin_login_handoff()
returns uuid language sql security definer set search_path = '' as $$
  insert into private.login_handoffs (user_id, wait_key, expires_at)
  values (auth.uid(), gen_random_uuid(), now() + interval '15 minutes')
  on conflict (user_id) do update set wait_key = excluded.wait_key,
    confirm_key = null, auth_code = null, expires_at = excluded.expires_at
  returning wait_key;
$$;

create or replace function public.prepare_login_email(p_wait_key uuid)
returns uuid language sql security definer set search_path = '' as $$
  update private.login_handoffs set confirm_key = gen_random_uuid(), auth_code = null
  where wait_key = p_wait_key and expires_at > now()
  returning confirm_key;
$$;

create or replace function public.confirm_login_email(p_confirm_key uuid, p_auth_code text)
returns boolean language sql security definer set search_path = '' as $$
  with confirmed as (
    update private.login_handoffs set auth_code = p_auth_code
    where confirm_key = p_confirm_key and expires_at > now()
      and length(p_auth_code) between 1 and 512 and (auth_code is null or auth_code = p_auth_code)
    returning 1
  ) select exists(select from confirmed);
$$;

create or replace function public.read_login_handoff(p_wait_key uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare code text;
begin
  select auth_code into code from private.login_handoffs
    where wait_key = p_wait_key and expires_at > now();
  if not found then
    raise exception using errcode = 'P0002', message = 'Login attempt expired or replaced';
  end if;
  return code;
end;
$$;

create or replace function public.end_login_handoff(p_wait_key uuid)
returns void language sql security definer set search_path = '' as $$
  delete from private.login_handoffs where wait_key = p_wait_key;
$$;

revoke all on function public.begin_login_handoff() from public, anon, authenticated;
grant execute on function public.begin_login_handoff() to authenticated;
revoke all on function public.prepare_login_email(uuid), public.confirm_login_email(uuid, text),
  public.read_login_handoff(uuid), public.end_login_handoff(uuid) from public;
grant execute on function public.prepare_login_email(uuid), public.confirm_login_email(uuid, text),
  public.read_login_handoff(uuid), public.end_login_handoff(uuid) to anon, authenticated;
commit;
