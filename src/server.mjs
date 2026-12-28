import http from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, writeFile, rename, mkdir, stat } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { createCar, createMedia, planSlots, markSold, claimDue, completeJob, failJob, deferJob, holdJob, recoverInterrupted, resolveReview } from './domain.mjs';
import { uploadMedia } from './upload.mjs';
import { sendTelegramAlert } from './alerts.mjs';
import { InstagramClient, UncertainPublicationError, PublishingQuotaError } from './instagram.mjs';
import { TokenStore } from './token.mjs';
import { validateRemoteMedia } from './remote-media.mjs';
import { createBackup } from './backup.mjs';
import { appendMedia, updateSettings } from './state.mjs';
import { evaluateHealth } from './health.mjs';
import { importMedia } from './import.mjs';

const dataFile = resolve(process.env.DATA_FILE || 'data/state.json');
const mediaDirectory = resolve(process.env.MEDIA_DIRECTORY || 'data/media');
const port = Number(process.env.PORT || 3000);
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

function slots(days = 7, now = new Date()) {
  const out = [];
  for (let day = 0; day < days; day++) {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(now.getTime() + day * 86400000));
    const get = type => parts.find(part => part.type === type).value;
    const date = `${get('year')}-${get('month')}-${get('day')}`;
    for (const time of state.times) {
      const scheduledAt = new Date(`${date}T${time}:00-03:00`).toISOString();
      if (scheduledAt > now.toISOString()) out.push(scheduledAt);
    }
  }
  return out;
}

async function publish(job) {
  if (state.paused || !state.cars.some(car => car.id === job.carId && car.status === 'available')) throw new Error('Publicação suspensa antes do envio');
  if (process.env.DEMO_MODE === 'true') return `demo-${job.id}`;
  const media = state.media.find(item => item.id === job.mediaId);
  const client = new InstagramClient({ userId: process.env.IG_USER_ID, token: await tokenStore.get(), version: process.env.IG_API_VERSION || 'v27.0' });
  await client.ensurePublishingCapacity();
  const result = await client.publishStory(media, () => {
    if (state.paused || !state.cars.some(car => car.id === job.carId && car.status === 'available')) throw new Error('Publicação suspensa antes do envio');
  });
  return result.id;
}

async function alert(message) {
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) return;
  await sendTelegramAlert({ token: process.env.TELEGRAM_BOT_TOKEN, chatId: process.env.TELEGRAM_CHAT_ID, message }).catch(console.error);
}

async function tick() {
  lastTickAt = Date.now();
  const due = await locked(async () => { planSlots(state, slots()); const jobs = claimDue(state); await save(); return jobs; });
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
    if (req.url === '/api/state' && req.method === 'GET') return respond(res, 200, { ...state, demoMode: process.env.DEMO_MODE === 'true' });
    if (req.url === '/api/demo/publish' && req.method === 'POST' && process.env.DEMO_MODE === 'true') {
      await locked(async () => {
        const count = state.jobs.length;
        planSlots(state, [new Date().toISOString()]);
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
        publicBaseUrl: process.env.PUBLIC_BASE_URL, demo: process.env.DEMO_MODE === 'true',
        commit: media => locked(async () => {
          if (!state.cars.some(car => car.id === carId && car.status === 'available')) throw new Error('Carro indisponível');
          await appendMedia(state, media, save);
        }),
      });
      return respond(res, 200, uploaded);
    }
    if (req.url === '/api/media' && req.method === 'POST') {
      const input = await body(req);
      const media = createMedia(input);
      if (process.env.DEMO_MODE !== 'true') {
        const hosts = (process.env.ALLOWED_MEDIA_HOSTS || '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean);
        if (process.env.PUBLIC_BASE_URL) hosts.push(new URL(process.env.PUBLIC_BASE_URL).hostname.toLowerCase());
        await validateRemoteMedia(media.url,media.type,{allowedHosts:hosts});
      }
      await locked(async () => {
        if (!state.cars.some(car => car.id === media.carId && car.status === 'available')) throw new Error('Carro indisponível');
        await appendMedia(state, media, save);
      });
      return respond(res,200,media);
    }
    const result = await locked(async () => {
      const input = await body(req);
      if (req.url === '/api/media/import' && req.method === 'POST') {
        return importMedia(state, input.media, async media => {
          if (process.env.DEMO_MODE === 'true') return;
          const hosts = (process.env.ALLOWED_MEDIA_HOSTS || '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean);
          if (process.env.PUBLIC_BASE_URL) hosts.push(new URL(process.env.PUBLIC_BASE_URL).hostname.toLowerCase());
          await validateRemoteMedia(media.url, media.type, { allowedHosts: hosts });
        }, save);
      }
      if (req.url === '/api/cars' && req.method === 'POST') {
        const car = createCar(input); state.cars.push(car); await save(); return car;
      }
      if (req.url?.startsWith('/api/cars/') && req.method === 'PATCH') {
        const id = req.url.split('/')[3]; const car = state.cars.find(item => item.id === id);
        if (!car) throw new Error('Carro não encontrado');
        if (car.status === 'sold' && input.status !== 'sold') throw new Error('Carro vendido não pode voltar à fila');
        if (input.status === 'sold') markSold(state, id);
        else if (['available', 'paused'].includes(input.status)) car.status = input.status;
        else throw new Error('Status inválido');
        await save(); return car;
      }
      if (req.url === '/api/settings' && req.method === 'PATCH') {
        return updateSettings(state, input, save);
      }
      if (req.url === '/api/plan' && req.method === 'POST') { planSlots(state, slots()); await save(); return state.jobs; }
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
