-- Isolated PostgreSQL only, after migration 049 and the test Auth/Storage stand-ins.
begin;
do $$ begin
 if not exists(select 1 from storage.buckets where id='sermons' and file_size_limit=104857600 and not public) then
   raise exception 'Sermon bucket is missing, public, or does not allow 100 MiB';
 end if;
end $$;
insert into public.organizations(id,name) values ('b1000000-0000-4000-8000-000000000001','Test church');
insert into public.branches(id,organization_id,name) values
 ('b2000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','Main'),
 ('b2000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000001','Other');
insert into auth.users(id,email,email_confirmed_at) values
 ('b3000000-0000-4000-8000-000000000001','admin@example.test',now()),
 ('b3000000-0000-4000-8000-000000000002','member@example.test',now()),
 ('b3000000-0000-4000-8000-000000000003','owner@example.test',now()),
 ('b3000000-0000-4000-8000-000000000004','pastor@example.test',now()),
 ('b3000000-0000-4000-8000-000000000005','leader@example.test',now()),
 ('b3000000-0000-4000-8000-000000000006','other@example.test',now());
insert into public.platform_owners values ('b3000000-0000-4000-8000-000000000003');
insert into public.roles(id,organization_id,name,is_org_admin,permissions) values
 ('b4000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','Admin',true,'{}'),
 ('b4000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000001','Member',false,'{}'),
 ('b4000000-0000-4000-8000-000000000003','b1000000-0000-4000-8000-000000000001','Pastor',false,array['leadership.deadlines.manage']),
 ('b4000000-0000-4000-8000-000000000004','b1000000-0000-4000-8000-000000000001','Leader',false,array['leadership.reports.submit']);
insert into public.assignments(user_id,organization_id,branch_id,role_id) values
 ('b3000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001',null,'b4000000-0000-4000-8000-000000000001'),
 ('b3000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001','b4000000-0000-4000-8000-000000000002'),
 ('b3000000-0000-4000-8000-000000000004','b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001','b4000000-0000-4000-8000-000000000003'),
 ('b3000000-0000-4000-8000-000000000005','b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001','b4000000-0000-4000-8000-000000000004'),
 ('b3000000-0000-4000-8000-000000000006','b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000002','b4000000-0000-4000-8000-000000000004');
insert into public.members(id,organization_id,branch_id,user_id,first_name,last_name,gender,date_of_birth,marital_status)
 values('b5000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001',
 'b2000000-0000-4000-8000-000000000001','b3000000-0000-4000-8000-000000000002','Test','Member','OTHER','1990-01-01','SINGLE');
insert into public.plans(id,name,price,currency,billing_period,include_analytics)
 values('b6000000-0000-4000-8000-000000000001','Test analytics',0,'USD','MONTHLY',true);
set local role authenticated;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000002',true);
do $$ begin
 begin perform public.submit_bereavement_list('b1000000-0000-4000-8000-000000000001','[{"name":"Relative","relationship":"Parent"}]');
   raise exception 'Disabled submission allowed'; exception when raise_exception then if sqlerrm='Disabled submission allowed' then raise; end if; end;
 begin perform public.prepare_ai_assistant('b1000000-0000-4000-8000-000000000001','report');
   raise exception 'Member accessed analytics'; exception when raise_exception then if sqlerrm='Member accessed analytics' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000003',true);
select public.set_bereavement_access('b1000000-0000-4000-8000-000000000001',true);
select public.set_organization_plan('b1000000-0000-4000-8000-000000000001','b6000000-0000-4000-8000-000000000001');
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000002',true);
select set_config('test.bereavement',public.submit_bereavement_list('b1000000-0000-4000-8000-000000000001','[{"name":"Relative","relationship":"Parent"}]')::text,true);
do $$ begin
 begin perform public.submit_bereavement_list('b1000000-0000-4000-8000-000000000001','[{"name":"Other","relationship":"Sibling"}]');
   raise exception 'Second submission allowed'; exception when raise_exception then if sqlerrm='Second submission allowed' then raise; end if; end;
 begin perform public.correct_bereavement_list(current_setting('test.bereavement')::uuid,'[{"name":"Other","relationship":"Sibling"}]');
   raise exception 'Member corrected own list'; exception when raise_exception then if sqlerrm='Member corrected own list' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000003',true);
do $$ begin
 if exists(select 1 from public.bereavement_records('b1000000-0000-4000-8000-000000000001')) then raise exception 'Owner accessed private list'; end if;
