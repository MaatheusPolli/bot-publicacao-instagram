import { jobFormat } from './formats.mjs';

export const DEFAULT_TEMPLATES = { default: [
  '{nome} {ano}\n{km} km\n{preco}\n{descricao}\nFale com a gente!',
  'Disponível na loja: {nome} {ano}\nCor {cor}\n{preco}\n{descricao}',
] };

export const formatPrice = value => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);

export function assertCaption(text) {
  if (text.length > 2200) throw new Error('Legenda acima de 2200 caracteres');
  if ((text.match(/#[\p{L}\p{N}_]+/gu) || []).length > 30) throw new Error('Legenda com mais de 30 hashtags');
  if ((text.match(/@[\w.]+/g) || []).length > 20) throw new Error('Legenda com mais de 20 menções');
}

/** Linhas com dado não cadastrado são omitidas; as variações do modelo se alternam a cada publicação. */
export function buildCaption(state, car) {
  const templates = state.captionTemplates || DEFAULT_TEMPLATES;
  const variants = (car.model && templates[car.model]) || templates.default || DEFAULT_TEMPLATES.default;
  const published = state.jobs.filter(job => job.carId === car.id && jobFormat(job) !== 'story' && job.status === 'published').length;
  const values = {
    nome: car.name, modelo: car.model, ano: car.year, cor: car.color, descricao: car.description,
    km: typeof car.km === 'number' ? car.km.toLocaleString('pt-BR') : null,
    preco: typeof car.price === 'number' ? formatPrice(car.price) : null,
  };
  return variants[published % variants.length].split('\n').flatMap(line => {
    let missing = false;
    const text = line.replace(/\{(nome|modelo|ano|cor|descricao|km|preco)\}/g, (_, key) => {
      if (values[key] === null || values[key] === undefined || values[key] === '') { missing = true; return ''; }
      return String(values[key]);
    });
    return missing ? [] : [text];
  }).join('\n').slice(0, 2200);
}
