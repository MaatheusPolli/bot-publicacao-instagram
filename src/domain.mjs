import { randomUUID } from 'node:crypto';
import { MEDIA_TYPES, formatOf, jobFormat } from './formats.mjs';

const TEXT_FIELDS = ['model', 'color', 'description'];
const NUMBER_FIELDS = ['year', 'price', 'km'];
const DAY = 86400000;
const WEIGHTS = { high: 3, normal: 2, low: 1 };
// Atraso máximo para publicar um horário perdido (pausa, queda ou carro pausado).
const MAX_DELAY = 2 * 60 * 60_000;

function carDetails(input) {
  const details = {};
  for (const field of TEXT_FIELDS) if (Object.hasOwn(input, field)) {
    const value = String(input[field] ?? '').trim();
    if (value.length > 500) throw new Error(`Campo ${field} longo demais`);
    details[field] = value || null;
  }
  for (const field of NUMBER_FIELDS) if (Object.hasOwn(input, field)) {
    const raw = input[field];
    const value = raw === '' || raw === null ? null : Number(raw);
    if (value !== null && !(Number.isFinite(value) && value >= 0)) throw new Error(`Campo ${field} inválido`);
    details[field] = value;
  }
  if (Object.hasOwn(input, 'rules')) {
    const rules = {};
    for (const key of ['feedEveryDays', 'reelEveryDays']) {
      const raw = input.rules?.[key];
      if (raw === undefined || raw === null || raw === '') continue;
      const value = Number(raw);
      if (!Number.isInteger(value) || value < 0 || value > 365) throw new Error('Intervalo deve estar entre 0 e 365 dias');
      rules[key] = value;
    }
    details.rules = rules;
  }
  if (Object.hasOwn(input, 'priority')) {
    if (!Object.hasOwn(WEIGHTS, input.priority)) throw new Error('Prioridade inválida');
    details.priority = input.priority;
  }
  return details;
}

export function createCar(input) {
  const { id = randomUUID(), name, priority = 'normal', status = 'available' } = input;
  if (!name?.trim()) throw new Error('Nome do carro obrigatório');
  if (!['available', 'paused', 'sold'].includes(status)) throw new Error('Status inválido');
  return { id, name: name.trim(), status, createdAt: new Date().toISOString(), ...carDetails({ ...input, priority }) };
}

function addAlert(state, message, jobId = null, at = new Date().toISOString()) {
  (state.alerts ??= []).push({ id: randomUUID(), jobId, at, message });
}

export function isStale(media, car) {
  return typeof media?.embeddedPrice === 'number' && media.embeddedPrice !== car?.price;
}

export function updateCar(state, id, input) {
  const car = state.cars.find(item => item.id === id);
  if (!car) throw new Error('Carro não encontrado');
  const details = carDetails(input);
  if (Object.hasOwn(input, 'name')) {
    if (!String(input.name ?? '').trim()) throw new Error('Nome do carro obrigatório');
    details.name = String(input.name).trim();
  }
  const priceChanged = Object.hasOwn(details, 'price') && details.price !== (car.price ?? null);
  Object.assign(car, details);
  if (details.rules) for (const job of state.jobs) if (job.carId === id && job.status === 'pending' && jobFormat(job) !== 'story') job.status = 'cancelled';
  if (priceChanged) {
    const stale = state.media.filter(media => media.carId === id && isStale(media, car));
    if (stale.length) {
      const ids = new Set(stale.map(media => media.id));
      for (const job of state.jobs) if (job.status === 'pending' && ids.has(job.mediaId)) job.status = 'cancelled';
      addAlert(state, `Preço de ${car.name} mudou: ${stale.length} mídia(s) com preço antigo foram bloqueadas`);
    }
  }
  return car;
}