end $$;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000001',true);
select public.correct_bereavement_list(current_setting('test.bereavement')::uuid,'[{"name":"Relative","relationship":"Sibling"}]');
do $$ declare data jsonb; begin
 if not exists(select 1 from public.bereavement_records('b1000000-0000-4000-8000-000000000001') where contacts->0->>'relationship'='Sibling') then raise exception 'Correction missing'; end if;
 data:=public.prepare_ai_assistant('b1000000-0000-4000-8000-000000000001','report');
 if data->'monthly_counts'->5->'member_records_created' <> 'null'::jsonb then raise exception 'Small aggregate was not suppressed'; end if;
 for n in 1..9 loop perform public.prepare_ai_assistant('b1000000-0000-4000-8000-000000000001','help'); end loop;
 begin perform public.prepare_ai_assistant('b1000000-0000-4000-8000-000000000001','help'); raise exception 'AI rate limit bypassed';
   exception when raise_exception then if sqlerrm='AI rate limit bypassed' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000004',true);
do $$ begin
 begin perform public.create_leadership_deadline('b1000000-0000-4000-8000-000000000001',null,'All',now()+interval '2 hours');
   raise exception 'Branch pastor created church-wide deadline'; exception when raise_exception then if sqlerrm='Branch pastor created church-wide deadline' then raise; end if; end;
end $$;
select set_config('test.deadline',public.create_leadership_deadline('b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001','Monthly',now()+interval '2 hours')::text,true);
select set_config('test.reminder_deadline',public.create_leadership_deadline('b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001','Urgent',now()+interval '30 seconds')::text,true);
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000006',true);
do $$ begin
 if exists(select 1 from public.list_leadership_deadlines('b1000000-0000-4000-8000-000000000001')) then raise exception 'Other branch saw deadline'; end if;
end $$;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000005',true);
select set_config('test.report',public.start_leadership_report(current_setting('test.deadline')::uuid,'report.pdf')::text,true);
do $$ begin
 begin perform public.finish_leadership_report(current_setting('test.report')::uuid); raise exception 'Missing file finalized';
   exception when raise_exception then if sqlerrm='Missing file finalized' then raise; end if; end;
end $$;
insert into storage.objects(bucket_id,name) values('leadership-reports',current_setting('test.report'));
select public.finish_leadership_report(current_setting('test.report')::uuid);
do $$ begin
 begin perform public.start_leadership_report(current_setting('test.deadline')::uuid,'second.pdf'); raise exception 'Duplicate report allowed';
   exception when raise_exception then if sqlerrm='Duplicate report allowed' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000006',true);
do $$ begin
 if exists(select 1 from storage.objects where bucket_id='leadership-reports' and name=current_setting('test.report')) then raise exception 'Other branch accessed report file'; end if;
end $$;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000004',true);
do $$ begin
 if (select count(*) from public.list_leadership_reports(current_setting('test.deadline')::uuid)) <> 1 then raise exception 'Pastor cannot see report'; end if;
 if not exists(select 1 from storage.objects where bucket_id='leadership-reports' and name=current_setting('test.report')) then raise exception 'Pastor cannot download'; end if;
end $$;
reset role;
do $$ begin
 if public.process_leadership_reminders() <> 3 then raise exception 'Expected three threshold reminders'; end if;
 if public.process_leadership_reminders() <> 0 then raise exception 'Duplicate reminders sent'; end if;
end $$;

insert into public.organizations(id,name) values ('b1000000-0000-4000-8000-000000000002','Other church');
insert into auth.users(id,email,email_confirmed_at) values
 ('b3000000-0000-4000-8000-000000000007','visitor@example.test',now()),
 ('b3000000-0000-4000-8000-000000000008','outside@example.test',now());
insert into public.roles(id,organization_id,name,permissions) values
 ('b4000000-0000-4000-8000-000000000005','b1000000-0000-4000-8000-000000000001','Visitor','{}'),
 ('b4000000-0000-4000-8000-000000000006','b1000000-0000-4000-8000-000000000002','Other member','{}');
insert into public.assignments(user_id,organization_id,branch_id,role_id) values
 ('b3000000-0000-4000-8000-000000000007','b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000002','b4000000-0000-4000-8000-000000000005'),
 ('b3000000-0000-4000-8000-000000000008','b1000000-0000-4000-8000-000000000002',null,'b4000000-0000-4000-8000-000000000006');
set local role authenticated;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000001',true);
select set_config('test.sermon_role',public.save_custom_church_role('b1000000-0000-4000-8000-000000000001',null,'Sermon manager',array['sermons.manage'])::text,true);
select public.assign_custom_church_role('b1000000-0000-4000-8000-000000000001',current_setting('test.sermon_role')::uuid,'pastor@example.test','b2000000-0000-4000-8000-000000000001');
do $$ begin
 begin perform public.set_sermons_access('b1000000-0000-4000-8000-000000000001',true); raise exception 'Admin enabled sermons';
   exception when raise_exception then if sqlerrm='Admin enabled sermons' then raise; end if; end;
 begin perform public.list_sermons('b1000000-0000-4000-8000-000000000001'); raise exception 'Disabled sermons visible';
   exception when raise_exception then if sqlerrm='Disabled sermons visible' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000003',true);
