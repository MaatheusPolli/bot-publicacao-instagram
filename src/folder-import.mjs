import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join, extname, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { createCarousel } from './domain.mjs';
import { probeMedia } from './media.mjs';
import { uploadMedia } from './upload.mjs';

const EXTENSIONS = ['.jpg', '.jpeg', '.mp4', '.mov'];

async function list(directory) {
  return (await readdir(directory, { withFileTypes: true })).filter(entry => !entry.isSymbolicLink()).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
}

function typeFor(folder, extension) {
  const image = ['.jpg', '.jpeg'].includes(extension);
  if (folder === 'story') return image ? 'story-image' : 'story-video';
  if (folder === 'feed') { if (!image) throw new Error('Vídeo em feed/ não é aceito; use reel/'); return 'feed-image'; }
  if (image) throw new Error('A pasta reel/ aceita apenas vídeo');
  return 'reel';
}

async function fileHash(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * Estrutura: <origem>/<nome ou id do carro>/[story|feed|reel]/arquivo.
 * Arquivos soltos na pasta do carro viram Story; subpastas de feed/ viram carrossel.
 * Os originais não são alterados.
 */
export async function importFolder(state, { source, directory, publicBaseUrl, demo = false, save, dryRun = false, locked = fn => fn() }) {
  const report = { imported: 0, skipped: 0, carousels: 0, errors: [] };
  const seen = new Set(state.media.map(media => media.hash && `${media.carId}:${media.type}:${media.hash}`));
  const fail = (path, message) => report.errors.push({ file: relative(source, path), error: message });

  async function addFile(car, path, type) {
    try {
      const hash = await fileHash(path);
      const key = `${car.id}:${type}:${hash}`;
      if (seen.has(key)) { report.skipped++; return state.media.find(media => media.carId === car.id && media.hash === hash && media.type === type)?.id; }
      let id;
      if (dryRun) {
        const details = await probeMedia(path, type);
        if (details.issues.length) throw new Error(details.issues.join('; '));
      } else {
        const result = await uploadMedia(createReadStream(path), {
          carId: car.id, type, filename: path, directory, publicBaseUrl, demo,
          commit: media => locked(async () => {
            // O estado pode ter mudado durante o envio: consulte o carro e as duplicatas atuais.
            if (!state.cars.some(item => item.id === car.id && item.status === 'available')) throw new Error('Carro indisponível');
            if (state.media.some(item => item.carId === car.id && item.type === type && item.hash === media.hash)) throw new Error('Arquivo já cadastrado por outra importação');
            state.media.push(media);
            try { await save(); } catch (error) { state.media.pop(); throw error; }
          }),
        });
        id = result.media.id;
      }
      seen.add(key); report.imported++;
      return id;
    } catch (error) { fail(path, error.message); }
  }

  async function addFiles(car, folder, type) {
    const ids = [];
    for (const entry of await list(folder)) {
      const path = join(folder, entry.name);
      if (entry.isFile() && EXTENSIONS.includes(extname(entry.name).toLowerCase())) {
        try { ids.push(await addFile(car, path, typeFor(type, extname(entry.name).toLowerCase()))); }
        catch (error) { fail(path, error.message); }
      }
    }
    return ids.filter(Boolean);
  }

  if (!source || !(await stat(source).catch(() => null))?.isDirectory()) throw new Error('Pasta de importação não encontrada (IMPORT_DIRECTORY)');
  for (const entry of await list(source)) {
    if (!entry.isDirectory()) continue;
    const carFolder = join(source, entry.name);
    const matches = state.cars.filter(car => car.status === 'available' && (car.id === entry.name || car.name.toLowerCase() === entry.name.toLowerCase()));
    if (matches.length !== 1) { fail(carFolder, matches.length ? 'Nome de carro ambíguo; use o id' : 'Carro disponível não encontrado'); continue; }
    const [car] = matches;
    await addFiles(car, carFolder, 'story');
    for (const sub of await list(carFolder)) {
      const format = sub.name.toLowerCase();
      if (!sub.isDirectory() || !['story', 'feed', 'reel'].includes(format)) continue;
      await addFiles(car, join(carFolder, sub.name), format);
      if (format !== 'feed') continue;
      for (const album of await list(join(carFolder, sub.name))) {
        if (!album.isDirectory()) continue;
        const albumPath = join(carFolder, sub.name, album.name);
        const ids = await addFiles(car, albumPath, 'feed');
        const free = ids.filter(id => state.media.some(media => media.id === id && !media.grouped));
        if (dryRun || free.length < 2) continue;
        try {
          await locked(async () => { createCarousel(state, free); await save(); });
          report.carousels++;
        } catch (error) { fail(albumPath, error.message); }
      }
    }
  }
  return report;
}
