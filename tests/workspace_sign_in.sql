-- Run only against an isolated test database after migration 051.
begin;
insert into public.organizations (id, name) values
 ('11000000-0000-4000-8000-000000000001', 'Sign-in Church A'),
 ('11000000-0000-4000-8000-000000000002', 'Sign-in Church B');
insert into auth.users (id, email, email_confirmed_at) values
 ('12000000-0000-4000-8000-000000000001', 'unregistered@example.test', now()),
 ('12000000-0000-4000-8000-000000000002', 'assigned@example.test', now()),
 ('12000000-0000-4000-8000-000000000003', 'applicant@example.test', now()),
 ('12000000-0000-4000-8000-000000000004', 'member-review@example.test', now()),
 ('12000000-0000-4000-8000-000000000005', 'visitor-review@example.test', now()),
 ('12000000-0000-4000-8000-000000000006', 'owner@example.test', now()),
 ('12000000-0000-4000-8000-000000000007', 'inactive@example.test', now());
insert into public.roles (id, organization_id, name) values
 ('13000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000001', 'Sign-in test');
insert into public.assignments (user_id, organization_id, role_id, active) values
 ('12000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000001', '13000000-0000-4000-8000-000000000001', true),
 ('12000000-0000-4000-8000-000000000007', '11000000-0000-4000-8000-000000000001', '13000000-0000-4000-8000-000000000001', false);
insert into public.platform_owners (user_id) values ('12000000-0000-4000-8000-000000000006');
insert into public.organization_applications (applicant_user_id, applicant_email, organization_name, account_role, address, city, country, first_name, last_name, phone, birth_date)
 values ('12000000-0000-4000-8000-000000000003', 'applicant@example.test', 'Applicant Church', 'CHURCH_ADMIN', 'Address', 'City', 'Country', 'Test', 'Applicant', '123', '1990-01-01');
insert into public.member_registration_reviews (user_id, organization_id, registration, account_email)
 values ('12000000-0000-4000-8000-000000000004', '11000000-0000-4000-8000-000000000001', '{}', 'member-review@example.test');
insert into public.visitor_registration_reviews (user_id, organization_id, registration, account_email)
 values ('12000000-0000-4000-8000-000000000005', '11000000-0000-4000-8000-000000000001', '{}', 'visitor-review@example.test');

set local role authenticated;
select set_config('request.jwt.claim.sub', '12000000-0000-4000-8000-000000000001', true);
do $$ begin
 if public.workspace_sign_in_allowed(null) or public.workspace_sign_in_allowed('11000000-0000-4000-8000-000000000001') then raise exception 'Unregistered account allowed'; end if;
end $$;
select set_config('request.jwt.claim.sub', '12000000-0000-4000-8000-000000000002', true);
do $$ begin
 if not public.workspace_sign_in_allowed(null) or not public.workspace_sign_in_allowed('11000000-0000-4000-8000-000000000001')
   or public.workspace_sign_in_allowed('11000000-0000-4000-8000-000000000002') then raise exception 'Assignment scope is incorrect'; end if;
end $$;
select set_config('request.jwt.claim.sub', '12000000-0000-4000-8000-000000000003', true);
do $$ begin
 if not public.workspace_sign_in_allowed(null) or public.workspace_sign_in_allowed('11000000-0000-4000-8000-000000000001') then raise exception 'Application scope is incorrect'; end if;
end $$;
select set_config('request.jwt.claim.sub', '12000000-0000-4000-8000-000000000004', true);
do $$ begin
 if not public.workspace_sign_in_allowed('11000000-0000-4000-8000-000000000001') or public.workspace_sign_in_allowed('11000000-0000-4000-8000-000000000002') then raise exception 'Member review scope is incorrect'; end if;
end $$;
select set_config('request.jwt.claim.sub', '12000000-0000-4000-8000-000000000005', true);
do $$ begin
 if not public.workspace_sign_in_allowed(null) or not public.workspace_sign_in_allowed('11000000-0000-4000-8000-000000000001') or public.workspace_sign_in_allowed('11000000-0000-4000-8000-000000000002') then raise exception 'Visitor review scope is incorrect'; end if;
end $$;
select set_config('request.jwt.claim.sub', '12000000-0000-4000-8000-000000000006', true);
do $$ begin
 if not public.workspace_sign_in_allowed(null) or not public.workspace_sign_in_allowed('11000000-0000-4000-8000-000000000002') then raise exception 'Owner denied'; end if;
end $$;
select set_config('request.jwt.claim.sub', '12000000-0000-4000-8000-000000000007', true);
do $$ begin
 if public.workspace_sign_in_allowed(null) then raise exception 'Inactive assignment allowed'; end if;
end $$;
rollback;
