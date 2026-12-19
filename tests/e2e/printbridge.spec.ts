import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { defaults } from '../../src/lib/shop';
import { headers, newOwner, origin, pdf, service, storageUrl, testCaptcha } from './helpers';

const shopInput = { name: 'Cedar Print Shop', address: '14 Cedar Street', phone: '', workingHours: 'Mon–Sat, 9 AM–6 PM', online: true, options: defaults };

async function captcha(page: Page, name: string) {
  await expect(page.getByRole('button', { name, exact: true })).toBeEnabled({ timeout: 35_000 });
}

test('QR to upload, live tracking, owner completion and verified Storage deletion', async ({ browser, page }) => {
  const owner = await browser.newContext({ baseURL: origin });
  const ownerPage = await owner.newPage();
  const broadcastStatuses: string[] = [];
  ownerPage.on('websocket', (socket) => socket.on('framereceived', ({ payload }) => {
    const frame = payload.toString();
    if (frame.includes('request_changed')) broadcastStatuses.push(frame);
  }));
  await newOwner(owner.request, 'Cedar Owner');
  const save = await owner.request.put('/api/owner/shop', { headers, data: shopInput });
  expect(save.ok(), await save.text()).toBeTruthy();
  await ownerPage.goto('/owner/qr');
  await expect(ownerPage.getByRole('heading', { name: 'My QR Code' })).toBeVisible();
  const qr = await owner.request.get('/api/owner/qr?format=png');
  expect(qr.headers()['content-type']).toBe('image/png');
  const svg = await owner.request.get('/api/owner/qr?format=svg&download=1');
  expect(svg.headers()['content-disposition']).toContain('.svg');
  const shopLink = await ownerPage.getByLabel('Customer upload link').inputValue();
  await ownerPage.goto('/owner/requests/incoming');
  await expect(ownerPage.getByRole('heading', { name: 'Incoming Requests' })).toBeVisible();

  await page.goto(shopLink);
  await expect(page.getByRole('heading', { name: 'Send documents' })).toBeVisible();
  expect((await page.request.get(shopLink)).headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  await page.getByLabel('Choose documents').setInputFiles([
    { name: 'sample.pdf', mimeType: 'application/pdf', buffer: pdf(test.info().project.name === 'desktop' ? 7_000_000 : 0) },
    { name: 'sample.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: readFileSync('tests/fixtures/sample.docx') },
    { name: 'sample.doc', mimeType: 'application/msword', buffer: readFileSync('tests/fixtures/sample.doc') }
  ]);
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Open PDF preview in a new tab' })).toBeVisible();
  await page.getByRole('button', { name: 'Close preview' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Cedar Customer');
  await captcha(page, 'Upload files');
  await page.getByRole('button', { name: 'Upload files', exact: true }).click();
  await expect(page.getByText('Uploaded', { exact: false })).toHaveCount(3, { timeout: 75_000 });
  await page.getByLabel('Replace sample.doc', { exact: true }).setInputFiles({
    name: 'replacement.doc', mimeType: 'application/msword', buffer: readFileSync('tests/fixtures/sample.doc')
  });
  await expect(page.getByText('replacement.doc', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Upload remaining files', exact: true }).click();
  await expect(page.getByText('Uploaded', { exact: false })).toHaveCount(3);
  await page.getByLabel('Copies').first().fill('2');
  await page.getByLabel('Page range').first().fill('1');
  await page.getByRole('button', { name: 'Apply to all files' }).first().click();
  await page.getByRole('button', { name: 'Review request' }).click();
  await expect(page.getByRole('heading', { name: 'Review your request' })).toBeVisible();
  await captcha(page, 'Submit request');
  await page.getByRole('button', { name: 'Submit request', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Request sent' })).toBeVisible();
  const trackingLink = await page.getByRole('link', { name: 'Track request' }).getAttribute('href');
  expect(trackingLink).toMatch(/^\/track\/[A-Za-z0-9_-]{22}$/);
  expect(await page.evaluate(() => Object.entries(localStorage).some(([key, value]) =>
    key.startsWith('printbridge:') && value.startsWith('/track/')))).toBe(true);
  await page.getByRole('link', { name: 'Track request' }).click();
  await expect(page.getByRole('status').getByText('Submitted')).toBeVisible();
  await expect.poll(() => broadcastStatuses.some((frame) => frame.includes('submitted'))).toBe(true);

  await ownerPage.getByRole('link', { name: /Cedar Customer/ }).click();
  await expect(ownerPage).toHaveURL(/\/owner\/request\/[a-f0-9-]+$/);
  const id = new URL(ownerPage.url()).pathname.split('/').at(-1)!;
  const files = await service().from('request_files').select('id,storage_key,preview_key,original_name,page_count,print_options').eq('request_id', id);
  expect(files.error).toBeNull();
  expect(files.data).toHaveLength(3);
  for (const file of files.data!) {
    expect(file.print_options.copies).toBe(2);
    const isPdf = file.original_name === 'sample.pdf';
    expect(file.page_count).toBe(isPdf ? 1 : null);
    const endpoint = '/api/owner/requests/' + id + '/files/' + file.id;
    const view = await owner.request.post(endpoint, { headers, data: { access: 'preview' } });
    if (!isPdf) {
      expect(view.status()).toBe(404);
      const word = await owner.request.post(endpoint, { headers, data: { access: 'download' } });
      expect(word.ok(), await word.text()).toBeTruthy();
      const downloaded = await owner.request.get((await word.json()).url);
      expect(downloaded.headers()['content-disposition']).toContain(file.original_name);
      continue;
    }
    expect(view.ok(), await view.text()).toBeTruthy();
    const preview = await owner.request.get((await view.json()).url);
    expect(preview.headers()['content-type']).toContain('application/pdf');
    expect((await preview.body()).subarray(0, 5).toString()).toBe('%PDF-');
  }
  const fileId = files.data!.find((file) => file.original_name === 'sample.pdf')!.id;
  const download = await owner.request.post('/api/owner/requests/' + id + '/files/' + fileId, {
    headers, data: { access: 'download' }
  });
  expect(download.ok(), await download.text()).toBeTruthy();
  const signed = await owner.request.get((await download.json()).url);
  expect(signed.ok()).toBeTruthy();
  expect(signed.headers()['content-disposition']).toContain('sample.pdf');
  for (const action of ['Mark as viewed', 'Start printing']) {
    await ownerPage.getByRole('button', { name: action }).click();
  }
  await expect(page.getByRole('status').getByText('Printing')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel request', exact: true })).toHaveCount(0);
  const late = await page.request.patch('/api/public/track', { headers, data: { token: trackingLink!.split('/').at(-1) } });
  expect(late.status()).toBe(409);
  for (const action of ['Mark ready for pickup', 'Complete request']) {
    await ownerPage.getByRole('button', { name: action }).click();
  }
  await expect(page.getByRole('status').getByText('Completed')).toBeVisible();
  const expiration = await service().from('print_requests').update({ files_expire_at: new Date(Date.now() - 1000).toISOString() }).eq('id', id);
  expect(expiration.error).toBeNull();
  expect((await page.request.post('/api/cron/sweep')).status()).toBe(401);
  const swept = await page.request.post('/api/cron/sweep', {
    headers: { Authorization: 'Bearer ' + process.env.CRON_SECRET }
  });
  expect(swept.ok(), await swept.text()).toBeTruthy();
  for (const file of files.data!) {
    for (const key of [file.storage_key, file.preview_key].filter(Boolean)) {
      expect(await service().storage.from('print-documents').exists(key)).toMatchObject({ data: false });
    }
  }
  await expect.poll(async () => (await service().from('print_requests').select('files_purged_at').eq('id', id).single()).data?.files_purged_at)
    .toBeTruthy();
  const expiredUrl = await owner.request.get((await download.json()).url);
  expect(expiredUrl.ok()).toBe(false);
  await owner.close();
});

test('anonymous access and tenant IDs cannot cross the app or Storage boundary', async ({ playwright }) => {
  const a = await playwright.request.newContext({ baseURL: origin });
  const b = await playwright.request.newContext({ baseURL: origin });
  const customer = await playwright.request.newContext({ baseURL: origin });
  await newOwner(a, 'IDOR owner A');
  const ownerB = await newOwner(b, 'IDOR owner B');
  for (const req of [a, b]) {
    const response = await req.put('/api/owner/shop', { headers, data: shopInput });
    expect(response.ok(), await response.text()).toBeTruthy();
  }
  const db = service();
  const shop = (await db.from('shops').select('id,slug').eq('owner_id', ownerB).single()).data!;
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const created = await db.from('print_requests').insert({ shop_id: shop.id, customer_name: 'Hidden name',
    customer_mobile: '5550001234', file_count: 1, tracking_token_hash: '\\x' + Buffer.from(hash).toString('hex') }).select('id').single();
  expect(created.error).toBeNull();
  const id = created.data!.id;
  const file = await db.from('request_files').insert({
    request_id: id, storage_key: 'tests/' + id, original_name: 'hidden.pdf', mime_type: 'application/pdf',
    size: 100, page_count: 1, print_options: {}, scan_status: 'pending_validation'
  }).select('id').single();
  expect(file.error).toBeNull();
  expect((await customer.get('/api/owner')).status()).toBe(401);
  expect((await a.get('/api/owner/requests/' + id)).status()).toBe(404);
  expect(((await (await a.get('/api/owner/requests?group=incoming')).json()).requests)).toHaveLength(0);
  expect((await a.patch('/api/owner/requests/' + id + '/status', { headers, data: { status: 'viewed' } })).status()).toBe(404);
  for (const request of [a, b]) {
    expect((await request.post('/api/owner/requests/' + id + '/files/' + file.data!.id, {
      headers, data: { access: 'preview' }
    })).status()).toBe(404);
  }

  const known = await customer.post('/api/public/track', { headers, data: { token } });
  expect(known.ok()).toBeTruthy();
  expect(Object.keys(await known.json()).sort()).toEqual(['created_at','events','status']);
  const invalid = await customer.post('/api/public/track', { headers, data: { token: 'A'.repeat(22) } });
  expect(invalid.status()).toBe(404);
  const cancel = await customer.patch('/api/public/track', { headers, data: { token } });
  expect((await cancel.json()).status).toBe('cancelled');

  const old = shop.slug;
  const rotate = await b.post('/api/owner/qr', { headers, data: {} });
  expect(rotate.ok()).toBeTruthy();
  const current = (await rotate.json()).shop.slug;
  expect(current).not.toBe(old);
  expect((await customer.get('/api/public/shops/' + old)).status()).toBe(404);
  expect((await b.patch('/api/owner/shop', { headers, data: { online: false } })).ok()).toBeTruthy();
  const offline = await customer.post('/api/public/shops/' + current, { headers, data: { action: 'start', captcha: testCaptcha } });
  expect(offline.status()).toBe(409);

  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  for (const table of ['owners','shops','print_requests','request_files','status_events','audit_logs','upload_sessions','upload_slots','deletion_jobs','rate_limits']) {
    const response = await customer.get(storageUrl + '/rest/v1/' + table + '?select=*', { headers: { apikey: key } });
    expect([401,403,404]).toContain(response.status());
  }
  for (const request of [a, b, customer]) await request.dispose();
});

test('signed upload checks the actual bytes and is scoped to the verified draft', async ({ playwright }) => {
  const owner = await playwright.request.newContext({ baseURL: origin });
  const customer = await playwright.request.newContext({ baseURL: origin });
  await newOwner(owner, 'Upload Test Owner');
  const shop = await owner.put('/api/owner/shop', { headers, data: shopInput });
  expect(shop.ok(), await shop.text()).toBeTruthy();
  const endpoint = '/api/public/shops/' + (await shop.json()).shop.slug;
  const post = (data: unknown) => customer.post(endpoint, { headers, data });
  const first = await post({ action: 'start', captcha: testCaptcha });
  const second = await post({ action: 'start', captcha: testCaptcha });
  expect(first.ok(), await first.text()).toBeTruthy();
  expect(second.ok(), await second.text()).toBeTruthy();
  const token = (await first.json()).token;
  const other = (await second.json()).token;
  const contents = pdf();
  const type = 'application/pdf';
  const id = crypto.randomUUID();
  const file = { name: 'sample.pdf', type, size: contents.length, prefix: [...contents.subarray(0, 16)] };
  const reserved = await post({ action: 'sign', token, id, file });
  expect(reserved.ok(), await reserved.text()).toBeTruthy();
  const { url } = await reserved.json();
  expect(url).toMatch(/^\/api\/public\/upload\?grant=/);
  expect((await post({ action: 'remove', token: other, id })).ok()).toBe(true);

  const put = (path: string, data: Buffer) => customer.put(path, {
    headers: { ...headers, 'Content-Type': type }, data
  });
  expect((await put(url.slice(0, -4) + 'bad!', contents)).status()).toBe(401);
  expect((await put(url, Buffer.alloc(contents.length))).status()).toBe(422);
  const slot = await service().from('upload_slots').select('storage_key').eq('id', id).single();
  expect(slot.error).toBeNull();
  expect(slot.data!.storage_key).toMatch(/^shops\/[\da-f-]+\/requests\/[\da-f-]+\/[\da-f-]+\.pdf$/);
  expect((await service().storage.from('print-documents').exists(slot.data!.storage_key)).data).toBe(false);

  const uploaded = await put(url, contents);
  expect(uploaded.ok(), await uploaded.text()).toBeTruthy();
  expect(await uploaded.json()).toEqual({ pageCount: 1 });
  expect((await put(url, contents)).ok()).toBe(true);
  expect((await service().storage.from('print-documents').exists(slot.data!.storage_key)).data).toBe(true);
  await owner.dispose();
  await customer.dispose();
});

test('customer status arrives on the live stream with polling unavailable', async ({ playwright, page }) => {
  const owner = await playwright.request.newContext({ baseURL: origin });
  const ownerId = await newOwner(owner, 'Live Owner');
  const saved = await owner.put('/api/owner/shop', { headers, data: shopInput });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const db = service();
  const shop = await db.from('shops').select('id').eq('owner_id', ownerId).single();
  expect(shop.error).toBeNull();
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const created = await db.from('print_requests').insert({ shop_id: shop.data!.id, customer_name: 'Live Customer',
    file_count: 1, tracking_token_hash: '\\x' + Buffer.from(hash).toString('hex') }).select('id').single();
  expect(created.error).toBeNull();
  const id = created.data!.id;
  await page.route('**/api/public/track', (route) => route.request().method() === 'POST' ? route.abort() : route.continue());
  await page.goto('/track/' + token);
  await expect(page.getByRole('status').getByText('Submitted')).toBeVisible();
  for (const [status, label] of [['viewed', 'Viewed'], ['printing', 'Printing'], ['ready', 'Ready for pickup'],
    ['completed', 'Completed']]) {
    const result = await owner.patch('/api/owner/requests/' + id + '/status', { headers, data: { status } });
    expect(result.ok(), await result.text()).toBeTruthy();
    await expect(page.getByRole('status').getByText(label, { exact: true })).toBeVisible({ timeout: 5000 });
  }
  await owner.dispose();
});
