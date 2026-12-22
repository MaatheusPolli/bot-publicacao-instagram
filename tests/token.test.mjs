import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TokenStore } from '../src/token.mjs';

test('token é salvo criptografado e renovado antes do vencimento', async () => {
  const dir = await mkdtemp(join(tmpdir(),'ig-token-')); const path = join(dir,'token.json');
  const now = Date.parse('2027-01-10T00:00:00.000Z');
  const calls = [];
  try {
    const store = new TokenStore({ path, key: 'a'.repeat(64), initialToken: 'old-secret', initialExpiresAt: '2027-01-12T00:00:00.000Z', initialIssuedAt: '2027-01-01T00:00:00.000Z', fetcher: async url => { calls.push(String(url)); return { ok: true, json: async () => ({ access_token: 'new-secret', expires_in: 5_184_000 }) }; } });
    assert.equal(await store.get(now),'new-secret');
    assert.equal(calls.length,1);
    assert.equal(new URL(calls[0]).searchParams.get('grant_type'),'ig_refresh_token');
    const raw = await readFile(path,'utf8');
    assert.ok(!raw.includes('new-secret'));
    const reopened = new TokenStore({ path, key: 'a'.repeat(64) });
    assert.equal(await reopened.get(now),'new-secret');
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test('token sem idade mínima não é renovado', async () => {
  const store = new TokenStore({ path: 'unused', key: 'a'.repeat(64), initialToken: 'recent', initialExpiresAt: '2027-01-12T00:00:00.000Z', initialIssuedAt: '2027-01-10T00:00:00.000Z', fetcher: async () => { throw new Error('não deveria chamar'); } });
  assert.equal(await store.get(Date.parse('2027-01-10T12:00:00.000Z')),'recent');
});
