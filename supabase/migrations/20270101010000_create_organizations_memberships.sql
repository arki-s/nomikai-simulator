-- 会社と本人の所属は独立して管理する。社名は重複可、本人は複数社に所属可。
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Agent名と同様、不可視文字だけの値を拒否する。可視文字との組合せは保持。
  constraint organizations_name_check check (
    char_length(name) <= 100 and name collate "C" ~ U&'[^\0001-\0020\007f-\00a0\00ad\034f\061c\115f-\1160\1680\17b4-\17b5\180b-\180f\2000-\200f\2028-\202f\205f-\206f\3000\3164\fe00-\fe0f\feff\ffa0\fff0-\fff8\+01bca0-\+01bca3\+01d173-\+01d17a\+0e0000-\+0e0fff]'
  ),
  constraint organizations_status_check check (status in ('active', 'suspended', 'archived'))
);

create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  user_id uuid not null references public.profiles(id),
  display_name text not null,
  role text not null default 'member',
  status text not null default 'active',
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint memberships_display_name_check check (
    char_length(display_name) <= 40 and display_name collate "C" ~ U&'[^\0001-\0020\007f-\00a0\00ad\034f\061c\115f-\1160\1680\17b4-\17b5\180b-\180f\2000-\200f\2028-\202f\205f-\206f\3000\3164\fe00-\fe0f\feff\ffa0\fff0-\fff8\+01bca0-\+01bca3\+01d173-\+01d17a\+0e0000-\+0e0fff]'
  ),
  constraint memberships_role_check check (role in ('owner', 'admin', 'member')),
  constraint memberships_status_check check (status in ('active', 'suspended', 'left')),
  constraint memberships_left_at_check check (
    (status = 'left' and left_at is not null and left_at >= joined_at)
    or (status <> 'left' and left_at is null)
  ),
  constraint memberships_organization_user_unique unique (organization_id, user_id),
  -- 後続の招待及び会社別Agent設定が会社や本人を取り違えないよう複合FKを張れるようにする。
  constraint memberships_id_organization_unique unique (id, organization_id),
  constraint memberships_id_user_unique unique (id, user_id)
);
create index memberships_user_id_idx on public.memberships(user_id);
-- 最大1人の有効ownerを保証。最後のownerの保護は後続の専用処理で行う。
create unique index memberships_one_active_owner_idx on public.memberships(organization_id)
where role = 'owner' and status = 'active';

create function private.set_organization_updated_at()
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
revoke all on function private.set_organization_updated_at() from public, anon, authenticated;
create trigger organizations_set_updated_at before update on public.organizations
for each row execute function private.set_organization_updated_at();
create trigger memberships_set_updated_at before update on public.memberships
for each row execute function private.set_organization_updated_at();

-- RLSから所属自身を参照すると再帰するため、非公開の固定パス関数に切り出す。
-- 取得するのは認証された本人の当該社での有効な役割だけ。対象本人IDや役割は引数にしない。
create function private.active_organization_role(p_organization_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select m.role
  from public.memberships m
  join public.organizations o on o.id = m.organization_id
  join public.profiles p on p.id = m.user_id
  where m.organization_id = p_organization_id
    and m.user_id = auth.uid()
    and m.status = 'active'
    and o.status = 'active'
    and p.status = 'active';
$$;
revoke all on function private.active_organization_role(uuid) from public, anon, authenticated;
grant execute on function private.active_organization_role(uuid) to authenticated;

alter table public.organizations enable row level security;
alter table public.memberships enable row level security;
revoke all on table public.organizations, public.memberships from public, anon, authenticated;
grant select on table public.organizations, public.memberships to authenticated;
grant update (name) on table public.organizations to authenticated;

create policy organizations_select_active_member on public.organizations for select to authenticated
using (private.active_organization_role(id) is not null);
create policy organizations_update_active_manager on public.organizations for update to authenticated
using (private.active_organization_role(id) in ('owner', 'admin'))
with check (private.active_organization_role(id) in ('owner', 'admin'));

-- 自分の所属履歴は本人に残す。有効な同社管理者だけが当該社の所属を確認できる。
-- 一般社員向け名簿は後続の必要項目だけ返す専用経路で提供する。
create policy memberships_select_own_or_active_manager on public.memberships for select to authenticated
using (
  user_id = (select auth.uid())
  or private.active_organization_role(organization_id) in ('owner', 'admin')
);

-- 作成とowner登録、招待、役割変更・脱退は後続の専用処理へ。
-- 直接のINSERT/UPDATE/DELETEを許可せず、自己昇格・役割変更・所属の付替えを防止。
