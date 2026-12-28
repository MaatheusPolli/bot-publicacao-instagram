import test from 'node:test';
import assert from 'node:assert/strict';
import { appendMedia, updateSettings } from '../src/state.mjs';

test('explicit invalid times are rejected before changing state', async () => {
  for (const times of [null, false, 0, '', [['09:00']]]) {
    const state = { paused: false, times: ['08:00'] };
    let saved = false;
    await assert.rejects(updateSettings(state, { paused: true, times }, async () => { saved = true; }));
    assert.deepEqual(state, { paused: false, times: ['08:00'] });
    assert.equal(saved, false);
  }
});

test('falha ao salvar cadastro de mídia não deixa referência em memória', async () => {
  const state = { media: [{ id: 'antiga' }] };
  const media = { id: 'nova' };
  await assert.rejects(appendMedia(state, media, async () => { throw new Error('disco indisponível'); }), /disco indisponível/);
  assert.deepEqual(state.media, [{ id: 'antiga' }]);
});

test('cadastro salvo permanece no estado', async () => {
  const state = { media: [] };
  const media = { id: 'nova' };
  await appendMedia(state, media, async () => {});
  assert.deepEqual(state.media, [media]);
});

test('horários inválidos não alteram pausa nem horários', async () => {
  const state = { paused: false, times: ['08:00'] };
  let saved = false;
  await assert.rejects(updateSettings(state, { paused: true, times: ['25:00'] }, async () => { saved = true; }), /Horários inválidos/);
  assert.deepEqual(state, { paused: false, times: ['08:00'] });
  assert.equal(saved, false);
});

test('falha ao salvar configurações restaura estado anterior', async () => {
  const state = { paused: false, times: ['08:00'] };
  await assert.rejects(updateSettings(state, { paused: true, times: ['09:00'] }, async () => { throw new Error('disco indisponível'); }), /disco indisponível/);
  assert.deepEqual(state, { paused: false, times: ['08:00'] });
});

test('configurações válidas são ordenadas e persistidas', async () => {
  const state = { paused: false, times: ['08:00'] };
  let saved = false;
  const result = await updateSettings(state, { paused: true, times: ['10:00', '09:00', '10:00'] }, async () => { saved = true; });
  assert.deepEqual(result, { paused: true, times: ['09:00', '10:00'] });
  assert.equal(saved, true);
});
