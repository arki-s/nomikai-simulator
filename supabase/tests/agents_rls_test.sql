-- 通常ロールの架空ユーザーで、所有と入力制約、二表の登録整合性を検証する。
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(59);

insert into auth.users (id, email, email_confirmed_at, is_anonymous) values
 ('30000000-0000-4000-8000-000000000001', 'agent-a@example.invalid', now(), false),
 ('30000000-0000-4000-8000-000000000002', 'agent-b@example.invalid', now(), false),
 ('30000000-0000-4000-8000-000000000003', 'agent-c@example.invalid', now(), false),
 ('30000000-0000-4000-8000-000000000004', 'agent-d@example.invalid', now(), false);
insert into public.profiles (id, display_name, status) values
 ('30000000-0000-4000-8000-000000000001', '本人A', 'active'),
 ('30000000-0000-4000-8000-000000000002', '本人B', 'active'),
 ('30000000-0000-4000-8000-000000000003', '停止C', 'suspended');
insert into public.agents (id, owner_user_id, name, status, created_at, updated_at) values
 ('31000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', 'BのAgent', 'active', '2000-01-01 UTC', '2000-01-01 UTC'),
 ('31000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000001', '停止Agent', 'disabled', '2000-01-01 UTC', '2000-01-01 UTC'),
 ('31000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000003', '停止本人のAgent', 'active', '2000-01-01 UTC', '2000-01-01 UTC');
insert into public.agent_profiles (agent_id, speaking_style, alcohol_policy, created_at, updated_at) values
 ('31000000-0000-4000-8000-000000000001', 'Bの口調', 'allowed', '2000-01-01 UTC', '2000-01-01 UTC'),
 ('31000000-0000-4000-8000-000000000002', '停止Agentの口調', 'allowed', '2000-01-01 UTC', '2000-01-01 UTC'),
 ('31000000-0000-4000-8000-000000000003', '停止本人の口調', 'allowed', '2000-01-01 UTC', '2000-01-01 UTC');

-- 構造・権限の検証。利用者の登録は公開RPCのみ、private関数の権限は個別付与する。
select throws_ok($$insert into public.agent_profiles (agent_id, alcohol_policy) values ('31000000-0000-4000-8000-000000000001','allowed')$$, '23505', null, '1体1設定をPKで保証');
select throws_ok($$insert into public.agent_profiles (agent_id, alcohol_policy) values ('31000000-0000-4000-8000-000000000099','allowed')$$, '23503', null, 'Agentのない設定は拒否');
select throws_ok($$insert into public.agents (owner_user_id, name, agent_type) values ('30000000-0000-4000-8000-000000000001','外部','external')$$, '23514', null, '2Aはinternalのみ');
select throws_ok($$update public.agents set status = 'unknown'$$, '23514', null, '状態は定義済みの値だけ');
select ok(not has_function_privilege('authenticated','private.set_agent_updated_at()','EXECUTE'), 'トリガー関数に直接実行権限なし');
select ok(not has_function_privilege('anon','private.create_own_agent(text,text,text)','EXECUTE'), '未認証に初期登録関数の実行権限なし');
select ok(not has_function_privilege('anon','public.create_own_agent(text,text,text)','EXECUTE'), '未認証に公開RPC実行権限なし');

set local role anon;
set local request.jwt.claim.sub = '';
select throws_ok($$select * from public.agents$$, '42501', null, '未認証はAgent取得不可');
select throws_ok($$select * from public.agent_profiles$$, '42501', null, '未認証は設定取得不可');
select throws_ok($$select public.create_own_agent('未認証','','allowed')$$, '42501', null, '未認証は登録不可');

set local role authenticated;
set local request.jwt.claim.sub = '30000000-0000-4000-8000-000000000001';
select lives_ok($$select public.create_own_agent('　アオ ', '　穏やか ', 'allowed')$$, '未所属の本人がAgentと設定を一括作成');
select lives_ok($$select public.create_own_agent(repeat('🍵',40), repeat('穏',200), 'non_alcohol_only')$$, '40文字・200文字とノンアルのみ、複数体を許可');
select is((select count(*) from public.agents), 3::bigint, '本人の2体と停止済み1体のみ取得');
select is((select count(*) from public.agent_profiles), 3::bigint, '本人の全設定のみ取得');
select results_eq($$select name, speaking_style, alcohol_policy, agent_type, status from public.agents a join public.agent_profiles s on s.agent_id=a.id where name='アオ'$$,
 $$values ('アオ'::text,'穏やか'::text,'allowed'::text,'internal'::text,'active'::text)$$, '正規化した名前・設定を保存');
select is((select count(*) from public.agents a join public.agent_profiles s on s.agent_id=a.id where char_length(name)=40 and char_length(speaking_style)=200 and alcohol_policy='non_alcohol_only'), 1::bigint, 'コードポイント境界の値が保存される');
select throws_ok($$select public.create_own_agent('','', 'allowed')$$, '23514', null, '空名前拒否');
select throws_ok($$select public.create_own_agent(U&'\200b\200d\00ad\0001','', 'allowed')$$, '23514', null, '不可視文字だけの名前拒否');
select throws_ok($$select public.create_own_agent(repeat('🍵',41),'','allowed')$$, '23514', null, '41文字拒否');
select throws_ok($$select public.create_own_agent('設定失敗',repeat('穏',201),'allowed')$$, '23514', null, '口調201文字拒否');
select throws_ok($$select public.create_own_agent('設定失敗','','sometimes')$$, '23514', null, '定義外の飲酒方針拒否');
select throws_ok($$select public.create_own_agent('設定失敗',null,'allowed')$$, '23502', null, '口調NULL拒否');
select is((select count(*) from public.agents), 3::bigint, '設定エラーでもAgentだけ作られない');
select is((select count(*) from public.agent_profiles), 3::bigint, '失敗後も1体1設定');
select lives_ok($$update public.agents set name=U&'\+01f469\200d\+01f4bb' where name='アオ'$$, '見える名前に含むZWJを保持');
select lives_ok($$update public.agent_profiles set speaking_style='', alcohol_policy='non_alcohol_only' where agent_id in (select id from public.agents where name=U&'\+01f469\200d\+01f4bb')$$, '本人の口調と飲酒方針を更新');
select results_eq($$select name,speaking_style,alcohol_policy from public.agents a join public.agent_profiles s on s.agent_id=a.id where name=U&'\+01f469\200d\+01f4bb'$$,
 $$values (U&'\+01f469\200d\+01f4bb'::text,''::text,'non_alcohol_only'::text)$$, '更新後の値を取得');
