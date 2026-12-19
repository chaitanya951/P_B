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

