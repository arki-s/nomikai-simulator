-- Authの本人IDと私有プロフィールを1対1で結び付ける。
-- 初回登録の処理は後続で実装するため、通常利用者へのINSERTは許可しない。
create table public.profiles (
  id uuid primary key references auth.users(id),
  display_name text not null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_display_name_check
    check (char_length(display_name) <= 40 and display_name ~ '[^[:space:]　]'),
  constraint profiles_status_check
    check (status in ('active', 'suspended', 'withdrawn'))
);

-- 退会時の削除方針は未確定なので、Auth削除時の連鎖削除は行わない。
-- 更新日時はDB側で付与し、利用者に列の更新権限を渡さない。
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create function private.set_profiles_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.statement_timestamp();
  return new;
end;
$$;

revoke all on function private.set_profiles_updated_at() from public, anon, authenticated;

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function private.set_profiles_updated_at();

alter table public.profiles enable row level security;

-- RLSで対象行を制限し、列権限でも状態・ID・日時の変更を拒否する。
-- Supabaseの既定GRANTに依存せず、通常ロールに必要な権限だけを付与する。
revoke all on table public.profiles from public, anon, authenticated;
grant select on table public.profiles to authenticated;
grant update (display_name) on table public.profiles to authenticated;

create policy profiles_select_own
on public.profiles
for select
to authenticated
using (id = (select auth.uid()));

-- 停止・退会済みでも本人は状態を確認できるが、編集・自己復帰はさせない。
create policy profiles_update_own_active
on public.profiles
for update
to authenticated
using (id = (select auth.uid()) and status = 'active')
with check (id = (select auth.uid()) and status = 'active');
