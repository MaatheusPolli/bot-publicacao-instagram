# Bot de publicação para Instagram

MVP local para cadastrar carros e mídias, planejar até 10 Stories por dia, além de feed, carrossel e Reels, publicar em rodízio, acompanhar histórico, pausar a operação e receber alertas. Há um modo de demonstração que simula a publicação.

## Demonstração local

Requer Node.js 24, `ffprobe` e `ffmpeg` no PATH. No PowerShell:

```powershell
$env:APP_PASSWORD = 'escolha-uma-senha-forte'
$env:DEMO_MODE = 'true'
npm test
npm start
```

Abra `http://localhost:3000`. Cadastre um carro, envie um JPEG pela página `/upload` ou cadastre uma URL HTTPS pública, e planeje os próximos sete dias. Use **Publicar demonstração agora** para executar uma publicação simulada e vê-la no histórico sem esperar pelo próximo horário. Os dados ficam em `data/state.json`, ignorado pelo Git. O servidor escuta somente em `127.0.0.1` por padrão.

## Feed, Reels e conteúdo

- **Feed e Reels** vêm desligados. Ao ligar, há no máximo uma publicação por dia e por formato, para o carro mais atrasado no intervalo (global ou por carro; 0 exclui o carro).
- **Horários perdidos:** publicação atrasada em mais de 2 horas (pausa, queda ou carro pausado) é cancelada, sem rajada ao retomar. Remover um horário cancela os Stories pendentes dele.
- **Carrossel:** marque de 2 a 20 imagens de feed do mesmo carro. As imagens agrupadas deixam de ser publicadas sozinhas.
- **Legendas:** modelos por nome de modelo do carro, montadas no momento do envio. Linhas com dado não cadastrado são omitidas.
- **Preço na arte:** mídias marcadas com preço (ou geradas pelo sistema) são bloqueadas quando o preço do carro muda.
- **Gerar conteúdo:** marque fotos enviadas como arquivo e gere arte (modelos `rodape` e `topo`) ou vídeo de 3 a 60 s. O som vem de `AUDIO_DIRECTORY`; use apenas áudio que você tem direito de publicar. Sem áudio, o vídeo sai em silêncio.
- **Importar pasta:** configure `IMPORT_DIRECTORY` com `<nome do carro>/story|feed|reel/arquivo`. Arquivos soltos viram Story e subpastas de `feed/` viram carrossel. Os originais não mudam e arquivos repetidos são ignorados.
- **Operação:** lembrete de Story com enquete, lista de publicações de vendidos para apagar no app, uso de armazenamento (`STORAGE_LIMIT_GB`), arquivamento de mídias de vendidos e métricas de publicações e falhas.

As artes usam a fonte de `FONT_FILE` (padrão: Arial no Windows, DejaVu na imagem Docker). No contêiner, `IMPORT_DIRECTORY` e `AUDIO_DIRECTORY` precisam apontar para pastas montadas como volume, que o `compose.yaml` não define.

## Publicação real

Configure `APP_PASSWORD`, `IG_USER_ID`, `IG_ACCESS_TOKEN`, `IG_TOKEN_ISSUED_AT`, `IG_TOKEN_EXPIRES_AT` e `TOKEN_ENCRYPTION_KEY` como variáveis de ambiente; não use `DEMO_MODE=true`. As datas do token devem estar em ISO 8601. A chave deve ter 64 caracteres hexadecimais e ficar fora do repositório. O token é renovado quando faltar até sete dias para expirar e tiver ao menos 24 horas de idade; a cópia renovada fica criptografada em `data/token.json`.

Para envio de arquivos pelo painel, configure `PUBLIC_BASE_URL` como a origem HTTPS pública que encaminha `/media/*` ao servidor. A Meta precisa alcançar essa URL. Também é possível cadastrar URLs HTTPS de mídias já hospedadas. O painel local deve ficar atrás de HTTPS e autenticação adicional antes de ser exposto à internet.

