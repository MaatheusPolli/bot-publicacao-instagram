import http from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { readFile, writeFile, rename, mkdir, stat } from 'node:fs/promises';
import { resolve, dirname, join, basename, extname } from 'node:path';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { createCar, createMedia, createCarousel, updateCar, isStale, planSlots, markSold, removalList, claimDue, completeJob, failJob, deferJob, holdJob, recoverInterrupted, resolveReview } from './domain.mjs';
import { planAll, planFormat, DEFAULT_FORMATS } from './planner.mjs';
import { buildCaption, DEFAULT_TEMPLATES } from './captions.mjs';
import { dueReminder, DEFAULT_REMINDERS } from './reminders.mjs';
import { metrics } from './metrics.mjs';
import { storageUsage, archiveSold } from './storage.mjs';
import { importFolder } from './folder-import.mjs';
import { generateContent, LAYOUTS } from './studio.mjs';
import { MEDIA_TYPES, jobFormat } from './formats.mjs';
import { uploadMedia } from './upload.mjs';
import { sendTelegramAlert } from './alerts.mjs';
import { InstagramClient, UncertainPublicationError, PublishingQuotaError } from './instagram.mjs';
import { TokenStore } from './token.mjs';
import { validateRemoteMedia } from './remote-media.mjs';
import { createBackup } from './backup.mjs';
import { appendMedia, updateSettings, transaction } from './state.mjs';
import { evaluateHealth } from './health.mjs';
import { importMedia } from './import.mjs';

const dataFile = resolve(process.env.DATA_FILE || 'data/state.json');
const mediaDirectory = resolve(process.env.MEDIA_DIRECTORY || 'data/media');
const port = Number(process.env.PORT || 3000);
const archiveDirectory = resolve(process.env.ARCHIVE_DIRECTORY || join(dirname(dataFile), 'archive'));
const importDirectory = process.env.IMPORT_DIRECTORY ? resolve(process.env.IMPORT_DIRECTORY) : null;
const audioDirectory = process.env.AUDIO_DIRECTORY ? resolve(process.env.AUDIO_DIRECTORY) : null;
const storageLimit = Number(process.env.STORAGE_LIMIT_GB || 10) * 1e9;
const demoMode = process.env.DEMO_MODE === 'true';
const password = process.env.APP_PASSWORD;
const startedAt = Date.now();
let lastTickAt = startedAt;
let lastBackupAt = null;
if (!password) throw new Error('Defina APP_PASSWORD para iniciar o painel');
const tokenStore = process.env.DEMO_MODE === 'true' ? null : new TokenStore({ path: resolve(process.env.TOKEN_FILE || 'data/token.json'), key: process.env.TOKEN_ENCRYPTION_KEY, initialToken: process.env.IG_ACCESS_TOKEN, initialExpiresAt: process.env.IG_TOKEN_EXPIRES_AT, initialIssuedAt: process.env.IG_TOKEN_ISSUED_AT });

