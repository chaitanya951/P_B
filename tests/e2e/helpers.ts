import { createClient } from '@supabase/supabase-js';
import { expect, type APIRequestContext } from '@playwright/test';

export const origin = process.env.NEXT_PUBLIC_APP_BASE_URL || 'http://localhost:3000';
export const storageUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
export const headers = { Origin: origin };
export const testCaptcha = 'XXXX.DUMMY.TOKEN.XXXX';
export const credentials = 'PrintBridgeTest123';

export function service() {
  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(storageUrl)) {
    throw new Error('E2E creates data and requires a local Supabase URL.');
  }
  return createClient(storageUrl, process.env.SUPABASE_SECRET_KEY || '',
    { auth: { autoRefreshToken: false, persistSession: false } });
}

export async function newOwner(request: APIRequestContext, label: string) {
  const email = 'printbridge-' + crypto.randomUUID() + '@example.com';
  const result = await service().auth.admin.createUser({
    email, password: credentials, email_confirm: true, user_metadata: { name: label }
  });
  expect(result.error).toBeNull();
  const login = await request.post('/api/auth', {
    headers, data: { action: 'login', email, password: credentials, captcha: testCaptcha }
  });
  expect(login.ok(), await login.text()).toBeTruthy();
  return result.data.user!.id;
}

export function pdf(padding = 0) {
  const page = 'BT /F1 14 Tf 30 130 Td (PrintBridge test page) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '<< /Length ' + page.length + ' >>\nstream\n' + page + '\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  let contents = '%PDF-1.4\n' + (padding ? '%' + 'x'.repeat(padding) + '\n' : '');
  let index = '0000000000 65535 f \n';
  for (const [i, object] of objects.entries()) {
    index += String(contents.length).padStart(10, '0') + ' 00000 n \n';
    contents += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  const offset = contents.length;
  return Buffer.from(contents + 'xref\n0 6\n' + index + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + offset + '\n%%EOF\n');
}

