import { createMedia } from './domain.mjs';

// Caller serializes state mutations with the same lock used by other endpoints.
export async function importMedia(state, rows, validate, save) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 100) throw Error('Importe de 1 a 100 mídias por lote');
  const key = media => JSON.stringify([media.carId, media.url, media.type]);
  const seen = new Set(state.media.map(key));
  const pending = [];
  for (const [index, row] of rows.entries()) {
    try {
      if (!row || typeof row !== 'object') throw Error('Linha inválida');
      const media = createMedia({ carId: row.carId, url: row.url, type: row.type, embeddedPrice: row.embeddedPrice ?? null, mentions: row.mentions });
      if (!state.cars.some(car => car.id === media.carId && car.status === 'available')) throw Error('Carro indisponível');
      if (!seen.has(key(media))) { seen.add(key(media)); pending.push(media); }
    } catch (error) { throw Error(`Linha ${index + 1}: ${error.message}`); }
  }
  for (const media of pending) await validate(media);
  if (pending.length) {
    const previousLength = state.media.length;
    state.media.push(...pending);
    try { await save(); } catch (error) { state.media.splice(previousLength); throw error; }
  }
  return { imported: pending.length, skipped: rows.length - pending.length };
}
