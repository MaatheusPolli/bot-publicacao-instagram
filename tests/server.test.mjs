import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';

async function freePort() { const server = net.createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r)); const port = server.address().port; await new Promise(r => server.close(r)); return port; }

test('fluxo HTTP: preço, envio, arte, carrossel, feed, pasta, remoção e painéis', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'instagram-c15-'));
  const source = join(dir, 'import', 'Gol');
  await mkdir(source, { recursive: true });
  const photo = join(source, 'foto.jpg');
  await promisify(execFile)('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=1080x1350', '-frames:v', '1', photo]);
  const port = await freePort();
  const child = spawn(process.execPath, ['src/server.mjs'], { cwd: process.cwd(), env: { ...process.env, APP_PASSWORD: 'test-secret', DEMO_MODE: 'true', PORT: String(port), DATA_FILE: join(dir, 'data', 'state.json'), MEDIA_DIRECTORY: join(dir, 'data', 'media'), IMPORT_DIRECTORY: join(dir, 'import'), BACKUP_DIRECTORY: '' }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  async function call(path, method = 'GET', value) { const response = await fetch(base + path, { method, headers: { authorization: 'Bearer test-secret' }, body: value === undefined ? undefined : Buffer.isBuffer(value) ? value : JSON.stringify(value) }); return { status: response.status, value: await response.json() }; }
  const ok = async (...args) => { const result = await call(...args); assert.equal(result.status, 200, `${args[0]}: ${result.value.error}`); return result.value; };
  try {
    for (let i = 0; i < 100; i++) { try { await fetch(base); break; } catch { await new Promise(r => setTimeout(r, 50)); } }
    const car = await ok('/api/cars', 'POST', { name: 'Gol', price: '45900' });
    assert.equal((await ok('/api/media/import-folder', 'POST', {})).imported, 1);
    const upload = await ok(`/api/upload?carId=${car.id}&type=feed-image&filename=b.jpg&priceInArt=true`, 'POST', await readFile(photo));
    assert.equal(upload.media.embeddedPrice, 45900);
    const story = (await ok('/api/state')).media.find(item => item.type === 'story-image');
    const art = await ok('/api/studio', 'POST', { carId: car.id, type: 'feed-image', mediaIds: [story.id] });
    await ok('/api/media/carousel', 'POST', { mediaIds: [upload.media.id, art.media.id] });
    await ok('/api/settings', 'PATCH', { formats: { feed: { enabled: true, everyDays: 5, time: '12:00' } } });
    const published = await ok('/api/demo/publish', 'POST', { format: 'feed' });
    assert.ok(published.jobs.some(job => job.format === 'feed' && job.status === 'published'));
    await ok(`/api/cars/${car.id}`, 'PATCH', { price: 44000 });
    assert.equal((await call(`/api/cars/${car.id}`, 'PATCH', { price: -1 })).status, 400);
    await ok(`/api/cars/${car.id}`, 'PATCH', { status: 'sold' });
    const [removal] = (await ok('/api/state')).removals;
    assert.ok(removal);
    await ok(`/api/jobs/${removal}/removed`, 'POST', {});
    assert.deepEqual((await ok('/api/state')).removals, []);
    assert.ok((await ok('/api/storage')).mediaBytes > 0);
    assert.equal((await ok('/api/metrics')).formats.feed.published, 1);
    assert.equal((await ok('/api/storage/archive', 'POST', {})).archived, 3);
    assert.deepEqual((await ok('/api/studio/options')).audios, []);
  } finally { child.kill(); await new Promise(r => child.once('exit', r)); await rm(dir, { recursive: true, force: true }); }
});
