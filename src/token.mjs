import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

function encrypt(data, key) {
  const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', Buffer.from(key,'hex'), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(data),'utf8'), cipher.final()]);
  return { iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex'), ciphertext: ciphertext.toString('hex') };
}
function decrypt(record, key) {
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key,'hex'), Buffer.from(record.iv,'hex'));
  decipher.setAuthTag(Buffer.from(record.tag,'hex'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(record.ciphertext,'hex')),decipher.final()]).toString('utf8'));
}

export class TokenStore {
  constructor({ path, key, initialToken, initialExpiresAt, initialIssuedAt, fetcher = fetch }) {
    if (!/^[a-f0-9]{64}$/i.test(key || '')) throw new Error('TOKEN_ENCRYPTION_KEY deve ter 64 caracteres hexadecimais');
    this.path = path; this.key = key; this.fetcher = fetcher;
    this.current = initialToken ? { token: initialToken, expiresAt: initialExpiresAt, issuedAt: initialIssuedAt } : null;
    this.loaded = false;
  }

  async load() {
    if (this.loaded) return;
    try { this.current = decrypt(JSON.parse(await readFile(this.path,'utf8')),this.key); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    this.loaded = true;
  }

  async save() {
    await mkdir(dirname(this.path),{recursive:true});
    const temp = `${this.path}.${process.pid}.tmp`;
    await writeFile(temp,JSON.stringify(encrypt(this.current,this.key)));
    await rename(temp,this.path);
  }

  async get(now = Date.now()) {
    await this.load();
    const current = this.current;
    if (!current?.token) throw new Error('Token do Instagram ausente');
    if (!current.expiresAt || !current.issuedAt) throw new Error('Datas do token ausentes');
    const expiry = Date.parse(current.expiresAt); const issued = Date.parse(current.issuedAt);
    if (!Number.isFinite(expiry) || !Number.isFinite(issued)) throw new Error('Datas do token inválidas');
    if (expiry <= now) throw new Error('Token do Instagram expirado; autorize novamente');
    if (expiry - now > 7 * 86400000 || now - issued < 86400000) return current.token;
    const url = new URL('https://graph.instagram.com/refresh_access_token');
    url.searchParams.set('grant_type','ig_refresh_token'); url.searchParams.set('access_token',current.token);
    const response = await this.fetcher(url);
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.access_token || !(payload.expires_in > 0)) throw new Error('Renovação do token falhou; verifique a conta');
    this.current = { token: payload.access_token, issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + payload.expires_in * 1000).toISOString() };
    await this.save();
    return this.current.token;
  }
}
