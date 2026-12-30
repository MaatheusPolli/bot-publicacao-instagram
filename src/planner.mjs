import { planSlots, usableMedia, carWeight, nextMedia, newJob } from './domain.mjs';
import { jobFormat } from './formats.mjs';
import { upcomingSlots, brasilia } from './time.mjs';

export const DEFAULT_FORMATS = {
  feed: { enabled: false, everyDays: 10, time: '12:00' },
  reel: { enabled: false, everyDays: 15, time: '18:00', shareToFeed: true },
};
const DAY = 86400000;

/** Uma publicação por dia e por formato, para o carro mais atrasado em relação ao seu intervalo. */
export function planFormat(state, format, slots) {
  const rule = state.formats?.[format];
  if (!rule?.enabled) return;
  for (const scheduledAt of slots) {
    const history = state.jobs.filter(job => job.status !== 'cancelled' && jobFormat(job) === format);
    const day = brasilia(new Date(scheduledAt)).date;
    if (history.some(job => brasilia(new Date(job.scheduledAt)).date === day)) continue;
    const at = Date.parse(scheduledAt);
    const candidates = [];
    for (const car of state.cars) {
      const everyDays = car.rules?.[`${format}EveryDays`] ?? rule.everyDays;
      if (car.status !== 'available' || !everyDays || !usableMedia(state, car, format).length) continue;
      const last = Math.max(-Infinity, ...history.filter(job => job.carId === car.id).map(job => Date.parse(job.scheduledAt)));
      if (at - last < everyDays * DAY) continue;
      const overdue = last === -Infinity ? Infinity : (at - last) / (everyDays * DAY);
      candidates.push({ car, overdue, weight: carWeight(state, car, scheduledAt) });
    }
    candidates.sort((a, b) => (a.overdue === b.overdue ? 0 : b.overdue - a.overdue) || b.weight - a.weight || a.car.id.localeCompare(b.car.id));
    if (!candidates.length) continue;
    const { car } = candidates[0];
    const media = nextMedia(usableMedia(state, car, format), history.filter(job => job.carId === car.id));
    state.jobs.push(newJob(format, car, media, scheduledAt));
  }
}

export function planAll(state, now = new Date(), days = 7) {
  planSlots(state, upcomingSlots(state.times, days, now));
  for (const format of ['feed', 'reel']) {
    const rule = state.formats?.[format];
    if (rule?.enabled) planFormat(state, format, upcomingSlots([rule.time], days, now));
  }
  return state.jobs;
}
