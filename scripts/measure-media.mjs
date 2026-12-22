import { readdir, stat } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const target = process.argv[2];
if (!target) {
  console.error('Usage: npm run measure:media -- <media-directory>');
  process.exit(1);
}

const allowed = new Set(['.jpg', '.jpeg', '.mp4', '.mov']);
const files = [];
const imageLimit = 8 * 1024 * 1024;
const storyVideoLimit = 100 * 1024 * 1024;
const reelLimit = 300 * 1024 * 1024;

async function visit(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const fullPath = resolve(directory, entry.name);
    if (entry.isDirectory()) await visit(fullPath);
    if (entry.isFile() && allowed.has(extname(entry.name).toLowerCase())) {
      const info = await stat(fullPath);
      files.push({ file: fullPath, extension: extname(entry.name).toLowerCase(), bytes: info.size });
    }
  }
}

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(3)) : null;
}

function frameRate(value) {
  const [top, bottom] = String(value || '').split('/').map(Number);
  return top && bottom ? number(top / bottom) : null;
}

async function probe(file) {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,pix_fmt,color_space,width,height,avg_frame_rate',
    '-of', 'json', file
  ]);
  const data = JSON.parse(stdout);
  const video = data.streams?.find((stream) => stream.codec_type === 'video');
  const audio = data.streams?.find((stream) => stream.codec_type === 'audio');
  return {
    durationSeconds: number(data.format?.duration),
    width: video?.width ?? null,
    height: video?.height ?? null,
    ratio: video?.width && video?.height ? number(video.width / video.height) : null,
    videoCodec: video?.codec_name ?? null,
    pixelFormat: video?.pix_fmt ?? null,
    colorSpace: video?.color_space ?? null,
    fps: frameRate(video?.avg_frame_rate),
    audioCodec: audio?.codec_name ?? null
  };
}

function statusFor(file, media) {
  const issues = [];
  const image = ['.jpg', '.jpeg'].includes(file.extension);
  if (image) {
    if (file.bytes > imageLimit) issues.push('size exceeds 8 MB image limit');
    if (!media.width || !media.height) issues.push('image dimensions unavailable');
    if (media.width && (media.width < 320 || media.width > 1440)) issues.push('width outside 320-1440 px feed range');
    if (media.ratio && (media.ratio < 0.8 || media.ratio > 1.91)) issues.push('ratio outside 4:5 to 1.91:1 feed range');
    return { compatibleWith: issues.length ? [] : ['feed-image', 'story-image'], issues };
  }

  if (file.bytes > reelLimit) issues.push('size exceeds 300 MB reel limit');
  if (!['h264', 'hevc'].includes(media.videoCodec)) issues.push('video codec must be H.264 or HEVC');
  if (media.audioCodec !== 'aac') issues.push('audio codec must be AAC');
  if (!media.fps || media.fps < 23 || media.fps > 60) issues.push('FPS must be between 23 and 60');
  const compatibleWith = [];
  if (!issues.length && file.bytes <= storyVideoLimit && media.durationSeconds >= 3 && media.durationSeconds <= 60) compatibleWith.push('story-video');
  if (!issues.length && media.durationSeconds >= 3 && media.durationSeconds <= 900) compatibleWith.push('reel');
  if (!compatibleWith.length && !issues.length) issues.push('duration is outside story and reel limits');
  return { compatibleWith, issues };
}

await visit(resolve(target));
const mb = (bytes) => Number((bytes / 1024 / 1024).toFixed(2));
const measured = await Promise.all(files.map(async (file) => {
  try {
    const media = await probe(file.file);
    return { ...file, sizeMB: mb(file.bytes), ...media, ...statusFor(file, media) };
  } catch (error) {
    return { ...file, sizeMB: mb(file.bytes), compatibleWith: [], issues: [`ffprobe failed: ${error instanceof Error ? error.message : String(error)}`] };
  }
}));
const byExtension = Object.groupBy(measured, ({ extension }) => extension);
const report = {
  generatedAt: new Date().toISOString(),
  totalFiles: measured.length,
  totalMB: mb(measured.reduce((sum, file) => sum + file.bytes, 0)),
  limitsMB: { image: 8, storyVideo: 100, reel: 300 },
  files: measured,
  summary: Object.fromEntries(Object.entries(byExtension).map(([extension, entries]) => [extension, entries.length]))
};

console.log(JSON.stringify(report, null, 2));
