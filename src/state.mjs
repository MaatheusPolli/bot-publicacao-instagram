import { DEFAULT_FORMATS } from './planner.mjs';
import { assertCaption } from './captions.mjs';
import { jobFormat } from './formats.mjs';
import { brasilia } from './time.mjs';

export async function appendMedia(state, media, save) {
  state.media.push(media);
  try {
    await save();
  } catch (error) {
    state.media.pop();
    throw error;
  }
}

const isTime = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function parseFormats(current, input) {
  if (!isObject(input)) throw new Error('Regras de formato inválidas');
  const formats = { ...DEFAULT_FORMATS, ...current };
  for (const [name, rule] of Object.entries(input)) {
    if (!Object.hasOwn(DEFAULT_FORMATS, name) || !isObject(rule)) throw new Error('Regras de formato inválidas');
    const next = { ...formats[name], ...rule };
    if (typeof next.enabled !== 'boolean' || !Number.isInteger(next.everyDays) || next.everyDays < 1 || next.everyDays > 365 || !isTime(next.time)) throw new Error(`Regra de ${name} inválida`);
    formats[name] = next;
  }
  return formats;
}

function parseReminders(input) {
  if (!isObject(input) || typeof input.enabled !== 'boolean' || !isTime(input.time) || !Array.isArray(input.weekdays)
    || !input.weekdays.every(day => Number.isInteger(day) && day >= 0 && day <= 6)) throw new Error('Lembrete inválido');
  return { enabled: input.enabled, time: input.time, weekdays: [...new Set(input.weekdays)].sort() };
}

function parseTemplates(input) {
  if (!isObject(input) || !Object.hasOwn(input, 'default')) throw new Error('Informe o modelo de legenda "default"');
  for (const variants of Object.values(input)) {
    if (!Array.isArray(variants) || !variants.length || variants.length > 10 || !variants.every(text => typeof text === 'string')) throw new Error('Cada modelo precisa de 1 a 10 textos');
    variants.forEach(assertCaption);
  }
  return input;
}

export async function updateSettings(state, input, save) {
  const next = { paused: state.paused, times: state.times };
  if (Object.hasOwn(input, 'times')) {
    if (!Array.isArray(input.times) || input.times.length > 10 || !input.times.every(isTime)) throw new Error('Horários inválidos');
    next.times = [...new Set(input.times)].sort();
  }
  if (typeof input.paused === 'boolean') next.paused = input.paused;
  if (Object.hasOwn(input, 'formats')) next.formats = parseFormats(state.formats, input.formats);
  if (Object.hasOwn(input, 'reminders')) next.reminders = parseReminders(input.reminders);
  if (Object.hasOwn(input, 'captionTemplates')) next.captionTemplates = parseTemplates(input.captionTemplates);
  if (Object.hasOwn(input, 'boostStaleAfterDays')) {
    const days = input.boostStaleAfterDays;
    if (!Number.isInteger(days) || days < 0 || days > 3650) throw new Error('Dias de estoque inválidos');
    next.boostStaleAfterDays = days;
  }
  const previous = Object.fromEntries(Object.keys(next).map(key => [key, state[key]]));
  const removedTimes = new Set((state.times || []).filter(time => !next.times.includes(time)));
  const cancelled = (state.jobs || []).filter(job => job.status === 'pending' && (jobFormat(job) === 'story'
    ? removedTimes.size && removedTimes.has(brasilia(new Date(job.scheduledAt)).time)
    : next.formats?.[job.format] && JSON.stringify(next.formats[job.format]) !== JSON.stringify(state.formats?.[job.format])));
  Object.assign(state, next);
  for (const job of cancelled) job.status = 'cancelled';
  try {
    await save();
  } catch (error) {
    Object.assign(state, previous);
    for (const job of cancelled) job.status = 'pending';
    throw error;
  }
  return next;
}

/** Aplica uma alteração e devolve o estado anterior se ela ou a gravação falharem. */
export async function transaction(state, change, save) {
  const snapshot = structuredClone(state);
  try {
    const result = change(state);
    await save();
    return result;
  } catch (error) {
    for (const key of Object.keys(state)) delete state[key];
    Object.assign(state, snapshot);
    throw error;
  }
}
