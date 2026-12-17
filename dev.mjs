import { spawn } from 'node:child_process';
import { context } from 'esbuild';

const frontend = await context({
  entryPoints: ['src/app.jsx'],
  outfile: 'public/app.dev.js',
  bundle: true,
  sourcemap: 'inline'
});

await frontend.rebuild();
await frontend.watch();

const server = spawn(process.execPath, ['--experimental-sqlite', '--watch', 'server.mjs'], {
  env: { ...process.env, HOST: '127.0.0.1', APP_BUNDLE: 'app.dev.js', PORT: process.env.PORT || '3001' },
  stdio: 'inherit'
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.kill(signal));
}
server.once('error', async error => {
  console.error(error);
  process.exitCode = 1;
  await frontend.dispose();
});
server.once('exit', async code => {
  process.exitCode = code ?? 0;
  await frontend.dispose();
});

