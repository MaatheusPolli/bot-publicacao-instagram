import test from 'node:test';
import assert from 'node:assert/strict';
import { importMedia } from '../src/import.mjs';

const state = () => ({ cars: [{ id: 'a', status: 'available' }], media: [] });
const row = { carId: 'a', url: 'https://example.com/car.jpg', type: 'story-image' };
test('batch import deduplicates and saves once', async () => {
  const s = state(); let saves = 0;
  assert.equal((await importMedia(s, [row, row], async () => {}, async () => { saves++; })).imported, 1);
  assert.equal(saves, 1);
  assert.equal((await importMedia(s, [row], async () => {}, async () => { saves++; })).imported, 0);
  assert.equal(saves, 1);
});
test('invalid row or remote validation failure leaves batch unchanged', async () => {
  const s = state();
  await assert.rejects(importMedia(s, [row, { ...row, carId: 'unknown' }], async () => {}, async () => {}));
  assert.equal(s.media.length, 0);
  await assert.rejects(importMedia(s, [row], async () => { throw Error('invalid image'); }, async () => {}));
  assert.equal(s.media.length, 0);
});
test('save failure restores media and limits are enforced', async () => {
  const s = state();
  await assert.rejects(importMedia(s, [row], async () => {}, async () => { throw Error('disk'); }));
  assert.deepEqual(s.media, []);
  for (const rows of [null, [], Array(101).fill(row)]) await assert.rejects(importMedia(s, rows, async () => {}, async () => {}));
});
