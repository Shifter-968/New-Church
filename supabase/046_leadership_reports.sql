-- Apply once after 045_bereavement.sql.
begin;

create or replace function public.save_custom_church_role(target_org uuid, target_role uuid, role_name text, role_permissions text[])
returns uuid language plpgsql security definer set search_path = ''
as $$
declare saved_id uuid;
begin
 if not public.is_org_administrator(target_org) then raise exception 'Only organization administrators can manage roles.'; end if;
 if role_name is null or length(trim(role_name)) not between 2 and 120 then raise exception 'Role name must be between 2 and 120 characters.'; end if;
 if lower(trim(role_name)) in ('member','visitor','branch administrator','organization administrator') then raise exception 'That name is reserved for a built-in role.'; end if;
 if role_permissions is null or array_position(role_permissions,null) is not null or exists (
   select 1 from unnest(role_permissions) p where p <> all(array[
     'members.view','members.create','members.update','members.delete',
     'visitors.view','visitors.create','visitors.update','visitors.delete',
     'children.view','children.create','children.update','children.delete',
     'attendance.view','attendance.create','attendance.absences.view',
     'leadership.deadlines.manage','leadership.reports.submit'
   ]::text[])
 ) then raise exception 'One or more permissions are not supported.'; end if;
 if (role_permissions && array['members.create','members.update','members.delete']::text[] and not ('members.view'=any(role_permissions)))
   or (role_permissions && array['visitors.create','visitors.update','visitors.delete']::text[] and not ('visitors.view'=any(role_permissions)))
   or (role_permissions && array['children.create','children.update','children.delete']::text[] and not ('children.view'=any(role_permissions)))
   or ('attendance.create'=any(role_permissions) and not ('attendance.view'=any(role_permissions))) then
   raise exception 'Select view access before granting create, edit or delete access for that area.';
 end if;
 if target_role is null then
   insert into public.roles(organization_id,name,permissions) values(target_org,trim(role_name),role_permissions) returning id into saved_id;
   insert into public.custom_church_roles(role_id,organization_id) values(saved_id,target_org);
 else
   update public.roles r set name=trim(role_name),permissions=role_permissions
   where r.id=target_role and r.organization_id=target_org
     and exists(select 1 from public.custom_church_roles c where c.role_id=r.id and c.organization_id=target_org)
   returning r.id into saved_id;
   if saved_id is null then raise exception 'Custom role not found in this church.'; end if;
 end if;
 return saved_id;
end
$$;

create table public.leadership_deadlines (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 branch_id uuid,
 title text not null check(length(trim(title)) between 1 and 200),
 due_at timestamptz not null,
 created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 foreign key (branch_id,organization_id) references public.branches(id,organization_id)
);
create table public.leadership_reports (
 id uuid primary key default gen_random_uuid(),
 deadline_id uuid not null references public.leadership_deadlines(id),
 submitted_by uuid not null references auth.users(id),
 file_name text not null check(length(trim(file_name)) between 1 and 200),
 submitted_at timestamptz,
 created_at timestamptz not null default now(),
 unique(deadline_id,submitted_by)
);
create table public.leadership_reminders (
 deadline_id uuid not null references public.leadership_deadlines(id),
 user_id uuid not null references auth.users(id),
 threshold_minutes integer not null check(threshold_minutes in (1440,60,1)),
 primary key(deadline_id,user_id,threshold_minutes)
);
create index leadership_deadlines_org_due_idx on public.leadership_deadlines(organization_id,due_at);
create index leadership_reports_deadline_idx on public.leadership_reports(deadline_id);
alter table public.leadership_deadlines enable row level security;
alter table public.leadership_reports enable row level security;
alter table public.leadership_reminders enable row level security;
revoke all on public.leadership_deadlines,public.leadership_reports,public.leadership_reminders from public,anon,authenticated;

create function public.leadership_has_permission(target_user uuid, target_org uuid, target_branch uuid, permission_name text, any_branch boolean)
returns boolean language sql stable security definer set search_path = ''
as $$
 select exists(select 1 from public.assignments a join public.roles r
   on r.id=a.role_id and r.organization_id=a.organization_id
   where a.user_id=target_user and a.active and a.organization_id=target_org
     and permission_name=any(r.permissions)
     and (any_branch or a.branch_id is null or a.branch_id=target_branch))
$$;

