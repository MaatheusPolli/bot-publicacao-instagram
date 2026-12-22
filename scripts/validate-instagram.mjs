import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).map((arg) => {
  const [key, ...parts] = arg.replace(/^--/, '').split('=');
  return [key, parts.join('=') || true];
}));
const required = ['IG_ACCESS_TOKEN', 'IG_USER_ID'];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  console.error(`Defina ${missing.join(', ')} no ambiente antes de executar.`);
  process.exit(1);
}
if (!args.type || (!args.url && !args.urls)) {
  console.error('Usage: npm run validate:instagram -- --type=story-image|story-video|feed-image|reel --url=https://public-url/file');
  console.error('       npm run validate:instagram -- --type=carousel --urls=https://example.com/1.jpg,https://example.com/2.jpg');
  process.exit(1);
}

const type = args.type;
const urls = (args.urls ? String(args.urls).split(',') : [args.url]).map((value) => value.trim()).filter(Boolean);
const url = urls[0];
const supported = new Set(['story-image', 'story-video', 'feed-image', 'reel', 'carousel']);
if (!supported.has(type)) throw new Error(`Tipo não suportado: ${type}`);
if (!/^https:\/\/[\x00-\x7F]+$/.test(url)) throw new Error('A URL da mídia deve ser HTTPS e conter apenas caracteres ASCII.');

if (!urls.every((value) => /^https:\/\/[\x00-\x7F]+$/.test(value))) throw new Error('Media URLs must use HTTPS and ASCII characters only.');
if (type === 'carousel' && (urls.length < 2 || urls.length > 20)) throw new Error('A carousel requires between 2 and 20 image URLs.');

const version = process.env.IG_API_VERSION || 'v27.0';
const base = `https://graph.instagram.com/${version}`;
const token = process.env.IG_ACCESS_TOKEN;
const igUserId = process.env.IG_USER_ID;
const result = { type, urls, startedAt: new Date().toISOString(), steps: [] };

async function api(path, form) {
  const endpoint = new URL(`${base}/${path}`);
  if (!form) endpoint.searchParams.set('access_token', token);
  const response = await fetch(endpoint, {
    method: form ? 'POST' : 'GET',
    headers: form ? { 'content-type': 'application/x-www-form-urlencoded' } : undefined,
    body: form ? new URLSearchParams({ ...form, access_token: token }) : undefined
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.error) throw new Error(JSON.stringify(body.error || body));
  return body;
}

try {
  if (type === 'carousel') {
    const children = [];
    for (const imageUrl of urls) {
      const child = await api(`${igUserId}/media`, { image_url: imageUrl, is_carousel_item: 'true' });
      children.push(child.id);
      result.steps.push({ step: 'carousel-child-created', containerId: child.id, url: imageUrl, at: new Date().toISOString() });
    }
    const creation = await api(`${igUserId}/media`, { media_type: 'CAROUSEL', children: children.join(',') });
    const containerId = creation.id;
    result.steps.push({ step: 'container-created', containerId, at: new Date().toISOString() });

    let status = 'IN_PROGRESS';
    for (let attempt = 1; attempt <= 5 && status === 'IN_PROGRESS'; attempt++) {
      await new Promise((done) => setTimeout(done, 60_000));
      const check = await api(`${containerId}?fields=status_code`);
      status = check.status_code;
      result.steps.push({ step: 'processing-check', attempt, status, at: new Date().toISOString() });
    }
    if (status !== 'FINISHED') throw new Error(`Processing did not finish: ${status}`);
    const published = await api(`${igUserId}/media_publish`, { creation_id: containerId });
    result.steps.push({ step: 'published', mediaId: published.id, at: new Date().toISOString() });
    result.outcome = 'funciona';
  } else {
  const fields = ['id'];
  if (type === 'story-image') fields.push('media_type=STORIES', 'image_url=' + url);
  if (type === 'story-video') fields.push('media_type=STORIES', 'video_url=' + url);
  if (type === 'feed-image') fields.push('image_url=' + url);
  if (type === 'reel') fields.push('media_type=REELS', 'video_url=' + url, 'share_to_feed=false');
  const form = Object.fromEntries(fields.filter((value) => value.includes('=')).map((value) => value.split('=')));
  const creation = await api(`${igUserId}/media`, form);
  const containerId = creation.id;
  result.steps.push({ step: 'container-created', containerId, at: new Date().toISOString() });

  let status = 'IN_PROGRESS';
  for (let attempt = 1; attempt <= 5 && status === 'IN_PROGRESS'; attempt++) {
    await new Promise((done) => setTimeout(done, 60_000));
    const check = await api(`${containerId}?fields=status_code`);
    status = check.status_code;
    result.steps.push({ step: 'processing-check', attempt, status, at: new Date().toISOString() });
  }
  if (status !== 'FINISHED') throw new Error(`Processamento não finalizou: ${status}`);
  const published = await api(`${igUserId}/media_publish`, { creation_id: containerId });
  result.steps.push({ step: 'published', mediaId: published.id, at: new Date().toISOString() });
  result.outcome = 'funciona';
  }
} catch (error) {
  result.outcome = 'nao-funciona-ou-requer-adaptacao';
  result.error = error instanceof Error ? error.message : String(error);
}

await mkdir(resolve('reports'), { recursive: true });
const reportPath = resolve('reports', `api-${type}-${Date.now()}.json`);
await writeFile(reportPath, JSON.stringify(result, null, 2));
console.log(JSON.stringify({ ...result, reportPath }, null, 2));
process.exitCode = result.outcome === 'funciona' ? 0 : 2;
