-- 確認済み・未確認・停止中の架空アカウント。検証後はロールバックする。
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);

insert into auth.users (id, email, email_confirmed_at, is_anonymous) values
 ('20000000-0000-4000-8000-000000000001', 'registration-a@example.invalid', now(), false),
 ('20000000-0000-4000-8000-000000000002', 'registration-b@example.invalid', null, false),
 ('20000000-0000-4000-8000-000000000003', 'registration-c@example.invalid', now(), false),
 ('20000000-0000-4000-8000-000000000004', 'registration-d@example.invalid', now(), false);
insert into public.profiles (id, display_name, status, created_at, updated_at) values
 ('20000000-0000-4000-8000-000000000003', '停止中', 'suspended', '2000-01-01 UTC', '2000-01-01 UTC');

set local role anon;
set local request.jwt.claim.sub = '';
select throws_ok($$select * from public.initialize_own_profile('未認証')$$, '42501', null, '未認証は初期登録不可');

set local role authenticated;
set local request.jwt.claim.sub = '20000000-0000-4000-8000-000000000002';
select throws_ok($$select * from public.initialize_own_profile('未確認')$$, '42501', null, 'メール未確認は初期登録不可');
select is((select count(*) from public.profiles), 0::bigint, '未確認のプロフィールは作られない');

set local request.jwt.claim.sub = '20000000-0000-4000-8000-000000000001';
select throws_ok($$select * from public.initialize_own_profile('　 ')$$, '22023', null, '空白表示名拒否');
select throws_ok($$select * from public.initialize_own_profile(repeat('あ',41))$$, '22023', null, '41文字拒否');
select is((select count(*) from public.profiles), 0::bigint, '入力修正前は行なし');
select results_eq(
 $$select id, display_name, status from public.initialize_own_profile('　本人A ')$$,
 $$values ('20000000-0000-4000-8000-000000000001'::uuid, '本人A'::text, 'active'::text)$$, '入力修正後に本人だけ初期登録');
select results_eq(
 $$select display_name, status from public.initialize_own_profile('再試行')$$,
 $$values ('本人A'::text, 'active'::text)$$, '再試行で既存名・状態を変更しない');
select is((select count(*) from public.profiles), 1::bigint, '会社なしでも1件だけ本人行を取得');
select is((select count(*) from public.profiles where id = '20000000-0000-4000-8000-000000000003'), 0::bigint, '他人の行は見えない');

set local request.jwt.claim.sub = '20000000-0000-4000-8000-000000000003';
select results_eq(
 $$select display_name, status from public.initialize_own_profile('再開')$$,
 $$values ('停止中'::text, 'suspended'::text)$$, '停止済みの再初期化で自己復帰しない');
select ok((select updated_at = '2000-01-01 UTC'::timestamptz from public.profiles), '既存日時は不変');

set local request.jwt.claim.sub = '20000000-0000-4000-8000-000000000004';
select throws_ok(
 $$insert into public.profiles (id, display_name) values ('20000000-0000-4000-8000-000000000004', '直接挿入')$$,
 '42501', null, '直接INSERT権限なし');

reset role;
select * from finish();
rollback;
