import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile, lstat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';

async function filesUnder(directory, root = directory) {
  const files = [];
  for (const entry of await readdir(directory,{withFileTypes:true})) {
    const path = join(directory,entry.name);
    if (entry.isSymbolicLink()) throw new Error('Backup não aceita links simbólicos');
    if (entry.isDirectory()) files.push(...await filesUnder(path,root));
    else if (entry.isFile()) files.push({ path, relative: relative(root,path).split(sep).join('/') });
  }
  return files;
}
async function hashFile(path) { return createHash('sha256').update(await readFile(path)).digest('hex'); }

export async function createBackup(sourceDirectory, backupDirectory) {
  const source = resolve(sourceDirectory); const root = resolve(backupDirectory);
  if (root === source || root.startsWith(source + sep)) throw new Error('Backup deve ficar fora dos dados');
  await stat(source); await mkdir(root,{recursive:true});
  const name = `backup-${new Date().toISOString().replace(/[:.]/g,'-')}-${randomUUID()}`;
  const temporary = join(root,`${name}.tmp`); const destination = join(root,name);
  try {
    await cp(source,join(temporary,'data'),{recursive:true,errorOnExist:true,force:false,filter:path => !path.endsWith('.tmp')});
    const files = await filesUnder(join(temporary,'data'));
    const manifest = { createdAt: new Date().toISOString(), files: {} };
    for (const file of files) manifest.files[file.relative] = await hashFile(file.path);
    await writeFile(join(temporary,'manifest.json'),JSON.stringify(manifest,null,2));
    await rename(temporary,destination);
    return destination;
  } catch (error) { await rm(temporary,{recursive:true,force:true}); throw error; }
}

export async function verifyBackup(backupDirectory) {
  const root = resolve(backupDirectory);
  const manifest = JSON.parse(await readFile(join(root,'manifest.json'),'utf8'));
  const files = await filesUnder(join(root,'data'));
  if (files.length !== Object.keys(manifest.files || {}).length) throw new Error('Quantidade de arquivos inválida');
  for (const file of files) if (manifest.files[file.relative] !== await hashFile(file.path)) throw new Error(`Hash inválido: ${file.relative}`);
  return { files: files.length, createdAt: manifest.createdAt };
}

export async function restoreBackup(backupDirectory, targetDirectory) {
  const target = resolve(targetDirectory);
  try { await lstat(target); throw new Error('Destino já existe; restaure em diretório vazio'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  await verifyBackup(backupDirectory);
  await cp(join(resolve(backupDirectory),'data'),target,{recursive:true,errorOnExist:true,force:false});
  return target;
}
