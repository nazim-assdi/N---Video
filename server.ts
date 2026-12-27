import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createApiApp } from './server/api';

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = createApiApp();
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'), (error) => {
        if (error && !res.headersSent) res.status(404).send('Build output not found.');
      });
    });
  }

  app.listen(PORT, '127.0.0.1', () => {
    console.log('KalaNode studio server running on http://127.0.0.1:' + PORT);
  });
}

startServer().catch((error) => {
  console.error('Failed to start KalaNode studio server:', error);
  process.exit(1);
});
