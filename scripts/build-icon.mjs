import fs from 'node:fs/promises';
import path from 'node:path';
import pngToIco from 'png-to-ico';

await fs.mkdir('build', { recursive: true });
const png = path.resolve('public/pwa-512x512.png');
const ico = await pngToIco(png);
await fs.writeFile(path.resolve('build/icon.ico'), ico);
console.log('Created Windows app icon.');
