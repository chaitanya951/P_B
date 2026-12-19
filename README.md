# PrintBridge

PrintBridge runs on your computer. Owners sign in to manage a shop, its QR code, and print requests. Customers open the shop link on their phone and submit documents without signing in.

## Start locally

Install Node.js 22 and start a Docker engine accessible from your terminal. Docker runs the **local Supabase CLI stack**.

```sh
npm ci
npm run setup:local
npm run dev
```

The setup command starts Supabase, applies the migrations on the first start, and creates the ignored `.env.local` with local Supabase and Cloudflare Turnstile test settings. It preserves an existing environment file. The first Docker image pull depends on your connection.

1. Open [PrintBridge](http://localhost:3000/owner/register) and register an owner using a test email address.
2. Open [Mailpit](http://127.0.0.1:55324), find the verification email, and open its link. Password recovery messages also appear here.
3. Save the shop in **Shop Settings**, then set it online in the owner portal. Open **My QR Code** and follow the link in a separate browser tab to test as a customer.
4. Upload documents, enter customer details and print preferences, then submit. Open **Incoming Requests** in the owner portal and use **Enable sound** to let the browser play notifications. Advance the request and watch the customer’s tracking link update.

[Health check](http://localhost:3000/api/health) returns `{"status":"ok"}` when the app can reach the PrintBridge schema.

### Test on a phone

Put the phone and laptop on the same trusted Wi-Fi. Set `NEXT_PUBLIC_APP_BASE_URL` in `.env.local` to your laptop’s reachable address, such as `http://192.168.1.20:3000`, and restart Next.js. Open the owner portal at the same address to set its session cookie for that host, then scan the QR code from the phone. Leave the Supabase variables on loopback for the app’s connection to local Supabase. Mailpit links can still point to localhost. PrintBridge redirects them to the configured LAN address before it creates the owner session.

### Existing local Supabase or manual setup

Use the SQL files in [`supabase/migrations`](supabase/migrations) in filename order, or run [`supabase/setup.sql`](supabase/setup.sql) once on a fresh Supabase database. Start from the migrations **or** the combined file. Use the Auth settings and mail templates in [`supabase/config.toml`](supabase/config.toml) and [`supabase/templates`](supabase/templates) for verification and recovery. The Auth server needs an asymmetric signing key exposed at its JWKS URL.

If the CLI runs in a separate shell, use its `supabase status -o env` output as input to `node scripts/setup-local.mjs --status-stdin`, or fill in [`.env.example`](.env.example) copied to `.env.local`. Use the local API URL for both URL fields, the publishable key for both publishable fields, and the secret key for `SUPABASE_SECRET_KEY`. Set `SUPABASE_JWKS_URL` to the API URL followed by `/auth/v1/.well-known/jwks.json`. Generate independent random values of at least 32 characters for `CRON_SECRET` and `TRACKING_SECRET`. Use the [published Turnstile test settings](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) for the site key and server secret.

## Files and retention

- The private `print-documents` bucket accepts PDF, DOC, DOCX, JPG, and PNG. The cap is 25 MB per file, 10 files, and 100 MB per request. Customers upload through three-minute app-signed grants. Next.js verifies the file bytes and declared size before writing to Supabase Storage.
- PDF and images can be previewed. DOC and DOCX are download-only. Owners receive access links valid for up to 60 seconds. File checks validate format and size.
- Files become due for deletion one hour after completion, rejection, or cancellation, with a hard deadline 24 hours after submission. While `npm run dev` or `npm run start` is running, a sweep runs every five minutes. Use `npm run sweep` to run it immediately. Failed Storage deletions are retried, and only verified deletions are marked complete. When the app is stopped, overdue work resumes on a later sweep.
- The sweeper clears file records, customer mobile numbers, instructions, and status notes after verified file deletion. The request name, file count and status history remain for up to 90 days with the internal identifiers and tracking hash needed to look up that history.
- Local Storage capacity depends on available disk and the CLI Storage configuration. Supabase’s published hosted Free limits are 50 MB per file and 1 GB of Storage, and Pro lists 100 GB of included Storage. The PrintBridge per-file cap is 25 MB in either case. [Storage file size limits](https://supabase.com/docs/guides/storage/uploads/file-limits) · [Storage usage quotas](https://supabase.com/docs/guides/platform/manage-your-usage/storage-size)

## Verification

```sh
npm run check
npx playwright install chromium
npm run test:e2e
```

Run the browser suite with the app and local Supabase running on the default addresses. It creates test owners, shops, and print requests in the local database. It covers email verification and recovery, QR generation and rotation, offline handling, uploads, document access, cross-shop and anonymous access, customer tracking and cancellation, and verified deletion. The SQL tests check RLS and transactional lifecycle and retention behavior. Use `npm run build` with valid local settings for a production-mode build on your computer.

## Code map

- `src/app/owner`, `src/app/s`, and `src/app/track` contain the portal pages.
- `src/app/api` contains trusted route handlers. Owner queries use a verified Supabase session. Customer mutations use server-only credentials. Postgres counters limit both routes and resource-specific operations.
- `supabase/migrations` defines tables, policies, indexes, the private bucket, transactions, and the owner Realtime channel. Customers receive a token-checked local stream with polling fallback.
