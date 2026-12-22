import test from 'node:test';
import assert from 'node:assert/strict';
import { sendTelegramAlert } from '../src/alerts.mjs';

test('alerta Telegram usa chat configurado e texto da falha', async () => {
  let call;
  const fetcher = async (url, options) => { call = { url, options }; return { ok: true, json: async () => ({ ok: true }) }; };
  await sendTelegramAlert({ token: 'bot-token', chatId: '42', message: 'Falha no Story 123', fetcher });
  assert.equal(call.url, 'https://api.telegram.org/botbot-token/sendMessage');
  assert.deepEqual(JSON.parse(call.options.body), { chat_id: '42', text: 'Falha no Story 123' });
});

test('erro no Telegram é detectado sem expor token', async () => {
  await assert.rejects(sendTelegramAlert({ token: 'secret', chatId: '42', message: 'x', fetcher: async () => ({ ok: false, json: async () => ({ description: 'secret failed' }) }) }), error => !error.message.includes('secret'));
});
