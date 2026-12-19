import { spawn } from 'node:child_process';

process.loadEnvFile('.env.local');
if (![process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_URL].every((value) => value?.startsWith('https://'))) {
  throw new Error('Tunnel mode needs a hosted HTTPS Supabase project for browser uploads.');
}

const tunnel = spawn('cloudflared', ['tunnel', '--url', 'http://localhost:3000'], {
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
});
let app;
let output = '';
const deadline = setTimeout(() => {
  console.error('Cloudflare Tunnel did not provide a URL. Check cloudflared output.');
  stop(1);
}, 45_000);

function stop(code) {
  clearTimeout(deadline);
  app?.kill();
  tunnel.kill();
  process.exitCode = code;
}

function findUrl(chunk) {
  process.stderr.write(chunk);
  if (app) return;
  output = (output + chunk.toString()).slice(-4096);
  const url = output.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i)?.[0];
  if (!url) return;
  clearTimeout(deadline);
  console.log('PrintBridge public URL: ' + url);
  app = spawn(process.execPath, ['scripts/serve.mjs', 'dev'], {
    stdio: 'inherit', env: { ...process.env, NEXT_PUBLIC_APP_BASE_URL: url, PRINTBRIDGE_PROXY: 'cloudflare' }
  });
  app.once('error', (error) => { console.error(error.message); stop(1); });
  app.once('exit', (code) => stop(code ?? 0));
}

tunnel.stdout.on('data', findUrl);
tunnel.stderr.on('data', findUrl);
tunnel.once('error', () => { console.error('Install cloudflared and put it on PATH.'); stop(1); });
tunnel.once('exit', (code) => { if (process.exitCode === undefined) stop(code ?? 1); });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => stop(0));
