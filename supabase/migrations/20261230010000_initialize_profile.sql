-- 確認済みの本人だけが初回プロフィールを作れる。ID・状態は引数にしない。
-- Auth確認と初期化を分離することで、メール確認後に通信が途切れても再試行できる。
create function private.initialize_own_profile(p_display_name text)
returns table(id uuid, display_name text, status text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  normalized_name text := pg_catalog.regexp_replace(p_display_name, '^[[:space:]　]+|[[:space:]　]+$', '', 'g');
begin
  if caller is null or not exists (
    select 1 from auth.users u
    where u.id = caller and u.email is not null
      and u.email_confirmed_at is not null and u.is_anonymous is not true
  ) then
    raise exception 'confirmed identity required' using errcode = '42501';
  end if;
  if normalized_name is null or pg_catalog.char_length(normalized_name) > 40
     or normalized_name !~ '[^[:space:]　]' then
    raise exception 'invalid display name' using errcode = '22023';
  end if;

  -- PKで競合を解決し、再試行で既存の名前・状態・日時を上書きしない。
  insert into public.profiles as p (id, display_name)
  values (caller, normalized_name)
  on conflict on constraint profiles_pkey do nothing;

  return query select p.id, p.display_name, p.status
    from public.profiles p where p.id = caller;
end;
$$;

-- PostgRESTの公開スキーマには権限昇格しない入口だけを置く。
create function public.initialize_own_profile(p_display_name text)
returns table(id uuid, display_name text, status text)
language sql
security invoker
set search_path = ''
as $$
  select * from private.initialize_own_profile(p_display_name);
$$;

grant usage on schema private to authenticated;
revoke all on function private.initialize_own_profile(text) from public, anon, authenticated;
revoke all on function public.initialize_own_profile(text) from public, anon, authenticated;
grant execute on function private.initialize_own_profile(text) to authenticated;
grant execute on function public.initialize_own_profile(text) to authenticated;
