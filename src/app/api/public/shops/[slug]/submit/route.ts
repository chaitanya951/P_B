import { appOrigin } from '@/lib/config';
import { submission, validPreferences } from '@/lib/requests';
import { readShop } from '@/lib/shop';
import { publicShop } from '@/lib/server/customer';
import { admin, checked } from '@/lib/server/db';
import { body, endpoint, HttpError, json, sameOrigin } from '@/lib/server/http';
import { limit, limitIp } from '@/lib/server/rate';
import { hashForDb } from '@/lib/server/tokens';
import { issuedTrackingToken } from '@/lib/server/tracking';

export function POST(request: Request, context: { params: Promise<{ slug: string }> }) {
  return endpoint(async () => {
    sameOrigin(request);
    await limitIp(request, 'submit', 12);
    const input = await body(request, submission);
    const shop = await publicShop((await context.params).slug);
    await limit('submit-shop:' + shop.id, 60);
    const hash = hashForDb(input.token);
    const db = admin();
    const draft = checked(await db.from('print_requests').select('id,status')
      .eq('shop_id', shop.id).eq('draft_token_hash', hash).eq('draft_qr_version', shop.qr_version)
      .gt('draft_expires_at', new Date().toISOString()).maybeSingle());
    if (!draft) throw new HttpError(404, 'This upload session ended. Start again.');
    const token = issuedTrackingToken(input.token);
    if (draft.status === null) {
      if (!shop.is_online) throw new HttpError(409, 'This shop is offline. Please try again when it reopens.');
      const options = readShop(shop).options;
      const rows = checked(await db.from('request_files').select('id,page_count,scan_status')
        .eq('request_id', draft.id).is('removed_at', null)) || [];
      const files = new Map(rows.map((file) => [file.id, file]));
      if (files.size !== input.files.length) throw new HttpError(409, 'Finish uploading or remove any unfinished files.');
      for (const entry of input.files) {
        const file = files.get(entry.id);
        if (!file || file.scan_status !== 'not_scanned') throw new HttpError(409, 'All files must pass verification before submission.');
        if (!validPreferences(entry.options, options, file.page_count)) {
          throw new HttpError(422, 'Check the selected options and page ranges against each file’s page count.');
        }
      }
      checked(await db.rpc('submit_print', {
        p_shop: shop.id, p_slug: shop.slug, p_hash: hash, p_tracking: hashForDb(token),
        p_name: input.customer.name, p_mobile: input.customer.mobile || null, p_instructions: input.customer.instructions || null,
        p_files: input.files, p_settings: shop.supported_options
      }));
    }
    return json({ tracking: new URL('/track/' + token, appOrigin()).href }, 201);
  });
}
