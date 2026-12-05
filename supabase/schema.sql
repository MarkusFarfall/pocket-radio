-- ============================================================================
-- Pocket Radio — схема Supabase (Логин + Пароль без почтовых писем)
-- Выполните целиком в Supabase → SQL Editor. Скрипт идемпотентен (можно запускать повторно).
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

-- 1. Профили (логин, имя и цвет аватара; создаются автоматически при регистрации)
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  login        text,
  display_name text,
  avatar       text,
  hue          int  default 20,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.profiles add column if not exists login text;
alter table public.profiles add column if not exists avatar text;

-- Бэкфилл: у всех ранее зарегистрированных по почте пользователей их прежний email становится логином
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

-- Закрытая таблица хешей одноразовых кодов восстановления (нет политик прямого чтения из REST)
create table if not exists public.user_recovery_keys (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  code_hash  text not null,
  updated_at timestamptz not null default now()
);
alter table public.user_recovery_keys enable row level security;

-- 2. Снимок данных пользователя (ручной бэкап / совместимость) ------------------
create table if not exists public.user_data (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  data       jsonb       not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 3. Row Level Security: каждый видит и меняет только свои строки ----------------
alter table public.profiles  enable row level security;
alter table public.user_data enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
drop policy if exists "profiles_insert_own" on public.profiles;
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_select_own" on public.profiles for select using (auth.uid() = id);
create policy "profiles_insert_own" on public.profiles for insert with check (auth.uid() = id);
create policy "profiles_update_own" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "user_data_all_own" on public.user_data;
create policy "user_data_all_own" on public.user_data
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 3b. Синхронизация аккаунта: документы -----------------------------------------
create table if not exists public.sync_docs (
  user_id    uuid not null references auth.users (id) on delete cascade,
  key        text not null,
  data       jsonb,
  deleted    boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);
create index if not exists sync_docs_updated_idx on public.sync_docs (user_id, updated_at);

create or replace function public.sync_docs_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists sync_docs_touch on public.sync_docs;
create trigger sync_docs_touch
  before insert or update on public.sync_docs
  for each row execute function public.sync_docs_touch();

alter table public.sync_docs enable row level security;
drop policy if exists "sync_docs_all_own" on public.sync_docs;
create policy "sync_docs_all_own" on public.sync_docs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 4. Автоподтверждение технических логинов и автосоздание профиля ----------------
create or replace function public.autoconfirm_login_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  -- Для входа только по логину без почты подтверждаем запись автоматически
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
  insert into public.profiles (id, login, display_name, avatar, hue)
  values (
    new.id,
    v_login,
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'login'), ''),
      split_part(new.email, '@', 1)
    ),
    nullif(trim(new.raw_user_meta_data ->> 'avatar'), ''),
    coalesce((new.raw_user_meta_data ->> 'hue')::int, 20)
  )
  on conflict (id) do update
    set login        = coalesce(nullif(public.profiles.login, ''), excluded.login),
        display_name = coalesce(nullif(public.profiles.display_name, ''), excluded.display_name),
        avatar       = coalesce(excluded.avatar, public.profiles.avatar);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 4b. Коды восстановления пароля без email (16 символов, bcrypt через pgcrypto) --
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

-- 5. Удаление собственного аккаунта (вызывается из приложения через RPC) --------
create or replace function public.delete_my_account()
returns void
language sql
security definer
set search_path = public, auth
as $$
  delete from auth.users where id = auth.uid();
$$;

revoke all on function public.delete_my_account() from public;
revoke all on function public.delete_my_account() from anon;
grant execute on function public.delete_my_account() to authenticated;
