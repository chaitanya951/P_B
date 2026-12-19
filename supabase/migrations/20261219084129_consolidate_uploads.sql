begin;

-- Move draft and staging records in the same transaction that replaces the old upload API.
lock table public.print_requests, public.request_files, public.upload_sessions, public.upload_slots in access exclusive mode;

alter table public.print_requests
  alter column tracking_token_hash drop not null,
  alter column customer_name drop not null,
  alter column file_count drop not null,
  alter column status drop not null,
  add column draft_token_hash bytea unique check (octet_length(draft_token_hash) = 32),
  add column draft_qr_version integer,
  add column draft_expires_at timestamptz,
  add column draft_ip_key text,
  add constraint print_request_state check (
    (status is null and draft_token_hash is not null and draft_qr_version is not null and draft_expires_at is not null
      and tracking_token_hash is null and customer_name is null and file_count is null)
    or (status is not null and tracking_token_hash is not null and customer_name is not null and file_count is not null)
  );

alter table public.request_files
  alter column print_options set default '{}'::jsonb,
  add column content_digest text,
  add column uploaded_at timestamptz,
  add column removed_at timestamptz,
  add column lease_id uuid,
  add column lease_until timestamptz,
  add column upload_ip_key text,
  add column signature_recheck_at timestamptz;

create index print_drafts_pending_ip on public.print_requests (draft_ip_key, draft_expires_at) where status is null;
create index print_drafts_expiry on public.print_requests (draft_expires_at) where draft_expires_at is not null;
create index request_files_upload_ip on public.request_files (upload_ip_key) where upload_ip_key is not null;
create index request_files_upload_lease on public.request_files (lease_until) where lease_until is not null;

alter policy request_owner on public.print_requests using (
  status is not null and exists (select 1 from public.shops s where s.id = shop_id and s.owner_id = (select auth.uid()))
);
alter policy validated_file_owner on public.request_files using (
  scan_status='not_scanned' and deleted_at is null and removed_at is null and exists (
    select 1 from public.print_requests r where r.id=request_id
      and r.status is not null and r.files_expire_at>now() and r.files_purged_at is null
  )
);
revoke select on public.request_files from authenticated;
grant select (id,request_id,storage_key,original_name,mime_type,size,page_count,print_options,scan_status,preview_key,deleted_at)
  on public.request_files to authenticated;

create or replace function public.broadcast_print_status() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is null then return new; end if;
  if tg_op='INSERT' or new.status is distinct from old.status then
    perform realtime.send(jsonb_build_object('id',new.id,'status',new.status), 'request_changed', 'shop:'||new.shop_id::text, true);
    if tg_op='UPDATE' and old.status is not null then
      perform realtime.send('{}'::jsonb, 'changed', 'track:'||encode(new.tracking_token_hash,'hex'), false);
    end if;
  end if;
  return new;
end;
$$;

insert into public.print_requests (id,shop_id,status,created_at,draft_token_hash,draft_qr_version,draft_expires_at,draft_ip_key)
select id,shop_id,null,created_at,secret_hash,qr_version,expires_at,ip_key
from public.upload_sessions where request_id is null;

update public.print_requests r set draft_token_hash=d.secret_hash,draft_qr_version=d.qr_version,
  draft_expires_at=d.expires_at,draft_ip_key=d.ip_key
from public.upload_sessions d where r.id=d.request_id;

update public.request_files f set content_digest=u.content_digest,uploaded_at=u.uploaded_at,
  signature_recheck_at=u.signature_recheck_at
from public.upload_slots u join public.upload_sessions d on d.id=u.session_id
where d.request_id=f.request_id and f.storage_key=u.storage_key and u.removed_at is null;

insert into public.request_files (id,request_id,original_name,mime_type,size,storage_key,content_digest,
  scan_status,uploaded_at,removed_at,page_count,lease_id,lease_until,upload_ip_key,signature_recheck_at)
select u.id,coalesce(d.request_id,d.id),u.original_name,u.mime_type,u.size,u.storage_key,u.content_digest,
  u.scan_status,u.uploaded_at,u.removed_at,u.page_count,u.lease_id,u.lease_until,u.ip_key,u.signature_recheck_at
from public.upload_slots u join public.upload_sessions d on d.id=u.session_id
where d.request_id is null or u.removed_at is not null;

