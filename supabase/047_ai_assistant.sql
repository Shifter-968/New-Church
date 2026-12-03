-- Apply once after 046_leadership_reports.sql.
begin;

create table public.ai_request_log (
 user_id uuid not null references auth.users(id),
 organization_id uuid not null references public.organizations(id),
 created_at timestamptz not null default now()
);
create index ai_request_log_recent_idx on public.ai_request_log(created_at);
create index ai_request_log_user_idx on public.ai_request_log(user_id,created_at);
create index ai_request_log_org_idx on public.ai_request_log(organization_id,created_at);
alter table public.ai_request_log enable row level security;
revoke all on public.ai_request_log from public,anon,authenticated;

create function public.prepare_ai_assistant(target_org uuid, requested_topic text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare result jsonb;
begin
 if auth.uid() is null or not public.has_org_access(target_org) then raise exception 'Church access required.'; end if;
 if requested_topic is null or requested_topic not in ('help','membership','visitors','attendance','report','compare') then
   raise exception 'Unsupported assistant topic.';
 end if;
 if requested_topic <> 'help' then
   if not public.is_org_administrator(target_org) then raise exception 'Church administrator access is required for analytics.'; end if;
   if not exists(select 1 from public.organization_plan_assignments a join public.plans p on p.id=a.plan_id
     where a.organization_id=target_org and p.is_active and p.include_analytics) then
     raise exception 'Analytics must be included in this church’s active plan.';
   end if;
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ai-assistant-rate-limit',0));
 delete from public.ai_request_log where created_at < now()-interval '1 day';
 if (select count(*) from public.ai_request_log where user_id=auth.uid() and created_at >= now()-interval '1 minute') >= 10 then
   raise exception 'Assistant rate limit reached. Try again in a minute.';
 end if;
 if (select count(*) from public.ai_request_log where organization_id=target_org) >= 200
   or (select count(*) from public.ai_request_log) >= 2000 then
   raise exception 'Assistant daily limit reached. Try again tomorrow.';
 end if;
 insert into public.ai_request_log(user_id,organization_id) values(auth.uid(),target_org);
 if requested_topic='help' then return '{}'::jsonb; end if;
 select jsonb_agg(jsonb_build_object(
   'month',to_char(month_start,'YYYY-MM'),
   'member_records_created',case when member_count < 5 then null else member_count end,
   'visitor_records_created',case when visitor_count < 5 then null else visitor_count end,
   'attendance_checkins',case when attendance_count < 5 then null else attendance_count end
 ) order by month_start) into result from (
   select month_start,
     (select count(*) from public.members m where m.organization_id=target_org
       and m.created_at>=month_start and m.created_at<month_start+interval '1 month') as member_count,
     (select count(*) from public.visitors v where v.organization_id=target_org
       and v.created_at>=month_start and v.created_at<month_start+interval '1 month') as visitor_count,
     (select count(*) from public.event_attendance a where a.organization_id=target_org
       and a.checked_in_at>=month_start and a.checked_in_at<month_start+interval '1 month') as attendance_count
   from generate_series(date_trunc('month',now())-interval '5 months',date_trunc('month',now()),interval '1 month') month_start
 ) months;
 return jsonb_build_object('monthly_counts',result);
end
$$;
revoke all on function public.prepare_ai_assistant(uuid,text) from public,anon;
grant execute on function public.prepare_ai_assistant(uuid,text) to authenticated;
commit;
