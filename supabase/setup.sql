-- PrintBridge schema for a fresh Supabase database.
begin;

-- 20261218000100_schema.sql
create type public.request_status as enum ('submitted', 'viewed', 'printing', 'ready', 'completed', 'rejected', 'cancelled');
create type public.scan_status as enum ('pending_validation', 'not_scanned');
create type public.event_actor as enum ('owner', 'customer', 'system');

create table public.owners (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  created_at timestamptz not null default now()
);

create table public.shops (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references public.owners(id),
  name text not null,
  address text not null,
  phone text not null default '',
  slug text not null unique check (slug ~ '^[0-9a-f]{32}$'),
  qr_version integer not null default 1,
  is_online boolean not null default false,
  working_hours text not null default '',
  supported_options jsonb not null default '{"colour":true,"paperSizes":["A4"],"duplex":false,"binding":false,"lamination":false,"maxCopies":10}',
  created_at timestamptz not null default now()
);

create table public.print_requests (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  tracking_token_hash bytea not null unique check (octet_length(tracking_token_hash) = 32),
  customer_name text not null,
  customer_mobile text,
  instructions text,
  file_count integer not null check (file_count between 1 and 10),
  status public.request_status not null default 'submitted',
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  files_expire_at timestamptz not null default (now() + interval '24 hours'),
  metadata_expire_at timestamptz not null default (now() + interval '90 days'),
  files_purged_at timestamptz
);
create index request_shop_status_date on public.print_requests (shop_id, status, created_at desc);
create index request_files_expiry on public.print_requests (files_expire_at) where files_purged_at is null;
create index request_meta_expiry on public.print_requests (metadata_expire_at);

create table public.request_files (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.print_requests(id) on delete cascade,
  storage_key text not null unique,
  original_name text not null,
  mime_type text not null,
  size integer not null check (size between 1 and 25000000),
  page_count integer check (page_count > 0),
  print_options jsonb not null,
  scan_status public.scan_status not null default 'pending_validation',
  preview_key text,
  deleted_at timestamptz
);
create index request_file_parent on public.request_files (request_id);

create table public.status_events (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.print_requests(id) on delete cascade,
  status public.request_status not null,
  note text,
  created_at timestamptz not null default now(),
  actor public.event_actor not null
);
create index event_request_time on public.status_events (request_id, created_at);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners(id) on delete cascade,
  action text not null,
  target uuid,
  ip inet,
  created_at timestamptz not null default now()
);
create index audit_owner_date on public.audit_logs (owner_id, created_at desc);

create table public.upload_sessions (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  qr_version integer not null,
  secret_hash bytea not null unique check (octet_length(secret_hash) = 32),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  request_id uuid references public.print_requests(id) on delete set null
);
create index upload_session_expiry on public.upload_sessions (expires_at);

create table public.upload_slots (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.upload_sessions(id) on delete cascade,
  original_name text not null,
  mime_type text not null,
  size integer not null check (size between 1 and 25000000),
  storage_key text not null unique,
  content_digest text,
  scan_status public.scan_status not null default 'pending_validation',
  uploaded_at timestamptz,
  removed_at timestamptz,
  page_count integer,
  lease_id uuid,
  lease_until timestamptz
);
create index upload_slot_session on public.upload_slots (session_id);
create index upload_lease_expiry on public.upload_slots (lease_until) where lease_until is not null;

