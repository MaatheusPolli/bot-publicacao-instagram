import test from 'node:test';
import assert from 'node:assert/strict';
import { createCar, createMedia, planSlots, markSold, claimDue, completeJob, failJob, holdJob, recoverInterrupted, resolveReview, deferJob } from '../src/domain.mjs';

test('planning validates the entire batch before adding jobs', () => {
  const state = { cars: [createCar({ id: 'a', name: 'A' })], media: [createMedia({ id: 'm', carId: 'a', url: 'https://x.test/a.jpg' })], jobs: [] };
  assert.throws(() => planSlots(state, ['2027-01-01T08:00:00Z', 'invalid']));
  assert.equal(state.jobs.length, 0);
});

test('equivalent instants create a single canonical job', () => {
  const state = { cars: [createCar({ id: 'a', name: 'A' })], media: [createMedia({ id: 'm', carId: 'a', url: 'https://x.test/a.jpg' })], jobs: [] };
  planSlots(state, ['2027-01-01T08:00:00Z', '2027-01-01T05:00:00-03:00']);
  assert.equal(state.jobs.length, 1);
  assert.equal(state.jobs[0].scheduledAt, '2027-01-01T08:00:00.000Z');
});

test('rodízio distribui carros e mídias sem repetir o carro em horários seguidos', () => {
  const state = { cars: [createCar({ id: 'a', name: 'A' }), createCar({ id: 'b', name: 'B' })], media: [createMedia({ id: '1', carId: 'a', url: 'https://x.test/1.jpg' }), createMedia({ id: '2', carId: 'a', url: 'https://x.test/2.jpg' }), createMedia({ id: '3', carId: 'b', url: 'https://x.test/3.jpg' })], jobs: [] };
  planSlots(state, ['2026-12-12T12:00:00.000Z', '2026-12-12T13:00:00.000Z', '2026-12-12T14:00:00.000Z']);
  assert.deepEqual(state.jobs.map(j => j.carId), ['a', 'b', 'a']);
  assert.notEqual(state.jobs[0].mediaId, state.jobs[2].mediaId);
});

test('resposta ambígua e processo interrompido exigem revisão sem nova tentativa', () => {
  const state = { cars: [createCar({ id:'a', name:'A' })], media: [createMedia({ id:'m', carId:'a', url:'https://x.test/a.jpg' })], jobs: [], alerts: [] };
  planSlots(state,['2027-01-01T08:00:00.000Z','2027-01-01T09:00:00.000Z']);
  const [first] = claimDue(state,'2027-01-01T08:00:00.000Z');
  holdJob(state,first.id,'Resposta incerta');
  assert.equal(first.status,'needs_review');
  assert.equal(claimDue(state,'2027-01-01T10:00:00.000Z').length,1);
  recoverInterrupted(state);
  assert.equal(state.jobs[1].status,'needs_review');
  assert.equal(claimDue(state,'2027-01-01T10:00:00.000Z').length,0);
  assert.equal(state.alerts.length,2);
  assert.throws(() => resolveReview(state,first.id,'published'), /identificador/);
  resolveReview(state,first.id,'published','ig-confirmed');
  assert.equal(first.publishedId,'ig-confirmed');
  resolveReview(state,state.jobs[1].id,'retry');
  assert.equal(state.jobs[1].status,'pending');
});

test('vendido cancela fila e não permite publicação', () => {
  const state = { cars: [createCar({ id: 'a', name: 'A' })], media: [createMedia({ id: '1', carId: 'a', url: 'https://x.test/1.jpg' })], jobs: [] };
  planSlots(state, ['2026-12-12T12:00:00.000Z']);
  markSold(state, 'a');
  assert.equal(state.jobs[0].status, 'cancelled');
  assert.equal(claimDue(state, '2026-12-12T12:01:00.000Z').length, 0);
});

test('vendido durante processamento cancela novas tentativas', () => {
  const state = { cars: [createCar({ id: 'a', name: 'A' })], media: [createMedia({ id: '1', carId: 'a', url: 'https://x.test/1.jpg' })], jobs: [], alerts: [] };
  planSlots(state,['2027-01-01T08:00:00.000Z']);
  claimDue(state,'2027-01-01T08:00:00.000Z');
  markSold(state,'a');
  assert.equal(state.jobs[0].status,'needs_review');
  assert.equal(claimDue(state,'2027-01-01T09:00:00.000Z').length,0);
});

test('quota esgotada adia sem consumir tentativa', () => {
  const state = { cars:[createCar({id:'a',name:'A'})], media:[createMedia({id:'m',carId:'a',url:'https://x.test/a.jpg'})], jobs:[], alerts:[] };
  planSlots(state,['2027-01-01T08:00:00.000Z']);
  const [job] = claimDue(state,'2027-01-01T08:00:00.000Z');
  deferJob(state,job.id,'Quota esgotada','2027-01-01T08:00:00.000Z');
  assert.equal(job.attempts,0);
  assert.equal(claimDue(state,'2027-01-01T08:59:00.000Z').length,0);
  assert.equal(claimDue(state,'2027-01-01T09:00:00.000Z').length,1);
});

test('falha retenta, sucesso grava identificador e não duplica', () => {
  const state = { cars: [createCar({ id: 'a', name: 'A' })], media: [createMedia({ id: '1', carId: 'a', url: 'https://x.test/1.jpg' })], jobs: [] };
  planSlots(state, ['2026-12-12T12:00:00.000Z']);
  const [job] = claimDue(state, '2026-12-12T12:00:00.000Z');
  assert.equal(claimDue(state, '2026-12-12T12:00:00.000Z').length, 0);
  failJob(state, job.id, 'temporary', '2026-12-12T12:00:00.000Z');
  assert.equal(claimDue(state, '2026-12-12T12:01:00.000Z').length, 0);
  assert.equal(claimDue(state, '2026-12-12T12:05:00.000Z').length, 1);
  completeJob(state, job.id, 'ig-123');
  assert.equal(claimDue(state, '2026-12-12T12:10:00.000Z').length, 0);
  assert.equal(state.jobs[0].publishedId, 'ig-123');
});
