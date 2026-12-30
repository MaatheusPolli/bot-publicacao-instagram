import test from 'node:test';
import assert from 'node:assert/strict';
import { createCar, createMedia, createCarousel, updateCar, planSlots, claimDue, markSold, completeJob, removalList } from '../src/domain.mjs';
import { planAll } from '../src/planner.mjs';
import { validateMediaDetails } from '../src/media.mjs';
import { InstagramClient } from '../src/instagram.mjs';
import { updateSettings } from '../src/state.mjs';

const DAY = 86400000;
const base = () => ({ cars: [createCar({ id: 'a', name: 'Gol', price: 50000 }), createCar({ id: 'b', name: 'Uno' })], media: [
  createMedia({ id: 's', carId: 'a', url: 'https://m.test/s.jpg' }),
  createMedia({ id: 'fa', carId: 'a', url: 'https://m.test/fa.jpg', type: 'feed-image' }),
  createMedia({ id: 'fb', carId: 'b', url: 'https://m.test/fb.jpg', type: 'feed-image' }),
  createMedia({ id: 'r', carId: 'b', url: 'https://m.test/r.mp4', type: 'reel' }),
], jobs: [], alerts: [], paused: false, times: ['09:00'] });

test('feed e Reels desligados por padrão; Story ignora mídia de feed', () => {
  const state = base();
  planAll(state, new Date('2027-01-01T03:00:00Z'));
  assert.equal(state.jobs.length, 7);
  assert.ok(state.jobs.every(job => job.format === 'story' && job.mediaId === 's'));
});

test('regra de feed respeita o intervalo por carro', () => {
  const state = base();
  state.formats = { feed: { enabled: true, everyDays: 10, time: '12:00' } };
  const now = new Date('2027-01-01T03:00:00Z');
  planAll(state, now);
  planAll(state, new Date(now.getTime() + DAY));
  const feed = state.jobs.filter(job => job.format === 'feed');
  assert.deepEqual(feed.map(job => job.carId).sort(), ['a', 'b']);
  state.cars[0].rules = { feedEveryDays: 0 };
  state.jobs = [];
  planAll(state, now);
  assert.deepEqual(state.jobs.filter(job => job.format === 'feed').map(job => job.carId), ['b']);
});

test('arte com preço desatualizado não é planejada nem publicada', () => {
  const state = base();
  state.media[0].embeddedPrice = 50000;
  planSlots(state, ['2027-01-01T12:00:00Z']);
  assert.equal(state.jobs.length, 1);
  updateCar(state, 'a', { price: 48000 });
  assert.equal(state.jobs[0].status, 'cancelled');
  assert.ok(state.alerts.length);
  planSlots(state, ['2027-01-02T12:00:00Z']);
  assert.equal(state.jobs.length, 1);
  state.jobs[0].status = 'pending';
  assert.equal(claimDue(state, '2027-01-03T00:00:00Z').length, 0);
});

test('carro vendido gera lista de remoção manual', () => {
  const state = base();
  state.jobs.push({ id: 'j', carId: 'a', mediaId: 'fa', format: 'feed', status: 'processing', scheduledAt: '2027-01-01T00:00:00Z' });
  completeJob(state, 'j', 'ig1');
  markSold(state, 'a');
  assert.deepEqual(removalList(state).map(item => item.id), ['j']);
  state.jobs[0].removedAt = 'x';
  assert.deepEqual(removalList(state), []);
});

test('carrossel agrupa imagens de feed do mesmo carro', () => {
  const state = base();
  state.media.push(createMedia({ id: 'fa2', carId: 'a', url: 'https://m.test/fa2.jpg', type: 'feed-image' }));
  assert.throws(() => createCarousel(state, ['fa', 'fb']));
  assert.throws(() => createCarousel(state, ['fa']));
  const album = createCarousel(state, ['fa', 'fa2']);
  assert.equal(album.urls.length, 2);
  assert.ok(state.media.filter(item => ['fa', 'fa2'].includes(item.id)).every(item => item.grouped));
});

test('especificações de feed e Reel', () => {
  const image = { extension: '.jpg', bytes: 1000, format: 'mjpeg', width: 1080, height: 1350 };
  assert.deepEqual(validateMediaDetails('feed-image', image), []);
  assert.ok(validateMediaDetails('feed-image', { ...image, height: 1920 }).length);
  const video = { extension: '.mp4', bytes: 200_000_000, width: 1080, height: 1920, duration: 120, videoCodec: 'h264', audioCodec: 'aac', fps: 30 };
  assert.deepEqual(validateMediaDetails('reel', video), []);
  assert.ok(validateMediaDetails('story-video', video).length);
});

function fakeClient(calls) {
  let n = 0;
  return new InstagramClient({ userId: '1', token: 't', sleep: async () => {}, fetcher: async (url, options) => {
    const form = options.body ? Object.fromEntries(options.body) : null;
    if (form) calls.push(form);
    return { ok: true, json: async () => form ? { id: `id${++n}` } : { status_code: 'FINISHED' } };
  } });
}

test('publica carrossel com filhos e legenda', async () => {
  const calls = [];
  await fakeClient(calls).publish({ type: 'carousel', urls: ['https://m.test/1.jpg', 'https://m.test/2.jpg'] }, { caption: 'oi' });
  assert.equal(calls[0].is_carousel_item, 'true');
  assert.equal(calls[2].media_type, 'CAROUSEL');
  assert.equal(calls[2].children, 'id1,id2');
  assert.equal(calls[2].caption, 'oi');
  assert.equal(calls[3].creation_id, 'id3');
});

test('publica Reel com legenda, compartilhamento e menções', async () => {
  const calls = [];
  await fakeClient(calls).publish({ type: 'reel', url: 'https://m.test/r.mp4', mentions: ['loja'] }, { caption: 'oi', shareToFeed: false });
  assert.equal(calls[0].media_type, 'REELS');
  assert.equal(calls[0].share_to_feed, 'false');
  assert.deepEqual(JSON.parse(calls[0].user_tags), [{ username: 'loja' }]);
});

test('configurações de formato são validadas e desativar cancela pendentes', async () => {
  const state = base();
  state.jobs.push({ id: 'j', carId: 'a', format: 'feed', status: 'pending' });
  await assert.rejects(updateSettings(state, { formats: { feed: { enabled: true, everyDays: 0, time: '12:00' } } }, async () => {}));
  await assert.rejects(updateSettings(state, { captionTemplates: { default: ['#a '.repeat(31)] } }, async () => {}));
  await updateSettings(state, { formats: { feed: { enabled: false, everyDays: 10, time: '12:00' } } }, async () => {});
  assert.equal(state.jobs[0].status, 'cancelled');
});