-- A submitted file may already have been purged while its former staging row still exists.
insert into public.deletion_jobs (storage_key,recheck_after)
select u.storage_key,u.signature_recheck_at
from public.upload_slots u join public.upload_sessions d on d.id=u.session_id
where d.request_id is not null and u.removed_at is null
  and not exists (select 1 from public.request_files f where f.storage_key=u.storage_key)
on conflict (storage_key) do update set
  run_after=now(),deleted_at=null,recheck_after=greatest(deletion_jobs.recheck_after,excluded.recheck_after)
where deletion_jobs.deleted_at is not null and excluded.recheck_after>now();

drop function public.reserve_public_upload(uuid,text,bytea,uuid,text,text,integer,text);
drop function public.reserve_upload(uuid,text,bytea,uuid,text,text,integer);
drop function public.claim_upload(uuid,text,bytea,uuid);
drop function public.remove_upload(uuid,text,bytea,uuid);
drop function public.finish_upload(uuid,uuid,boolean,integer);
drop function public.bind_upload_content(uuid,uuid,text);
drop function public.lock_draft(uuid,text,bytea);

create function public.lock_draft(p_shop uuid,p_slug text,p_hash bytea)
returns public.print_requests language plpgsql set search_path = '' as $$
declare shop public.shops; draft public.print_requests;
begin
  select * into strict shop from public.shops where id=p_shop and slug=p_slug for share;
  select * into strict draft from public.print_requests where shop_id=shop.id
    and draft_token_hash=p_hash and draft_qr_version=shop.qr_version
    and status is null and draft_expires_at>now() for update;
  if not shop.is_online then raise exception using errcode='40001'; end if;
  return draft;
end;
$$;

create or replace function public.create_public_draft(p_shop uuid,p_slug text,p_hash bytea,p_ip text)
returns void language plpgsql set search_path = '' as $$
declare shop public.shops;
begin
  perform pg_advisory_xact_lock(hashtextextended('draft:' || p_ip,0));
  select * into strict shop from public.shops where id=p_shop and slug=p_slug and is_online for share;
  if (select count(*) from public.print_requests where draft_ip_key=p_ip and status is null and draft_expires_at>now())>=4
    then raise exception using errcode='PB429'; end if;
  insert into public.print_requests (shop_id,status,draft_token_hash,draft_qr_version,draft_expires_at,draft_ip_key)
    values (shop.id,null,p_hash,shop.qr_version,now()+interval '1 hour',p_ip);
end;
$$;

create function public.reserve_public_upload(
  p_shop uuid,p_slug text,p_hash bytea,p_file uuid,p_name text,p_mime text,p_size integer,p_ip text
) returns public.request_files language plpgsql set search_path = '' as $$
declare draft public.print_requests; file public.request_files; file_count integer; bytes bigint; staged bigint; ext text;
  recheck timestamptz := now()+interval '26 hours 10 minutes';
begin
  perform pg_advisory_xact_lock(hashtextextended('slot:' || p_ip,0));
  draft := public.lock_draft(p_shop,p_slug,p_hash);
  select * into file from public.request_files where id=p_file and request_id=draft.id;
  if found then
    if file.removed_at is not null or (file.original_name,file.mime_type,file.size) is distinct from (p_name,p_mime,p_size)
      then raise exception using errcode='22023'; end if;
    if file.uploaded_at is not null then return file; end if;
    update public.request_files set signature_recheck_at=greatest(signature_recheck_at,recheck)
      where id=file.id returning * into file;
    return file;
  end if;

  if (select count(*) from public.request_files f join public.print_requests r on r.id=f.request_id
      where f.upload_ip_key=p_ip and (r.status is null or f.removed_at is not null))>=30
    then raise exception using errcode='PB429'; end if;
  select count(*) filter (where removed_at is null),coalesce(sum(size) filter (where removed_at is null),0),
    coalesce(sum(case when uploaded_at is not null and removed_at is null then size else 25000000 end),0)
    into file_count,bytes,staged from public.request_files where request_id=draft.id;
  ext := case p_mime when 'application/pdf' then 'pdf' when 'application/msword' then 'doc'
    when 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' then 'docx'
    when 'image/jpeg' then 'jpg' when 'image/png' then 'png' end;
  if ext is null or p_size not between 1 and 25000000 or file_count>=10
      or bytes+p_size>100000000 or staged+25000000>125000000 then raise exception using errcode='22023'; end if;

  insert into public.request_files (id,request_id,original_name,mime_type,size,storage_key,upload_ip_key,signature_recheck_at)
    values (p_file,draft.id,p_name,p_mime,p_size,
      'shops/'||p_shop||'/requests/'||draft.id||'/'||gen_random_uuid()||'.'||ext,p_ip,recheck)
    returning * into file;
  return file;
