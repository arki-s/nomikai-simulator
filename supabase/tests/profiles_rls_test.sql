-- 架空の利用者のみ。トランザクション終了時に検証データをすべて破棄する。
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(30);

-- テスト準備だけ特権ロールで行い、利用者の操作は通常ロールで検証。
insert into auth.users (id, email) values
  ('10000000-0000-4000-8000-000000000001', 'profile-a@example.invalid'),
  ('10000000-0000-4000-8000-000000000002', 'profile-b@example.invalid'),
  ('10000000-0000-4000-8000-000000000003', 'profile-c@example.invalid'),
  ('10000000-0000-4000-8000-000000000004', 'profile-d@example.invalid');
insert into public.profiles (id, display_name, status, created_at, updated_at) values
  ('10000000-0000-4000-8000-000000000001', '本人A', 'active', '2000-01-01 UTC', '2000-01-01 UTC'),
  ('10000000-0000-4000-8000-000000000002', '本人B', 'active', '2000-01-01 UTC', '2000-01-01 UTC'),
  ('10000000-0000-4000-8000-000000000003', '停止C', 'suspended', '2000-01-01 UTC', '2000-01-01 UTC'),
  ('10000000-0000-4000-8000-000000000004', '退会D', 'withdrawn', '2000-01-01 UTC', '2000-01-01 UTC');

select throws_ok(
  $$insert into public.profiles (id, display_name) values ('10000000-0000-4000-8000-000000000099', '存在しないAuth')$$,
  '23503', null, 'AuthのないIDは登録不可');
select throws_ok(
  $$insert into public.profiles (id, display_name) values ('10000000-0000-4000-8000-000000000001', '重複')$$,
  '23505', null, '1人1件のみ');
select throws_ok(
  $$update public.profiles set status = 'unknown' where id = '10000000-0000-4000-8000-000000000001'$$,
  '23514', null, '状態は定義した3種類のみ');

-- AUTH 01：本人だけ取得・表示名だけ編集できる（所属は不要）。
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
select results_eq(
  $$select id, display_name, status from public.profiles$$,
  $$values ('10000000-0000-4000-8000-000000000001'::uuid, '本人A'::text, 'active'::text)$$,
  'AUTH 01 本人のみ取得');
select lives_ok(
  $$update public.profiles set display_name = '新しい名前' where id = '10000000-0000-4000-8000-000000000001'$$,
  '本人の表示名変更');
select results_eq(
  $$select display_name, status from public.profiles$$,
  $$values ('新しい名前'::text, 'active'::text)$$, '保存後の名前・状態');
select ok(
  (select updated_at > created_at from public.profiles),
  '更新日時はDBが更新');
select throws_ok(
  $$update public.profiles set created_at = now()$$, '42501', null, '作成日時の直接変更不可');
select throws_ok(
  $$update public.profiles set display_name = null$$, '23502', null, 'NULLの名前拒否');
select throws_ok(
  $$update public.profiles set display_name = ''$$, '23514', null, '空文字拒否');
select throws_ok(
  $$update public.profiles set display_name = E' \t\n　'$$, '23514', null, '空白だけの名前拒否');
select throws_ok(
  $$update public.profiles set display_name = repeat('あ', 41)$$, '23514', null, '41文字拒否');
select lives_ok(
  $$update public.profiles set display_name = repeat('あ', 40)$$, '40文字は許可');
select results_eq(
  $$select char_length(display_name) from public.profiles$$,
  $$values (40)$$, '40文字が保存される');
select throws_ok(
  $$update public.profiles set status = 'suspended'$$, '42501', null, '本人でも状態更新不可');
select throws_ok(
  $$update public.profiles set id = '10000000-0000-4000-8000-000000000099'$$,
  '42501', null, 'ID更新不可');
select throws_ok(
  $$update public.profiles set updated_at = now()$$, '42501', null, '更新日時の直接変更不可');
select throws_ok(
  $$delete from public.profiles$$, '42501', null, '直接削除不可');
select throws_ok(
  $$insert into public.profiles (id, display_name) values ('10000000-0000-4000-8000-000000000099', '未登録')$$,
  '42501', null, '直接登録不可');

-- AUTH 02：他人の行を取得できず、通常のUPDATE対象にもならない。
select is(
  (select count(*) from public.profiles where id = '10000000-0000-4000-8000-000000000002'),
  0::bigint, 'AUTH 02 他人の取得を拒否');
select is_empty(
  $$update public.profiles set display_name = '変更されない' where id = '10000000-0000-4000-8000-000000000002' returning id$$,
  'AUTH 02 他人の更新は0件');
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000002';
select results_eq(
  $$select display_name from public.profiles$$, $$values ('本人B'::text)$$, '他人の保存値は不変');

-- 停止済み・退会済みの本人が利用を再開できないこと。
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000003';
select is_empty(
  $$update public.profiles set display_name = '停止中の変更' returning id$$, '停止済みは表示名も更新不可');
select throws_ok(
  $$update public.profiles set status = 'active'$$, '42501', null, '停止済みの自己復帰拒否');
select results_eq(
  $$select display_name, status from public.profiles$$,
  $$values ('停止C'::text, 'suspended'::text)$$, '停止状態と名前は不変');
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000004';
select is_empty(
  $$update public.profiles set display_name = '退会中の変更' returning id$$, '退会済みは表示名も更新不可');
select throws_ok(
  $$update public.profiles set status = 'active'$$, '42501', null, '退会済みの自己復帰拒否');

select results_eq(
  $$select display_name, status from public.profiles$$,
  $$values ('退会D'::text, 'withdrawn'::text)$$, '退会状態と名前は不変');

-- AUTH 03：未認証ロールにはテーブル権限を付与していない。
set local role anon;
set local request.jwt.claim.sub = '';
select throws_ok(
  $$select * from public.profiles$$, '42501', null, 'AUTH 03 未認証取得拒否');
select throws_ok(
  $$update public.profiles set display_name = '未認証'$$, '42501', null, 'AUTH 03 未認証更新拒否');
reset role;

select * from finish();
rollback;
