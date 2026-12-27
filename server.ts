import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import { createComfyRouter } from './server/comfyBridge';

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.use(express.json({ limit: '24mb' }));
app.use('/api/comfy', createComfyRouter());

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    aiPromptHelper: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
    comfyUiBridge: true,
  });
});

app.post('/api/prompt/enhance', async (req, res) => {
  const rawPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  const style = typeof req.body?.style === 'string' ? req.body.style.trim() : 'editorial';
  const mode = req.body?.mode === 'video' ? 'video' : 'image';

  if (!rawPrompt) {
    res.status(400).json({ error: 'Prompt text is required.' });
    return;
  }
  if (rawPrompt.length > 600) {
    res.status(400).json({ error: 'Prompt must be 600 characters or fewer.' });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'Online prompt enhancement is unavailable without an active server key. Offline expansion remains available.',
    });
    return;
  }

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: 'Expand this ' + mode + ' generation prompt in the "' + style + '" aesthetic: "' + rawPrompt + '". Keep it vivid, photographic, and grounded (no buzzwords like 8k octane render).',
      system_instruction:
        'You are a cinematography and photography director. Return valid JSON matching the schema with an enhanced prompt (under 55 words) and 3 concise scene/lighting notes.',
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            enhancedPrompt: { type: 'string' },
            lightingNote: { type: 'string' },
            cameraSuggestion: { type: 'string' },
            mood: { type: 'string' },
          },
          required: ['enhancedPrompt', 'lightingNote', 'cameraSuggestion', 'mood'],
        },
      },
      store: false,
    });

    const text = interaction.output_text?.trim();
    if (!text) {
      res.status(502).json({ error: 'No enhancement returned from prompt assistant.' });
      return;
    }

    const parsed = JSON.parse(text);
    res.json(parsed);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Prompt enhancement failed.';
    res.status(502).json({ error: message });
  }
});

async function startServer() {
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
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log('KalaNode studio server running on http://localhost:' + PORT);
  });
}

startServer().catch((err) => {
  console.error('Failed to start KalaNode server:', err);
  process.exit(1);
});
