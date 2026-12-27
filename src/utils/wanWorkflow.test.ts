import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWanVideoWorkflow, normalizeWanFrameCount, WAN21_MODELS } from './wanWorkflow';

test('Wan frame counts use the temporal 4n+1 pattern', () => {
  assert.equal(normalizeWanFrameCount(48), 49);
  assert.equal(normalizeWanFrameCount(65), 65);
  assert.equal(normalizeWanFrameCount(100), 97);
});

test('Wan text-to-video workflow uses the 1.3B checkpoint and a latent video source', () => {
  const graph = buildWanVideoWorkflow({
    mode: 'text-to-video',
    prompt: 'A cyclist rides through a rainy neon city',
    negativePrompt: 'blurry',
    width: 832,
    height: 480,
    frames: 49,
    seed: 42,
  });
  assert.equal((graph['1'] as any).inputs.unet_name, WAN21_MODELS.t2v);
  assert.equal((graph['8'] as any).class_type, 'EmptyHunyuanLatentVideo');
  assert.equal((graph['11'] as any).class_type, 'SaveVideo');
  assert.equal((graph['7'] as any).inputs.latent_image[0], '8');
});

test('Wan image-to-video workflow uses the 14B checkpoint and uploaded source image', () => {
  const graph = buildWanVideoWorkflow({
    mode: 'image-to-video',
    prompt: 'The subject turns and walks forward',
    negativePrompt: 'flicker',
    width: 832,
    height: 480,
    frames: 49,
    seed: 99,
    imageName: 'kalanode-start.png',
  });
  assert.equal((graph['1'] as any).inputs.unet_name, WAN21_MODELS.i2v);
  assert.equal((graph['15'] as any).class_type, 'LoadImage');
  assert.equal((graph['14'] as any).class_type, 'WanImageToVideo');
  assert.equal((graph['7'] as any).inputs.latent_image[0], '14');
  assert.throws(() => buildWanVideoWorkflow({
    mode: 'image-to-video',
    prompt: 'test',
    negativePrompt: '',
    width: 832,
    height: 480,
    frames: 49,
    seed: 1,
  }), /uploaded reference image/);
});
