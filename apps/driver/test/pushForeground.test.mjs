import assert from 'node:assert/strict';
import test from 'node:test';
import { isRemotePushTrigger, shouldSuppressForegroundPush } from '../src/notifications/pushForeground.ts';

test('push remoto com app na frente: suprime (o local já mostrou)', () => {
  assert.equal(shouldSuppressForegroundPush({ isRemotePush: true, appIsActive: true }), true);
});

test('push remoto com app em segundo plano: aparece (é o único aviso)', () => {
  assert.equal(shouldSuppressForegroundPush({ isRemotePush: false, appIsActive: true }), false);
});

test('aviso local com app na frente: sempre aparece', () => {
  assert.equal(shouldSuppressForegroundPush({ isRemotePush: false, appIsActive: true }), false);
});

test('push remoto com app em background: aparece', () => {
  assert.equal(shouldSuppressForegroundPush({ isRemotePush: true, appIsActive: false }), false);
});

test('isRemotePushTrigger: só o trigger { type: "push" } é remoto', () => {
  assert.equal(isRemotePushTrigger({ type: 'push' }), true);
  assert.equal(isRemotePushTrigger({ channelId: 'corrida-nova' }), false); // local agendado com canal
  assert.equal(isRemotePushTrigger(null), false); // local imediato (trigger: null)
  assert.equal(isRemotePushTrigger({ type: 'calendar' }), false);
});