end;
$$;

create function public.claim_upload(p_shop uuid,p_slug text,p_hash bytea,p_file uuid)
returns public.request_files language plpgsql set search_path = '' as $$
declare draft public.print_requests; file public.request_files;
begin
  perform pg_advisory_xact_lock(675163291);
  draft := public.lock_draft(p_shop,p_slug,p_hash);
  select * into strict file from public.request_files
    where id=p_file and request_id=draft.id and removed_at is null for update;
  if file.uploaded_at is not null then return file; end if;
  if file.lease_until>now() or (select count(*) from public.request_files where lease_until>now())>=8
    then raise exception using errcode='40001'; end if;
  update public.request_files set lease_until=now()+interval '3 minutes',lease_id=gen_random_uuid()
    where id=p_file returning * into file;
  return file;
end;
$$;

create function public.finish_upload(p_file uuid,p_lease uuid,p_success boolean,p_pages integer)
returns void language sql set search_path = '' as $$
  update public.request_files set lease_id=null,lease_until=null,
    uploaded_at=case when p_success then now() end,
    scan_status=case when p_success then 'not_scanned'::public.scan_status else scan_status end,
    page_count=case when p_success then p_pages end
  where id=p_file and lease_id=p_lease and lease_until>now();
$$;

create function public.remove_upload(p_shop uuid,p_slug text,p_hash bytea,p_file uuid)
returns void language plpgsql set search_path = '' as $$
declare draft public.print_requests;
begin
  draft := public.lock_draft(p_shop,p_slug,p_hash);
  update public.request_files set removed_at=coalesce(removed_at,now())
    where id=p_file and request_id=draft.id and (lease_until is null or lease_until<=now());
  if not found and exists (select 1 from public.request_files where id=p_file and request_id=draft.id)
    then raise exception using errcode='40001'; end if;
end;
$$;

revoke all on function public.lock_draft(uuid,text,bytea),public.reserve_public_upload(uuid,text,bytea,uuid,text,text,integer,text),
  public.claim_upload(uuid,text,bytea,uuid),public.finish_upload(uuid,uuid,boolean,integer),public.remove_upload(uuid,text,bytea,uuid)
  from public,anon,authenticated;
grant execute on function public.lock_draft(uuid,text,bytea),public.reserve_public_upload(uuid,text,bytea,uuid,text,text,integer,text),
  public.claim_upload(uuid,text,bytea,uuid),public.finish_upload(uuid,uuid,boolean,integer),public.remove_upload(uuid,text,bytea,uuid)
  to service_role;

create or replace function public.submit_print(
  p_shop uuid,p_slug text,p_hash bytea,p_tracking bytea,p_name text,p_mobile text,
  p_instructions text,p_files jsonb,p_settings jsonb
) returns uuid language plpgsql set search_path = '' as $$
declare shop public.shops; draft public.print_requests; expected_files integer; applied integer;
begin
  select * into strict shop from public.shops where id=p_shop and slug=p_slug for share;
  select * into strict draft from public.print_requests where shop_id=shop.id and draft_token_hash=p_hash
    and draft_qr_version=shop.qr_version and draft_expires_at>now() for update;
  if draft.status is not null then return draft.id; end if;
  if not shop.is_online or p_settings is distinct from shop.supported_options then
    raise exception using errcode='40001';
  end if;

  expected_files := jsonb_array_length(p_files);
  if expected_files not between 1 and 10 or expected_files<>(select count(*) from public.request_files
      where request_id=draft.id and removed_at is null) then raise exception using errcode='40001'; end if;
  update public.request_files f set print_options=pref->'options',upload_ip_key=null
    from jsonb_array_elements(p_files) as files(pref)
    where f.request_id=draft.id and f.id=(pref->>'id')::uuid and f.removed_at is null and f.scan_status='not_scanned';
  get diagnostics applied=row_count;
  if applied<>expected_files then raise exception using errcode='40001'; end if;

  update public.print_requests set status='submitted',tracking_token_hash=p_tracking,customer_name=p_name,
    customer_mobile=p_mobile,instructions=p_instructions,file_count=expected_files,created_at=now(),
    files_expire_at=now()+interval '24 hours',metadata_expire_at=now()+interval '90 days'
    where id=draft.id;
  insert into public.status_events (request_id,status,actor) values (draft.id,'submitted','customer');
  return draft.id;
