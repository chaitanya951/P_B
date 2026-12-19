import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { runSweep } from './sweep.mjs';

const mode = process.argv[2];
if (mode !== 'dev' && mode !== 'start') throw new Error('Expected dev or start.');
process.loadEnvFile('.env.local');

const require = createRequire(import.meta.url);
const server = spawn(process.execPath, [
  require.resolve('next/dist/bin/next'), mode, '--hostname', '0.0.0.0', ...process.argv.slice(3)
], { stdio: 'inherit' });

let sweeping = false;
async function sweep() {
  if (sweeping) return;
  sweeping = true;
  try {
    await runSweep();
  } catch (error) {
    console.error('Scheduled sweep: ' + (error instanceof Error ? error.message : 'failed'));
  } finally {
    sweeping = false;
  }
}

const timer = setInterval(() => { void sweep(); }, 5 * 60_000);
server.once('error', (error) => {
  console.error(error.message);
  clearInterval(timer);
  process.exitCode = 1;
});
server.once('exit', (code) => {
  clearInterval(timer);
  process.exitCode = code ?? 0;
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => { clearInterval(timer); server.kill(signal); });
}
