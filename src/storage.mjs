import { readdir, stat, mkdir, copyFile, unlink, statfs } from 'node:fs/promises';
import { join, dirname } from 'node:path';

async function size(directory) {
  let bytes = 0;
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return 0; throw error; }
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) bytes += await size(path);
    else if (entry.isFile()) bytes += (await stat(path).catch(() => ({ size: 0 }))).size;
  }
  return bytes;
}

export async function storageUsage({ media, archive, backups, limitBytes }) {
  const mediaBytes = await size(media);
  const archiveBytes = await size(archive);
  const backupBytes = backups ? await size(backups) : 0;
  const disk = await statfs(dirname(media)).catch(() => null);
  const totalBytes = mediaBytes + archiveBytes + backupBytes;
  return { mediaBytes, archiveBytes, backupBytes, totalBytes, limitBytes, percent: Math.round(totalBytes / limitBytes * 100), freeBytes: disk ? disk.bavail * disk.bsize : null };
}

/** Move (sem apagar) os arquivos locais de carros vendidos para a pasta de arquivo. */
export async function archiveSold(state, { media, archive }, save) {
  const sold = new Set(state.cars.filter(car => car.status === 'sold').map(car => car.id));
  const busy = new Set(state.jobs.filter(job => ['processing', 'needs_review'].includes(job.status)).map(job => job.mediaId));
  let archived = 0;
  for (const item of state.media) {
    if (!sold.has(item.carId) || item.archived || busy.has(item.id) || item.type === 'carousel') continue;
    const name = /\/media\/([a-f0-9-]+\.(?:jpg|jpeg|mp4|mov))$/i.exec(new URL(item.url).pathname)?.[1];
    if (!name) continue;
    const source = join(media, name);
    if (!await stat(source).catch(() => null)) continue;
    await mkdir(archive, { recursive: true });
    await copyFile(source, join(archive, name));
    item.archived = true;
    try { await save(); } catch (error) { delete item.archived; throw error; }
    await unlink(source);
    archived++;
  }
  return { archived };
}