end;
$$;

create or replace function public.prepare_deletions(p_limit integer default 100)
returns void language plpgsql set search_path = '' as $$
begin
  insert into public.deletion_jobs (storage_key,recheck_after)
    select keys.key,keys.recheck_after from (
      select id from public.print_requests where status is not null and files_purged_at is null and files_expire_at<=now()
      order by files_expire_at limit greatest(1,least(p_limit,300))
    ) due
    join public.request_files f on f.request_id=due.id and f.removed_at is null
    cross join lateral (values (f.storage_key,f.signature_recheck_at),(f.preview_key,null)) as keys(key,recheck_after)
    where keys.key is not null
    on conflict (storage_key) do nothing;

  with due as (
    select f.storage_key,f.signature_recheck_at,f.lease_until
    from public.request_files f join public.print_requests r on r.id=f.request_id
    join public.shops s on s.id=r.shop_id
    where (f.lease_until is null or f.lease_until<=now())
      and (f.removed_at is not null or r.status is null and (r.draft_expires_at<=now() or r.draft_qr_version<>s.qr_version))
      and not exists (select 1 from public.deletion_jobs j where j.storage_key=f.storage_key)
    order by r.draft_expires_at limit greatest(1,least(p_limit,300)) for update of r skip locked
  )
  insert into public.deletion_jobs (storage_key,recheck_after)
    select storage_key,greatest(signature_recheck_at,case when lease_until is not null then now()+interval '1 minute' end)
    from due on conflict (storage_key) do nothing;
end;
$$;

create or replace function public.finalize_retention(p_limit integer default 100)
returns void language plpgsql set search_path = '' as $$
declare target uuid;
begin
  for target in
    select r.id from public.print_requests r
    where r.status is not null and r.files_purged_at is null and r.files_expire_at<=now()
      and not exists (
        select 1 from public.request_files f
        cross join lateral (values (f.storage_key),(f.preview_key)) as keys(key)
        where f.request_id=r.id and f.removed_at is null and keys.key is not null and not exists (
          select 1 from public.deletion_jobs j where j.storage_key=keys.key
            and (j.deleted_at is not null or j.recheck_after is not null and j.attempts>0
              and j.lease_until is null and j.last_error is null)
        )
      )
    order by r.files_expire_at limit greatest(1,least(p_limit,300)) for update skip locked
  loop
    update public.request_files set deleted_at=now() where request_id=target and removed_at is null and deleted_at is null;
    delete from public.request_files where request_id=target and removed_at is null;
    update public.status_events set note=null where request_id=target and note is not null;
    update public.print_requests set files_purged_at=now(),customer_mobile=null,instructions=null where id=target;
  end loop;

  delete from public.request_files f using public.print_requests r
    where f.request_id=r.id and (f.removed_at is not null or r.status is null)
      and exists (select 1 from public.deletion_jobs j where j.storage_key=f.storage_key and j.deleted_at is not null);
  delete from public.print_requests r using public.shops s
    where s.id=r.shop_id and r.status is null and (r.draft_expires_at<=now() or r.draft_qr_version<>s.qr_version)
      and not exists (select 1 from public.request_files f where f.request_id=r.id);
  update public.print_requests set draft_token_hash=null,draft_qr_version=null,draft_expires_at=null,draft_ip_key=null
    where status is not null and draft_expires_at<=now();
  delete from public.print_requests r where r.metadata_expire_at<=now() and r.files_purged_at is not null
    and not exists (select 1 from public.request_files f where f.request_id=r.id);
  delete from public.rate_limits where window_end<=now()-interval '10 minutes';
  delete from public.audit_logs where created_at<=now()-interval '90 days';
  delete from public.deletion_jobs j where j.deleted_at<=now()-interval '7 days'
    and not exists (select 1 from public.request_files f where f.storage_key=j.storage_key or f.preview_key=j.storage_key);
end;
$$;

drop table public.upload_slots;
drop table public.upload_sessions;

commit;
