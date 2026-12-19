import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const mode = process.argv[2];
if (mode !== 'dev' && mode !== 'start') throw new Error('Expected dev or start.');
process.loadEnvFile('.env.local');

const require = createRequire(import.meta.url);
const server = spawn(process.execPath, [
  require.resolve('next/dist/bin/next'), mode, '--hostname', '127.0.0.1', ...process.argv.slice(3)
], { stdio: 'inherit' });

server.once('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
server.once('exit', (code) => { process.exitCode = code ?? 0; });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.kill(signal));
