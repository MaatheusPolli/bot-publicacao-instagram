import test from 'node:test';
import assert from 'node:assert/strict';
import { createCar, createMedia, planSlots, claimDue, completeJob, markSold, failJob } from '../src/domain.mjs';

function fixture() { return { cars: Array.from({length: 7}, (_,i) => createCar({ id: `car-${i}`, name: `Carro ${i}` })), media: Array.from({length: 14}, (_,i) => createMedia({ id: `media-${i}`, carId: `car-${Math.floor(i/2)}`, url: `https://media.test/${i}.jpg` })), jobs: [], alerts: [], paused: false }; }

test('aceite simulado: 10 Stories por dia em 7 dias sem duplicidade', () => {
  const state = fixture(); const slots = [];
  for (let day=0; day<7; day++) for (let hour=8; hour<18; hour++) slots.push(new Date(Date.UTC(2027,0,1+day,hour)).toISOString());
  planSlots(state, slots);
  assert.equal(state.jobs.length,70);
  assert.equal(new Set(state.jobs.map(job=>job.scheduledAt)).size,70);
  for (const time of slots) for (const job of claimDue(state,time)) completeJob(state,job.id,`ig-${job.id}`);
  assert.equal(state.jobs.filter(job=>job.status==='published').length,70);
  assert.equal(new Set(state.jobs.map(job=>job.publishedId)).size,70);
});

test('aceite simulado: vendido sai da fila e falha gera alerta imediato', () => {
  const state = fixture(); const start = '2027-01-01T08:00:00.000Z';
  planSlots(state,[start,'2027-01-01T09:00:00.000Z']);
  const first = claimDue(state,start)[0];
  failJob(state,first.id,'falha simulada',start);
  assert.equal(state.alerts.length,1);
  assert.equal(state.alerts[0].at,start);
  const second = state.jobs[1];
  markSold(state,second.carId);
  assert.equal(second.status,'cancelled');
});
