import test from 'node:test';
import assert from 'node:assert/strict';
import { validateMediaDetails } from '../src/media.mjs';

test('imagem JPEG válida para Story', () => {
  assert.deepEqual(validateMediaDetails('story-image', { extension: '.jpg', bytes: 1_000_000, width: 1080, height: 1920, format: 'mjpeg' }), []);
});

test('rejeita imagem acima do limite ou sem dimensões', () => {
  const issues = validateMediaDetails('story-image', { extension: '.jpg', bytes: 9_000_000, width: 0, height: 0, format: 'mjpeg' });
  assert.ok(issues.length >= 2);
});

test('vídeo de Story exige duração, codec e tamanho compatíveis', () => {
  assert.deepEqual(validateMediaDetails('story-video', { extension: '.mp4', bytes: 20_000_000, width: 1080, height: 1920, duration: 30, videoCodec: 'h264', audioCodec: 'aac', fps: 30 }), []);
  const issues = validateMediaDetails('story-video', { extension: '.mp4', bytes: 110_000_000, width: 1080, height: 1920, duration: 120, videoCodec: 'vp9', audioCodec: 'opus', fps: 10 });
  assert.ok(issues.length >= 5);
});
