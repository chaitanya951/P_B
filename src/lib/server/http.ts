import { z } from 'zod';
import { appOrigin } from '@/lib/config';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function endpoint(handler: () => Promise<Response>): Promise<Response> {
  return handler().catch((error: unknown) => {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    if (error instanceof z.ZodError) return json({ error: 'Check the information you entered and try again.' }, 422);
    console.error(JSON.stringify({ event: 'route_error', type: error instanceof Error ? error.name : 'unknown' }));
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  });
}

export function sameOrigin(request: Request) {
  if (request.headers.get('origin') !== appOrigin()) throw new HttpError(403, 'Request origin refused.');
}

export async function body<T extends z.ZodType>(request: Request, schema: T, max = 32_768): Promise<z.output<T>> {
  if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'Expected JSON.');
  }
  if (Number(request.headers.get('content-length')) > max) throw new HttpError(413, 'Request is too large.');
  if (!request.body) throw new HttpError(400, 'Missing request body.');
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let value = '';
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.length;
      if (bytes > max) { await reader.cancel(); throw new HttpError(413, 'Request is too large.'); }
      value += decoder.decode(part.value, { stream: true });
    }
    value += decoder.decode();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'Invalid request body.');
  } finally {
    reader.releaseLock();
  }
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { throw new HttpError(400, 'Invalid JSON.'); }
  return schema.parse(parsed);
}
