import test from 'node:test';
import assert from 'node:assert/strict';
import { getDimensionsForAspect, getVideoDimensions } from './synthRenderer';

test('video export dimensions retain native 16:9 720p and 1080p output', () => {
  assert.deepEqual(getVideoDimensions('16:9', '720p'), { width: 1280, height: 720 });
  assert.deepEqual(getVideoDimensions('16:9', '1080p'), { width: 1920, height: 1080 });
});

test('vertical and square video exports preserve the requested aspect ratio', () => {
  assert.deepEqual(getVideoDimensions('9:16', '1080p'), { width: 1080, height: 1920 });
  assert.deepEqual(getVideoDimensions('1:1', '1080p'), { width: 1080, height: 1080 });
  assert.deepEqual(getVideoDimensions('4:3', '1080p'), { width: 1440, height: 1080 });
});

test('high-resolution image dimensions preserve each selected aspect ratio', () => {
  assert.deepEqual(getDimensionsForAspect('16:9', 1536), { width: 1536, height: 864 });
  assert.deepEqual(getDimensionsForAspect('9:16', 1536), { width: 864, height: 1536 });
  assert.deepEqual(getDimensionsForAspect('1:1', 1536), { width: 1536, height: 1536 });
});
