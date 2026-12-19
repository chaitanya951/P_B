import { checked } from '@/lib/server/db';
import { endpoint, json } from '@/lib/server/http';
import { ownedRequest } from '@/lib/server/owner-requests';

export function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return endpoint(async () => {
    const { db, request } = await ownedRequest((await context.params).id);
    const [files, events] = await Promise.all([
      db.from('request_files').select('id,original_name,mime_type,size,page_count,print_options').eq('request_id', request.id).order('id'),
      db.from('status_events').select('status,note,created_at').eq('request_id', request.id).order('created_at').order('id')
    ]);
    return json({ request, files: checked(files), events: checked(events) });
  });
}