create function public.leadership_can_submit(target_user uuid, target_deadline uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
 select exists(select 1 from public.leadership_deadlines d where d.id=target_deadline
   and public.leadership_has_permission(target_user,d.organization_id,d.branch_id,'leadership.reports.submit',d.branch_id is null))
$$;

create function public.leadership_can_manage(target_user uuid, target_deadline uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
 select exists(select 1 from public.leadership_deadlines d where d.id=target_deadline and d.created_by=target_user
   and public.leadership_has_permission(target_user,d.organization_id,d.branch_id,'leadership.deadlines.manage',false))
$$;

create function public.create_leadership_deadline(target_org uuid, target_branch uuid, deadline_title text, deadline_at timestamptz)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare result uuid;
begin
 if auth.uid() is null or not public.leadership_has_permission(auth.uid(),target_org,target_branch,'leadership.deadlines.manage',false) then
   raise exception 'Deadline management permission is required for this church or branch.';
 end if;
 if deadline_title is null or length(trim(deadline_title)) not between 1 and 200
   or deadline_at is null or deadline_at <= now() then raise exception 'Enter a title and a future deadline.'; end if;
 if target_branch is not null and not exists(select 1 from public.branches b where b.id=target_branch and b.organization_id=target_org) then
   raise exception 'Branch does not belong to this church.';
 end if;
 insert into public.leadership_deadlines(organization_id,branch_id,title,due_at,created_by)
   values(target_org,target_branch,trim(deadline_title),deadline_at,auth.uid()) returning id into result;
 return result;
end
$$;

create function public.list_leadership_deadlines(target_org uuid)
returns table(id uuid,branch_id uuid,title text,due_at timestamptz,can_manage boolean,can_submit boolean)
language sql stable security definer set search_path = ''
as $$
 select d.id,d.branch_id,d.title,d.due_at,
   public.leadership_can_manage(auth.uid(),d.id),public.leadership_can_submit(auth.uid(),d.id)
 from public.leadership_deadlines d
 where d.organization_id=target_org and (public.leadership_can_manage(auth.uid(),d.id) or public.leadership_can_submit(auth.uid(),d.id))
 order by d.due_at desc,d.id limit 1000
$$;

create function public.list_leadership_reports(target_deadline uuid)
returns table(id uuid,file_name text,submitted_at timestamptz,is_mine boolean,submitter_email text)
language plpgsql stable security definer set search_path = ''
as $$
begin
 if not public.leadership_can_manage(auth.uid(),target_deadline) and not public.leadership_can_submit(auth.uid(),target_deadline) then
   raise exception 'Report access unavailable.';
 end if;
 return query select r.id,r.file_name,r.submitted_at,r.submitted_by=auth.uid(),
   case when public.leadership_can_manage(auth.uid(),target_deadline) then u.email::text else null end
 from public.leadership_reports r join auth.users u on u.id=r.submitted_by
 where r.deadline_id=target_deadline and
   (r.submitted_by=auth.uid() or (r.submitted_at is not null and public.leadership_can_manage(auth.uid(),target_deadline)))
 order by r.created_at desc,r.id limit 1000;
end
$$;

create function public.start_leadership_report(target_deadline uuid, original_name text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare result uuid;
begin
 if auth.uid() is null or not public.leadership_can_submit(auth.uid(),target_deadline) then raise exception 'Report submission permission required.'; end if;
 if original_name is null or length(trim(original_name)) not between 1 and 200
   or original_name !~* '\.(pdf|doc|docx|xls|xlsx|csv|txt)$' then
   raise exception 'Select a PDF, Word, Excel, CSV or text file.';
 end if;
 insert into public.leadership_reports(deadline_id,submitted_by,file_name)
 values(target_deadline,auth.uid(),trim(original_name))
 on conflict(deadline_id,submitted_by) do nothing returning id into result;
 if result is null then raise exception 'A report already exists or an upload is in progress for this deadline.'; end if;
 return result;
end
$$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('leadership-reports','leadership-reports',false,15728640,
 array['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','text/csv','text/plain']);

create function public.leadership_report_storage_access(object_name text, write_access boolean)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
 if write_access then
   perform 1 from public.leadership_reports r where r.id::text=object_name
     and r.submitted_by=auth.uid() and r.submitted_at is null
     and public.leadership_can_submit(auth.uid(),r.deadline_id) for update;
   return found;
 end if;
 return exists(select 1 from public.leadership_reports r where r.id::text=object_name
   and ((r.submitted_by=auth.uid() and public.leadership_can_submit(auth.uid(),r.deadline_id))
     or (r.submitted_at is not null and public.leadership_can_manage(auth.uid(),r.deadline_id))));
end
$$;
create policy "leaders upload pending reports" on storage.objects for insert to authenticated
 with check(bucket_id='leadership-reports' and public.leadership_report_storage_access(name,true));
create policy "leaders remove pending reports" on storage.objects for delete to authenticated
 using(bucket_id='leadership-reports' and public.leadership_report_storage_access(name,true));
create policy "leaders and pastors download reports" on storage.objects for select to authenticated
 using(bucket_id='leadership-reports' and public.leadership_report_storage_access(name,false));

create function public.finish_leadership_report(target_report uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
 perform 1 from public.leadership_reports r where r.id=target_report and r.submitted_by=auth.uid()
   and r.submitted_at is null and public.leadership_can_submit(auth.uid(),r.deadline_id) for update;
 if not found then raise exception 'Pending upload not found or permission revoked.'; end if;
 update public.leadership_reports r set submitted_at=now()
 where r.id=target_report and r.submitted_by=auth.uid() and r.submitted_at is null
   and public.leadership_can_submit(auth.uid(),r.deadline_id)
   and exists(select 1 from storage.objects o where o.bucket_id='leadership-reports' and o.name=r.id::text);
 if not found then raise exception 'Pending upload not found or file is missing.'; end if;
end
$$;

create function public.discard_pending_leadership_report(target_report uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
 perform 1 from public.leadership_reports r where r.id=target_report and r.submitted_by=auth.uid()
   and r.submitted_at is null for update;
 if not found then raise exception 'Pending report not found.'; end if;
 delete from public.leadership_reports r where r.id=target_report and r.submitted_by=auth.uid() and r.submitted_at is null
   and not exists(select 1 from storage.objects o where o.bucket_id='leadership-reports' and o.name=r.id::text);
 if not found then raise exception 'Pending report not found or its uploaded file must be removed first.'; end if;
end
$$;

create function public.process_leadership_reminders()
returns integer language plpgsql security definer set search_path = ''
as $$
declare item record; sent integer := 0;
begin
 for item in
   select d.id as deadline_id,d.title,d.due_at,a.user_id,t.minutes
   from public.leadership_deadlines d
   cross join (values(1440),(60),(1)) t(minutes)
   join public.assignments a on a.organization_id=d.organization_id and a.active
   join public.roles r on r.id=a.role_id and r.organization_id=a.organization_id
   where d.due_at > now() and d.due_at <= now() + make_interval(mins => t.minutes)
     and 'leadership.reports.submit'=any(r.permissions)
     and (d.branch_id is null or a.branch_id is null or a.branch_id=d.branch_id)
     and not exists(select 1 from public.leadership_reports lr where lr.deadline_id=d.id
       and lr.submitted_by=a.user_id and lr.submitted_at is not null)
   group by d.id,d.title,d.due_at,a.user_id,t.minutes
 loop
   insert into public.leadership_reminders(deadline_id,user_id,threshold_minutes)
   values(item.deadline_id,item.user_id,item.minutes) on conflict do nothing;
   if found then
     insert into public.notifications(user_id,title,message)
     values(item.user_id,'Leadership report deadline',
       'A report deadline is approaching (' || item.minutes || ' minutes or less). Open Leadership reports for details.');
     sent := sent + 1;
   end if;
 end loop;
 return sent;
end
$$;

revoke all on function public.leadership_has_permission(uuid,uuid,uuid,text,boolean),
 public.leadership_can_submit(uuid,uuid),public.leadership_can_manage(uuid,uuid),
 public.create_leadership_deadline(uuid,uuid,text,timestamptz),public.list_leadership_deadlines(uuid),
 public.list_leadership_reports(uuid),public.start_leadership_report(uuid,text),
 public.leadership_report_storage_access(text,boolean),public.finish_leadership_report(uuid),
 public.discard_pending_leadership_report(uuid),public.process_leadership_reminders() from public,anon,authenticated;
grant execute on function public.create_leadership_deadline(uuid,uuid,text,timestamptz),
 public.list_leadership_deadlines(uuid),public.list_leadership_reports(uuid),
 public.start_leadership_report(uuid,text),public.leadership_report_storage_access(text,boolean),
 public.finish_leadership_report(uuid),public.discard_pending_leadership_report(uuid) to authenticated;
commit;
