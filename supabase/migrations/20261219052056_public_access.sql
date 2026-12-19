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
