begin;

alter table public.plans
  add column if not exists max_ai_tokens_per_month integer check (max_ai_tokens_per_month > 0),
  add column if not exists max_ai_images_per_month integer check (max_ai_images_per_month > 0);

alter table public.ai_request_log
  add column if not exists id uuid,
  add column if not exists plugin text not null default 'chat',
  add column if not exists prompt_tokens integer not null default 0,
  add column if not exists completion_tokens integer not null default 0;

update public.ai_request_log set id = gen_random_uuid() where id is null;
alter table public.ai_request_log alter column id set not null;
alter table public.ai_request_log alter column id set default gen_random_uuid();
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ai_request_log_pkey' and conrelid = 'public.ai_request_log'::regclass) then
    alter table public.ai_request_log add constraint ai_request_log_pkey primary key (id);
  end if;
end $$;
create index if not exists ai_request_log_month_usage_idx
  on public.ai_request_log(user_id,created_at,plugin,prompt_tokens,completion_tokens);

create or replace function public.prepare_ai_assistant_request(target_org uuid, user_message text, requested_plugin text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  request_id uuid;
  token_limit integer;
  image_limit integer;
  used_tokens bigint;
  used_images bigint;
  result jsonb;
begin
  if auth.uid() is null or not public.has_org_access(target_org) then raise exception 'Church access required.'; end if;
  perform public.assert_church_plan_allows_write(target_org);
  if user_message is null or char_length(btrim(user_message)) < 1 or char_length(btrim(user_message)) > 4000
    or requested_plugin not in ('chat','document','image') then
    raise exception 'Invalid assistant request.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text || ':' || to_char(now(),'YYYY-MM'),0));

  select p.max_ai_tokens_per_month, p.max_ai_images_per_month
    into token_limit, image_limit
  from public.organization_plan_assignments a
  join public.plans p on p.id=a.plan_id
  where a.organization_id=target_org and p.is_active;

  select coalesce(sum(prompt_tokens + completion_tokens),0)
    into used_tokens
  from public.ai_request_log
  where organization_id=target_org
    and created_at >= date_trunc('month',now())
    and created_at < date_trunc('month',now()) + interval '1 month';

  select coalesce(count(*),0)
    into used_images
  from public.ai_request_log
  where organization_id=target_org and plugin='image'
    and created_at >= date_trunc('month',now())
    and created_at < date_trunc('month',now()) + interval '1 month';

  if token_limit is not null and used_tokens >= token_limit then
    raise exception 'Monthly AI token limit reached.';
  end if;
  if requested_plugin='image' and image_limit is not null and used_images >= image_limit then
    raise exception 'Monthly AI image limit reached.';
  end if;

  if requested_plugin <> 'chat' and not public.is_org_administrator(target_org) then
    raise exception 'Church administrator access is required for document and image plugins.';
  end if;

  if (select count(*) from public.ai_request_log
      where user_id=auth.uid() and created_at >= now()-interval '1 minute') >= 10 then
    raise exception 'Assistant rate limit reached. Try again in a minute.';
  end if;

  insert into public.ai_request_log(user_id,organization_id,plugin,prompt_tokens)
  values(auth.uid(),target_org,requested_plugin,1000)
  returning id into request_id;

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

  return jsonb_build_object(
    'request_id',request_id,
    'token_limit',token_limit,
    'used_tokens',used_tokens,
    'image_limit',image_limit,
    'used_images',used_images,
    'analytics_allowed',public.is_org_administrator(target_org),
    'monthly_counts',result
  );
end
$$;
revoke all on function public.prepare_ai_assistant_request(uuid,text,text) from public,anon;
grant execute on function public.prepare_ai_assistant_request(uuid,text,text) to authenticated;

create or replace function public.consume_ai_usage(target_request uuid, used_prompt integer, used_completion integer)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if used_prompt is null or used_completion is null or used_prompt < 0 or used_completion < 0
    or used_prompt > 100000 or used_completion > 100000 then raise exception 'Invalid token usage.'; end if;
  update public.ai_request_log
    set prompt_tokens=used_prompt, completion_tokens=used_completion
  where id=target_request and user_id=auth.uid();
  if not found then raise exception 'AI usage record not found.'; end if;
end
$$;
revoke all on function public.consume_ai_usage(uuid,integer,integer) from public,anon;
grant execute on function public.consume_ai_usage(uuid,integer,integer) to authenticated;

create or replace function public.global_app_search(target_org uuid, search_text text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  needle text;
  result jsonb;
begin
  if auth.uid() is null or not public.has_org_access(target_org) then raise exception 'Church access required.'; end if;
  needle := lower(btrim(coalesce(search_text,'')));
  if char_length(needle) < 2 or char_length(needle) > 100 then return '[]'::jsonb; end if;

  with found as (
    select 'navigation' kind, label title, id route, '' detail
      from (values
        ('dashboard','Overview'),('members','Members'),('membership-requests','Membership requests'),
        ('visitors','Visitors'),('branches','Branches'),('users','Users & access'),('roles','Roles & permissions'),
        ('attendance','Attendance'),('reports','Reports'),('leadership-reports','Leadership reports'),
        ('billing','Billing'),('org-settings','Organization settings'),('community','Community'),
        ('announcements','Announcements'),('calendar','My calendar'),('events','Events'),('sermons','Sermons')
      ) nav(id,label)
      where lower(label) like '%' || needle || '%' or lower(id) like '%' || needle || '%'
    union all
    select 'member','Member: ' || m.first_name || ' ' || m.last_name,m.id::text,
      coalesce(b.name,'No branch') from public.members m
      left join public.branches b on b.id=m.branch_id
      where m.organization_id=target_org
        and public.has_member_permission(target_org,m.branch_id,'view')
        and lower(m.first_name || ' ' || m.last_name || ' ' || coalesce(m.email,'') || ' ' || coalesce(m.phone,'')) like '%' || needle || '%'
    union all
    select 'branch','Branch: ' || b.name,b.id::text,b.name from public.branches b
      where b.organization_id=target_org and lower(b.name) like '%' || needle || '%'
    union all
    select 'announcement',a.title,a.id::text,left(a.content,180) from public.announcements a
      where a.organization_id=target_org and lower(a.title || ' ' || a.content) like '%' || needle || '%'
    union all
    select 'event',e.title,e.id::text,coalesce(e.location,left(e.description,180)) from public.church_events e
      where e.organization_id=target_org and lower(e.title || ' ' || e.description || ' ' || e.location) like '%' || needle || '%'
    union all
    select 'sermon',s.title,s.id::text,left(s.description,180) from public.sermons s
      join public.organizations o on o.id=s.organization_id
      where s.organization_id=target_org and o.sermons_enabled
        and s.state='published'
        and public.has_org_access(s.organization_id)
        and lower(s.title || ' ' || s.description || ' ' || s.file_name) like '%' || needle || '%'
    union all
    select 'connect',c.name,c.id::text,left(c.description,180)
      from public.connect_groups c
      join public.connect_members cm on cm.connect_id=c.id and cm.user_id=auth.uid() and cm.status='ACTIVE'
      where c.organization_id=target_org and c.status='ACTIVE'
        and public.connect_has_assignment(auth.uid(),c.organization_id,c.branch_id)
        and lower(c.name || ' ' || c.description) like '%' || needle || '%'
  )
  select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'title',title,'route',route,'detail',detail) order by kind,title), '[]'::jsonb)
    into result from found limit 30;
  return result;
end
$$;
revoke all on function public.global_app_search(uuid,text) from public,anon;
grant execute on function public.global_app_search(uuid,text) to authenticated;

commit;
