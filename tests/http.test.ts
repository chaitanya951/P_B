import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { body, endpoint, sameOrigin } from '@/lib/server/http';

const request = (data: string, headers: Record<string, string> = {}) => new Request('http://localhost/api', {
  method: 'POST', body: data, headers: { 'content-type': 'application/json', ...headers }
});

it('enforces a byte cap even when content length is absent or wrong', async () => {
  for (const headers of [{}, { 'content-length': '1' }]) {
    const response = await endpoint(async () => Response.json(await body(
      request(JSON.stringify({ value: 'é'.repeat(20) }), headers as Record<string, string>), z.object({ value: z.string() }), 20
    )));
    expect(response.status).toBe(413);
  }
});

it('rejects cross-origin changes, invalid content types and unexpected properties', async () => {
  vi.stubEnv('NEXT_PUBLIC_APP_BASE_URL', 'https://print.example');
  expect(() => sameOrigin(request('{}', { origin: 'https://other.example' }))).toThrow(/origin/);
  vi.unstubAllEnvs();
  await expect(body(request('{}', { 'content-type': 'text/plain' }), z.object({}))).rejects.toThrow(/JSON/);
  await expect(body(request('{"unexpected":true}'), z.strictObject({}))).rejects.toThrow();
});
