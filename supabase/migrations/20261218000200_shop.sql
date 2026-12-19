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