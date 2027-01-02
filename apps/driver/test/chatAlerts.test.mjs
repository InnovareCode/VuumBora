import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatNotificationId, claimChatAlert, isChatIdentifier } from '../src/notifications/chatAlerts.ts';

test('cada mensagem avisa uma vez, seja pelo app ou pelo servidor', () => {
  assert.equal(claimChatAlert('m1'), true);
  assert.equal(claimChatAlert('m1'), false);
  assert.equal(claimChatAlert('m2'), true, 'a mensagem seguinte avisa de novo');
  assert.notEqual(chatNotificationId('m1'), chatNotificationId('m2'), 'um aviso não substitui o outro');
});

test('o aviso posto pelo Firebase é reconhecido pela etiqueta', () => {
  assert.ok(isChatIdentifier('expo-notifications://foreign_notifications?tag=conversa-m1&id=0'));
  assert.ok(!isChatIdentifier('corrida-atual'));
});
