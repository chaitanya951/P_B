import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const db = new PGlite();
const migrations = 'supabase/migrations';
const files = readdirSync(migrations).filter((file) => file.endsWith('.sql')).sort();
const legacyDraft = '30000000-0000-4000-8000-000000000001';
const legacyFile = '40000000-0000-4000-8000-000000000001';
const publishedFile = '40000000-0000-4000-8000-000000000004';
const a = '10000000-0000-4000-8000-000000000001';
const b = '10000000-0000-4000-8000-000000000002';
const shopA = '20000000-0000-4000-8000-000000000001';
const shopB = '20000000-0000-4000-8000-000000000002';

beforeAll(async () => {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema auth to authenticated;
    create schema storage;
    create table storage.buckets (id text, name text, public boolean, file_size_limit int, allowed_mime_types text[]);
    create table storage.objects (bucket_id text);
    alter table storage.objects enable row level security;
    grant usage on schema storage to anon, authenticated;
    grant all on storage.objects to anon, authenticated;
    create policy deliberately_broad on storage.objects for all using (true) with check (true);
    create publication supabase_realtime;
    create schema realtime;
    create table realtime.messages (extension text);
    create function realtime.topic() returns text language sql as $$ select null::text $$;
    create function realtime.send(jsonb,text,text,boolean) returns void language plpgsql as $$ begin return; end $$;
  `);
  for (const file of files.slice(0, -1)) {
    await db.exec(readFileSync(migrations + '/' + file, 'utf8'));
  }
  await db.exec(`
    insert into auth.users values ('${a}', '{"name":"Owner A"}'), ('${b}', '{"name":"Owner B"}');
    insert into public.shops (id,owner_id,name,address,slug) values
      ('${shopA}','${a}','A','A',repeat('a',32)), ('${shopB}','${b}','B','B',repeat('b',32));
    insert into public.print_requests (shop_id,tracking_token_hash,customer_name,file_count)
    values ('${shopA}', decode(repeat('aa',32),'hex'),'A',1), ('${shopB}',decode(repeat('bb',32),'hex'),'B',1);
    insert into public.request_files (request_id,storage_key,original_name,mime_type,size,page_count,print_options,scan_status)
      select id, 'files/' || customer_name, 'doc.pdf', 'application/pdf', 100, 1, '{}', 'not_scanned' from public.print_requests;
    insert into public.request_files (request_id,storage_key,original_name,mime_type,size,page_count,print_options)
      select id, 'pending/' || customer_name, 'pending.pdf', 'application/pdf', 100, 1, '{}' from public.print_requests;
    insert into public.status_events (request_id,status,actor)
      select id, 'submitted', 'customer' from public.print_requests;
    insert into public.audit_logs (owner_id,action) values ('${a}','test'), ('${b}','test');
    insert into storage.objects values ('print-documents');
  `);
  await db.exec(`
    insert into public.upload_sessions (id,shop_id,qr_version,secret_hash)
      values ('${legacyDraft}','${shopA}',1,decode(repeat('cc',32),'hex'));
    insert into public.upload_slots
      (id,session_id,original_name,mime_type,size,storage_key,uploaded_at,scan_status,page_count)
      values ('${legacyFile}','${legacyDraft}','invoice.pdf',
        'application/pdf',100,'clean/invoice',now(),'not_scanned',2);

    update public.request_files set id='${publishedFile}' where storage_key='files/B';
    insert into public.upload_sessions (id,shop_id,qr_version,secret_hash,request_id)
      select id,shop_id,1,decode(repeat('ce',32),'hex'),id from public.print_requests where shop_id='${shopB}';
    insert into public.upload_slots
      (id,session_id,original_name,mime_type,size,storage_key,uploaded_at,scan_status,page_count)
      select '40000000-0000-4000-8000-000000000005',id,'doc.pdf',
        'application/pdf',100,'files/B',now(),'not_scanned',1 from public.print_requests where shop_id='${shopB}';
  `);
  const upgrade = readFileSync(migrations + '/' + files.at(-1), 'utf8');
  await db.exec(upgrade);
});

afterAll(() => db.close());

async function asRole(role: string, sql: string) {
  await db.exec(`set role ${role}; set "request.jwt.claim.sub" = '${a}'`);
  try { return await db.query(sql); } finally { await db.exec('reset role'); }
}

it('enables RLS on all application tables and denies anonymous access', async () => {
  const tables = await db.query<{ relname: string; relrowsecurity: boolean }>(
    "select relname, relrowsecurity from pg_class where relnamespace='public'::regnamespace and relkind='r'"
  );
  expect(tables.rows).toHaveLength(8);
  for (const table of tables.rows) {
    expect(table.relrowsecurity).toBe(true);
    await expect(asRole('anon', 'select * from public.' + table.relname)).rejects.toThrow(/permission denied/);
  }
});

it('scopes owner RLS across shops, requests, clean files, history and audit', async () => {
  for (const sql of [
    'select id from public.owners',
    'select id from public.shops',
    'select id from public.print_requests',
    'select id from public.request_files',
    'select id from public.status_events',
    'select id from public.audit_logs'
  ]) expect((await asRole('authenticated', sql)).rows).toHaveLength(1);
  expect((await asRole('authenticated', `select id from public.shops where id='${shopB}'`)).rows).toHaveLength(0);
  await expect(asRole('authenticated', 'select tracking_token_hash from public.print_requests')).rejects.toThrow(/permission denied/);
  await expect(asRole('authenticated', `update public.shops set name='Other' where id='${shopB}'`)).rejects.toThrow(/permission denied/);
});

it('denies direct Storage reads and writes even with a broad permissive policy', async () => {
  for (const role of ['anon', 'authenticated']) {
    expect((await asRole(role, 'select * from storage.objects')).rows).toHaveLength(0);
    await expect(asRole(role, "insert into storage.objects values ('print-documents')")).rejects.toThrow(/row-level security/);
  }
});

it('preserves in-progress uploads and published files when migrating populated tables', async () => {
  expect((await db.query(
    'select status, draft_token_hash is not null as has_token from public.print_requests where id=$1', [legacyDraft]
  )).rows).toEqual([{ status: null, has_token: true }]);
  expect((await asRole('authenticated', "select id from public.request_files where id='" + legacyFile + "'")).rows)
    .toHaveLength(0);
  await expect(asRole('authenticated', 'select draft_token_hash from public.print_requests'))
    .rejects.toThrow(/permission denied/);
  expect((await db.query(
    "select id, uploaded_at is not null as verified from public.request_files where storage_key='files/B'"
  )).rows).toEqual([{ id: publishedFile, verified: true }]);
});

it('submits once, prevents cross-shop transitions, and rejects cancellation once printing', async () => {
  await db.query('update public.shops set is_online=true where id=$1', [shopA]);
  const statement = `select public.submit_print('${shopA}',repeat('a',32),decode(repeat('cc',32),'hex'),
    decode(repeat('dd',32),'hex'),'Customer','5550101234','Private instruction',
    '[{"id":"40000000-0000-4000-8000-000000000001","options":{}}]',
    (select supported_options from public.shops where id='${shopA}')) as id`;
  const { rows: [request] } = await db.query<{ id: string }>(statement);
  expect(request.id).toBe(legacyDraft);
  expect((await db.query(statement)).rows).toEqual([request]);
  const change = (owner: string, status: string) =>
    db.query(`select (public.change_print_status('${request.id}',${owner},decode(repeat('dd',32),'hex'),'${status}',null,null)).status`);

  await expect(change(`'${b}'`, 'viewed')).rejects.toThrow();
  await expect(change(`'${a}'`, 'printing')).rejects.toThrow();
  for (const status of ['viewed', 'printing']) await change(`'${a}'`, status);
  await expect(change('null', 'cancelled')).rejects.toThrow();
  for (const status of ['ready', 'completed']) await change(`'${a}'`, status);
  const times = (await db.query<{ valid: boolean }>(`select files_expire_at <= completed_at + interval '1 hour' as valid
    from public.print_requests where id='${request.id}'`)).rows;
  expect(times).toEqual([{ valid: true }]);
  expect((await db.query(`select status from public.status_events where request_id='${request.id}' order by created_at`)).rows)
    .toEqual(['submitted','viewed','printing','ready','completed'].map((status) => ({ status })));
});

it('retains failed deletion work and removes sensitive metadata only after verified deletion', async () => {
  const row = (await db.query<{ id: string }>(`update public.print_requests set files_expire_at=now()-interval '1 second'
    where tracking_token_hash=decode(repeat('dd',32),'hex') returning id`)).rows[0];
  await db.exec('select public.prepare_deletions()');
  const job = (await db.query<{ id: string; attempts: number }>(
    "select id,attempts from public.take_deletions() where storage_key='clean/invoice'"
  )).rows[0];
  await db.query('select public.finish_deletion($1,$2,false)', [job.id,job.attempts]);
  await db.exec('select public.finalize_retention()');
  expect((await db.query('select customer_mobile from public.print_requests where id=$1',[row.id])).rows)
    .toEqual([{ customer_mobile: '5550101234' }]);
  await db.query('update public.deletion_jobs set run_after=now() where id=$1',[job.id]);
  const retry = (await db.query<{ id: string; attempts: number }>(
    "select id,attempts from public.take_deletions() where storage_key='clean/invoice'"
  )).rows[0];
  expect(retry.attempts).toBe(job.attempts + 1);
  await db.query('select public.finish_deletion($1,$2,true)',[retry.id,retry.attempts]);
  await db.exec('select public.finalize_retention(); select public.finalize_retention()');
  expect((await db.query('select customer_name,customer_mobile,instructions from public.print_requests where id=$1',[row.id])).rows)
    .toEqual([{ customer_name: 'Customer', customer_mobile: null, instructions: null }]);
  expect((await db.query('select id from public.request_files where request_id=$1',[row.id])).rows).toHaveLength(0);
  await db.query('update public.print_requests set metadata_expire_at=now() where id=$1',[row.id]);
  await db.exec('select public.finalize_retention()');
  expect((await db.query('select id from public.print_requests where id=$1',[row.id])).rows).toHaveLength(0);
});



it('keeps the SQL editor setup in sync with the CLI migrations', () => {
  const parts = readdirSync(migrations).filter((file) => file.endsWith('.sql')).sort()
    .map((file) => '-- ' + file + '\n' + readFileSync(migrations + '/' + file, 'utf8').replace(/\r\n/g, '\n').trimEnd()
      .replace(/^begin;\n\n([\s\S]+)\n\ncommit;$/, '$1'));
  const combined = '-- PrintBridge schema for a fresh Supabase database.\nbegin;\n\n' + parts.join('\n\n') + '\n\ncommit;\n';
  expect(readFileSync('supabase/setup.sql', 'utf8').replace(/\r\n/g, '\n')).toBe(combined);
});

it('rejects a direct attempt to rotate another owner’s QR and enforces the rate window', async () => {
  await expect(asRole('authenticated', "select public.owner_rotate_qr('" + b + "', repeat('f',32), null)"))
    .rejects.toThrow();
  for (const expected of [true, true, false]) {
    expect((await db.query("select public.take_rate_limit('phase-eight',2) as allowed")).rows).toEqual([{ allowed: expected }]);
  }
  await db.exec("update public.rate_limits set window_end=now()-interval '1 second' where key='phase-eight'");
  expect((await db.query("select public.take_rate_limit('phase-eight',2) as allowed")).rows).toEqual([{ allowed: true }]);
});
it('caps pending drafts per IP and retains a recheck for abandoned direct uploads', async () => {
  const ip = 'test-ip';
  await db.exec(`update public.shops set is_online=true where id='${shopA}'`);
  const start = (value: string, address: string) => db.query(
    "select public.create_public_draft($1, repeat('a',32), decode($2,'hex'), $3)", [shopA, value.repeat(32), address]
  );
  for (const value of ['e1','e2','e3','e4']) await start(value, ip);
  await expect(start('e5', ip)).rejects.toMatchObject({ code: 'PB429' });
  await start('e5', 'another-ip');
  const reservation = await db.query<{ storage_key: string }>(`
    select (public.reserve_public_upload($1, repeat('a',32), decode(repeat('e1',32),'hex'),
      '40000000-0000-4000-8000-000000000002', 'test.pdf', 'application/pdf', 100, $2)).storage_key
  `, [shopA, ip]);
  await db.exec("update public.print_requests set draft_expires_at=now() where draft_token_hash=decode(repeat('e1',32),'hex')");
  await db.exec("select public.prepare_deletions()");
  const check = await db.query("select run_after<=now() as due,recheck_after>now() as recheck from public.deletion_jobs where storage_key=$1",
    [reservation.rows[0].storage_key]);
  expect(check.rows).toEqual([{ due: true, recheck: true }]);
  await start('e6', ip);
});