O cadastro por URL em modo real baixa e analisa o arquivo antes de aceitá-lo. Configure os hosts permitidos em `ALLOWED_MEDIA_HOSTS` ou use o host de `PUBLIC_BASE_URL`. Redirecionamentos são recusados.

Configure `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID` para alertas externos de falha. Sem esses valores, as falhas aparecem apenas no painel. A integração usa o método [sendMessage da Bot API](https://core.telegram.org/bots/api#sendmessage).

Antes de publicar na conta principal, siga [VALIDACAO_API.md](VALIDACAO_API.md) com uma conta de teste. O app e as permissões precisam ser configurados na Meta.

## Comportamento e limites

- O planejador cria até dez horários de Story por dia, em Brasília. Marcar um carro como vendido cancela jobs pendentes imediatamente.
- Alterações de pausa e horários são validadas antes de mudar o estado e revertidas se o salvamento falhar.
- Uma falha conhecida gera alerta e até três tentativas, separadas por cinco minutos. Se o resultado da publicação for incerto, o job fica em `needs_review` para evitar repetição automática. Após conferir no Instagram, use os botões de confirmar, tentar novamente ou cancelar.
- Uma interrupção enquanto um job está em processamento também exige revisão. Não há recuperação automática de um resultado que possa ter sido publicado.
- O envio valida extensão, tamanho, dimensões, codec, áudio, FPS e duração com `ffprobe`. O serviço local mantém os arquivos no disco; não há R2, D1 ou Cloudflare Workers.
- Se o salvamento do cadastro de mídia falhar, a referência é retirada do estado em memória; no upload, o arquivo também é removido.
- Antes de uma publicação real, o servidor consulta `content_publishing_limit`; quando a quota está esgotada, adia o job sem gastar tentativa.
- Há backup local diário verificável e um endpoint `/health`. A implantação opcional com contêiner, volume persistente e HTTPS está em [docs/deploy.md](docs/deploy.md).
- O teste de 70 Stories em sete dias é uma **simulação automatizada**. Nenhuma publicação real nem operação observada por sete dias foi executada neste ambiente, pois não há `.env`, conta de teste ou acervo de mídias disponível.
- O arquivo [PLANEJAMENTO.md](PLANEJAMENTO.md) continua com critérios de aceite reais. A implementação local demonstra o fluxo, mas não comprova esses critérios externos.

Execute `npm test` e `npm run check` para verificar o código.

Ao atualizar configurações, `times` deve ser uma lista de até dez strings no
formato `HH:mm`. Omitir o campo mantém os horários atuais; uma lista vazia os
remove. Valores nulos, booleanos e listas aninhadas são rejeitados antes de
alterar o estado ou salvar as configurações.

As verificações que dependem de configuração ou inspeção visual estão marcadas em [docs/pendencias-validacao.md](docs/pendencias-validacao.md).


O planejamento valida todos os horários antes de adicionar trabalhos e normaliza os instantes em UTC. Representações equivalentes do mesmo horário não geram duplicatas; um lote com horário inválido é rejeitado sem inclusão parcial.


## Importação em lote de URLs

No painel, selecione um arquivo JSON com uma lista de até 100 mídias (até 90 KB):

```json
[{"carId":"ID_DO_CARRO", "url":"https://exemplo.com/foto.jpg", "type":"story-image"}]
```

Use o ID de um carro disponível, obtido em `GET /api/state`. A API autenticada é `POST /api/media/import`, com corpo `{"media":[...]}`. A importação ignora combinações carId/url/type já cadastradas e salva o lote de uma vez. Erros de validação ou persistência não deixam inclusões parciais. Em modo real, mantém a validação de mídia e hosts permitidos já existente. O campo `type` aceita `story-image`, `story-video`, `feed-image` e `reel`. A análise das URLs ocorre sob o bloqueio de estado e pode atrasar outras operações durante o lote.
