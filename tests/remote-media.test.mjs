import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRemoteMedia } from '../src/remote-media.mjs';

test('URL permitida tem arquivo analisado antes do cadastro', async () => {
  let analyzed = false;
  const result = await validateRemoteMedia('https://media.example.test/a.jpg','story-image', {
    allowedHosts: ['media.example.test'],
    fetcher: async () => new Response(Buffer.from('jpeg'), { status: 200 }),
    analyzer: async path => { analyzed = path.endsWith('.jpg'); return { issues: [], bytes: 4 }; }
  });
  assert.equal(analyzed,true);
  assert.equal(result.bytes,4);
});

test('bloqueia destino fora da lista e redirecionamento', async () => {
  await assert.rejects(validateRemoteMedia('https://127.0.0.1/a.jpg','story-image',{allowedHosts:['media.example.test']}),/não autorizado/);
  await assert.rejects(validateRemoteMedia('https://media.example.test/a.jpg','story-image',{allowedHosts:['media.example.test'],fetcher:async()=>new Response(null,{status:302,headers:{location:'http://127.0.0.1/'}})}),/redirecionamento/);
});

test('rejeita conteúdo incompatível e tamanho excessivo', async () => {
  await assert.rejects(validateRemoteMedia('https://media.example.test/a.jpg','story-image',{allowedHosts:['media.example.test'],fetcher:async()=>new Response(Buffer.from('x')),analyzer:async()=>({issues:['Imagem inválida']})}),/Imagem inválida/);
  await assert.rejects(validateRemoteMedia('https://media.example.test/a.jpg','story-image',{allowedHosts:['media.example.test'],fetcher:async()=>new Response(Buffer.alloc(8_000_001))}),/limite/);
});
