-- ============================================================================
-- Миграция: переход на вход строго по Логину + Паролю (без email-писем)
-- Существующие пользователи, зарегистрированные по почте, сохраняют свой прежний
-- email в качестве логина (public.profiles.login).
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

alter table public.profiles add column if not exists login text;

insert into public.profiles (id, login, display_name, hue)
select
  u.id,
  coalesce(nullif(trim(u.raw_user_meta_data ->> 'login'), ''), lower(u.email)),
  coalesce(
    nullif(trim(u.raw_user_meta_data ->> 'display_name'), ''),
    nullif(trim(u.raw_user_meta_data ->> 'login'), ''),
    split_part(u.email, '@', 1)
  ),
  coalesce((u.raw_user_meta_data ->> 'hue')::int, 20)
from auth.users u
on conflict (id) do update
  set login = coalesce(nullif(public.profiles.login, ''), excluded.login);

create unique index if not exists profiles_login_lower_idx
  on public.profiles (lower(login))
  where login is not null;

create table if not exists public.user_recovery_keys (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  code_hash  text not null,
  updated_at timestamptz not null default now()
);
alter table public.user_recovery_keys enable row level security;

create or replace function public.autoconfirm_login_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if new.email is not null and new.email ilike '%@login.pocketradio.app' then
    new.email_confirmed_at := coalesce(new.email_confirmed_at, now());
  end if;
  return new;
end;
$$;

drop trigger if exists before_auth_user_autoconfirm on auth.users;
create trigger before_auth_user_autoconfirm
  before insert on auth.users
  for each row execute function public.autoconfirm_login_user();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_login text;
begin
  v_login := coalesce(nullif(trim(new.raw_user_meta_data ->> 'login'), ''), lower(new.email));
  insert into public.profiles (id, login, display_name, hue)
  values (
    new.id,
    v_login,
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'login'), ''),
      split_part(new.email, '@', 1)
    ),
    coalesce((new.raw_user_meta_data ->> 'hue')::int, 20)
  )
  on conflict (id) do update
    set login        = coalesce(nullif(public.profiles.login, ''), excluded.login),
        display_name = coalesce(nullif(public.profiles.display_name, ''), excluded.display_name);
  return new;
end;
$$;

create or replace function public.set_my_recovery_code(p_code text)
returns void
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  v_uid   uuid := auth.uid();
  v_clean text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if v_uid is null then
    raise exception 'unauthorized';
  end if;
  if length(v_clean) < 16 then
    raise exception 'invalid_recovery_code';
  end if;
  insert into public.user_recovery_keys (user_id, code_hash, updated_at)
  values (v_uid, crypt(v_clean, gen_salt('bf')), now())
  on conflict (user_id) do update
    set code_hash  = excluded.code_hash,
        updated_at = now();
end;
$$;

revoke all on function public.set_my_recovery_code(text) from public;
revoke all on function public.set_my_recovery_code(text) from anon;
grant execute on function public.set_my_recovery_code(text) to authenticated;

create or replace function public.reset_password_with_recovery_code(
  p_login        text,
  p_auth_email   text,
  p_code         text,
  p_new_password text
)
returns void
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  v_uid   uuid;
  v_hash  text;
  v_clean text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if length(coalesce(p_new_password, '')) < 8 or length(v_clean) < 16 then
    raise exception 'invalid_recovery_code';
  end if;

  select u.id, k.code_hash
    into v_uid, v_hash
    from auth.users u
    left join public.profiles p on p.id = u.id
    join public.user_recovery_keys k on k.user_id = u.id
   where lower(p.login) = lower(trim(coalesce(p_login, '')))
      or lower(u.email) = lower(trim(coalesce(p_auth_email, '')))
      or lower(u.email) = lower(trim(coalesce(p_login, '')))
   limit 1;

  if v_uid is null or v_hash is null or v_hash <> crypt(v_clean, v_hash) then
    raise exception 'invalid_recovery_code';
  end if;

  update auth.users
     set encrypted_password = crypt(p_new_password, gen_salt('bf')),
         updated_at         = now()
   where id = v_uid;

  delete from public.user_recovery_keys where user_id = v_uid;
end;
$$;

revoke all on function public.reset_password_with_recovery_code(text, text, text, text) from public;
grant execute on function public.reset_password_with_recovery_code(text, text, text, text) to anon, authenticated;
