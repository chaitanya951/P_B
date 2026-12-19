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

