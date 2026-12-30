export class UncertainPublicationError extends Error {}
export class PublishingQuotaError extends Error {}

export class InstagramClient {
  constructor({ userId, token, version = 'v27.0', fetcher = fetch, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
    if (!userId || !token) throw new Error('Credenciais da Meta ausentes');
    if (!/^v\d+\.\d+$/.test(version)) throw new Error('Versão da API inválida');
    this.userId = userId; this.token = token; this.base = `https://graph.instagram.com/${version}/`; this.fetcher = fetcher; this.sleep = sleep;
  }

  async request(path, form) {
    const url = new URL(path, this.base);
    if (!form) url.searchParams.set('access_token', this.token);
    const response = await this.fetcher(url, { method: form ? 'POST' : 'GET', body: form ? new URLSearchParams({ ...form, access_token: this.token }) : undefined });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.error) throw new Error(`Instagram API: ${response.status || 'erro'} ${String(payload.error?.message || '').replaceAll(this.token, '[redacted]')}`);
    return payload;
  }

  status(containerId) { return this.request(`${encodeURIComponent(containerId)}?fields=status_code`); }

  async ensurePublishingCapacity() {
    const response = await this.request(`${this.userId}/content_publishing_limit?fields=quota_usage,config`);
    const item = response.data?.[0];
    const used = item?.quota_usage; const total = item?.config?.quota_total;
    if (typeof used !== 'number' || typeof total !== 'number' || !Number.isFinite(used) || !Number.isFinite(total) || total <= 0 || used < 0) throw new Error('Resposta de quota inválida');
    if (used >= total) throw new PublishingQuotaError('Quota de publicação esgotada');
    return total - used;
  }

  async createContainer(fields) {
    const container = await this.request(`${this.userId}/media`, fields);
    if (!container.id) throw new Error('Contêiner sem identificador');
    return container.id;
  }

  async waitFinished(containerId) {
    for (let attempt = 0; attempt < 5; attempt++) {
      await this.sleep(60_000);
      const status = (await this.status(containerId)).status_code;
      if (status === 'FINISHED') return;
      if (status === 'ERROR' || status === 'EXPIRED') throw new Error(`Processamento: ${status}`);
    }
    throw new Error(`Processamento do contêiner ${containerId} não terminou; reconciliação necessária`);
  }

  async containerFields(media, { caption, shareToFeed = true }) {
    const tags = extra => media.mentions?.length ? { user_tags: JSON.stringify(media.mentions.map(username => ({ username, ...extra }))) } : {};
    const text = caption ? { caption } : {};
    switch (media.type) {
      case 'story-image': return { media_type: 'STORIES', image_url: media.url, ...tags() };
      case 'story-video': return { media_type: 'STORIES', video_url: media.url, ...tags() };
      case 'feed-image': return { image_url: media.url, ...text, ...tags({ x: 0.5, y: 0.5 }) };
      case 'reel': return { media_type: 'REELS', video_url: media.url, share_to_feed: String(shareToFeed), ...text, ...tags() };
      case 'carousel': {
        const children = [];
        for (const url of media.urls) {
          const child = await this.createContainer({ image_url: url, is_carousel_item: 'true' });
          await this.waitFinished(child);
          children.push(child);
        }
        return { media_type: 'CAROUSEL', children: children.join(','), ...text };
      }
      default: throw new Error('Tipo de mídia inválido');
    }
  }

  async publish(media, { caption, shareToFeed, beforePublish = () => {} } = {}) {
    const containerId = await this.createContainer(await this.containerFields(media, { caption, shareToFeed }));
    await this.waitFinished(containerId);
    await beforePublish();
    let result;
    try { result = await this.request(`${this.userId}/media_publish`, { creation_id: containerId }); }
    catch (error) { throw new UncertainPublicationError(`Resultado incerto para contêiner ${containerId}; verifique no Instagram antes de tentar novamente`, { cause: error }); }
    if (!result.id) throw new UncertainPublicationError(`Publicação do contêiner ${containerId} sem identificador; verifique no Instagram antes de tentar novamente`);
    return { id: result.id, containerId };
  }

  async publishStory(media, beforePublish) {
    if (!['story-image', 'story-video'].includes(media.type)) throw new Error('Tipo de Story inválido');
    return this.publish(media, { beforePublish });
  }
}
