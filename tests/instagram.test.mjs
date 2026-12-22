import test from 'node:test';
import assert from 'node:assert/strict';
import { InstagramClient, UncertainPublicationError, PublishingQuotaError } from '../src/instagram.mjs';

test('publica Story após processamento e autentica todas as chamadas', async () => {
  const calls = [];
  const responses = [{ id: 'container-1' }, { status_code: 'IN_PROGRESS' }, { status_code: 'FINISHED' }, { id: 'post-1' }];
  const fetcher = async (url, options) => { calls.push({ url: String(url), options }); return { ok: true, json: async () => responses.shift() }; };
  const client = new InstagramClient({ userId: '123', token: 'secret', version: 'v27.0', fetcher, sleep: async () => {} });
  const result = await client.publishStory({ type: 'story-image', url: 'https://media.test/a.jpg' });
  assert.deepEqual(result, { id: 'post-1', containerId: 'container-1' });
  assert.equal(calls.length, 4);
  assert.equal(new URL(calls[1].url).searchParams.get('access_token'), 'secret');
  assert.equal(new URLSearchParams(calls[0].options.body).get('media_type'), 'STORIES');
  assert.equal(new URLSearchParams(calls[3].options.body).get('creation_id'), 'container-1');
});

test('limite ou falha de processamento impede publicação', async () => {
  const calls = [];
  const fetcher = async (url) => { calls.push(String(url)); return { ok: true, json: async () => calls.length === 1 ? { id: 'c' } : { status_code: 'ERROR' } }; };
  const client = new InstagramClient({ userId: '123', token: 'secret', fetcher, sleep: async () => {} });
  await assert.rejects(client.publishStory({ type: 'story-video', url: 'https://media.test/a.mp4' }), /ERROR/);
  assert.equal(calls.length, 2);
});

test('erro HTTP não vaza token', async () => {
  const client = new InstagramClient({ userId: '123', token: 'secret', fetcher: async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'token secret inválido' } }) }) });
  await assert.rejects(client.status('c'), error => !error.message.includes('secret'));
});

test('resposta perdida após envio de publicar fica pendente de revisão', async () => {
  let count = 0;
  const fetcher = async () => { count++; if (count === 3) throw new Error('connection lost'); return { ok: true, json: async () => count === 1 ? { id: 'container' } : { status_code: 'FINISHED' } }; };
  const client = new InstagramClient({ userId: '123', token: 'secret', fetcher, sleep: async () => {} });
  await assert.rejects(client.publishStory({ type: 'story-image', url: 'https://media.test/a.jpg' }), UncertainPublicationError);
  assert.equal(count,3);
});

test('resposta de publicação sem ID também exige revisão', async () => {
  let count = 0;
  const fetcher = async () => ({ ok: true, json: async () => (++count === 1 ? { id: 'container' } : count === 2 ? { status_code: 'FINISHED' } : {}) });
  const client = new InstagramClient({ userId: '123', token: 'secret', fetcher, sleep: async () => {} });
  await assert.rejects(client.publishStory({ type: 'story-image', url: 'https://media.test/a.jpg' }), UncertainPublicationError);
});

test('consulta quota dinâmica e impede criação quando esgotada', async () => {
  const calls = [];
  const client = new InstagramClient({ userId:'123', token:'secret', fetcher:async url => { calls.push(String(url)); return {ok:true,json:async()=>({data:[{quota_usage:50,config:{quota_total:50,quota_duration:86400}}]})}; } });
  await assert.rejects(client.ensurePublishingCapacity(),PublishingQuotaError);
  assert.equal(calls.length,1);
  assert.match(calls[0],/content_publishing_limit/);
  assert.equal(new URL(calls[0]).searchParams.get('fields'),'quota_usage,config');
});

test('quota disponível permite publicação e resposta incompleta falha fechada', async () => {
  const good = new InstagramClient({ userId:'123',token:'secret',fetcher:async()=>({ok:true,json:async()=>({data:[{quota_usage:10,config:{quota_total:50}}]})}) });
  assert.equal(await good.ensurePublishingCapacity(),40);
  const malformed = new InstagramClient({ userId:'123',token:'secret',fetcher:async()=>({ok:true,json:async()=>({data:[]})}) });
  await assert.rejects(malformed.ensurePublishingCapacity(),/quota inválida/);
  const nullUsage = new InstagramClient({ userId:'123',token:'secret',fetcher:async()=>({ok:true,json:async()=>({data:[{quota_usage:null,config:{quota_total:50}}]})}) });
  await assert.rejects(nullUsage.ensurePublishingCapacity(),/quota inválida/);
});
