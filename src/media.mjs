import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { extname } from 'node:path';
import { stat } from 'node:fs/promises';
import { MEDIA_TYPES } from './formats.mjs';

const execFileAsync = promisify(execFile);

export function validateMediaDetails(type, details) {
  const spec = Object.hasOwn(MEDIA_TYPES, type) ? MEDIA_TYPES[type] : null;
  if (!spec) return ['Tipo de mídia inválido'];
  const issues = [];
  const megabytes = spec.maxBytes / 1_000_000;
  if (spec.kind === 'image') {
    if (!spec.extensions.includes(details.extension) || !['mjpeg', 'jpeg'].includes(details.format)) issues.push('A imagem deve ser JPEG');
    if (details.bytes > spec.maxBytes) issues.push(`A imagem excede ${megabytes} MB`);
    if (spec.minWidth && !(details.width >= spec.minWidth && details.width <= spec.maxWidth)) issues.push(`Largura deve estar entre ${spec.minWidth} e ${spec.maxWidth} px`);
    const ratio = details.width / details.height;
    if (spec.minRatio && !(ratio >= spec.minRatio && ratio <= spec.maxRatio)) issues.push('Proporção deve estar entre 4:5 e 1.91:1');
  } else {
    if (!spec.extensions.includes(details.extension)) issues.push('O vídeo deve ser MP4 ou MOV');
    if (details.bytes > spec.maxBytes) issues.push(`O vídeo excede ${megabytes} MB`);
    if (!['h264', 'hevc'].includes(details.videoCodec)) issues.push('Codec de vídeo inválido');
    if (details.audioCodec !== 'aac') issues.push('Áudio deve ser AAC');
    if (!(details.duration >= spec.minSeconds && details.duration <= spec.maxSeconds)) issues.push(`Duração deve estar entre ${spec.minSeconds} e ${spec.maxSeconds} segundos`);
    if (!(details.fps >= 23 && details.fps <= 60)) issues.push('FPS deve estar entre 23 e 60');
  }
  if (!(details.width > 0 && details.height > 0)) issues.push('Dimensões indisponíveis');
  return issues;
}

export async function probeMedia(path, type) {
  const info = await stat(path);
  const { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate', '-of', 'json', path]);
  const data = JSON.parse(stdout);
  const video = data.streams?.find(stream => stream.codec_type === 'video') || {};
  const audio = data.streams?.find(stream => stream.codec_type === 'audio') || {};
  const [num, den] = String(video.avg_frame_rate || '').split('/').map(Number);
  const details = { extension: extname(path).toLowerCase(), bytes: info.size, width: video.width, height: video.height, duration: Number(data.format?.duration), format: video.codec_name, videoCodec: video.codec_name, audioCodec: audio.codec_name, fps: den ? num / den : null };
  return { ...details, issues: validateMediaDetails(type, details) };
}
