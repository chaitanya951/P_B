# PrintBridge

PrintBridge lets a print shop receive files from a public QR link. Owners sign in. Customers upload and track a request without an account.

## Deploy to Vercel

1. Put this revision in your Git repository and import the project into Vercel as **Next.js**, using Node.js 22. Assign the permanent public HTTPS domain before distributing a QR code.
2. Create or select a hosted Supabase project. Apply the files in [`supabase/migrations`](supabase/migrations) in order. For a fresh project using the SQL Editor, run [`supabase/setup.sql`](supabase/setup.sql) instead. For an existing PrintBridge database, apply only the new migrations.
3. In Vercel, add the environment variables below for Production and keep automatic System Environment Variables enabled. Both Supabase URLs should identify the same hosted project. The app expects an asymmetric Supabase Auth signing key and the issuer's public JWKS endpoint.
4. Configure [Supabase Auth](#supabase-auth-and-email), verify [Storage CORS](#storage-and-cors), and enable [one sweep schedule](#schedule-file-cleanup). Deploy or redeploy once these settings are in place.
5. Open `/api/health` on the production origin. It should return `{"status":"ok"}`. Run the mobile-data checklist before printing QR codes.

Vercel handles HTTP-to-HTTPS redirects. PrintBridge adds HSTS for the configured HTTPS origin. The Git integration uses the standard Next.js build; this project needs no `vercel.json`. [Vercel HTTPS behavior](https://vercel.com/docs/security/reverse-proxy)

### Vercel environment variable names

| Variable | Use |
|---|---|
| `NEXT_PUBLIC_APP_BASE_URL` | Canonical public HTTPS origin |
| `NEXT_PUBLIC_SUPABASE_URL` | Browser Supabase project origin |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Browser publishable key |
| `SUPABASE_URL` | Server Supabase project origin |
| `SUPABASE_PUBLISHABLE_KEY` | Owner session client |
| `SUPABASE_SECRET_KEY` | Server-only Storage and database operations |
| `SUPABASE_JWKS_URL` | Supabase Auth signing keys |
| `CRON_SECRET` | Dedicated secret for authorizing the sweeper |
| `TRACKING_SECRET` | Dedicated secret for tracking and rate-limit identifiers |

Generate independent random secrets of at least 32 characters. Keep the secret key, cron secret, and tracking secret server-only. Use [`.env.example`](.env.example) to see the same names for local use. Leave `.env.local` out of Git. `VERCEL` is set by the platform.

### Supabase Auth and email

In **Authentication → URL Configuration**, set **Site URL** to your canonical public HTTPS origin, exactly as in `NEXT_PUBLIC_APP_BASE_URL`. Under **Redirect URLs**, add both exact URLs:

- `PUBLIC_ORIGIN/auth/callback`
- `PUBLIC_ORIGIN/owner/reset-password`

Replace `PUBLIC_ORIGIN` with the full HTTPS origin. Keep email confirmation enabled. Under **Authentication → Email Templates**, use [confirmation.html](supabase/templates/confirmation.html) for **Confirm signup** and [recovery.html](supabase/templates/recovery.html) for **Reset password**. Both templates use the app-provided redirect and the token hash. In **Authentication → Bot and Abuse Protection**, turn off any previously configured CAPTCHA provider. Keep Supabase Auth's normal rate limits enabled.

Configure a custom SMTP provider in Supabase Auth to send verification and recovery messages to arbitrary owner addresses. Supabase's default email sender is restricted to authorized project-team addresses. [Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls) · [Supabase Auth SMTP](https://supabase.com/docs/guides/auth/auth-smtp)

### Storage and CORS

Keep `print-documents` **private**. Migrations set the file-type restrictions and 25 MB cap. Browser uploads go directly to Supabase using a signed, non-overwriting grant for one object path. Larger files use the signed TUS endpoint on the project Storage host. Next.js handles only the reservation, verification request, and submission metadata. On verification, it reads the stored object server-to-server and checks its actual size and format before it can be submitted. DOC and DOCX are download-only.

The app API accepts browser mutations from its canonical origin. The CSP permits connections to the app and configured Supabase project's API, WebSocket, and Storage upload origins. Supabase's Storage gateway controls its own CORS response. An Auth redirect allowlist or bucket RLS rule does not configure CORS.

Confirm CORS on the actual hosted project before launch. From the production browser DevTools **Network** tab, test a small document and a file over 6 MiB. For the signed PUT and the signed TUS POST/PATCH/HEAD requests, the preflight must succeed and allow the app's origin, the relevant method, and requested headers. Hosted Supabase may return wildcard CORS for these requests without cookies, which is compatible with signed uploads. If your project has a custom Storage gateway with an origin allowlist, add the exact public app origin to it. Keep Realtime enabled and allow public channels in this project so the opaque customer channel can carry refresh notifications. Owner channels remain private.

Limits are 25 MB per file, 10 files and 100 MB per submitted request. Reservations limit the temporary Storage budget separately because native signatures cannot encode the requested byte count. The server verifies the actual byte count before submission. Check your project's Storage quota and global upload limit. [Small signed uploads](https://supabase.com/docs/guides/storage/uploads/standard-uploads) · [Signed TUS uploads](https://supabase.com/docs/guides/storage/uploads/resumable-uploads) · [Storage limits](https://supabase.com/docs/guides/storage/uploads/file-limits)

### Schedule file cleanup

The app exposes `POST /api/cron/sweep`, authorized by `Authorization: Bearer <CRON_SECRET>`. Use **one** of these 15-minute schedules.

**Supabase Cron.** Enable `pg_cron` and `pg_net`. In Supabase Vault, create `printbridge_public_origin` with the public origin and `printbridge_cron_secret` with the dedicated cron secret. In the SQL Editor, run:

```sql
select cron.schedule('printbridge-sweep', '*/15 * * * *', $$
  select net.http_post(
    url := rtrim((select decrypted_secret from vault.decrypted_secrets
                  where name = 'printbridge_public_origin'), '/') || '/api/cron/sweep',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets
                                     where name = 'printbridge_cron_secret'),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
$$);
```

Check the job history and the HTTP result from `pg_net`. [Supabase Cron and Vault example](https://supabase.com/docs/guides/functions/schedule-functions)

**Free external scheduler.** Create a job at [cron-job.org](https://cron-job.org/) with the public `/api/cron/sweep` URL, method **POST**, an empty request body, and the same **Authorization** header. Schedule it every 15 minutes and verify a successful first run. Use the dedicated cron secret here.

An unsubmitted draft expires one hour after creation. The next successful sweep deletes the staged files and verifies absence. Native Supabase upload links last two hours, and TUS sessions can last 24 hours. The sweeper rechecks the reserved paths after those windows to catch a late write. Terminal requests are due one hour after completion, rejection, or cancellation, with a 24-hour fallback. File deletion retries on failure. Minimal request metadata stays for up to 90 days. You can also call the job with `npm run sweep` from a machine with the app's environment values. [Signed upload lifetime](https://supabase.com/docs/reference/javascript/storage-from-createsigneduploadurl) · [TUS upload lifetime](https://supabase.com/docs/guides/storage/uploads/resumable-uploads)

## Demo from a laptop with a Cloudflare Tunnel

1. Install Node.js 22 and [cloudflared](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/), then run `npm ci`.
2. Fill `.env.local` using the same hosted Supabase project settings as above. Use a hosted HTTPS project so a phone can reach Storage and Realtime directly.
3. Run `npm run dev:public`. It starts a Quick Tunnel to `http://localhost:3000`, prints a temporary HTTPS address, and sets that address as `NEXT_PUBLIC_APP_BASE_URL` for Next.js. Keep the terminal open.
4. For Auth flows in the demo, set the temporary URL as the Site URL and add the two exact redirect URLs above for that origin. A separate demo Supabase project avoids changing the Auth settings for a live shop.

You can also run `cloudflared tunnel --url http://localhost:3000` separately and put the printed URL in `.env.local`. In that mode set `PRINTBRIDGE_PROXY=cloudflare` only in the local app process and run `npm run dev`, which binds Next.js to loopback. The app uses Cloudflare's connecting IP header in tunnel mode and Vercel's forwarded-for header on Vercel.

Quick Tunnel addresses stop working when the session ends. For permanent printed QR codes, use a stable public hostname. Downloads record the base origin, and the owner sees a notice when it changes. Keep any previous public hostname assigned to the app or redirect it to the new origin with the full path and query preserved. This keeps old QR and tracking links working while the old hostname is still reachable. [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

## Mobile-data checklist

- [ ] Open the public HTTPS owner portal on a laptop, verify a new owner email, and test password recovery.
- [ ] Set a shop online and download its QR. Turn off Wi-Fi on a physical phone and scan the QR over mobile data.
- [ ] Upload a small file and a file over 6 MiB. Check per-file progress. Try an interrupted upload and retry it. Check that a large image is compressed by default and that **Keep original images** preserves the original.
- [ ] Submit and verify the request appears live in **Incoming Requests**. Open the confirmation tracking link on the phone and advance the job from the owner portal.
- [ ] Confirm the tracking page updates and that a completed test request's files disappear after the sweep. Check that the dashboard contains the remaining request metadata.

## Local development

Start a Docker engine and run `npm ci`, `npm run setup:local`, then `npm run dev`. The setup command starts the Supabase CLI stack and creates an ignored `.env.local` when needed. Use Mailpit for local email. The app deliberately blocks QR generation on loopback and private addresses. Use the tunnel or Vercel for shareable QR codes.

For an existing stack, run `npm run supabase -- migration up --local`, then restart the local Supabase services to load the new Auth templates and settings. A normal CLI stop preserves database data. Avoid resetting a stack that contains data you want to keep.

Run `npm run check` for TypeScript and SQL tests. Run `npx playwright install chromium` followed by `npm run test:e2e` against the running local app and local Supabase. Local end-to-end tests create test records and expect the migrations and Auth mail templates to be current.
