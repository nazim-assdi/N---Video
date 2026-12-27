import test from 'node:test';
import assert from 'node:assert/strict';
import { buildComfyImageWorkflow } from './comfyWorkflow';

test('builds a valid API-format text-to-image graph', () => {
  const graph = buildComfyImageWorkflow({
    checkpoint: 'sd_xl_base_1.0.safetensors',
    prompt: 'A quiet mountain lake at blue hour',
    negativePrompt: 'watermark, text',
    width: 1024,
    height: 576,
    steps: 30,
    cfg: 6.5,
    seed: 123,
    sampler: 'dpmpp_2m',
    scheduler: 'karras',
  });

  assert.equal(graph['1'].class_type, 'CheckpointLoaderSimple');
  assert.equal(graph['2'].class_type, 'CLIPTextEncode');
  assert.equal(graph['3'].inputs.text, 'watermark, text');
  assert.equal(graph['4'].class_type, 'EmptyLatentImage');
  assert.deepEqual(graph['4'].inputs, { width: 1024, height: 576, batch_size: 1 });
  assert.equal(graph['5'].class_type, 'KSampler');
  assert.deepEqual(graph['5'].inputs.latent_image, ['4', 0]);
  assert.equal(graph['5'].inputs.denoise, 1);
  assert.deepEqual(graph['7'].inputs.images, ['6', 0]);
});

test('builds a VAE-encoded image-to-image graph with the requested denoise strength', () => {
  const graph = buildComfyImageWorkflow({
    checkpoint: 'sdxl.safetensors',
    prompt: 'A cinematic reinterpretation',
    negativePrompt: '',
    width: 1024,
    height: 1024,
    steps: 24,
    cfg: 7,
    seed: 987,
    sampler: 'euler',
    scheduler: 'normal',
    uploadedImageName: 'kalanode-reference.png',
    denoise: 0.42,
  });

  assert.equal(graph['4'].class_type, 'LoadImage');
  assert.equal(graph['5'].class_type, 'ImageScale');
  assert.equal(graph['5'].inputs.upscale_method, 'lanczos');
  assert.equal(graph['5'].inputs.width, 1024);
  assert.equal(graph['5'].inputs.height, 1024);
  assert.deepEqual(graph['5'].inputs.image, ['4', 0]);
  assert.equal(graph['6'].class_type, 'VAEEncode');
  assert.deepEqual(graph['6'].inputs.pixels, ['5', 0]);
  assert.equal(graph['7'].class_type, 'KSampler');
  assert.equal(graph['7'].inputs.denoise, 0.42);
  assert.deepEqual(graph['7'].inputs.latent_image, ['6', 0]);
  assert.equal(graph['9'].class_type, 'SaveImage');
});

test('rejects missing checkpoint or prompt', () => {
  const base = {
    checkpoint: '',
    prompt: 'A test',
    negativePrompt: '',
    width: 512,
    height: 512,
    steps: 20,
    cfg: 7,
    seed: 1,
    sampler: 'euler',
    scheduler: 'normal',
  };
  assert.throws(() => buildComfyImageWorkflow(base), /checkpoint/i);
  assert.throws(() => buildComfyImageWorkflow({ ...base, checkpoint: 'sd15.safetensors', prompt: '  ' }), /prompt/i);
});
