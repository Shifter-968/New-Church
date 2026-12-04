-- Apply after 048_sermons.sql, whether or not 049 was applied.
begin;

do $$
begin
 update storage.buckets set file_size_limit=52428800 where id='sermons';
 if not found then raise exception 'Sermons bucket not found. Apply migration 048 first.'; end if;
end
$$;

commit;
