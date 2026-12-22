import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { uploadMedia } from '../src/upload.mjs';

test('envio real de JPEG valida arquivo e gera URL pública', async () => {
  const dir = await mkdtemp(join(tmpdir(),'ig-upload-'));
  try {
    const image = join(dir,'sample.jpg');
    await promisify(execFile)('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=1080x1920','-frames:v','1','-y',image]);
    const bytes = await readFile(image);
    const result = await uploadMedia(Readable.from([bytes]), { carId: 'car-1', type: 'story-image', filename: 'sample.jpg', directory: join(dir,'media'), publicBaseUrl: 'https://example.test/' });
    assert.match(result.media.url,/^https:\/\/example\.test\/media\/[a-f0-9-]+\.jpg$/);
    assert.equal(result.details.issues.length,0);
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test('envio rejeita formato inválido antes de persistir', async () => {
  await assert.rejects(uploadMedia(Readable.from([Buffer.from('x')]), { carId: 'car-1', type: 'story-image', filename: 'x.png', directory: 'unused', demo: true }),/Extensão inválida/);
});

test('envio limpa arquivo quando o cadastro final é recusado', async () => {
  const dir = await mkdtemp(join(tmpdir(),'ig-upload-'));
  try {
    const image = join(dir,'sample.jpg');
    await promisify(execFile)('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=1080x1920','-frames:v','1','-y',image]);
    const bytes = await readFile(image);
    const mediaDir = join(dir,'media');
    await assert.rejects(uploadMedia(Readable.from([bytes]), {
      carId: 'car-1', type: 'story-image', filename: 'sample.jpg', directory: mediaDir, demo: true,
      commit: () => { throw new Error('Carro indisponível'); },
    }), /Carro indisponível/);
    assert.deepEqual(await readdir(mediaDir), []);
  } finally { await rm(dir,{recursive:true,force:true}); }
});
