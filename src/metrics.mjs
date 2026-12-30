import { jobFormat } from './formats.mjs';
import { brasilia } from './time.mjs';

export function metrics(state) {
  const cars = new Map(state.cars.map(car => [car.id, { id: car.id, name: car.name, published: 0, failed: 0 }]));
  const formats = {};
  const hours = {};
  for (const job of state.jobs) {
    if (!['published', 'failed'].includes(job.status)) continue;
    const car = cars.get(job.carId);
    if (car) car[job.status]++;
    const format = formats[jobFormat(job)] ??= { published: 0, failed: 0 };
    format[job.status]++;
    if (job.status === 'published') {
      const { hour } = brasilia(new Date(job.publishedAt));
      hours[hour] = (hours[hour] || 0) + 1;
    }
  }
  return { cars: [...cars.values()], formats, hours };
}
