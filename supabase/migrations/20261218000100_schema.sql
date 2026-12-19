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
