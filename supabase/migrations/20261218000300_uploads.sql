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
