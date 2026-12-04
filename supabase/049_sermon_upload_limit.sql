-- Apply once after 048_sermons.sql.
begin;

do $$
begin
 update storage.buckets set file_size_limit=104857600 where id='sermons';
 if not found then raise exception 'Sermons bucket not found. Apply migration 048 first.'; end if;
end
$$;

commit;