select throws_ok($$update public.agents set name=U&'\200b' where status='active'$$, '23514', null, '直接の名前更新にも制約を適用');
select throws_ok($$update public.agents set name=repeat('あ',41) where status='active'$$, '23514', null, '直接の名前更新で41文字拒否');
select throws_ok($$update public.agent_profiles set speaking_style=repeat('穏',201) where agent_id in (select id from public.agents where status='active')$$, '23514', null, '直接の口調更新にも制約');
select throws_ok($$update public.agent_profiles set alcohol_policy='unknown' where agent_id in (select id from public.agents where status='active')$$, '23514', null, '直接の飲酒方針更新にも制約');
select throws_ok($$update public.agents set owner_user_id='30000000-0000-4000-8000-000000000002'$$, '42501', null, '所有者変更不可');
select throws_ok($$update public.agents set agent_type='external'$$, '42501', null, '種別変更不可');
select throws_ok($$update public.agents set status='active'$$, '42501', null, '状態の自己変更不可');
select throws_ok($$update public.agents set id='31000000-0000-4000-8000-000000000099'$$, '42501', null, 'Agent ID変更不可');
select throws_ok($$update public.agent_profiles set agent_id='31000000-0000-4000-8000-000000000099'$$, '42501', null, '設定の参照Agent変更不可');
select throws_ok($$update public.agents set updated_at=now()$$, '42501', null, '日時変更不可');
select throws_ok($$update public.agent_profiles set updated_at=now()$$, '42501', null, '設定日時変更不可');
select throws_ok($$insert into public.agents (owner_user_id,name) values ('30000000-0000-4000-8000-000000000001','単独登録')$$, '42501', null, '本体のみ直接登録不可');
select throws_ok($$insert into public.agent_profiles (agent_id,alcohol_policy) values ('31000000-0000-4000-8000-000000000002','allowed')$$, '42501', null, '設定の直接登録不可');
select throws_ok($$delete from public.agents$$, '42501', null, '直接削除不可');
select throws_ok($$delete from public.agent_profiles$$, '42501', null, '設定のみ直接削除不可');
select is((select count(*) from public.agents where id='31000000-0000-4000-8000-000000000001'), 0::bigint, '他人のAgentは見えない');
select is((select count(*) from public.agent_profiles where agent_id='31000000-0000-4000-8000-000000000001'), 0::bigint, '他人の設定は見えない');
select is_empty($$update public.agents set name='変更されない' where id='31000000-0000-4000-8000-000000000001' returning id$$, '他人のAgentは更新0件');
select is_empty($$update public.agent_profiles set speaking_style='変更されない' where agent_id='31000000-0000-4000-8000-000000000001' returning agent_id$$, '他人の設定は更新0件');
select is_empty($$update public.agents set name='変更されない' where id='31000000-0000-4000-8000-000000000002' returning id$$, '停止Agentは編集不可');
select is_empty($$update public.agent_profiles set speaking_style='変更されない' where agent_id='31000000-0000-4000-8000-000000000002' returning agent_id$$, '停止Agentの設定も編集不可');

set local request.jwt.claim.sub = '30000000-0000-4000-8000-000000000002';
select results_eq($$select a.name,s.speaking_style from public.agents a join public.agent_profiles s on s.agent_id=a.id$$,
 $$values ('BのAgent'::text,'Bの口調'::text)$$, '他人からの編集後も本人の保存値は不変');
select lives_ok($$update public.agents set name='B更新'$$, '本人Bは自分を編集できる');
select lives_ok($$update public.agent_profiles set speaking_style='B更新'$$, '本人Bは設定を編集できる');
select ok((select updated_at>created_at from public.agents), 'Agent更新日時をDB管理');
select ok((select updated_at>created_at from public.agent_profiles), '設定更新日時をDB管理');

set local request.jwt.claim.sub = '30000000-0000-4000-8000-000000000003';
select throws_ok($$select public.create_own_agent('停止中','','allowed')$$, '42501', null, '停止本人は新規登録不可');
select is_empty($$update public.agents set name='変更されない' returning id$$, '停止本人はAgent編集不可');
select is_empty($$update public.agent_profiles set speaking_style='変更されない' returning agent_id$$, '停止本人は設定編集不可');
select results_eq($$select a.name,s.speaking_style from public.agents a join public.agent_profiles s on s.agent_id=a.id$$,
 $$values ('停止本人のAgent'::text,'停止本人の口調'::text)$$, '停止本人の既存データ保持');
set local request.jwt.claim.sub = '30000000-0000-4000-8000-000000000004';
select throws_ok($$select public.create_own_agent('プロフィールなし','','allowed')$$, '42501', null, '未初期化本人は登録不可');
select is((select count(*) from public.agents), 0::bigint, '未初期化本人は他人データ取得不可');

reset role;
select * from finish();
rollback;
