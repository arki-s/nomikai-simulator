-- 架空のA・B社の通常権限を検証。全データはトランザクションの最後に戻す。
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(88);

insert into auth.users (id,email,email_confirmed_at,is_anonymous)
select ('40000000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid,
  'org-test-' || i || '@example.invalid', now(), false
from generate_series(1,8) i;
insert into public.profiles (id,display_name,status)
select ('40000000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid,
  '私有名' || i, case when i=8 then 'suspended' else 'active' end
from generate_series(1,8) i;
insert into public.organizations (id,name,status,created_at,updated_at) values
 ('41000000-0000-4000-8000-000000000001','A社','active','2000-01-01 UTC','2000-01-01 UTC'),
 ('41000000-0000-4000-8000-000000000002','B社','active','2000-01-01 UTC','2000-01-01 UTC'),
 ('41000000-0000-4000-8000-000000000003','休止会社','suspended','2000-01-01 UTC','2000-01-01 UTC');
-- A owner はB memberも兼ねる。5は未所属、6は退職済み、7は所属停止、8は本人停止。
insert into public.memberships (id,organization_id,user_id,display_name,role,status,joined_at,left_at) values
 ('42000000-0000-4000-8000-000000000001','41000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','A内名1','owner','active','2025-01-01',null),
 ('42000000-0000-4000-8000-000000000002','41000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000001','B内名1','member','active','2025-01-01',null),
 ('42000000-0000-4000-8000-000000000003','41000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000002','A内名2','admin','active','2025-01-01',null),
 ('42000000-0000-4000-8000-000000000004','41000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000003','A内名3','member','active','2025-01-01',null),
 ('42000000-0000-4000-8000-000000000005','41000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000004','B内名4','owner','active','2025-01-01',null),
 ('42000000-0000-4000-8000-000000000006','41000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000006','A退職6','owner','left','2025-01-01','2025-12-31'),
 ('42000000-0000-4000-8000-000000000007','41000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000007','A停止7','admin','suspended','2025-01-01',null),
 ('42000000-0000-4000-8000-000000000008','41000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000008','A停止8','member','active','2025-01-01',null),
 ('42000000-0000-4000-8000-000000000009','41000000-0000-4000-8000-000000000003','40000000-0000-4000-8000-000000000003','休止会社内名3','owner','active','2025-01-01',null);
-- 私有Agentは本人だけが見られることを会社役割導入後も確認する。
insert into public.agents (id,owner_user_id,name) values
 ('43000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000003','私有Agent3'),
 ('43000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000006','私有Agent6');
insert into public.agent_profiles(agent_id,speaking_style,alcohol_policy) values
 ('43000000-0000-4000-8000-000000000001','私有口調3','allowed'),
 ('43000000-0000-4000-8000-000000000002','私有口調6','non_alcohol_only');

-- 制約: 管理用の架空レコード操作でも壊れた状態を受理しない。
select lives_ok($$insert into public.organizations(name,status) values ('A社','archived')$$,'社名の重複を許容');
select lives_ok($$insert into public.organizations(name) values (repeat('🍵',100))$$,'社名100コードポイント');
select throws_ok($$insert into public.organizations(name) values (repeat('🍵',101))$$,'23514',null,'社名101文字を拒否');
select throws_ok($$insert into public.organizations(name) values ('　 ')$$,'23514',null,'空白だけの社名拒否');
select throws_ok($$insert into public.organizations(name) values (U&'\200b\3164')$$,'23514',null,'不可視文字だけの社名拒否');
select throws_ok($$insert into public.organizations(name) values (U&'\0009\feff\00ad')$$,'23514',null,'制御・不可視文字だけの社名拒否');
select lives_ok($$insert into public.organizations(name) values ('可視社名👩‍💻')$$,'可視文字とZWJを含む社名を許可');
select throws_ok($$insert into public.organizations(name,status) values ('不正','unknown')$$,'23514',null,'会社状態制約');
select throws_ok($$insert into public.memberships(organization_id,user_id,display_name) values ('41000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','重複')$$,'23505',null,'会社×本人の重複拒否');
select is((select count(*) from public.memberships where user_id='40000000-0000-4000-8000-000000000001'),2::bigint,'複数社所属を許可');
select throws_ok($$insert into public.memberships(organization_id,user_id,display_name,role) values ('41000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000005','第二owner','owner')$$,'23505',null,'同一社の有効owner重複拒否');
select throws_ok($$update public.memberships set status='active',left_at=null where id='42000000-0000-4000-8000-000000000006'$$,'23505',null,'元ownerの再有効化も重複拒否');
select throws_ok($$update public.memberships set status='left' where id='42000000-0000-4000-8000-000000000004'$$,'23514',null,'leftにはleft_at必須');
select throws_ok($$update public.memberships set left_at=now() where id='42000000-0000-4000-8000-000000000004'$$,'23514',null,'activeにはleft_at不可');
select throws_ok($$update public.memberships set status='left',left_at='2024-01-01' where id='42000000-0000-4000-8000-000000000004'$$,'23514',null,'加入以前の退職時刻拒否');
select throws_ok($$update public.memberships set status='suspended' where id='42000000-0000-4000-8000-000000000006'$$,'23514',null,'suspendedにもleft_at不可');
select throws_ok($$update public.memberships set role='unknown' where id='42000000-0000-4000-8000-000000000004'$$,'23514',null,'不正役割拒否');
select throws_ok($$update public.memberships set status='unknown' where id='42000000-0000-4000-8000-000000000004'$$,'23514',null,'不正所属状態拒否');
select lives_ok($$update public.memberships set display_name=repeat('🍵',40) where id='42000000-0000-4000-8000-000000000004'$$,'社内名40文字');
select throws_ok($$update public.memberships set display_name=repeat('🍵',41) where id='42000000-0000-4000-8000-000000000004'$$,'23514',null,'社内名41文字拒否');
select throws_ok($$update public.memberships set display_name='　 ' where id='42000000-0000-4000-8000-000000000004'$$,'23514',null,'空白だけの社内名拒否');
select throws_ok($$update public.memberships set display_name=U&'\200b\3164' where id='42000000-0000-4000-8000-000000000004'$$,'23514',null,'不可視文字だけの社内名拒否');
select throws_ok($$update public.memberships set display_name=U&'\0009\feff\00ad' where id='42000000-0000-4000-8000-000000000004'$$,'23514',null,'制御・不可視文字だけの社内名拒否');
select lives_ok($$update public.memberships set display_name='可視社内名👩‍💻' where id='42000000-0000-4000-8000-000000000004'$$,'可視文字とZWJを含む社内名を許可');
select lives_ok($$update public.memberships set display_name='A内名3' where id='42000000-0000-4000-8000-000000000004'$$,'社内名を復元');
select throws_ok($$insert into public.memberships(organization_id,user_id,display_name) values ('41000000-0000-4000-8000-000000000099','40000000-0000-4000-8000-000000000005','不明会社')$$,'23503',null,'会社FK');
select throws_ok($$insert into public.memberships(organization_id,user_id,display_name) values ('41000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000099','不明本人')$$,'23503',null,'本人FK');
select ok(not has_function_privilege('anon','private.active_organization_role(uuid)','EXECUTE'),'anonに権限判定関数の実行権限なし');
select ok(not has_function_privilege('authenticated','private.set_organization_updated_at()','EXECUTE'),'日時トリガーの直接実行不可');

set local role anon;
set local request.jwt.claim.sub = '';
select throws_ok($$select * from public.organizations$$,'42501',null,'未認証の会社参照拒否');
select throws_ok($$select * from public.memberships$$,'42501',null,'未認証の所属参照拒否');

set local role authenticated;
set local request.jwt.claim.sub = '40000000-0000-4000-8000-000000000001';
select results_eq($$select name from public.organizations order by name$$,$$values ('A社'::text),('B社'::text)$$,'A owner兼B memberは両社参照');
select is((select private.active_organization_role('41000000-0000-4000-8000-000000000001')),'owner'::text,'本人Aの役割');
select is((select private.active_organization_role('41000000-0000-4000-8000-000000000002')),'member'::text,'本人Bの役割');
select is((select count(*) from public.memberships where organization_id='41000000-0000-4000-8000-000000000001'),6::bigint,'A ownerは同社所属を取得');
select results_eq($$select display_name from public.memberships where organization_id='41000000-0000-4000-8000-000000000002'$$,$$values ('B内名1'::text)$$,'Bでは自分の所属だけ');
select lives_ok($$update public.organizations set name='A社更新' where id='41000000-0000-4000-8000-000000000001'$$,'ownerは自社名更新');
select throws_ok($$update public.organizations set name=U&'\200b\3164' where id='41000000-0000-4000-8000-000000000001'$$,'23514',null,'ownerの不可視文字だけの社名変更を拒否');
select results_eq($$select name from public.organizations where id='41000000-0000-4000-8000-000000000001'$$,$$values ('A社更新'::text)$$,'拒否された社名変更の前の名前を保持');
select results_eq($$select name from public.organizations where id='41000000-0000-4000-8000-000000000001'$$,$$values ('A社更新'::text)$$,'ownerによる変更が保存');
select ok((select updated_at>created_at from public.organizations where id='41000000-0000-4000-8000-000000000001'),'会社の日時はDB更新');
select is_empty($$update public.organizations set name='変更されない' where id='41000000-0000-4000-8000-000000000002' returning id$$,'B memberはB社名更新不可');
select throws_ok($$update public.organizations set status='archived'$$,'42501',null,'会社状態の直接更新不可');
select throws_ok($$update public.organizations set updated_at=now()$$,'42501',null,'会社日時の直接更新不可');
select throws_ok($$insert into public.organizations(name) values ('新会社')$$,'42501',null,'会社単独登録不可');
select throws_ok($$delete from public.organizations$$,'42501',null,'会社の直接削除不可');
select throws_ok($$update public.memberships set role='admin'$$,'42501',null,'ownerでも役割を直接変更不可');
select throws_ok($$update public.memberships set status='left',left_at=now()$$,'42501',null,'ownerでも所属状態を直接変更不可');
select throws_ok($$delete from public.memberships$$,'42501',null,'ownerでも所属を直接削除不可');
select is((select count(*) from public.profiles),1::bigint,'ownerに他人の私有プロフィールは見えない');
select is((select count(*) from public.agents),0::bigint,'ownerに社員の私有Agentは見えない');
select is((select count(*) from public.agent_profiles),0::bigint,'ownerに社員の私有設定は見えない');

set local request.jwt.claim.sub = '40000000-0000-4000-8000-000000000002';
select results_eq($$select name from public.organizations$$,$$values ('A社更新'::text)$$,'A adminは自社のみ取得');
select is((select count(*) from public.memberships),6::bigint,'A adminはA所属のみ取得');
select is((select private.active_organization_role('41000000-0000-4000-8000-000000000002')),null::text,'A adminにBの役割なし');
select lives_ok($$update public.organizations set name='A社管理者更新' where id='41000000-0000-4000-8000-000000000001'$$,'adminは自社名更新');
select is_empty($$update public.organizations set name='変更されない' where id='41000000-0000-4000-8000-000000000002' returning id$$,'adminは他社名更新不可');
select throws_ok($$update public.memberships set role='owner'$$,'42501',null,'adminも自己昇格不可');
select is((select count(*) from public.profiles),1::bigint,'adminに私有プロフィールは見えない');
select is((select count(*) from public.agents),0::bigint,'adminに私有Agentは見えない');
select is((select count(*) from public.agent_profiles),0::bigint,'adminに私有設定は見えない');

set local request.jwt.claim.sub = '40000000-0000-4000-8000-000000000003';
select results_eq($$select name from public.organizations$$,$$values ('A社管理者更新'::text)$$,'一般社員には有効な所属先のみ');
select is((select count(*) from public.memberships),2::bigint,'一般社員には自分の所属のみ');
select is((select private.active_organization_role('41000000-0000-4000-8000-000000000003')),null::text,'休止会社ownerに有効な役割なし');
select is_empty($$update public.organizations set name='変更されない' returning id$$,'memberは会社名変更不可');
select throws_ok($$update public.memberships set role='admin'$$,'42501',null,'memberの自己昇格拒否');
select throws_ok($$update public.memberships set organization_id='41000000-0000-4000-8000-000000000002'$$,'42501',null,'所属会社の直接変更拒否');
select throws_ok($$update public.memberships set user_id='40000000-0000-4000-8000-000000000002'$$,'42501',null,'所属本人の直接変更拒否');
select throws_ok($$update public.memberships set display_name='変更されない'$$,'42501',null,'社内名直接変更は後続専用処理まで不可');
select throws_ok($$insert into public.memberships(organization_id,user_id,display_name) values ('41000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000003','勝手な加入')$$,'42501',null,'招待なしの直接登録拒否');
select results_eq($$select name from public.agents$$,$$values ('私有Agent3'::text)$$,'本人の私有Agent保持');

set local request.jwt.claim.sub = '40000000-0000-4000-8000-000000000004';
select results_eq($$select name from public.organizations$$,$$values ('B社'::text)$$,'B ownerにA社情報は見えずB社名は不変');
select results_eq($$select display_name from public.memberships order by display_name$$,$$values ('B内名1'::text),('B内名4'::text)$$,'B ownerはB社内名だけ取得');
select is((select private.active_organization_role('41000000-0000-4000-8000-000000000001')),null::text,'B ownerにAの役割なし');

set local request.jwt.claim.sub = '40000000-0000-4000-8000-000000000005';
select is((select count(*) from public.organizations),0::bigint,'未所属の会社参照なし');
select is((select count(*) from public.memberships),0::bigint,'未所属の所属参照なし');

set local request.jwt.claim.sub = '40000000-0000-4000-8000-000000000006';
select is((select count(*) from public.organizations),0::bigint,'退職者は会社参照不可');
select results_eq($$select status from public.memberships$$,$$values ('left'::text)$$,'退職者は本人の履歴のみ');
select is((select private.active_organization_role('41000000-0000-4000-8000-000000000001')),null::text,'退職した元ownerに有効役割なし');
select lives_ok($$update public.agents set name='退職後も編集' where id='43000000-0000-4000-8000-000000000002'$$,'退職しても個人Agent編集は継続');
select results_eq($$select name from public.agents$$,$$values ('退職後も編集'::text)$$,'退職後の個人編集結果保持');

set local request.jwt.claim.sub = '40000000-0000-4000-8000-000000000007';
select is((select count(*) from public.organizations),0::bigint,'停止所属の会社参照不可');
select results_eq($$select status from public.memberships$$,$$values ('suspended'::text)$$,'停止所属は本人の履歴のみ');
select is((select private.active_organization_role('41000000-0000-4000-8000-000000000001')),null::text,'停止adminに有効役割なし');

set local request.jwt.claim.sub = '40000000-0000-4000-8000-000000000008';
select is((select count(*) from public.organizations),0::bigint,'本人停止なら会社参照不可');
select is((select count(*) from public.memberships),1::bigint,'本人停止でも本人所属のみ確認');
select is((select private.active_organization_role('41000000-0000-4000-8000-000000000001')),null::text,'本人停止の役割無効');

reset role;
select results_eq($$select role,status,display_name from public.memberships where id='42000000-0000-4000-8000-000000000004'$$,$$values ('member'::text,'active'::text,'A内名3'::text)$$,'拒否された所属の保存値は不変');
select * from finish();
rollback;
