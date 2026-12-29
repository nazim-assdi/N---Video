'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { KaggleManager, isVersionAtLeast, sanitizeLoraName, validateWanLoraOptions } = require('./kaggle-manager.cjs');

function createManager() {
  return new KaggleManager('C:\\KalaNode-Test', () => null, () => undefined);
}

test('Kaggle credentials are normalized without exposing the secret', () => {
  const manager = createManager();
  assert.deepEqual(
    manager.validateCredentials({ username: ' my-user ', key: ' secret-key-123 ' }),
    { username: 'my-user', key: 'secret-key-123' }
  );
});

test('Kaggle credentials reject incomplete or malformed values', () => {
  const manager = createManager();
  assert.throws(() => manager.validateCredentials(null), /Import your Kaggle API credentials/);
  assert.throws(() => manager.validateCredentials({ username: 'bad user', key: 'secret-key-123' }), /credentials are invalid/);
  assert.throws(() => manager.validateCredentials({ username: 'my-user', key: 'short' }), /credentials are invalid/);
  assert.throws(() => manager.validateCredentials({ username: 'my-user', key: 'x'.repeat(513) }), /credentials are invalid/);
});

test('Kaggle connection refuses to start when the saved config is missing or invalid', async () => {
  const manager = createManager();
  await assert.rejects(manager.connect(null), /Import your Kaggle API credentials/);
  await assert.rejects(
    manager.connect({ username: 'my-user', key: 'short' }),
    /credentials are invalid/
  );
});

test('Kaggle runner result parser reads the structured final event', () => {
  const manager = createManager();
  const parsed = manager.parseResult('progress line\nKALANODE_RESULT:{"ok":true,"username":"my-user"}\n');
  assert.deepEqual(parsed, { ok: true, username: 'my-user' });
});

test('Kaggle runner result parser rejects missing result events', () => {
  const manager = createManager();
  assert.throws(() => manager.parseResult('only log output'), /without returning a result/);
});

test('Kaggle CLI version guard accepts the accelerator-capable minimum', () => {
  assert.equal(isVersionAtLeast('2.2.6', '2.2.6'), true);
  assert.equal(isVersionAtLeast('2.2.7', '2.2.6'), true);
  assert.equal(isVersionAtLeast('2.3.0', '2.2.6'), true);
});

test('Kaggle CLI version guard rejects stale cached releases', () => {
  assert.equal(isVersionAtLeast('1.7.4', '2.2.6'), false);
  assert.equal(isVersionAtLeast('2.2.5', '2.2.6'), false);
  assert.equal(isVersionAtLeast('', '2.2.6'), false);
});

test('Wan LoRA names are normalized into safe file and dataset slugs', () => {
  assert.equal(sanitizeLoraName(' My Character / Style! '), 'my-character-style');
  assert.throws(() => sanitizeLoraName('@@'), /at least 3/);
});

test('Wan LoRA options accept private MP4 and WebM captions', () => {
  const valid = validateWanLoraOptions({
    name: 'My Character',
    triggerToken: 'mychar_01',
    epochs: 4,
    rank: 16,
    previewPrompt: 'mychar_01, walking through a quiet city at dusk',
    clips: [
      { dataUrl: 'data:video/mp4;base64,YWJjZGVm', caption: 'mychar walking slowly' },
      { dataUrl: 'data:video/webm;base64,Z2hpamts', caption: 'mychar turning to camera' },
      { dataUrl: 'data:video/mp4;base64,bW5vcHFy', caption: 'mychar smiling in sunlight' },
    ],
  });
  assert.equal(valid.name, 'my-character');
  assert.equal(valid.clips.length, 3);
  assert.equal(valid.totalBytes, 18);
});

test('Wan LoRA options reject fewer than three clips and unsupported formats', () => {
  const base = {
    name: 'my-character',
    triggerToken: 'mychar',
    epochs: 4,
    rank: 16,
    previewPrompt: 'mychar walking through a park',
  };
  assert.throws(() => validateWanLoraOptions({ ...base, clips: [] }), /3–12 video clips/);
  assert.throws(() => validateWanLoraOptions({
    ...base,
    clips: [
      { dataUrl: 'data:video/avi;base64,YWJjZGVm', caption: 'first clip' },
      { dataUrl: 'data:video/mp4;base64,YWJjZGVm', caption: 'second clip' },
      { dataUrl: 'data:video/mp4;base64,YWJjZGVm', caption: 'third clip' },
    ],
  }), /MP4 or WebM/);
});

test('Wan LoRA options reject incomplete training captions and invalid ranks', () => {
  const base = {
    name: 'my-character',
    triggerToken: 'mychar',
    epochs: 4,
    rank: 64,
    previewPrompt: 'mychar walking through a park',
    clips: [
      { dataUrl: 'data:video/mp4;base64,YWJjZGVm', caption: 'first clip' },
      { dataUrl: 'data:video/mp4;base64,YWJjZGVm', caption: 'second clip' },
      { dataUrl: 'data:video/mp4;base64,YWJjZGVm', caption: 'third clip' },
    ],
  };
  assert.throws(() => validateWanLoraOptions(base), /rank of 8, 16 or 32/);
  assert.throws(() => validateWanLoraOptions({
    ...base,
    rank: 16,
    clips: [
      { dataUrl: 'data:video/mp4;base64,YWJjZGVm', caption: '' },
      ...base.clips.slice(1),
    ],
  }), /caption/);
});