const defaultState = () => ({ cars: [], media: [], jobs: [], alerts: [], paused: false, times: Array.from({ length: 10 }, (_, i) => `${String(i + 8).padStart(2, '0')}:00`) });
let state;
try { state = JSON.parse(await readFile(dataFile, 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; state = defaultState(); }
state.alerts ??= [];
state.reminderLog ??= [];
state.formats ??= structuredClone(DEFAULT_FORMATS);
state.reminders ??= structuredClone(DEFAULT_REMINDERS);
state.captionTemplates ??= structuredClone(DEFAULT_TEMPLATES);
state.boostStaleAfterDays ??= 0;

async function save() {
  await mkdir(dirname(dataFile), { recursive: true });
  const temporary = `${dataFile}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(state, null, 2));
  await rename(temporary, dataFile);
}
recoverInterrupted(state);
await save();
let queue = Promise.resolve();
function locked(fn) { const next = queue.then(fn); queue = next.catch(() => {}); return next; }
function authorized(req) {
  const header = req.headers.authorization || '';
  const provided = header.startsWith('Bearer ') ? header.slice(7) : '';
  const a = Buffer.from(provided); const b = Buffer.from(password);
  return a.length === b.length && timingSafeEqual(a, b);
}
function respond(res, status, value) { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(value)); }
async function body(req) {
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 100_000) throw new Error('Corpo grande demais'); }
  return JSON.parse(raw || '{}');
}

function assertPublishable(job) {
  const car = state.cars.find(item => item.id === job.carId && item.status === 'available');
  const media = state.media.find(item => item.id === job.mediaId);
  if (state.paused || !car || !media || media.archived || isStale(media, car)) throw new Error('Publicação suspensa antes do envio');
  return { car, media };
}

async function publish(job) {
  const { car, media } = assertPublishable(job);
  if (demoMode) return `demo-${job.id}`;
  const client = new InstagramClient({ userId: process.env.IG_USER_ID, token: await tokenStore.get(), version: process.env.IG_API_VERSION || 'v27.0' });
  await client.ensurePublishingCapacity();
  // A legenda é montada no momento do envio para usar os dados atuais do carro.
  const caption = jobFormat(job) === 'story' ? undefined : buildCaption(state, car);
  const result = await client.publish(media, { caption, shareToFeed: state.formats.reel.shareToFeed, beforePublish: () => assertPublishable(job) });
  return result.id;
}

async function alert(message) {
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) return;
  await sendTelegramAlert({ token: process.env.TELEGRAM_BOT_TOKEN, chatId: process.env.TELEGRAM_CHAT_ID, message }).catch(console.error);
}

async function tick() {
  lastTickAt = Date.now();
  const { due, reminder } = await locked(async () => {
    planAll(state);
    const jobs = claimDue(state);
    const reminder = dueReminder(state);
    await save();
    return { due: jobs, reminder };
  });
  if (reminder) await alert(reminder.message);
  for (const job of due) {
    try {
      const id = await publish(job);
      await locked(async () => { completeJob(state, job.id, id); await save(); });
    } catch (error) {
      await locked(async () => {
        if (job.status === 'processing') {
          if (error instanceof UncertainPublicationError) holdJob(state, job.id, error.message);
          else if (error instanceof PublishingQuotaError) deferJob(state, job.id, error.message);
          else failJob(state, job.id, error.message);
        }
        await save();
      });
      await alert(`Falha na publicação ${job.id}: ${error.message}`);
    }
  }
}

function requirePrice(carId) {
  const price = state.cars.find(car => car.id === carId)?.price;
  if (typeof price !== 'number') throw new Error('Cadastre o preço do carro antes de marcar arte com preço');
  return price;
}

async function validateUrl(media) {
  if (demoMode) return;
  const hosts = (process.env.ALLOWED_MEDIA_HOSTS || '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean);
  if (process.env.PUBLIC_BASE_URL) hosts.push(new URL(process.env.PUBLIC_BASE_URL).hostname.toLowerCase());
  await validateRemoteMedia(media.url, media.type, { allowedHosts: hosts });
}

async function listAudios() {
  if (!audioDirectory) return [];
  const files = await readdir(audioDirectory).catch(() => []);
  return files.filter(name => /\.(mp3|m4a|aac|wav)$/i.test(name)).sort();
}

/** Gera arte ou vídeo a partir de fotos já enviadas e cadastra o resultado como mídia. */
async function studio({ carId, type, mediaIds, layout, seconds, audio }) {
  const car = state.cars.find(item => item.id === carId && item.status === 'available');
  if (!car) throw new Error('Carro indisponível');
  if (!Object.hasOwn(MEDIA_TYPES, type)) throw new Error('Tipo de mídia inválido');
  if (!Array.isArray(mediaIds)) throw new Error('Selecione as fotos');
  const photos = mediaIds.map(id => {
    const media = state.media.find(item => item.id === id && item.carId === carId && !item.archived && /image$/.test(item.type));
    const name = media && basename(new URL(media.url).pathname);
    if (!name || !/^[a-f0-9-]+\.(jpg|jpeg)$/i.test(name)) throw new Error('Use fotos enviadas como arquivo para este carro');
    return join(mediaDirectory, name);
  });
  if (audio && !(await listAudios()).includes(audio)) throw new Error('Áudio não encontrado em AUDIO_DIRECTORY');
  const snapshot = structuredClone(car);
  const directory = await mkdtemp(join(tmpdir(), 'ig-art-'));
  try {
    const output = join(directory, MEDIA_TYPES[type].kind === 'video' ? 'art.mp4' : 'art.jpg');
    const { price } = await generateContent({ type, car: snapshot, photos, output, layout, seconds: seconds === undefined ? undefined : Number(seconds), audio: audio ? join(audioDirectory, audio) : null });
    return await uploadMedia(createReadStream(output), {
      carId, type, filename: `art${extname(output)}`, directory: mediaDirectory, publicBaseUrl: process.env.PUBLIC_BASE_URL, demo: demoMode, embeddedPrice: price,
      commit: media => locked(async () => {
        const current = state.cars.find(item => item.id === carId && item.status === 'available');
        if (!current || isStale(media, current)) throw new Error('Carro mudou durante a geração; gere novamente');
        await appendMedia(state, media, save);
      }),
    });
  } finally { await rm(directory, { recursive: true, force: true }); }
}

async function handle(req, res) {
  try {
    if (req.method === 'GET' && req.url === '/health') {
      await stat(dataFile);
      const health = evaluateHealth({lastTickAt,backupConfigured:Boolean(process.env.BACKUP_DIRECTORY),startedAt,lastBackupAt});
      return respond(res,health.ok ? 200 : 503,health);
    }
    if (req.method === 'GET' && ['/', '/upload'].includes(req.url)) {
      const html = await readFile(new URL(req.url === '/' ? './ui.html' : './upload.html', import.meta.url));
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(html); return;
    }
    if (req.method === 'GET' && /^\/media\/[a-f0-9-]+\.(jpg|jpeg|mp4|mov)$/.test(req.url || '')) {
      const path = join(mediaDirectory, req.url.split('/').at(-1));
      const info = await stat(path);
      res.writeHead(200, { 'content-type': /\.(jpg|jpeg)$/.test(path) ? 'image/jpeg' : 'video/mp4', 'content-length': info.size });
      createReadStream(path).pipe(res); return;
    }
    if (!authorized(req)) return respond(res, 401, { error: 'Não autorizado' });
    if (req.url === '/api/state' && req.method === 'GET') return respond(res, 200, { ...state, demoMode, removals: removalList(state).map(job => job.id) });
    if (req.url === '/api/demo/publish' && req.method === 'POST' && process.env.DEMO_MODE === 'true') {
      const { format = 'story' } = await body(req);
      await locked(async () => {
        const count = state.jobs.length;
        const now = new Date().toISOString();
        if (format === 'story') planSlots(state, [now]);
        else if (['feed', 'reel'].includes(format)) planFormat({ ...state, formats: { [format]: { ...state.formats[format], enabled: true } } }, format, [now]);
        else throw new Error('Formato inválido');
        if (state.jobs.length === count) throw new Error('Cadastre um carro disponível e uma mídia primeiro');
        await save();
      });
      await tick();
      return respond(res, 200, state);
    }
    if (req.url?.startsWith('/api/upload?') && req.method === 'POST') {
      const params = new URL(req.url, 'http://local').searchParams;
      const carId = params.get('carId');
      if (!state.cars.some(car => car.id === carId && car.status === 'available')) throw new Error('Carro indisponível');
      const uploaded = await uploadMedia(req, {
        carId, type: params.get('type'), filename: params.get('filename'), directory: mediaDirectory,
        publicBaseUrl: process.env.PUBLIC_BASE_URL, demo: demoMode,
        embeddedPrice: params.get('priceInArt') === 'true' ? requirePrice(carId) : null,
        mentions: params.get('mentions')?.split(',').filter(value => value.trim()),
        commit: media => locked(async () => {
          if (!state.cars.some(car => car.id === carId && car.status === 'available')) throw new Error('Carro indisponível');
          await appendMedia(state, media, save);
        }),
      });
      return respond(res, 200, uploaded);
    }
    if (req.url === '/api/media' && req.method === 'POST') {
      const input = await body(req);
      const media = createMedia({ ...input, hash: undefined, embeddedPrice: input.priceInArt ? requirePrice(input.carId) : input.embeddedPrice ?? null });
      await validateUrl(media);
      await locked(async () => {
        if (!state.cars.some(car => car.id === media.carId && car.status === 'available')) throw new Error('Carro indisponível');
        await appendMedia(state, media, save);
      });
      return respond(res,200,media);
    }
    if (req.url === '/api/metrics' && req.method === 'GET') return respond(res, 200, metrics(state));
    if (req.url === '/api/storage' && req.method === 'GET') {
      const usage = await storageUsage({ media: mediaDirectory, archive: archiveDirectory, backups: process.env.BACKUP_DIRECTORY, limitBytes: storageLimit });
      return respond(res, 200, { ...usage, lastBackupAt });
    }
    if (req.url === '/api/studio/options' && req.method === 'GET') return respond(res, 200, { layouts: LAYOUTS, audios: await listAudios() });
    if (req.url === '/api/studio' && req.method === 'POST') return respond(res, 200, await studio(await body(req)));
    if (req.url === '/api/media/import-folder' && req.method === 'POST') {
      const { dryRun } = await body(req);
      return respond(res, 200, await importFolder(state, { source: importDirectory, directory: mediaDirectory, publicBaseUrl: process.env.PUBLIC_BASE_URL, demo: demoMode, save, locked, dryRun: dryRun === true }));
    }
    const result = await locked(async () => {
      const input = await body(req);
      if (req.url === '/api/media/import' && req.method === 'POST') {
        return importMedia(state, input.media, validateUrl, save);
      }
      if (req.url === '/api/media/carousel' && req.method === 'POST') return transaction(state, () => createCarousel(state, input.mediaIds), save);
      if (req.url === '/api/storage/archive' && req.method === 'POST') return archiveSold(state, { media: mediaDirectory, archive: archiveDirectory }, save);
      const reminder = /^\/api\/reminders\/([a-f0-9-]+)\/done$/.exec(req.url || '');
      if (reminder && req.method === 'POST') return transaction(state, () => {
        const item = state.reminderLog.find(entry => entry.id === reminder[1]);
        if (!item) throw new Error('Lembrete não encontrado');
        item.done = true; return item;
      }, save);
      const removed = /^\/api\/jobs\/([a-f0-9-]+)\/removed$/.exec(req.url || '');
      if (removed && req.method === 'POST') return transaction(state, () => {
        const job = removalList(state).find(entry => entry.id === removed[1]);
        if (!job) throw new Error('Publicação não está na lista de remoção');
        job.removedAt = new Date().toISOString(); return job;
      }, save);
      if (req.url === '/api/cars' && req.method === 'POST') {
        const car = createCar(input); state.cars.push(car); await save(); return car;
      }
      if (req.url?.startsWith('/api/cars/') && req.method === 'PATCH') {
        const id = req.url.split('/')[3];
        const { status, ...details } = input;
        return transaction(state, () => {
          const car = state.cars.find(item => item.id === id);
          if (!car) throw new Error('Carro não encontrado');
          if (car.status === 'sold' && status !== undefined && status !== 'sold') throw new Error('Carro vendido não pode voltar à fila');
          if (status !== undefined && !['available', 'paused', 'sold'].includes(status)) throw new Error('Status inválido');
          if (status === undefined && !Object.keys(details).length) throw new Error('Nada para alterar');
          updateCar(state, id, details);
          if (status === 'sold') markSold(state, id);
          else if (status) car.status = status;
          return car;
        }, save);
      }
      if (req.url === '/api/settings' && req.method === 'PATCH') {
        return updateSettings(state, input, save);
      }
      if (req.url === '/api/plan' && req.method === 'POST') { planAll(state); await save(); return state.jobs; }
      if (req.url === '/api/tick' && req.method === 'POST') { setImmediate(() => tick().catch(console.error)); return { started: true }; }
      const review = /^\/api\/jobs\/([a-f0-9-]+)\/review$/.exec(req.url || '');
      if (review && req.method === 'POST') { const job = resolveReview(state, review[1], input.action, input.publishedId); await save(); return job; }
      return null;
    });
    if (result === null) respond(res, 404, { error: 'Rota não encontrada' });
    else respond(res, 200, result);
  } catch (error) { respond(res, 400, { error: error.message }); }
}

const server = http.createServer(handle);
server.listen(port, process.env.HOST || '127.0.0.1', () => console.log(`Painel: http://localhost:${port}`));
setInterval(() => tick().catch(console.error), 60_000).unref();
if (process.env.BACKUP_DIRECTORY) {
  const backup = async () => { try { await createBackup(dirname(dataFile),process.env.BACKUP_DIRECTORY); lastBackupAt = Date.now(); } catch (error) { console.error(error); } };
  setImmediate(backup);
  setInterval(backup,24 * 60 * 60_000).unref();
}
