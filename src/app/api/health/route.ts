import { admin } from '@/lib/supabase/admin';
import { json } from '@/lib/server/http';

export async function GET() {
  try {
    const { error } = await admin().from('shops').select('id').limit(0).abortSignal(AbortSignal.timeout(3000));
    if (!error) return json({ status: 'ok' });
  } catch {
    // Keep connection details private.
  }
  return json({ status: 'fail' }, 503);
}
