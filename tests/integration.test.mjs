import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';

async function freePort() { const server = net.createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r)); const port = server.address().port; await new Promise(r => server.close(r)); return port; }

test('fluxo HTTP: login, carro, mídia, fila, execução e histórico', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'instagram-mvp-'));
  const port = await freePort();
  const child = spawn(process.execPath, ['src/server.mjs'], { cwd: process.cwd(), env: { ...process.env, APP_PASSWORD: 'test-secret', DEMO_MODE: 'true', PORT: String(port), DATA_FILE: join(dir,'state.json') }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  async function call(path, method = 'GET', value, auth = true) { const response = await fetch(base + path, { method, headers: { ...(auth ? { authorization: 'Bearer test-secret' } : {}), 'content-type': 'application/json' }, body: value ? JSON.stringify(value) : undefined }); return { status: response.status, value: await response.json() }; }
  try {
    let ready = false;
    for (let i=0; i<40; i++) { try { await fetch(base); ready=true; break; } catch { await new Promise(r=>setTimeout(r,50)); } }
    assert.equal(ready,true);
    assert.equal((await fetch(base+'/health')).status,200);
    assert.match(await (await fetch(base)).text(), /href="\/upload"/);
    assert.equal((await call('/api/state','GET',undefined,false)).status,401);
    const car = (await call('/api/cars','POST',{name:'Carro A'})).value;
    assert.ok(car.id);
    const media = (await call('/api/media','POST',{carId:car.id,url:'https://example.com/car.jpg'})).value;
    assert.ok(media.id);
    const imported = await call('/api/media/import', 'POST', { media: [{ carId: car.id, url: 'https://example.com/second.jpg' }] });
    assert.equal(imported.status, 200);
    assert.equal(imported.value.imported, 1);
    assert.equal((await call('/api/media/import', 'POST', { media: [] }, false)).status, 401);
    assert.equal((await call('/api/media/import', 'POST', { media: [{ carId: 'unknown', url: 'https://example.com/third.jpg' }] })).status, 400);
    assert.equal((await call('/api/state')).value.media.length, 2);
    const plan = (await call('/api/plan','POST',{})).value;
    assert.ok(plan.length);
    assert.equal(plan[0].carId,car.id);
    const demo = await call('/api/demo/publish','POST',{});
    assert.equal(demo.status,200);
    assert.ok(demo.value.jobs.some(job => job.status === 'published' && job.publishedId.startsWith('demo-')));
    assert.equal((await call('/api/settings','PATCH',{paused:true,times:['25:00']})).status,400);
    assert.equal((await call('/api/state')).value.paused,false);
    assert.equal((await call('/api/settings','PATCH',{paused:true})).value.paused,true);
    assert.equal((await call('/api/state')).value.paused,true);
    assert.equal((await call(`/api/cars/${car.id}`,'PATCH',{status:'sold'})).value.status,'sold');
    assert.equal((await call(`/api/cars/${car.id}`,'PATCH',{status:'available'})).status,400);
    const afterSale = (await call('/api/state')).value.jobs;
    assert.ok(afterSale.filter(job => job.status !== 'published').every(job => job.status === 'cancelled'));
  } finally { child.kill(); await new Promise(r=>child.once('exit',r)); await rm(dir,{recursive:true,force:true}); }
});
