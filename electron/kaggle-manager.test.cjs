'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { KaggleManager, isVersionAtLeast } = require('./kaggle-manager.cjs');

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
