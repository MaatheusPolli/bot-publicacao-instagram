import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createCar, createMedia, planSlots, claimDue } from '../src/domain.mjs';
import { updateSettings, transaction } from '../src/state.mjs';
import { importFolder } from '../src/folder-import.mjs';

const base = () => ({ cars: [createCar({ id: 'a', name: 'Gol' })], media: [createMedia({ id: 's', carId: 'a', url: 'https://m.test/s.jpg' })], jobs: [], alerts: [], paused: false, times: ['09:00', '10:00'] });

test('horários perdidos não são publicados em rajada ao retomar', () => {
  const state = base();
  planSlots(state, ['2027-01-01T12:00:00Z', '2027-01-02T12:00:00Z', '2027-01-03T12:00:00Z']);
  const due = claimDue(state, '2027-01-03T12:01:00.000Z');
  assert.deepEqual(due.map(job => job.scheduledAt), ['2027-01-03T12:00:00.000Z']);
  assert.deepEqual(state.jobs.map(job => job.status), ['cancelled', 'cancelled', 'processing']);
  assert.equal(state.alerts.length, 1);
});

test('remover um horário cancela os Stories pendentes daquele horário', async () => {
  const state = base();
  planSlots(state, ['2027-01-01T12:00:00Z', '2027-01-01T13:00:00Z']); // 09:00 e 10:00 em Brasília
  await updateSettings(state, { times: ['10:00'] }, async () => {});
  assert.deepEqual(state.jobs.map(job => job.status), ['cancelled', 'pending']);
});

test('falha ao salvar horários restaura os jobs', async () => {
  const state = base();
  planSlots(state, ['2027-01-01T12:00:00Z']);
  await assert.rejects(updateSettings(state, { times: ['10:00'] }, async () => { throw new Error('disco'); }));
  assert.equal(state.jobs[0].status, 'pending');
  assert.deepEqual(state.times, ['09:00', '10:00']);
});

async function folder(t) {
  const root = await mkdtemp(join(tmpdir(), 'ig-review-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'import');
  await mkdir(join(source, 'Gol'), { recursive: true });
  await promisify(execFile)('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=1080x1350', '-frames:v', '1', join(source, 'Gol', 'a.jpg')]);
  let queue = Promise.resolve();
  const locked = fn => { const next = queue.then(fn); queue = next.catch(() => {}); return next; };
  return { source, directory: join(root, 'media'), demo: true, save: async () => {}, locked };
}

test('duas importações simultâneas da pasta não duplicam a mídia', async t => {
  const options = await folder(t);
  const state = { ...base(), media: [] };
  await Promise.all([importFolder(state, options), importFolder(state, options)]);
  assert.equal(state.media.length, 1);
});

test('carro vendido durante a importação é respeitado mesmo após restauração do estado', async t => {
  const options = await folder(t);
  const state = { ...base(), media: [] };
  const locked = options.locked;
  options.locked = async fn => {
    // Uma alteração recusada recria os objetos; em seguida o carro é vendido.
    await transaction(state, () => { throw new Error('recusada'); }, async () => {}).catch(() => {});
    state.cars[0].status = 'sold';
    return locked(fn);
  };
  const report = await importFolder(state, options);
  assert.equal(state.media.length, 0);
  assert.equal(report.errors.length, 1);
});