create table public.deletion_jobs (
  id uuid primary key default gen_random_uuid(),
  storage_key text not null unique,
  run_after timestamptz not null default now(),
  attempts integer not null default 0,
  lease_until timestamptz,
  deleted_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
create index deletions_due on public.deletion_jobs (run_after) where deleted_at is null;

alter table public.owners enable row level security;
alter table public.shops enable row level security;
alter table public.print_requests enable row level security;
alter table public.request_files enable row level security;
alter table public.status_events enable row level security;
alter table public.audit_logs enable row level security;
alter table public.upload_sessions enable row level security;
alter table public.upload_slots enable row level security;
alter table public.deletion_jobs enable row level security;

revoke all on public.owners, public.shops, public.print_requests, public.request_files, public.status_events,
  public.audit_logs, public.upload_sessions, public.upload_slots, public.deletion_jobs from public, anon, authenticated;
grant all on public.owners, public.shops, public.print_requests, public.request_files, public.status_events,
  public.audit_logs, public.upload_sessions, public.upload_slots, public.deletion_jobs to service_role;
grant select on public.owners, public.shops, public.request_files, public.status_events, public.audit_logs to authenticated;
grant select (id, shop_id, customer_name, customer_mobile, instructions, file_count, status, created_at,
  completed_at, files_expire_at, metadata_expire_at, files_purged_at) on public.print_requests to authenticated;

create policy owner_self on public.owners for select to authenticated using (id = (select auth.uid()));
create policy shop_owner on public.shops for select to authenticated using (owner_id = (select auth.uid()));
create policy request_owner on public.print_requests for select to authenticated using (
  exists (select 1 from public.shops s where s.id = shop_id and s.owner_id = (select auth.uid()))
);
create policy validated_file_owner on public.request_files for select to authenticated using (
  scan_status = 'not_scanned' and deleted_at is null and exists (
    select 1 from public.print_requests r where r.id = request_id and r.files_expire_at > now() and r.files_purged_at is null
  )
);
create policy event_owner on public.status_events for select to authenticated using (
  exists (select 1 from public.print_requests r where r.id = request_id)
);
create policy audit_owner on public.audit_logs for select to authenticated using (owner_id = (select auth.uid()));

create function public.new_owner() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.owners (id, name)
  values (new.id, coalesce(nullif(left(btrim(new.raw_user_meta_data->>'name'),100), ''), 'Shop owner'));
  return new;
end;
$$;
revoke all on function public.new_owner() from public, anon, authenticated;
create trigger printbridge_owner_created after insert on auth.users
for each row execute function public.new_owner();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('print-documents', 'print-documents', false, 25000000, array[
  'application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/jpeg', 'image/png'
]);

-- The bucket is available only through server-issued Storage signatures.
create policy printbridge_deny_storage on storage.objects as restrictive for all to anon, authenticated
using (bucket_id <> 'print-documents') with check (bucket_id <> 'print-documents');


create table public.rate_limits (
  key text primary key,
  window_end timestamptz not null,
  count integer not null
);
create index rate_limits_expiry on public.rate_limits (window_end);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from public, anon, authenticated;
grant all on public.rate_limits to service_role;

create function public.take_rate_limit(p_key text, p_capacity integer)
returns boolean language sql set search_path = '' as $$
  insert into public.rate_limits (key, window_end, count)
  values (p_key, now() + interval '1 minute', 1)
  on conflict (key) do update set
    window_end = case when rate_limits.window_end <= now() then excluded.window_end else rate_limits.window_end end,
    count = case when rate_limits.window_end <= now() then 1 else least(rate_limits.count, p_capacity) + 1 end
  returning count <= p_capacity;
$$;
revoke all on function public.take_rate_limit(text,integer) from public, anon, authenticated;
grant execute on function public.take_rate_limit(text,integer) to service_role;

-- 20261218000200_shop.sql
create function public.owner_save_shop(
  p_owner uuid, p_name text, p_address text, p_phone text, p_hours text,
  p_online boolean, p_options jsonb, p_slug text, p_ip inet
) returns public.shops language plpgsql security definer set search_path = '' as $$
declare
  shop public.shops;
begin
  if (select auth.uid()) is distinct from p_owner or p_owner is null then raise exception using errcode='42501'; end if;
  if char_length(btrim(p_name)) not between 2 and 100 or char_length(btrim(p_address)) not between 3 and 300
    or p_phone !~ '^[+0-9 ()-]{0,32}$' or char_length(p_hours)>250
    or not coalesce(jsonb_typeof(p_options)='object'
      and p_options - array['colour','paperSizes','duplex','binding','lamination','maxCopies'] = '{}'::jsonb
      and jsonb_typeof(p_options->'colour')='boolean' and jsonb_typeof(p_options->'duplex')='boolean'
      and jsonb_typeof(p_options->'binding')='boolean' and jsonb_typeof(p_options->'lamination')='boolean'
      and jsonb_typeof(p_options->'maxCopies')='number' and (p_options->>'maxCopies') ~ '^[1-9][0-9]{0,2}$'
      and jsonb_typeof(p_options->'paperSizes')='array'
      and (p_options->'paperSizes') <@ '["A4","A3","A5","Letter","Legal"]'::jsonb
      and case when jsonb_typeof(p_options->'paperSizes')='array' then
        jsonb_array_length(p_options->'paperSizes') between 1 and 5 and
        (select count(distinct value) from jsonb_array_elements(p_options->'paperSizes')) =
          jsonb_array_length(p_options->'paperSizes') else false end, false)
    then raise exception using errcode='22023'; end if;
  insert into public.shops (owner_id, name, address, phone, working_hours, is_online, supported_options, slug)
  values (p_owner, p_name, p_address, p_phone, p_hours, p_online, p_options, p_slug)
  on conflict (owner_id) do update set name=excluded.name, address=excluded.address, phone=excluded.phone,
    working_hours=excluded.working_hours, supported_options=excluded.supported_options
  returning * into shop;
  insert into public.audit_logs (owner_id, action, target, ip) values (p_owner, 'shop_settings', shop.id, null);
  return shop;
end;
$$;

create function public.owner_rotate_qr(p_owner uuid, p_slug text, p_ip inet)
returns public.shops language plpgsql security definer set search_path = '' as $$
declare
  shop public.shops;
begin
  if (select auth.uid()) is distinct from p_owner or p_owner is null then raise exception using errcode='42501'; end if;
  update public.shops set slug=p_slug, qr_version=qr_version+1 where owner_id=p_owner returning * into strict shop;
  insert into public.audit_logs (owner_id, action, target, ip) values (p_owner, 'qr_regenerated', shop.id, null);
  return shop;
end;
$$;

create function public.owner_set_online(p_owner uuid, p_online boolean, p_ip inet)
returns public.shops language plpgsql security definer set search_path = '' as $$
declare
  shop public.shops;
begin
  if (select auth.uid()) is distinct from p_owner or p_owner is null then raise exception using errcode='42501'; end if;
  update public.shops set is_online=p_online where owner_id=p_owner returning * into strict shop;
  insert into public.audit_logs (owner_id, action, target, ip) values (p_owner, 'shop_online_changed', shop.id, null);
  return shop;
end;
$$;

revoke all on function public.owner_save_shop(uuid,text,text,text,text,boolean,jsonb,text,inet) from public, anon, authenticated;
revoke all on function public.owner_rotate_qr(uuid,text,inet) from public, anon, authenticated;
revoke all on function public.owner_set_online(uuid,boolean,inet) from public, anon, authenticated;
grant execute on function public.owner_save_shop(uuid,text,text,text,text,boolean,jsonb,text,inet) to authenticated;
grant execute on function public.owner_rotate_qr(uuid,text,inet) to authenticated;
grant execute on function public.owner_set_online(uuid,boolean,inet) to authenticated;


grant update (name) on public.owners to authenticated;
create policy owner_update_self on public.owners for update to authenticated
using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- 20261218000300_uploads.sql
create function public.lock_draft(p_shop uuid, p_slug text, p_hash bytea)
returns public.upload_sessions language plpgsql set search_path = '' as $$
declare shop public.shops; draft public.upload_sessions;
begin
  select * into strict shop from public.shops where id=p_shop and slug=p_slug for share;
  select * into strict draft from public.upload_sessions
    where shop_id=shop.id and secret_hash=p_hash and qr_version=shop.qr_version
      and request_id is null and expires_at > now() for update;
  if not shop.is_online then raise exception using errcode='40001'; end if;
  return draft;
end;
$$;

create function public.reserve_upload(
  p_shop uuid, p_slug text, p_hash bytea, p_file uuid, p_name text, p_mime text, p_size integer
) returns public.upload_slots language plpgsql set search_path = '' as $$
declare draft public.upload_sessions; slot public.upload_slots; files integer; bytes bigint; ext text;
begin
  draft := public.lock_draft(p_shop,p_slug,p_hash);
  select * into slot from public.upload_slots where id=p_file and session_id=draft.id;
  if found then
    if slot.removed_at is not null or (slot.original_name,slot.mime_type,slot.size) is distinct from (p_name,p_mime,p_size)
      then raise exception using errcode='22023'; end if;
    return slot;
  end if;
  select count(*), coalesce(sum(size),0) into files, bytes from public.upload_slots
    where session_id=draft.id and removed_at is null;
  ext := case p_mime when 'application/pdf' then 'pdf' when 'application/msword' then 'doc'
    when 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' then 'docx'
    when 'image/jpeg' then 'jpg' when 'image/png' then 'png' end;
  if ext is null or p_size not between 1 and 25000000 or files >= 10 or bytes + p_size > 100000000
    then raise exception using errcode='22023'; end if;
  insert into public.upload_slots (id,session_id,original_name,mime_type,size,storage_key)
  values (p_file,draft.id,p_name,p_mime,p_size,
    'shops/' || p_shop || '/requests/' || draft.id || '/' || gen_random_uuid() || '.' || ext)
  returning * into slot;
  return slot;
end;
$$;

create function public.claim_upload(p_shop uuid, p_slug text, p_hash bytea, p_file uuid)
returns public.upload_slots language plpgsql set search_path = '' as $$
declare draft public.upload_sessions; slot public.upload_slots;
begin
  perform pg_advisory_xact_lock(675163291);
  draft := public.lock_draft(p_shop,p_slug,p_hash);
  select * into strict slot from public.upload_slots
    where id=p_file and session_id=draft.id and removed_at is null for update;
  if slot.uploaded_at is not null then return slot; end if;
  if slot.lease_until>now() or (select count(*) from public.upload_slots where lease_until>now()) >= 8
    then raise exception using errcode='40001'; end if;
  update public.upload_slots set lease_until=now()+interval '3 minutes', lease_id=gen_random_uuid()
    where id=p_file returning * into slot;
  return slot;
end;
$$;

create function public.bind_upload_content(p_file uuid,p_lease uuid,p_digest text)
returns uuid language plpgsql set search_path = '' as $$
declare target uuid;
begin
  update public.upload_slots set content_digest=p_digest where id=p_file and lease_id=p_lease
    and lease_until>now() and removed_at is null and (content_digest is null or content_digest=p_digest)
    returning id into strict target;
  return target;
end;
$$;

create function public.finish_upload(p_file uuid,p_lease uuid,p_success boolean,p_pages integer)
returns void language sql set search_path = '' as $$
  update public.upload_slots set lease_id=null, lease_until=null,
    uploaded_at=case when p_success then now() end,
    scan_status=case when p_success then 'not_scanned'::public.scan_status else scan_status end,
    page_count=case when p_success then p_pages end
  where id=p_file and lease_id=p_lease and lease_until>now();
$$;

create function public.remove_upload(p_shop uuid, p_slug text, p_hash bytea, p_file uuid)
returns void language plpgsql set search_path = '' as $$
declare draft public.upload_sessions;
begin
  draft := public.lock_draft(p_shop,p_slug,p_hash);
  update public.upload_slots set removed_at=coalesce(removed_at,now())
    where id=p_file and session_id=draft.id and (lease_until is null or lease_until<=now());
  if not found and exists (select 1 from public.upload_slots where id=p_file and session_id=draft.id)
    then raise exception using errcode='40001'; end if;
end;
$$;

revoke all on function public.lock_draft(uuid,text,bytea),
  public.reserve_upload(uuid,text,bytea,uuid,text,text,integer), public.claim_upload(uuid,text,bytea,uuid),
  public.bind_upload_content(uuid,uuid,text), public.finish_upload(uuid,uuid,boolean,integer),
  public.remove_upload(uuid,text,bytea,uuid)
from public, anon, authenticated;
grant execute on function public.lock_draft(uuid,text,bytea),
  public.reserve_upload(uuid,text,bytea,uuid,text,text,integer), public.claim_upload(uuid,text,bytea,uuid),
  public.bind_upload_content(uuid,uuid,text), public.finish_upload(uuid,uuid,boolean,integer),
  public.remove_upload(uuid,text,bytea,uuid)
to service_role;

-- 20261218000400_submission.sql
create function public.submit_print(
  p_shop uuid, p_slug text, p_hash bytea, p_tracking bytea, p_name text, p_mobile text,
  p_instructions text, p_files jsonb, p_settings jsonb
) returns uuid language plpgsql set search_path = '' as $$
declare
  shop public.shops; draft public.upload_sessions; file public.upload_slots;
  preference jsonb; v_request uuid; file_count integer; copied integer := 0;
begin
  select * into strict shop from public.shops where id=p_shop and slug=p_slug for share;
  select * into strict draft from public.upload_sessions where shop_id=shop.id and secret_hash=p_hash
    and qr_version=shop.qr_version and expires_at>now() for update;
  if draft.request_id is not null then return draft.request_id; end if;
  if not shop.is_online or p_settings is distinct from shop.supported_options then
    raise exception using errcode='40001';
  end if;
  file_count := jsonb_array_length(p_files);
  if file_count <> (select count(*) from public.upload_slots where session_id=draft.id and removed_at is null) then
    raise exception using errcode='40001';
  end if;
  insert into public.print_requests (id,shop_id,tracking_token_hash,customer_name,customer_mobile,instructions,file_count)
    values (draft.id,shop.id,p_tracking,p_name,p_mobile,p_instructions,file_count) returning id into v_request;
  for preference in select * from jsonb_array_elements(p_files)
  loop
    select * into strict file from public.upload_slots where session_id=draft.id
      and id=(preference->>'id')::uuid and removed_at is null and scan_status='not_scanned' for update;
    insert into public.request_files (
      request_id,storage_key,original_name,mime_type,size,page_count,print_options,scan_status,preview_key
    ) values (
      v_request,file.storage_key,file.original_name,file.mime_type,file.size,file.page_count,preference->'options','not_scanned',null
    );
    copied := copied + 1;
  end loop;
  if copied <> file_count then raise exception using errcode='40001'; end if;
  insert into public.status_events (request_id,status,actor) values (v_request,'submitted','customer');
  update public.upload_sessions set request_id=v_request where id=draft.id;
  return v_request;
end;
$$;
revoke all on function public.submit_print(uuid,text,bytea,bytea,text,text,text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.submit_print(uuid,text,bytea,bytea,text,text,text,jsonb,jsonb) to service_role;

-- 20261218000500_status.sql
create function public.change_print_status(
  p_request uuid, p_owner uuid, p_hash bytea, p_status public.request_status, p_note text, p_ip inet
) returns public.print_requests language plpgsql set search_path = '' as $$
declare job public.print_requests; next_ok boolean; by_owner boolean := p_owner is not null;
begin
  if by_owner then
    select r.* into strict job from public.print_requests r join public.shops s on r.shop_id=s.id
    where r.id=p_request and s.owner_id=p_owner for update of r;
    next_ok := (p_status='rejected' and job.status in ('submitted','viewed','printing','ready')) or
      (job.status='submitted' and p_status='viewed') or
      (job.status='viewed' and p_status='printing') or
      (job.status='printing' and p_status='ready') or
      (job.status='ready' and p_status='completed');
  else
    select * into strict job from public.print_requests
      where id=p_request and tracking_token_hash=p_hash for update;
    next_ok := p_status='cancelled' and job.status in ('submitted','viewed');
  end if;

  if job.status=p_status and (by_owner and p_status <> 'cancelled' or not by_owner and p_status='cancelled') then
    return job;
  end if;
  if not coalesce(next_ok,false) then raise exception using errcode='40001'; end if;
  if p_note is not null and (not by_owner or p_status <> 'rejected') then raise exception using errcode='22023'; end if;

  update public.print_requests set status=p_status,
    completed_at=case when p_status in ('completed','rejected','cancelled') then now() else completed_at end,
    files_expire_at=case when p_status in ('completed','rejected','cancelled')
      then least(files_expire_at, now()+interval '1 hour') else files_expire_at end
    where id=job.id returning * into job;
  insert into public.status_events (request_id,status,note,actor)
    values (job.id,p_status,p_note,case when by_owner then 'owner'::public.event_actor else 'customer'::public.event_actor end);
  if by_owner then
    insert into public.audit_logs (owner_id,action,target,ip) values (p_owner,'status_'||p_status::text,job.id,p_ip);
  end if;
  return job;
end;
$$;
revoke all on function public.change_print_status(uuid,uuid,bytea,public.request_status,text,inet) from public, anon, authenticated;
grant execute on function public.change_print_status(uuid,uuid,bytea,public.request_status,text,inet) to service_role;

create policy printbridge_shop_broadcast on realtime.messages for select to authenticated using (
  extension='broadcast' and exists (
    select 1 from public.shops s where s.owner_id=(select auth.uid()) and (select realtime.topic())='shop:'||s.id::text
  )
);

create function public.broadcast_print_status() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='INSERT' or new.status is distinct from old.status then
    perform realtime.send(jsonb_build_object('id',new.id,'status',new.status), 'request_changed', 'shop:'||new.shop_id::text, true);
  end if;
  return new;
end;
$$;
revoke all on function public.broadcast_print_status() from public, anon, authenticated;
create trigger printbridge_request_changed after insert or update of status on public.print_requests
for each row execute function public.broadcast_print_status();

-- 20261218000600_retention.sql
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

-- 20261219052056_public_access.sql
alter table public.shops add column qr_download_origin text;
alter table public.upload_sessions add column ip_key text;
alter table public.upload_sessions alter column expires_at set default (now() + interval '1 hour');
alter table public.upload_slots add column ip_key text;
alter table public.upload_slots add column signature_recheck_at timestamptz;
create index upload_session_ip_pending on public.upload_sessions (ip_key, expires_at) where request_id is null;
create index upload_slot_ip_pending on public.upload_slots (ip_key) where ip_key is not null;

create function public.create_public_draft(p_shop uuid, p_slug text, p_hash bytea, p_ip text)
returns void language plpgsql set search_path = '' as $$
declare selected public.shops;
begin
  perform pg_advisory_xact_lock(hashtextextended('draft:' || p_ip, 0));
  select * into strict selected from public.shops where id=p_shop and slug=p_slug and is_online for share;
  if (select count(*) from public.upload_sessions where ip_key=p_ip and request_id is null and expires_at>now()) >= 4
    then raise exception using errcode='PB429'; end if;
  insert into public.upload_sessions (shop_id,qr_version,secret_hash,ip_key)
    values (selected.id,selected.qr_version,p_hash,p_ip);
end;
$$;

create function public.reserve_public_upload(
  p_shop uuid, p_slug text, p_hash bytea, p_file uuid, p_name text, p_mime text, p_size integer, p_ip text
) returns public.upload_slots language plpgsql set search_path = '' as $$
declare draft public.upload_sessions; slot public.upload_slots; files integer; bytes bigint; staged bigint;
  recheck timestamptz := now()+interval '26 hours 10 minutes';
begin
  perform pg_advisory_xact_lock(hashtextextended('slot:' || p_ip, 0));
  draft := public.lock_draft(p_shop,p_slug,p_hash);
  select * into slot from public.upload_slots where id=p_file and session_id=draft.id;
  if not found then
    if (select count(*) from public.upload_slots u join public.upload_sessions d on d.id=u.session_id
        where u.ip_key=p_ip and (d.request_id is null or u.removed_at is not null)) >= 30 then
      raise exception using errcode='PB429';
    end if;
    select count(*) filter (where removed_at is null),
      coalesce(sum(size) filter (where removed_at is null),0),
      coalesce(sum(case when uploaded_at is not null and removed_at is null then size else 25000000 end),0)
    into files, bytes, staged from public.upload_slots where session_id=draft.id;
    if files >= 10 or bytes+p_size > 100000000 or staged+25000000 > 125000000
      then raise exception using errcode='22023'; end if;
  end if;

  slot := public.reserve_upload(p_shop,p_slug,p_hash,p_file,p_name,p_mime,p_size);
  update public.upload_slots set ip_key=coalesce(ip_key,p_ip),
    signature_recheck_at=greatest(signature_recheck_at,recheck)
    where id=slot.id returning * into slot;
  return slot;
end;
$$;

create function public.record_qr_download(p_owner uuid,p_shop uuid,p_origin text)
returns void language plpgsql set search_path = '' as $$
begin
  update public.shops set qr_download_origin=p_origin where id=p_shop and owner_id=p_owner;
  if not found then raise exception using errcode='P0002'; end if;
  insert into public.audit_logs (owner_id,action,target) values (p_owner,'qr_download',p_shop);
end;
$$;

revoke all on function public.create_public_draft(uuid,text,bytea,text),
  public.reserve_public_upload(uuid,text,bytea,uuid,text,text,integer,text),
  public.record_qr_download(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.create_public_draft(uuid,text,bytea,text),
  public.reserve_public_upload(uuid,text,bytea,uuid,text,text,integer,text),
  public.record_qr_download(uuid,uuid,text) to service_role;

create or replace function public.broadcast_print_status() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='INSERT' or new.status is distinct from old.status then
    perform realtime.send(jsonb_build_object('id',new.id,'status',new.status), 'request_changed', 'shop:'||new.shop_id::text, true);
    if tg_op='UPDATE' then
      perform realtime.send('{}'::jsonb, 'changed', 'track:'||encode(new.tracking_token_hash,'hex'), false);
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.prepare_deletions(p_limit integer default 100)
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
    select u.storage_key, greatest(u.signature_recheck_at, case when u.lease_until is not null then now()+interval '1 minute' end)
    from public.upload_slots u join public.upload_sessions d on d.id=u.session_id
    join public.shops s on s.id=d.shop_id
    where (u.lease_until is null or u.lease_until<=now())
      and (u.removed_at is not null or d.request_id is null and (d.expires_at<=now() or d.qr_version<>s.qr_version))
      and not exists (select 1 from public.deletion_jobs j where j.storage_key=u.storage_key)
    order by d.expires_at limit greatest(1,least(p_limit,300))
    on conflict (storage_key) do nothing;
end;
$$;

-- 20261219084129_consolidate_uploads.sql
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
