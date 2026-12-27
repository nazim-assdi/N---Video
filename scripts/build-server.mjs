import { mkdir } from 'node:fs/promises';
import { build } from 'esbuild';

await mkdir('release', { recursive: true });
await build({
  entryPoints: ['server/api.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  packages: 'external',
  target: 'node24',
  outfile: 'release/server.cjs',
  sourcemap: false,
});
console.log('Built embedded KalaNode API server.');
