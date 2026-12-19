import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseEnv } from 'node:util';

const file = '.env.local';
const siteKey = '1x00000000000000000000AA';
const testSecret = '1x0000000000000000000000000000000AA';
const require = createRequire(import.meta.url);

function runCli(args, streamProgress = false) {
  return spawnSync(process.execPath, [require.resolve('supabase/dist/supabase.js'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, TURNSTILE_SECRET_KEY: testSecret },
    stdio: ['ignore', 'pipe', streamProgress ? 'inherit' : 'pipe']
  });
}

function statusOutput() {
  if (process.argv.includes('--status-stdin')) return readFileSync(0, 'utf8');
  const existing = runCli(['status', '-o', 'env']);
  if (existing.status === 0) return existing.stdout;
  console.log('Starting the local Supabase services.');
  const started = runCli([
    'start', '-x', 'studio,postgres-meta,edge-runtime,logflare,vector,imgproxy,supavisor'
  ], true);
  if (started.status !== 0) throw new Error('Supabase could not start. Check that the local Docker engine is running.');
  const status = runCli(['status', '-o', 'env']);
  if (status.status !== 0) throw new Error('Could not read local Supabase connection settings.');
  return status.stdout;
}

function setup() {
  if (existsSync(file)) {
    console.log('.env.local already exists. Its settings are preserved.');
    return;
  }
  const status = parseEnv(statusOutput());
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(status.API_URL || '') ||
      !status.PUBLISHABLE_KEY || !status.SECRET_KEY) {
    throw new Error('Expected a loopback Supabase API URL and local publishable and secret keys.');
  }
  const settings = {
    NEXT_PUBLIC_SUPABASE_URL: status.API_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY,
    SUPABASE_URL: status.API_URL,
    SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY,
    SUPABASE_SECRET_KEY: status.SECRET_KEY,
    SUPABASE_JWKS_URL: status.API_URL + '/auth/v1/.well-known/jwks.json',
    NEXT_PUBLIC_APP_BASE_URL: 'http://localhost:3000',
    CRON_SECRET: randomBytes(32).toString('base64url'),
    TRACKING_SECRET: randomBytes(32).toString('base64url'),
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: siteKey,
    TURNSTILE_SECRET_KEY: testSecret
  };
  const content = Object.entries(settings).map(([key, value]) => key + '=' + JSON.stringify(value)).join('\n');
  writeFileSync(file, content + '\n', { flag: 'wx', mode: 0o600 });
  console.log('Created .env.local. Run npm run dev to open PrintBridge.');
}

try {
  setup();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Local setup failed.');
  process.exitCode = 1;
}
