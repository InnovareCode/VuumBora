import assert from 'node:assert/strict';
import test from 'node:test';
import { devicePushPlatformOf } from '../src/notifications/devicePushPlatform.ts';

test('android e ios têm token nativo de push', () => {
  assert.equal(devicePushPlatformOf('android'), 'android');
  assert.equal(devicePushPlatformOf('ios'), 'ios');
});

test('web, windows e macos não registram', () => {
  assert.equal(devicePushPlatformOf('web'), null);
  assert.equal(devicePushPlatformOf('windows'), null);
  assert.equal(devicePushPlatformOf('macos'), null);
});