export function createMedia({ id = randomUUID(), carId, url, type = 'story-image', embeddedPrice = null, mentions, hash }) {
  const spec = Object.hasOwn(MEDIA_TYPES, type) ? MEDIA_TYPES[type] : null;
  if (!carId || !spec) throw new Error('Mídia inválida');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !/^[\x00-\x7F]+$/.test(url)) throw new Error('URL HTTPS ASCII obrigatória');
  const lower = parsed.pathname.toLowerCase();
  if (!spec.extensions.some(extension => lower.endsWith(extension))) throw new Error(spec.kind === 'image' ? 'Imagem JPEG obrigatória' : 'Vídeo MP4 ou MOV obrigatório');
  const media = { id, carId, url, type, createdAt: new Date().toISOString() };
  if (embeddedPrice !== null && embeddedPrice !== '') {
    const price = Number(embeddedPrice);
    if (!(Number.isFinite(price) && price >= 0)) throw new Error('Preço embutido inválido');
    media.embeddedPrice = price;
  }
  if (mentions?.length) {
    const names = [...new Set([].concat(mentions).map(value => String(value).trim().replace(/^@/, '')).filter(Boolean))];
    if (names.length > 20 || !names.every(value => /^[A-Za-z0-9._]{1,30}$/.test(value))) throw new Error('Menções inválidas');
    if (names.length) media.mentions = names;
  }
  if (hash) media.hash = hash;
  return media;
}

export function createCarousel(state, mediaIds) {
  if (!Array.isArray(mediaIds) || mediaIds.length < 2 || mediaIds.length > 20 || new Set(mediaIds).size !== mediaIds.length) throw new Error('Carrossel exige de 2 a 20 imagens distintas');
  const items = mediaIds.map(id => state.media.find(media => media.id === id));
  if (!items.every(media => media?.type === 'feed-image' && !media.grouped && !media.archived && media.carId === items[0].carId)) throw new Error('Use imagens de feed livres do mesmo carro');
  const prices = [...new Set(items.map(media => media.embeddedPrice).filter(price => typeof price === 'number'))];
  if (prices.length > 1) throw new Error('Imagens com preços diferentes');
  const album = { id: randomUUID(), carId: items[0].carId, url: items[0].url, urls: items.map(media => media.url), type: 'carousel', createdAt: new Date().toISOString() };
  if (prices.length) album.embeddedPrice = prices[0];
  for (const item of items) item.grouped = true;
  for (const job of state.jobs) if (job.status === 'pending' && mediaIds.includes(job.mediaId)) job.status = 'cancelled';
  state.media.push(album);
  return album;
}

export function usableMedia(state, car, format) {
  return state.media.filter(media => media.carId === car.id && formatOf(media.type) === format && !media.grouped && !media.archived && !isStale(media, car));
}

export function carWeight(state, car, at) {
  const days = state.boostStaleAfterDays || 0;
  const stale = days > 0 && Date.parse(at) - Date.parse(car.stockedAt || car.createdAt) >= days * DAY;
  return WEIGHTS[car.priority] + (stale ? 1 : 0);
}

export function normalizeSlots(slots) {
  if (!Array.isArray(slots)) throw new Error('Horários inválidos');
  return slots.map(value => {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('Horário inválido');
    return new Date(value).toISOString();
  }).sort();
}

export function nextMedia(options, history) {
  const used = history.map(job => job.mediaId);
  return options.find(item => !used.includes(item.id)) || options[used.length % options.length];
}

export function newJob(format, car, media, scheduledAt) {
  return { id: randomUUID(), format, carId: car.id, mediaId: media.id, scheduledAt, nextAttemptAt: scheduledAt, status: 'pending', attempts: 0, publishedId: null, error: null };
}

export function planSlots(state, slots) {
  for (const scheduledAt of normalizeSlots(slots)) {
    const stories = state.jobs.filter(job => job.status !== 'cancelled' && jobFormat(job) === 'story');
    if (stories.some(job => Date.parse(job.scheduledAt) === Date.parse(scheduledAt))) continue;
    const cars = state.cars.filter(car => car.status === 'available' && usableMedia(state, car, 'story').length);
    if (!cars.length) continue;
    const recent = stories.sort((a,b) => a.scheduledAt.localeCompare(b.scheduledAt));
    const previous = recent.at(-1)?.carId;
    const share = car => recent.filter(job => job.carId === car.id).length / carWeight(state, car, scheduledAt);
    cars.sort((a,b) => share(a) - share(b) || a.id.localeCompare(b.id));
    const car = cars.find(item => item.id !== previous) || cars[0];
    const media = nextMedia(usableMedia(state, car, 'story'), recent.filter(job => job.carId === car.id));
    state.jobs.push(newJob('story', car, media, scheduledAt));
  }
  return state.jobs;
}

