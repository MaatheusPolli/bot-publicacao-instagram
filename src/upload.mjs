import { mkdir, writeFile, rename, unlink } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createMedia } from './domain.mjs';
import { probeMedia } from './media.mjs';

export async function uploadMedia(req, { carId, type, filename, directory, publicBaseUrl, demo = false, commit }) {
  const extension = extname(filename || '').toLowerCase();
  if (!['.jpg', '.jpeg', '.mp4', '.mov'].includes(extension)) throw new Error('Extensão inválida');
  if (!['story-image', 'story-video'].includes(type)) throw new Error('Tipo de mídia inválido');
  if (!demo && (!publicBaseUrl || new URL(publicBaseUrl).protocol !== 'https:')) throw new Error('PUBLIC_BASE_URL HTTPS obrigatória para mídia real');
  const limit = type === 'story-image' ? 8_000_000 : 100_000_000;
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw new Error('Arquivo acima do limite'); chunks.push(chunk); }
  if (!size) throw new Error('Arquivo vazio');
  await mkdir(directory, { recursive: true });
  const name = `${randomUUID()}${extension}`;
  const temp = join(directory, `${name}.tmp`);
  const destination = join(directory, name);
  try {
    await writeFile(temp, Buffer.concat(chunks));
    await rename(temp, destination);
    const details = await probeMedia(destination, type);
    if (details.issues.length) throw new Error(details.issues.join('; '));
    const base = publicBaseUrl || 'https://demo.invalid/';
    const media = createMedia({ carId, type, url: new URL(`media/${name}`, base.endsWith('/') ? base : `${base}/`).href });
    if (commit) await commit(media);
    return { media, details };
  } catch (error) { await unlink(temp).catch(() => {}); await unlink(destination).catch(() => {}); throw error; }
}
