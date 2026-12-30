import { mkdir, open, rename, unlink } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { createMedia } from './domain.mjs';
import { probeMedia } from './media.mjs';
import { MEDIA_TYPES } from './formats.mjs';

export async function uploadMedia(req, { carId, type, filename, directory, publicBaseUrl, demo = false, commit, embeddedPrice, mentions }) {
  const extension = extname(filename || '').toLowerCase();
  if (!['.jpg', '.jpeg', '.mp4', '.mov'].includes(extension)) throw new Error('Extensão inválida');
  if (!Object.hasOwn(MEDIA_TYPES, type)) throw new Error('Tipo de mídia inválido');
  if (!demo && (!publicBaseUrl || new URL(publicBaseUrl).protocol !== 'https:')) throw new Error('PUBLIC_BASE_URL HTTPS obrigatória para mídia real');
  await mkdir(directory, { recursive: true });
  const name = `${randomUUID()}${extension}`;
  const temp = join(directory, `${name}.tmp`);
  const destination = join(directory, name);
  const hash = createHash('sha256');
  try {
    const file = await open(temp, 'w');
    let size = 0;
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MEDIA_TYPES[type].maxBytes) throw new Error('Arquivo acima do limite');
        hash.update(chunk);
        await file.writeFile(chunk);
      }
    } finally { await file.close(); }
    if (!size) throw new Error('Arquivo vazio');
    await rename(temp, destination);
    const details = await probeMedia(destination, type);
    if (details.issues.length) throw new Error(details.issues.join('; '));
    const base = publicBaseUrl || 'https://demo.invalid/';
    const media = createMedia({ carId, type, url: new URL(`media/${name}`, base.endsWith('/') ? base : `${base}/`).href, embeddedPrice, mentions, hash: hash.digest('hex') });
    if (commit) await commit(media);
    return { media, details };
  } catch (error) { await unlink(temp).catch(() => {}); await unlink(destination).catch(() => {}); throw error; }
}
