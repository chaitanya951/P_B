alter table public.deletion_jobs add column recheck_after timestamptz;

create function public.prepare_deletions(p_limit integer default 100)
returns void language plpgsql set search_path = '' as $$
begin
  insert into public.deletion_jobs (storage_key)
    select keys.key from (
      select id from public.print_requests where files_purged_at is null and files_expire_at<=now()
      order by files_expire_at limit greatest(1,least(p_limit,300))
    ) due
    join public.request_files f on f.request_id=due.id
    cross join lateral (values (f.storage_key),(f.preview_key)) as keys(key)
    where keys.key is not null
    on conflict (storage_key) do nothing;

  insert into public.deletion_jobs (storage_key,recheck_after)
    select u.storage_key, case when u.lease_until is not null then now()+interval '1 minute' end
    from public.upload_slots u join public.upload_sessions d on d.id=u.session_id
    join public.shops s on s.id=d.shop_id
    where (u.lease_until is null or u.lease_until<=now())
      and (u.removed_at is not null or d.request_id is null and (d.expires_at<=now() or d.qr_version<>s.qr_version))
      and not exists (select 1 from public.deletion_jobs j where j.storage_key=u.storage_key)
    order by d.expires_at limit greatest(1,least(p_limit,300))
    on conflict (storage_key) do nothing;
end;
$$;

create function public.take_deletions(p_limit integer default 60)
returns setof public.deletion_jobs language sql set search_path = '' as $$
  with due as (
    select id from public.deletion_jobs where deleted_at is null and run_after<=now()
      and (lease_until is null or lease_until<=now())
    order by run_after limit greatest(1,least(p_limit,100)) for update skip locked
  )
  update public.deletion_jobs job set attempts=attempts+1, lease_until=now()+interval '3 minutes'
    from due where job.id=due.id returning job.*;
$$;

create function public.finish_deletion(p_job uuid,p_attempt integer,p_success boolean)
returns void language sql set search_path = '' as $$
  update public.deletion_jobs set
    deleted_at=case when p_success and (recheck_after is null or recheck_after<=now()) then now() end,
    lease_until=null,
    run_after=case when p_success then greatest(run_after,recheck_after)
      else now()+make_interval(mins=>least(60,1<<least(attempts,6))) end,
    last_error=case when p_success then null else 'storage_verification_failed' end
  where id=p_job and attempts=p_attempt and deleted_at is null;
$$;

create function public.finalize_retention(p_limit integer default 100)
returns void language plpgsql set search_path = '' as $$
declare target uuid;
begin
  for target in
    select r.id from public.print_requests r
    where r.files_purged_at is null and r.files_expire_at<=now()
      and not exists (
        select 1 from public.request_files f
        cross join lateral (values (f.storage_key),(f.preview_key)) as keys(key)
        where f.request_id=r.id and keys.key is not null and not exists (
          select 1 from public.deletion_jobs j where j.storage_key=keys.key and j.deleted_at is not null
        )
      )
    order by r.files_expire_at limit greatest(1,least(p_limit,300)) for update skip locked
  loop
    update public.request_files set deleted_at=now() where request_id=target and deleted_at is null;
    delete from public.request_files where request_id=target;
    update public.status_events set note=null where request_id=target and note is not null;
    update public.print_requests set files_purged_at=now(),customer_mobile=null,instructions=null where id=target;
  end loop;

  delete from public.upload_slots u using public.upload_sessions d
    where u.session_id=d.id and (
      (u.removed_at is not null or d.request_id is null)
        and exists (select 1 from public.deletion_jobs j where j.storage_key=u.storage_key and j.deleted_at is not null)
      or d.request_id is not null and d.expires_at<=now() and u.removed_at is null
    );
  delete from public.upload_sessions d where d.expires_at<=now()
    and not exists (select 1 from public.upload_slots u where u.session_id=d.id);
  delete from public.print_requests where metadata_expire_at<=now() and files_purged_at is not null;
  delete from public.rate_limits where window_end<=now()-interval '10 minutes';
  delete from public.audit_logs where created_at<=now()-interval '90 days';
  delete from public.deletion_jobs j where j.deleted_at<=now()-interval '7 days'
    and not exists (select 1 from public.request_files f where f.storage_key=j.storage_key or f.preview_key=j.storage_key)
    and not exists (select 1 from public.upload_slots u where u.storage_key=j.storage_key);
end;
$$;

revoke all on function public.prepare_deletions(integer) from public, anon, authenticated;
revoke all on function public.take_deletions(integer) from public, anon, authenticated;
revoke all on function public.finish_deletion(uuid,integer,boolean) from public, anon, authenticated;
revoke all on function public.finalize_retention(integer) from public, anon, authenticated;
grant execute on function public.prepare_deletions(integer) to service_role;
grant execute on function public.take_deletions(integer) to service_role;
grant execute on function public.finish_deletion(uuid,integer,boolean) to service_role;
grant execute on function public.finalize_retention(integer) to service_role;