export function markSold(state, carId) {
  const car = state.cars.find(item => item.id === carId);
  if (!car) throw new Error('Carro não encontrado');
  car.status = 'sold';
  for (const job of state.jobs) if (job.carId === carId) {
    if (job.status === 'pending') job.status = 'cancelled';
    else if (job.status === 'processing') {
      job.status = 'needs_review'; job.error = 'Carro vendido durante publicação; confira no Instagram';
      addAlert(state, job.error, job.id);
    }
  }
}

/** Publicações de carros vendidos que ainda precisam ser apagadas no app. Stories expiram em 24 horas. */
export function removalList(state, now = Date.now()) {
  const sold = new Set(state.cars.filter(car => car.status === 'sold').map(car => car.id));
  return state.jobs.filter(job => sold.has(job.carId) && job.status === 'published' && !job.removedAt
    && (jobFormat(job) !== 'story' || now - Date.parse(job.publishedAt) < DAY));
}

export function claimDue(state, now = new Date().toISOString()) {
  if (state.paused) return [];
  const due = [];
  let missed = 0;
  for (const job of state.jobs) {
    if (job.status !== 'pending' || job.nextAttemptAt > now) continue;
    if (Date.parse(now) - Date.parse(job.nextAttemptAt) > MAX_DELAY) { job.status = 'cancelled'; missed++; continue; }
    const car = state.cars.find(item => item.id === job.carId && item.status === 'available');
    if (!car) continue;
    if (isStale(state.media.find(media => media.id === job.mediaId), car)) {
      job.status = 'cancelled';
      addAlert(state, `Publicação de ${car.name} cancelada: arte com preço desatualizado`, job.id, now);
      continue;
    }
    job.status = 'processing'; job.attempts++; job.claimedAt = now; due.push(job);
  }
  if (missed) addAlert(state, `${missed} publicação(ões) com horário perdido há mais de 2 horas foram canceladas`, null, now);
  return due;
}

export function completeJob(state, id, publishedId) {
  const job = state.jobs.find(item => item.id === id);
  if (!job || !['processing','needs_review'].includes(job.status) || !publishedId) throw new Error('Publicação inválida');
  job.status = 'published'; job.publishedId = publishedId; job.publishedAt = new Date().toISOString(); job.error = null;
}

export function failJob(state, id, error, now = new Date().toISOString()) {
  const job = state.jobs.find(item => item.id === id);
  if (!job || job.status !== 'processing') throw new Error('Tentativa inválida');
  job.error = String(error); job.status = job.attempts >= 3 ? 'failed' : 'pending';
  job.nextAttemptAt = new Date(Date.parse(now) + 5 * 60_000).toISOString();
  addAlert(state, job.error, id, now);
}

export function deferJob(state, id, reason, now = new Date().toISOString()) {
  const job = state.jobs.find(item => item.id === id);
  if (!job || job.status !== 'processing') throw new Error('Tentativa inválida');
  job.status = 'pending'; job.attempts = Math.max(0,job.attempts - 1);
  job.error = String(reason); job.nextAttemptAt = new Date(Date.parse(now) + 60 * 60_000).toISOString();
  addAlert(state, job.error, id, now);
}

export function holdJob(state, id, reason, now = new Date().toISOString()) {
  const job = state.jobs.find(item => item.id === id);
  if (!job || job.status !== 'processing') throw new Error('Tentativa inválida');
  job.status = 'needs_review'; job.error = String(reason);
  addAlert(state, job.error, id, now);
}

export function recoverInterrupted(state, now = new Date().toISOString()) {
  for (const job of state.jobs) if (job.status === 'processing') holdJob(state,job.id,'Processo interrompido; verifique publicação antes de tentar novamente',now);
}

export function resolveReview(state, id, action, publishedId, now = new Date().toISOString()) {
  const job = state.jobs.find(item => item.id === id);
  if (!job || job.status !== 'needs_review') throw new Error('Publicação não está em revisão');
  if (action === 'published') {
    if (!publishedId) throw new Error('Informe o identificador da publicação');
    job.status = 'published'; job.publishedId = publishedId; job.publishedAt = now; job.error = null;
  } else if (action === 'retry') {
    if (!state.cars.some(car => car.id === job.carId && car.status === 'available')) throw new Error('Carro indisponível para nova tentativa');
    job.status = 'pending'; job.nextAttemptAt = now; job.error = null;
  } else if (action === 'cancel') {
    job.status = 'cancelled';
  } else throw new Error('Ação inválida');
  return job;
}
