import express, { type Express, type Request, type Response } from 'express';
import { createComfyRouter } from './comfyBridge';
import { createWanRouter } from './wanBridge';

export function createApiApp(): Express {
  const app = express();
  app.use(express.json({ limit: '24mb' }));
  app.use('/api/comfy', createComfyRouter());
  app.use('/api/wan', createWanRouter());

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      aiPromptHelper: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
      comfyUiBridge: true,
      wanRemoteGpuBridge: true,
      desktop: process.env.KALANODE_DESKTOP_APP === '1',
    });
  });

  app.get('/api/runtime/config', (_req, res) => {
    res.json({
      desktop: process.env.KALANODE_DESKTOP_APP === '1',
      managedComfyUI: process.env.KALANODE_MANAGED_COMFYUI === '1',
      endpointUrl: process.env.KALANODE_COMFYUI_ENDPOINT || 'http://127.0.0.1:8188',
      deviceMode: process.env.KALANODE_DEVICE_MODE || 'auto',
    });
  });

  app.post('/api/prompt/enhance', async (req: Request, res: Response) => {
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

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({
        error: 'Online prompt enhancement is unavailable without an active server key. Offline expansion remains available.',
      });
      return;
    }

    try {
      const { GoogleGenAI } = await import('@google/genai');
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'kalanode-desktop' } },
      });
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

      const output = interaction.output_text?.trim();
      if (!output) {
        res.status(502).json({ error: 'No enhancement returned from prompt assistant.' });
        return;
      }
      res.json(JSON.parse(output));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Prompt enhancement failed.';
      res.status(502).json({ error: message });
    }
  });

  return app;
}
