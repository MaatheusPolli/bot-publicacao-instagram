import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { extname } from 'node:path';
import { stat } from 'node:fs/promises';

const execFileAsync = promisify(execFile);

export function validateMediaDetails(type, details) {
  const issues = [];
  if (type === 'story-image') {
    if (!['.jpg', '.jpeg'].includes(details.extension) || !['mjpeg', 'jpeg'].includes(details.format)) issues.push('A imagem deve ser JPEG');
    if (details.bytes > 8_000_000) issues.push('A imagem excede 8 MB');
  } else if (type === 'story-video') {
    if (!['.mp4', '.mov'].includes(details.extension)) issues.push('O vídeo deve ser MP4 ou MOV');
    if (details.bytes > 100_000_000) issues.push('O vídeo excede 100 MB');
    if (!['h264', 'hevc'].includes(details.videoCodec)) issues.push('Codec de vídeo inválido');
    if (details.audioCodec !== 'aac') issues.push('Áudio deve ser AAC');
    if (!(details.duration >= 3 && details.duration <= 60)) issues.push('Duração deve estar entre 3 e 60 segundos');
    if (!(details.fps >= 23 && details.fps <= 60)) issues.push('FPS deve estar entre 23 e 60');
  } else issues.push('Tipo de mídia inválido');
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
