import { pathToFileURL } from 'node:url';

export async function runSweep() {
  const origin = process.env.NEXT_PUBLIC_APP_BASE_URL;
  if (!origin) throw new Error('Set NEXT_PUBLIC_APP_BASE_URL.');
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32) throw new Error('Set CRON_SECRET in .env.local.');
  const response = await fetch(new URL('/api/cron/sweep', origin), {
    method: 'POST', headers: { Authorization: 'Bearer ' + secret },
    redirect: 'error', signal: AbortSignal.timeout(90_000)
  });
  if (!response.ok) throw new Error('Sweep failed with HTTP ' + response.status);
  return response.json();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.loadEnvFile('.env.local');
    console.log(await runSweep());
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Sweep failed.');
    process.exitCode = 1;
  }
}
