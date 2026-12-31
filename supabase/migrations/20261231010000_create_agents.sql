-- 本人所有のAgent。所属は一切要求しない。外部Agentは後続の設計・実装で解禁する。
create table public.agents (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.profiles(id),
  name text not null,
  agent_type text not null default 'internal',
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- JSのUnicodeコードポイント数・空白/Default_Ignorable_Code_Point/Control判定に揃える。
  -- C照合でコードポイント範囲を固定し、見える文字とともに使うZWJ等は保持する。
  constraint agents_name_check check (
    char_length(name) <= 40
    and name = btrim(name, U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff')
    and name collate "C" ~ U&'[^\0001-\0020\007f-\00a0\00ad\034f\061c\115f-\1160\1680\17b4-\17b5\180b-\180f\2000-\200f\2028-\202f\205f-\206f\3000\3164\fe00-\fe0f\feff\ffa0\fff0-\fff8\+01bca0-\+01bca3\+01d173-\+01d17a\+0e0000-\+0e0fff]'
  ),
  constraint agents_type_check check (agent_type = 'internal'),
  constraint agents_status_check check (status in ('active', 'disabled', 'archived')),
  -- 後続の会社別設定でAgentと本人の複合FKを参照できるようにする。
  constraint agents_id_owner_unique unique (id, owner_user_id)
);
create index agents_owner_user_id_idx on public.agents(owner_user_id);

-- 1体1設定。削除・退会時の保持方針は未決なので連鎖削除は設定しない。
create table public.agent_profiles (
  agent_id uuid primary key references public.agents(id),
  speaking_style text not null default '',
  alcohol_policy text not null,
  avatar_key text,
  self_introduction text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint agent_profiles_speaking_style_check check (
    char_length(speaking_style) <= 200
    and speaking_style = btrim(speaking_style, U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff')
  ),
  constraint agent_profiles_alcohol_policy_check check (alcohol_policy in ('allowed', 'non_alcohol_only')),
  constraint agent_profiles_self_introduction_check check (char_length(self_introduction) <= 500)
);

-- 日時はDB管理。トリガー関数の直接実行権限は付与しない。
create function private.set_agent_updated_at()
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
revoke all on function private.set_agent_updated_at() from public, anon, authenticated;
create trigger agents_set_updated_at before update on public.agents
for each row execute function private.set_agent_updated_at();
create trigger agent_profiles_set_updated_at before update on public.agent_profiles
for each row execute function private.set_agent_updated_at();

alter table public.agents enable row level security;
alter table public.agent_profiles enable row level security;
revoke all on table public.agents, public.agent_profiles from public, anon, authenticated;
grant select on table public.agents, public.agent_profiles to authenticated;
-- 所有者・ID・種別・状態・日時は変更させない。画像・紹介の編集は後続。
grant update (name) on table public.agents to authenticated;
grant update (speaking_style, alcohol_policy) on table public.agent_profiles to authenticated;

create policy agents_select_own on public.agents for select to authenticated
using (owner_user_id = (select auth.uid()));
create policy agents_update_own_active on public.agents for update to authenticated
using (
  owner_user_id = (select auth.uid()) and status = 'active'
  and exists (select 1 from public.profiles p where p.id = owner_user_id and p.status = 'active')
)
with check (
  owner_user_id = (select auth.uid()) and status = 'active'
  and exists (select 1 from public.profiles p where p.id = owner_user_id and p.status = 'active')
);

-- agentsの所有者情報にだけ依存し、相互参照によるRLS再帰を作らない。
create policy agent_profiles_select_own on public.agent_profiles for select to authenticated
using (exists (select 1 from public.agents a where a.id = agent_id and a.owner_user_id = (select auth.uid())));
create policy agent_profiles_update_own_active on public.agent_profiles for update to authenticated
using (exists (
  select 1 from public.agents a join public.profiles p on p.id = a.owner_user_id
  where a.id = agent_id and a.owner_user_id = (select auth.uid()) and a.status = 'active' and p.status = 'active'
))
with check (exists (
  select 1 from public.agents a join public.profiles p on p.id = a.owner_user_id
  where a.id = agent_id and a.owner_user_id = (select auth.uid()) and a.status = 'active' and p.status = 'active'
));

-- 登録は二表を一括で作る。型・所有者・状態は引数に含めず、本人IDはDBで決める。
create function private.create_own_agent(p_name text, p_speaking_style text, p_alcohol_policy text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  new_agent_id uuid;
  trim_chars constant text := U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff';
begin
  if caller is null then
    raise exception 'active profile required' using errcode = '42501';
  end if;
  -- プロフィール状態の同時変更と登録を直列化する。未所属でも作成できる。
  perform 1 from public.profiles p where p.id = caller and p.status = 'active' for share;
  if not found then
    raise exception 'active profile required' using errcode = '42501';
  end if;
  insert into public.agents (owner_user_id, name)
    values (caller, pg_catalog.btrim(p_name, trim_chars)) returning id into new_agent_id;
  insert into public.agent_profiles (agent_id, speaking_style, alcohol_policy)
    values (new_agent_id, pg_catalog.btrim(p_speaking_style, trim_chars), p_alcohol_policy);
  return new_agent_id;
end;
$$;

-- API公開スキーマには権限昇格しない入口だけを置く。DB側の明示権限で制御する。
create function public.create_own_agent(p_name text, p_speaking_style text, p_alcohol_policy text)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select private.create_own_agent(p_name, p_speaking_style, p_alcohol_policy);
$$;
revoke all on function private.create_own_agent(text, text, text) from public, anon, authenticated;
revoke all on function public.create_own_agent(text, text, text) from public, anon, authenticated;
grant execute on function private.create_own_agent(text, text, text) to authenticated;
grant execute on function public.create_own_agent(text, text, text) to authenticated;
