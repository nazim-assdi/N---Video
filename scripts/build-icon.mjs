import fs from 'node:fs/promises';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import pngToIco from 'png-to-ico';

const publicDirectory = path.resolve('public');
const distDirectory = path.resolve('dist');
await fs.mkdir('build', { recursive: true });

const svgPath = path.join(publicDirectory, 'icon.svg');
const svg = await fs.readFile(svgPath, 'utf8');

async function renderIcon(fileName, size) {
  const png = new Resvg(svg, {
    fitTo: { mode: 'width', value: size },
  }).render().asPng();
  const publicPath = path.join(publicDirectory, fileName);
  await fs.writeFile(publicPath, png);
  try {
    await fs.copyFile(publicPath, path.join(distDirectory, fileName));
  } catch {
    // A non-desktop development build may not have a dist directory.
  }
  return png;
}

const png512 = await renderIcon('pwa-512x512.png', 512);
await renderIcon('pwa-192x192.png', 192);
await renderIcon('pwa-maskable-512x512.png', 512);
await renderIcon('apple-touch-icon.png', 180);
try {
  await fs.copyFile(svgPath, path.join(distDirectory, 'icon.svg'));
} catch {
  // The source SVG remains available for the next Vite build.
}

const ico = await pngToIco(png512);
await fs.writeFile(path.resolve('build/icon.ico'), ico);
console.log('Rendered transparent 3D KalaNode icons and created the Windows ICO.');
