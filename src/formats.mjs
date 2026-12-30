const image = ['.jpg', '.jpeg'];
const video = ['.mp4', '.mov'];

export const MEDIA_TYPES = {
  'story-image': { format: 'story', kind: 'image', extensions: image, maxBytes: 8_000_000 },
  'story-video': { format: 'story', kind: 'video', extensions: video, maxBytes: 100_000_000, minSeconds: 3, maxSeconds: 60 },
  'feed-image': { format: 'feed', kind: 'image', extensions: image, maxBytes: 8_000_000, minRatio: 0.8, maxRatio: 1.91, minWidth: 320, maxWidth: 1440 },
  reel: { format: 'reel', kind: 'video', extensions: video, maxBytes: 300_000_000, minSeconds: 3, maxSeconds: 900 },
};
// Carrossel não é enviado como arquivo: é montado a partir de imagens de feed.
export const formatOf = type => type === 'carousel' ? 'feed' : MEDIA_TYPES[type]?.format;
export const jobFormat = job => job.format || 'story';
