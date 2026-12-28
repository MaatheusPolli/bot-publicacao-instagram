import { randomUUID } from 'node:crypto';

export function createCar({ id = randomUUID(), name, priority = 'normal', status = 'available' }) {
  if (!name?.trim()) throw new Error('Nome do carro obrigatório');
  if (!['high', 'normal', 'low'].includes(priority)) throw new Error('Prioridade inválida');
  if (!['available', 'paused', 'sold'].includes(status)) throw new Error('Status inválido');
  return { id, name: name.trim(), priority, status, createdAt: new Date().toISOString() };
}

export function createMedia({ id = randomUUID(), carId, url, type = 'story-image' }) {
  if (!carId || !['story-image', 'story-video'].includes(type)) throw new Error('Mídia inválida');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !/^[\x00-\x7F]+$/.test(url)) throw new Error('URL HTTPS ASCII obrigatória');
  if (!/\.(jpg|jpeg|mp4|mov)$/i.test(parsed.pathname)) throw new Error('Formato inválido');
  if (type === 'story-image' && !/\.(jpg|jpeg)$/i.test(parsed.pathname)) throw new Error('Imagem JPEG obrigatória');
  if (type === 'story-video' && !/\.(mp4|mov)$/i.test(parsed.pathname)) throw new Error('Vídeo MP4 ou MOV obrigatório');
  return { id, carId, url, type, createdAt: new Date().toISOString() };
}

export function planSlots(state, slots) {
  if (!Array.isArray(slots)) throw new Error('Horários inválidos');
  const normalized = slots.map(value => {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('Horário inválido');
    return new Date(value).toISOString();
  }).sort();
  for (const scheduledAt of normalized) {
    if (state.jobs.some(job => Date.parse(job.scheduledAt) === Date.parse(scheduledAt) && job.status !== 'cancelled')) continue;
    const cars = state.cars.filter(car => car.status === 'available' && state.media.some(media => media.carId === car.id));
    if (!cars.length) continue;
    const recent = [...state.jobs].filter(job => job.status !== 'cancelled').sort((a,b) => a.scheduledAt.localeCompare(b.scheduledAt));
    const previous = recent.at(-1)?.carId;
    const weights = { high: 3, normal: 2, low: 1 };
    cars.sort((a,b) => {
      const count = id => recent.filter(job => job.carId === id).length;
      return (count(a.id) / weights[a.priority]) - (count(b.id) / weights[b.priority]) || a.id.localeCompare(b.id);
    });
    const car = cars.find(item => item.id !== previous) || cars[0];
    const options = state.media.filter(media => media.carId === car.id);
    const used = recent.filter(job => job.carId === car.id).map(job => job.mediaId);
    const media = options.find(item => !used.includes(item.id)) || options[used.length % options.length];
    state.jobs.push({ id: randomUUID(), carId: car.id, mediaId: media.id, scheduledAt, nextAttemptAt: scheduledAt, status: 'pending', attempts: 0, publishedId: null, error: null });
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
      (state.alerts ??= []).push({ id: randomUUID(), jobId: job.id, at: new Date().toISOString(), message: job.error });
    }
  }
}

export function claimDue(state, now = new Date().toISOString()) {
  if (state.paused) return [];
  const due = state.jobs.filter(job => job.status === 'pending' && job.nextAttemptAt <= now && state.cars.some(car => car.id === job.carId && car.status === 'available'));
  for (const job of due) { job.status = 'processing'; job.attempts++; job.claimedAt = now; }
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
  (state.alerts ??= []).push({ id: randomUUID(), jobId: id, at: now, message: job.error });
}

export function deferJob(state, id, reason, now = new Date().toISOString()) {
  const job = state.jobs.find(item => item.id === id);
  if (!job || job.status !== 'processing') throw new Error('Tentativa inválida');
  job.status = 'pending'; job.attempts = Math.max(0,job.attempts - 1);
  job.error = String(reason); job.nextAttemptAt = new Date(Date.parse(now) + 60 * 60_000).toISOString();
  (state.alerts ??= []).push({ id: randomUUID(), jobId: id, at: now, message: job.error });
}

export function holdJob(state, id, reason, now = new Date().toISOString()) {
  const job = state.jobs.find(item => item.id === id);
  if (!job || job.status !== 'processing') throw new Error('Tentativa inválida');
  job.status = 'needs_review'; job.error = String(reason);
  (state.alerts ??= []).push({ id: randomUUID(), jobId: id, at: now, message: job.error });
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
