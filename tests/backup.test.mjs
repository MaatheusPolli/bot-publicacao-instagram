import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBackup, verifyBackup, restoreBackup } from '../src/backup.mjs';

test('backup copia estado, mídia e token com hashes verificáveis', async () => {
  const root = await mkdtemp(join(tmpdir(),'ig-backup-test-'));
  try {
    const source = join(root,'data'); const backups = join(root,'backups');
    await mkdir(join(source,'media'),{recursive:true});
    await writeFile(join(source,'state.json'),'state');
    await writeFile(join(source,'token.json'),'encrypted-token');
    await writeFile(join(source,'media','a.jpg'),'image');
    await writeFile(join(source,'media','unfinished.jpg.tmp'),'partial');
    const backup = await createBackup(source,backups);
    assert.equal((await verifyBackup(backup)).files,3);
    const restored = join(root,'restored');
    await restoreBackup(backup,restored);
    assert.equal(await readFile(join(restored,'media','a.jpg'),'utf8'),'image');
    await writeFile(join(backup,'data','state.json'),'tampered');
    await assert.rejects(verifyBackup(backup),/Hash inválido/);
  } finally { await rm(root,{recursive:true,force:true}); }
});

test('restauração não sobrescreve destino existente', async () => {
  const root = await mkdtemp(join(tmpdir(),'ig-restore-test-'));
  try { await assert.rejects(restoreBackup(join(root,'missing'),root),/já existe/); }
  finally { await rm(root,{recursive:true,force:true}); }
});
