import { randomUUID } from 'node:crypto';
import { brasilia } from './time.mjs';

export const DEFAULT_REMINDERS = { enabled: false, weekdays: [1, 4], time: '11:00' };

/** Cria o lembrete do dia para o Story manual com enquete, que a API não publica. */
export function dueReminder(state, now = new Date()) {
  const rule = state.reminders;
  const { date, time, weekday } = brasilia(now);
  if (!rule?.enabled || !rule.weekdays.includes(weekday) || time < rule.time) return null;
  state.reminderLog ??= [];
  if (state.reminderLog.some(item => item.date === date)) return null;
  const times = id => state.reminderLog.filter(item => item.carId === id).length;
  const car = state.cars.filter(item => item.status === 'available').sort((a, b) => times(a.id) - times(b.id))[0];
  if (!car) return null;
  const reminder = { id: randomUUID(), date, carId: car.id, done: false, message: `Publique no app um Story com enquete do carro ${car.name}` };
  state.reminderLog.push(reminder);
  return reminder;
}
