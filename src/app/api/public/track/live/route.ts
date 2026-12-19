import { z } from 'zod';
import { trackingToken, terminalStatus } from '@/lib/requests';
import { body, endpoint, HttpError, sameOrigin } from '@/lib/server/http';
import { limitIp } from '@/lib/server/rate';
import { subscribeToRequest } from '@/lib/server/request-updates';
import { trackingRequest, trackingSnapshot } from '@/lib/server/tracking';

export function POST(request: Request) {
  return endpoint(async () => {
    sameOrigin(request);
    await limitIp(request, 'tracking-stream', 120);
    const { token } = await body(request, z.strictObject({ token: trackingToken }), 512);
    const { id } = await trackingRequest(token);
    const encoder = new TextEncoder();
    let output: ReadableStreamDefaultController<Uint8Array>;
    let closed = false;
    let reading = false;
    let pending = false;
    let last = '';
    let interval: ReturnType<typeof setInterval> | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;

    const unsubscribe = subscribeToRequest(id, () => { void send(); });
    if (!unsubscribe) throw new HttpError(503, 'Live tracking is busy. Status will refresh automatically.');

    function close() {
      if (closed) return;
      closed = true;
      unsubscribe?.();
      clearInterval(interval);
      clearTimeout(deadline);
      request.signal.removeEventListener('abort', close);
      try { output.close(); } catch {}
    }

    async function send() {
      if (closed) return;
      if (reading) { pending = true; return; }
      reading = true;
      try {
        const current = await trackingSnapshot(id);
        if (closed) return;
        const line = JSON.stringify(current);
        if (line !== last) {
          if ((output.desiredSize ?? 0) <= 0) { close(); return; }
          output.enqueue(encoder.encode(line + '\n'));
          last = line;
        }
        if (terminalStatus(current.status)) close();
      } catch {
        close();
      } finally {
        reading = false;
        if (pending) { pending = false; void send(); }
      }
    }

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        output = controller;
        if (request.signal.aborted) { close(); return; }
        request.signal.addEventListener('abort', close, { once: true });
        interval = setInterval(() => { void send(); }, 10_000);
        deadline = setTimeout(close, 60_000);
        void send();
      },
      cancel: close
    }, { highWaterMark: 4 });

    return new Response(stream, { headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no'
    } });
  });
}
