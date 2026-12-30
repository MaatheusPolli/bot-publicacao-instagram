import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createCar } from '../src/domain.mjs';
import { buildCaption } from '../src/captions.mjs';
import { dueReminder } from '../src/reminders.mjs';
import { metrics } from '../src/metrics.mjs';
import { storageUsage, archiveSold } from '../src/storage.mjs';
import { importFolder } from '../src/folder-import.mjs';
import { generateContent } from '../src/studio.mjs';
import { probeMedia } from '../src/media.mjs';

const run = promisify(execFile);
const jpeg = (path, color = 'blue') => run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=1080x1350`, '-frames:v', '1', '-y', path]);
const temp = () => mkdtemp(join(tmpdir(), 'ig-c15-'));

test('legenda usa modelo do carro, alterna variações e omite dados ausentes', () => {
  const car = createCar({ id: 'a', name: 'Gol 1.0', model: 'Gol', price: 45900, year: 2020 });
  const state = { jobs: [], captionTemplates: { default: ['x'], Gol: ['{nome} {ano}\nKM: {km}\n{preco}', 'Venha ver o {modelo}'] } };
  const first = buildCaption(state, car);
  assert.match(first, /Gol 1\.0 2020\nR\$\s45\.900,00/);
  assert.doesNotMatch(first, /KM/);
  state.jobs.push({ carId: 'a', format: 'feed', status: 'published' });
  assert.equal(buildCaption(state, car), 'Venha ver o Gol');
});

test('lembrete de Story manual é criado uma vez no dia e horário configurados', () => {
  const state = { cars: [createCar({ id: 'a', name: 'Gol' })], reminders: { enabled: true, weekdays: [1], time: '11:00' }, reminderLog: [] };
  assert.equal(dueReminder(state, new Date('2027-01-04T13:00:00Z')), null);
  const reminder = dueReminder(state, new Date('2027-01-04T14:30:00Z'));
  assert.match(reminder.message, /enquete.*Gol/);
  assert.equal(dueReminder(state, new Date('2027-01-04T15:00:00Z')), null);
  assert.equal(dueReminder(state, new Date('2027-01-05T15:00:00Z')), null);
});

test('métricas por carro, formato e hora de Brasília', () => {
  const report = metrics({ cars: [{ id: 'a', name: 'Gol' }], jobs: [
    { carId: 'a', status: 'published', publishedAt: '2027-01-01T12:00:00Z' },
    { carId: 'a', status: 'failed', format: 'feed' },
  ] });
  assert.deepEqual(report.cars[0], { id: 'a', name: 'Gol', published: 1, failed: 1 });
  assert.equal(report.formats.story.published, 1);
  assert.equal(report.hours['09'], 1);
});

test('uso de armazenamento e arquivamento de mídias de vendidos', async () => {
  const dir = await temp();
  try {
    const media = join(dir, 'media'); const archive = join(dir, 'archive');
    await mkdir(media);
    await writeFile(join(media, 'a.jpg'), 'abcd');
    const state = { cars: [{ id: 'a', status: 'sold' }], media: [{ id: 'm', carId: 'a', type: 'story-image', url: 'https://x.test/media/a.jpg' }], jobs: [] };
    const usage = await storageUsage({ media, archive, backups: join(dir, 'none'), limitBytes: 8 });
    assert.equal(usage.mediaBytes, 4);
    assert.equal(usage.percent, 50);
    assert.deepEqual(await archiveSold(state, { media, archive }, async () => {}), { archived: 1 });
    assert.deepEqual(await readdir(archive), ['a.jpg']);
    assert.deepEqual(await readdir(media), []);
    assert.equal(state.media[0].archived, true);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('importa pasta local por carro, sem duplicar e criando carrossel', async () => {
  const dir = await temp();
  try {
    const source = join(dir, 'source');
    await mkdir(join(source, 'Gol', 'feed', 'album'), { recursive: true });
    await mkdir(join(source, 'Desconhecido'), { recursive: true });
    await jpeg(join(source, 'Gol', 'story.jpg'));
    await jpeg(join(source, 'Gol', 'feed', 'album', '1.jpg'), 'red');
    await jpeg(join(source, 'Gol', 'feed', 'album', '2.jpg'), 'green');
    await jpeg(join(source, 'Desconhecido', 'x.jpg'));
    const state = { cars: [createCar({ id: 'a', name: 'Gol' })], media: [], jobs: [] };
    const options = { source, directory: join(dir, 'media'), demo: true, save: async () => {} };
    const preview = await importFolder(state, { ...options, dryRun: true });
    assert.equal(preview.imported, 3);
    assert.equal(state.media.length, 0);
    const result = await importFolder(state, options);
    assert.equal(result.imported, 3);
    assert.equal(result.errors.length, 1, JSON.stringify(result.errors));
    assert.deepEqual(state.media.map(item => item.type).sort(), ['carousel', 'feed-image', 'feed-image', 'story-image']);
    assert.equal((await importFolder(state, options)).imported, 0);
    assert.equal(state.media.length, 4);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('gera arte e vídeo com dados do carro dentro das especificações', async () => {
  const dir = await temp();
  try {
    const photo = join(dir, 'p.jpg'); await jpeg(photo);
    const car = createCar({ id: 'a', name: "Gol: 100% 'novo'", price: 45900, km: 1000 });
    for (const type of ['story-image', 'feed-image', 'story-video']) {
      const output = join(dir, `${type}.${type === 'story-video' ? 'mp4' : 'jpg'}`);
      await generateContent({ type, car, photos: [photo, photo], seconds: 4, output });
      assert.deepEqual((await probeMedia(output, type)).issues, [], type);
    }
    await assert.rejects(generateContent({ type: 'story-video', car, photos: [photo], seconds: 90, output: join(dir, 'x.mp4') }));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
