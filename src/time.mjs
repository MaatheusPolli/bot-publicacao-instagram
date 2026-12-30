const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function brasilia(date) {
  const parts = Object.fromEntries(formatter.formatToParts(date).map(part => [part.type, part.value]));
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  return { date: day, time: `${parts.hour}:${parts.minute}`, hour: parts.hour, weekday: new Date(`${day}T12:00:00Z`).getUTCDay() };
}

/** Instantes futuros, em UTC, dos horários informados (Brasília) nos próximos dias. */
export function upcomingSlots(times, days = 7, now = new Date()) {
  const out = [];
  for (let day = 0; day < days; day++) {
    const { date } = brasilia(new Date(now.getTime() + day * 86400000));
    for (const time of times) {
      const scheduledAt = new Date(`${date}T${time}:00-03:00`).toISOString();
      if (scheduledAt > now.toISOString()) out.push(scheduledAt);
    }
  }
  return out;
}