select public.set_sermons_access('b1000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000004',true);
do $$ begin
 begin perform public.start_sermon('b1000000-0000-4000-8000-000000000001',null,'Church wide','','x.mp3','audio/mpeg'); raise exception 'Branch manager uploaded church-wide';
   exception when raise_exception then if sqlerrm='Branch manager uploaded church-wide' then raise; end if; end;
 begin perform public.start_sermon('b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000002','Other branch','','x.mp3','audio/mpeg'); raise exception 'Branch manager uploaded to another branch';
   exception when raise_exception then if sqlerrm='Branch manager uploaded to another branch' then raise; end if; end;
end $$;
select set_config('test.sermon',public.start_sermon('b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001','Test sermon','','sermon.mp3','audio/mpeg')::text,true);
do $$ begin
 begin perform public.finish_sermon(current_setting('test.sermon')::uuid); raise exception 'Published without file';
   exception when raise_exception then if sqlerrm='Published without file' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000007',true);
do $$ begin
 if exists(select 1 from public.list_sermons('b1000000-0000-4000-8000-000000000001')) then raise exception 'Visitor saw pending sermon'; end if;
 begin insert into storage.objects(bucket_id,name) values('sermons',current_setting('test.sermon')); raise exception 'Visitor uploaded sermon';
   exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000004',true);
insert into storage.objects(bucket_id,name) values('sermons',current_setting('test.sermon'));
select public.finish_sermon(current_setting('test.sermon')::uuid);
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000007',true);
do $$ begin
 if not exists(select 1 from public.list_sermons('b1000000-0000-4000-8000-000000000001') where state='published') then raise exception 'Visitor cannot see published sermon'; end if;
 if not exists(select 1 from storage.objects where bucket_id='sermons' and name=current_setting('test.sermon')) then raise exception 'Visitor cannot read sermon'; end if;
 begin perform public.edit_sermon(current_setting('test.sermon')::uuid,'Changed',''); raise exception 'Visitor edited sermon';
   exception when raise_exception then if sqlerrm='Visitor edited sermon' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000008',true);
do $$ begin
 if exists(select 1 from storage.objects where bucket_id='sermons' and name=current_setting('test.sermon')) then raise exception 'Other church accessed file'; end if;
 begin perform public.list_sermons('b1000000-0000-4000-8000-000000000001'); raise exception 'Other church saw sermons';
   exception when raise_exception then if sqlerrm='Other church saw sermons' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000003',true);
select public.set_sermons_access('b1000000-0000-4000-8000-000000000001',false);
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000007',true);
do $$ begin
 if exists(select 1 from storage.objects where bucket_id='sermons' and name=current_setting('test.sermon')) then raise exception 'Disabled sermon file accessible'; end if;
 begin perform public.list_sermons('b1000000-0000-4000-8000-000000000001'); raise exception 'Disabled sermon list accessible';
   exception when raise_exception then if sqlerrm='Disabled sermon list accessible' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000003',true);
select public.set_sermons_access('b1000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000001',true);
select public.edit_sermon(current_setting('test.sermon')::uuid,'Edited sermon','Test description');
select public.prepare_sermon_removal(current_setting('test.sermon')::uuid);
do $$ begin
 begin perform public.finish_sermon_removal(current_setting('test.sermon')::uuid); raise exception 'Removed metadata before file';
   exception when raise_exception then if sqlerrm='Removed metadata before file' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000007',true);
do $$ begin
 if exists(select 1 from public.list_sermons('b1000000-0000-4000-8000-000000000001')) then raise exception 'Visitor saw deleting sermon'; end if;
 if exists(select 1 from storage.objects where bucket_id='sermons' and name=current_setting('test.sermon')) then raise exception 'Visitor read deleting sermon'; end if;
end $$;
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000001',true);
delete from storage.objects where bucket_id='sermons' and name=current_setting('test.sermon');
select public.finish_sermon_removal(current_setting('test.sermon')::uuid);
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000003',true);
select public.set_sermons_access('b1000000-0000-4000-8000-000000000001',false);
select set_config('request.jwt.claim.sub','b3000000-0000-4000-8000-000000000004',true);
do $$ begin
 if (select can_manage from public.sermons_status('b1000000-0000-4000-8000-000000000001')) then raise exception 'Manager access retained when disabled'; end if;
 begin perform public.start_sermon('b1000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001','Disabled','','x.mp3','audio/mpeg');
   raise exception 'Disabled upload allowed'; exception when raise_exception then if sqlerrm='Disabled upload allowed' then raise; end if; end;
end $$;
rollback;
