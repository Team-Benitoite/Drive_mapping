-- Apply after login-handoff.sql. This migration updates functions and owner-scoped storage permissions.
begin;

-- Only a new registration that supplied both secrets can claim its relay.
-- User metadata contains their digest, never the keys or an email approval code.
create or replace function public.claim_signup_handoff(p_user_id uuid, p_wait_key uuid, p_confirm_key uuid)
returns boolean language sql security definer set search_path = '' as $$
  with claimed as (
    insert into private.login_handoffs(user_id, wait_key, confirm_key, expires_at)
    select id, p_wait_key, p_confirm_key, now() + interval '15 minutes' from auth.users
    where id = p_user_id and created_at > now() - interval '15 minutes'
      and raw_user_meta_data->>'signup_proof' =
        encode(sha256(convert_to(p_wait_key::text || ':' || p_confirm_key::text, 'UTF8')), 'hex')
    on conflict (user_id) do nothing
    returning 1
  ) select exists(select from claimed) or exists(
    select from private.login_handoffs where user_id = p_user_id
      and wait_key = p_wait_key and confirm_key = p_confirm_key and expires_at > now()
  );
$$;
revoke all on function public.claim_signup_handoff(uuid,uuid,uuid) from public;
grant execute on function public.claim_signup_handoff(uuid,uuid,uuid) to anon, authenticated;

-- Allow deletion of new uploads (owner_id) and older uploads (owner).
alter policy "Users can delete their own route photos" on storage.objects to authenticated
  using (bucket_id = 'route-photos' and (owner_id = auth.uid()::text or owner = auth.uid()));
alter policy "Users can delete their own profile icons" on storage.objects to authenticated
  using (bucket_id = 'profile-icons' and (owner_id = auth.uid()::text or owner = auth.uid()));

-- The Storage API must remove file contents before deleting the owning user.
create or replace function public.list_my_account_files()
returns table(bucket_id text, name text)
language sql stable security definer set search_path = '' as $$
  select o.bucket_id, o.name from storage.objects o
  where o.bucket_id in ('route-photos','profile-icons')
    and (o.owner_id = auth.uid()::text or o.owner = auth.uid())
  order by o.bucket_id, o.name limit 100;
$$;
revoke all on function public.list_my_account_files() from public, anon;
grant execute on function public.list_my_account_files() to authenticated;

create or replace function public.delete_user()
returns void language plpgsql security definer set search_path = '' as $$
declare caller uuid := auth.uid();
begin
  if caller is null then raise exception 'ログインが必要です。'; end if;
  if exists(select from public.list_my_account_files()) then
    raise exception '削除する写真が残っています。もう一度お試しください。';
  end if;
  -- The application's foreign keys cascade from auth.users in the same transaction.
  delete from auth.users where id = caller;
end;
$$;
revoke all on function public.delete_user() from public, anon;
grant execute on function public.delete_user() to authenticated;
commit;
