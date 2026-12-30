import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, copyFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { formatPrice } from './captions.mjs';

const execFileAsync = promisify(execFile);
const SIZES = { 'story-image': [1080, 1920], 'story-video': [1080, 1920], reel: [1080, 1920], 'feed-image': [1080, 1350] };
const FONTS = ['C:/Windows/Fonts/arial.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf'];
export const LAYOUTS = ['rodape', 'topo'];

async function findFont(preferred) {
  for (const font of preferred ? [preferred] : FONTS) {
    if (await access(font).then(() => true, () => false)) return resolve(font);
  }
  throw new Error('Fonte não encontrada; configure FONT_FILE com o caminho de um arquivo .ttf');
}

function overlayLines(car) {
  return [
    [car.name, car.year].filter(Boolean).join(' '),
    [typeof car.km === 'number' ? `${car.km.toLocaleString('pt-BR')} km` : null, car.color].filter(Boolean).join(' • '),
    typeof car.price === 'number' ? formatPrice(car.price) : '',
  ].filter(Boolean);
}

/** Gera arte (JPEG) ou vídeo curto (MP4) com os dados do carro a partir de fotos locais. */
export async function generateContent({ type, car, photos, output, layout = 'rodape', seconds = 10, audio, fontFile = process.env.FONT_FILE }) {
  if (!Object.hasOwn(SIZES, type)) throw new Error('Tipo de mídia inválido');
  if (!LAYOUTS.includes(layout)) throw new Error('Modelo de arte inválido');
  if (!photos?.length || photos.length > 10) throw new Error('Selecione de 1 a 10 fotos');
  const video = type === 'story-video' || type === 'reel';
  if (video && !(seconds >= 3 && seconds <= 60)) throw new Error('Duração deve estar entre 3 e 60 segundos');
  const [width, height] = SIZES[type];
  const font = await findFont(fontFile);
  // Fonte e textos com nomes simples no diretório temporário evitam escapar caminhos no filtro.
  const directory = await mkdtemp(join(tmpdir(), 'ig-studio-'));
  try {
    await copyFile(font, join(directory, 'font.ttf'));
    const lines = overlayLines(car);
    const boxHeight = 60 + lines.length * 90;
    const top = layout === 'topo' ? 120 : height - boxHeight - (height > 1350 ? 220 : 40);
    const text = [`drawbox=x=0:y=${top}:w=iw:h=${boxHeight}:color=black@0.6:t=fill`];
    for (const [index, line] of lines.entries()) {
      await writeFile(join(directory, `line${index}.txt`), line);
      const size = Math.min(64, Math.floor(1700 / Math.max(line.length, 1)));
      text.push(`drawtext=fontfile=font.ttf:textfile=line${index}.txt:expansion=none:fontcolor=white:fontsize=${size}:x=(w-text_w)/2:y=${top + 40 + index * 90}`);
    }
    const fit = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`;
    const used = video ? photos : photos.slice(0, 1);
    const each = seconds / used.length;
    const args = ['-v', 'error', '-y'];
    for (const photo of used) args.push(...(video ? ['-loop', '1', '-framerate', '30', '-t', each.toFixed(3)] : []), '-i', resolve(photo));
    if (video) args.push(...(audio ? ['-stream_loop', '-1', '-i', resolve(audio)] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']));
    const chains = used.map((_, index) => `[${index}:v]${fit}[p${index}]`);
    chains.push(`${used.map((_, index) => `[p${index}]`).join('')}concat=n=${used.length}:v=1:a=0,${text.join(',')},format=${video ? 'yuv420p' : 'yuvj420p'}[out]`);
    args.push('-filter_complex', chains.join(';'), '-map', '[out]');
    if (video) args.push('-map', `${used.length}:a:0`, '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac', '-ar', '48000', '-b:a', '128k', '-t', String(seconds), '-movflags', '+faststart');
    else args.push('-frames:v', '1', '-q:v', '3');
    args.push(resolve(output));
    await execFileAsync('ffmpeg', args, { cwd: directory, timeout: 5 * 60_000 });
    return { price: typeof car.price === 'number' ? car.price : null };
  } finally { await rm(directory, { recursive: true, force: true }); }
}
