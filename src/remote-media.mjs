import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { probeMedia } from './media.mjs';

export async function validateRemoteMedia(url, type, { allowedHosts, fetcher = fetch, analyzer = probeMedia } = {}) {
  if (!['story-image','story-video'].includes(type)) throw new Error('Tipo de mídia inválido');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !/^[\x00-\x7F]+$/.test(url)) throw new Error('URL HTTPS ASCII inválida');
  if (!allowedHosts?.includes(parsed.hostname.toLowerCase())) throw new Error('Host de mídia não autorizado');
  const extension = extname(parsed.pathname).toLowerCase();
  if (type === 'story-image' && !['.jpg','.jpeg'].includes(extension)) throw new Error('Imagem JPEG obrigatória');
  if (type === 'story-video' && !['.mp4','.mov'].includes(extension)) throw new Error('Vídeo MP4 ou MOV obrigatório');
  const limit = type === 'story-image' ? 8_000_000 : 100_000_000;
  const response = await fetcher(parsed, { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
  if (response.status >= 300 && response.status < 400) throw new Error('URL de mídia com redirecionamento');
  if (!response.ok) throw new Error(`Mídia indisponível: HTTP ${response.status}`);
  if (Number(response.headers.get('content-length')) > limit) throw new Error('Mídia acima do limite');
  if (!response.body) throw new Error('Mídia vazia');
  const directory = await mkdtemp(join(tmpdir(),'ig-remote-'));
  const path = join(directory,`media${extension}`);
  const file = await open(path,'w'); let bytes = 0;
  try {
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > limit) throw new Error('Mídia acima do limite');
      await file.write(chunk);
    }
    await file.close();
    if (!bytes) throw new Error('Mídia vazia');
    const details = await analyzer(path,type);
    if (details.issues?.length) throw new Error(details.issues.join('; '));
    return { ...details, bytes };
  } finally {
    await file.close().catch(() => {});
    await rm(directory,{recursive:true,force:true});
  }
}
