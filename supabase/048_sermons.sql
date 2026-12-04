-- Apply once after 047_ai_assistant.sql.
begin;

alter table public.organizations add column sermons_enabled boolean not null default false;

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
     'leadership.deadlines.manage','leadership.reports.submit','sermons.manage'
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

create table public.sermons (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 branch_id uuid,
 title text not null check(length(trim(title)) between 1 and 200),
 description text not null default '' check(length(description) <= 2000),
 file_name text not null check(length(trim(file_name)) between 1 and 200),
 media_type text not null check(media_type in ('audio/mpeg','audio/mp4','audio/ogg','audio/webm','video/mp4','video/webm')),
 uploaded_by uuid not null references auth.users(id),
 state text not null default 'uploading' check(state in ('uploading','published','deleting')),
 created_at timestamptz not null default now(),
 published_at timestamptz,
 foreign key (branch_id,organization_id) references public.branches(id,organization_id)
);
create index sermons_org_created_idx on public.sermons(organization_id,created_at desc);
alter table public.sermons enable row level security;
revoke all on public.sermons from public,anon,authenticated;

create function public.sermons_can_manage(target_org uuid, target_branch uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
 select auth.uid() is not null and exists(select 1 from public.organizations o where o.id=target_org and o.sermons_enabled)
   and (public.is_org_administrator(target_org) or exists (
     select 1 from public.assignments a join public.roles r on r.id=a.role_id and r.organization_id=a.organization_id
     where a.user_id=auth.uid() and a.active and a.organization_id=target_org
       and 'sermons.manage'=any(r.permissions) and (a.branch_id is null or a.branch_id=target_branch)
   ))
$$;

create function public.sermons_status(target_org uuid)
returns table(enabled boolean, can_manage boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
 if auth.uid() is null or not public.has_org_access(target_org) then raise exception 'Church access required.'; end if;
 return query select o.sermons_enabled, o.sermons_enabled and (
   public.is_org_administrator(o.id) or exists(select 1 from public.assignments a join public.roles r
     on r.id=a.role_id and r.organization_id=a.organization_id where a.user_id=auth.uid() and a.active
     and a.organization_id=o.id and 'sermons.manage'=any(r.permissions)))
 from public.organizations o where o.id=target_org;
 if not found then raise exception 'Church not found.'; end if;
end
$$;

create function public.set_sermons_access(target_org uuid, enabled boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
 if not public.is_platform_owner() then raise exception 'Only a platform owner can change sermon access.'; end if;
 if enabled is null then raise exception 'Select whether access is enabled.'; end if;
 update public.organizations set sermons_enabled=enabled where id=target_org;
 if not found then raise exception 'Church not found.'; end if;
end
$$;

create function public.list_sermons(target_org uuid)
returns table(id uuid,branch_id uuid,title text,description text,file_name text,media_type text,state text,created_at timestamptz,can_manage boolean,is_uploader boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
 if not public.has_org_access(target_org) or not exists(select 1 from public.organizations o where o.id=target_org and o.sermons_enabled)
   then raise exception 'Sermon access is unavailable.'; end if;
 return query select s.id,s.branch_id,s.title,s.description,s.file_name,s.media_type,s.state,s.created_at,
   public.sermons_can_manage(s.organization_id,s.branch_id),s.uploaded_by=auth.uid()
 from public.sermons s where s.organization_id=target_org
   and (s.state='published' or public.sermons_can_manage(s.organization_id,s.branch_id))
 order by s.created_at desc,s.id limit 1000;
end
$$;

create function public.start_sermon(target_org uuid,target_branch uuid,sermon_title text,sermon_description text,original_name text,content_type text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare result uuid;
begin
 if not public.sermons_can_manage(target_org,target_branch) then raise exception 'Sermon management permission is required for this scope.'; end if;
 if target_branch is not null and not exists(select 1 from public.branches where id=target_branch and organization_id=target_org)
   then raise exception 'Branch does not belong to this church.'; end if;
 if sermon_title is null or length(trim(sermon_title)) not between 1 and 200
   or sermon_description is null or length(sermon_description)>2000
   or original_name is null or length(trim(original_name)) not between 1 and 200
   or content_type not in ('audio/mpeg','audio/mp4','audio/ogg','audio/webm','video/mp4','video/webm')
   or content_type is null then raise exception 'Enter a valid title, description and audio or video file.'; end if;
 insert into public.sermons(organization_id,branch_id,title,description,file_name,media_type,uploaded_by)
 values(target_org,target_branch,trim(sermon_title),trim(sermon_description),trim(original_name),content_type,auth.uid())
 returning id into result;
 return result;
end
$$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('sermons','sermons',false,52428800,array['audio/mpeg','audio/mp4','audio/ogg','audio/webm','video/mp4','video/webm']);

create function public.sermon_storage_access(object_name text, operation text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
 if operation='upload' then
   perform 1 from public.sermons s where s.id::text=object_name and s.state='uploading'
     and s.uploaded_by=auth.uid() and public.sermons_can_manage(s.organization_id,s.branch_id) for update;
   return found;
 end if;
 return exists(select 1 from public.sermons s where s.id::text=object_name
   and exists(select 1 from public.organizations o where o.id=s.organization_id and o.sermons_enabled)
   and case operation
     when 'read' then (s.state='published' and public.has_org_access(s.organization_id))
       or (s.state in ('uploading','deleting') and public.sermons_can_manage(s.organization_id,s.branch_id))
     when 'delete' then s.state='deleting' and public.sermons_can_manage(s.organization_id,s.branch_id)
     else false end);
end
$$;
create policy "sermon upload" on storage.objects for insert to authenticated
 with check(bucket_id='sermons' and public.sermon_storage_access(name,'upload'));
create policy "sermon read" on storage.objects for select to authenticated
 using(bucket_id='sermons' and public.sermon_storage_access(name,'read'));
create policy "sermon removal" on storage.objects for delete to authenticated
 using(bucket_id='sermons' and public.sermon_storage_access(name,'delete'));

create function public.finish_sermon(target_sermon uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
 update public.sermons s set state='published',published_at=now()
 where s.id=target_sermon and s.state='uploading' and s.uploaded_by=auth.uid()
   and public.sermons_can_manage(s.organization_id,s.branch_id)
   and exists(select 1 from storage.objects o where o.bucket_id='sermons' and o.name=s.id::text);
 if not found then raise exception 'Pending upload unavailable or media file is missing.'; end if;
end
$$;

create function public.edit_sermon(target_sermon uuid,sermon_title text,sermon_description text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
 if sermon_title is null or length(trim(sermon_title)) not between 1 and 200
   or sermon_description is null or length(sermon_description)>2000 then raise exception 'Enter a valid title and description.'; end if;
 update public.sermons s set title=trim(sermon_title),description=trim(sermon_description)
 where s.id=target_sermon and s.state='published' and public.sermons_can_manage(s.organization_id,s.branch_id);
 if not found then raise exception 'Sermon unavailable or management permission required.'; end if;
end
$$;

create function public.prepare_sermon_removal(target_sermon uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
 update public.sermons s set state='deleting'
 where s.id=target_sermon and public.sermons_can_manage(s.organization_id,s.branch_id);
 if not found then raise exception 'Sermon unavailable or management permission required.'; end if;
end
$$;

create function public.finish_sermon_removal(target_sermon uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
 delete from public.sermons s where s.id=target_sermon and s.state='deleting'
   and public.sermons_can_manage(s.organization_id,s.branch_id)
   and not exists(select 1 from storage.objects o where o.bucket_id='sermons' and o.name=s.id::text);
 if not found then raise exception 'Sermon unavailable or media file must be removed first.'; end if;
end
$$;

revoke all on function public.sermons_can_manage(uuid,uuid),public.sermons_status(uuid),public.set_sermons_access(uuid,boolean),
 public.list_sermons(uuid),public.start_sermon(uuid,uuid,text,text,text,text),public.sermon_storage_access(text,text),
 public.finish_sermon(uuid),public.edit_sermon(uuid,text,text),public.prepare_sermon_removal(uuid),
 public.finish_sermon_removal(uuid) from public,anon,authenticated;
grant execute on function public.sermons_status(uuid),public.set_sermons_access(uuid,boolean),public.list_sermons(uuid),
 public.start_sermon(uuid,uuid,text,text,text,text),public.sermon_storage_access(text,text),
 public.finish_sermon(uuid),public.edit_sermon(uuid,text,text),public.prepare_sermon_removal(uuid),
 public.finish_sermon_removal(uuid) to authenticated;
commit;
