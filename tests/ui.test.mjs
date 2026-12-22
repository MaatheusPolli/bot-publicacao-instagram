import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';

for (const page of ['ui','upload']) test(`${page}: JavaScript da página compila`, async () => {
  const html = await readFile(new URL(`../src/${page}.html`, import.meta.url),'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new Script(script));
});
