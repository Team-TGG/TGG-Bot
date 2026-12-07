# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Comandos

```bash
npm start        # sobe o bot (node index.js) — mesmo que `npm run sync`. Produção.
npm run dev      # sobe sem efeito no servidor real (ver docs/modo-dev.md)
npm run dev:slash # idem, mas registra os slash commands (PUT sobrescreve a lista da guilda)
```

Não há suíte de testes, linter ou build. Verificação = rodar o bot e usar o comando no Discord.
Node >= 18 (usa `fetch` nativo), ESM (`"type": "module"` — todo import precisa da extensão `.js`).

`.env` obrigatório (não versionado): `DISCORD_TOKEN`, `DISCORD_GUILD_ID`, `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY` (ou `SUPABASE_ANON_KEY`), `BRAWLHALLA_API_KEY`.
Opcionais: `BRAWLHALLA_CLAN_ID` (default `'396943'` no código),
`BOT_ADMIN_USER_IDS` (IDs do Discord separados por vírgula/espaço; acesso admin no bot, nível 4),
`IA_PROVIDER` (`gemini` por padrão, `ollama` ou `openai`), `OLLAMA_MODEL` (default `qwen3.5:4b`),
`OPENAI_API_KEY`, `OPENAI_MODEL` (default `gpt-6-luna`), `OPENAI_REASONING_EFFORT` (default `none`),
`OLLAMA_BASE_URL` (default `http://127.0.0.1:11434`), `IA_TIMEOUT_MS` (20s Gemini, 60s Ollama),
`GEMINI_API_KEY` (obrigatória apenas com `IA_PROVIDER=gemini`), `GEMINI_MODEL` (default `gemini-3.5-flash-lite`),
`IGNORE_SSL_ERRORS=true` para desligar verificação TLS (uso local), `TICKET_CYCLE_SECONDS` (default 60,
piso 15) para o ciclo da fila por tickets. `win-ca` carrega os certificados do Windows.
O `.env` ainda tem `TGG_API_URL`, `TGG_API_KEY` e `GUILD_ACTIVITY_CHANNEL_ID` — sobras dos módulos removidos,
nenhum código lê essas três.

`npm start` **registra os slash commands na guild via PUT** ([src/slash/register.js](src/slash/register.js)),
liga a liberação de inativos que já contribuíram 5s depois do ready (tira cargo, avisa em log-guilda) e liga os crons.
Rodar isso localmente com o token de produção afeta o servidor real — use `npm run dev`, que pula os
quatro efeitos e imprime um quadro no boot dizendo o que foi desligado.

O modo dev **não** isola do servidor: o bot segue conectado à guilda real e comando que escreve no banco
escreve de verdade. E como dois processos com o mesmo token recebem os mesmos eventos, **pare o bot da VM
antes de subir local**, senão cada comando é respondido duas vezes.

## Arquitetura

### Queue ranqueada

`/queue` e `.queue [1v1|2v2]` mostram atividade estimada no top 500 BRZ, por aumento de partidas
entre leituras do ranking v0. O monitor de `rankedQueueRuntime.js` inicia só em produção e lê
ambas as modalidades a cada cinco minutos; `rankedQueueService.js` mantém sessões de dez minutos
sem atividade nova. O comando lê o cache, não consulta a API nem usa Discord Presence Intent.
Preserve `data/ranked-queue.json`, independente dos sorteios. Falhas de consulta devem aparecer
como dados indisponíveis/atrasados, sem confirmar uma fila vazia. [Uso e limites](docs/queue.md).

### Sorteios

`.sorteio` e `/sorteio` usam [sorteiosHandlers.js](src/handlers/sorteiosHandlers.js), com modais
de até cinco campos, seletor de público e prévia antes de publicar. Textos, botões, cor, banner e
miniatura são personalizáveis. Canal e cargo opcional (incluindo `@everyone`) ficam visíveis na
prévia; a menção é permitida somente na publicação inicial, conforme as permissões do bot no
canal escolhido. Abertura do slash não pode ser
deferida pelo adapter: a primeira resposta é `showModal`. O router recebe `sorteio_*` antes dos
modais genéricos. Criação/gerenciamento exigem staff; participação depende do público escolhido.

O domínio está em [sorteiosService.js](src/services/sorteiosService.js), o armazenamento privado
em [sorteiosStore.js](src/sorteiosStore.js) e a integração Discord/Supabase em
[sorteiosRuntime.js](src/services/sorteiosRuntime.js). Preserve `data/sorteios.json` e mantenha um
processo do bot. O agendador inicia só em produção, retoma prazos após reinício e salva resultados
antes de editar o anúncio. [Uso e recuperação](docs/sorteios.md).

### Dois caminhos de entrada, um só conjunto de handlers

Todo comando existe como prefixo `.comando` **e** como `/comando`, executando a **mesma função handler**:

- **Prefixo**: `messageCreate` em [index.js](index.js) → resolve alias em `COMMAND_ALIASES` → `commands[nome]`.
- **Slash**: `interactionCreate` em [src/interactions.js](src/interactions.js) → `commands[interaction.commandName]`
  → `runAsSlash()` de [utils/slashAdapter.js](utils/slashAdapter.js).

O adapter monta um **message-shim**: converte `interaction.options` em `args` posicionais e em um objeto
parecido com `Message` (`author`, `member`, `channel`, `mentions`, `reply()`). Consequências práticas:

- A assinatura de todo handler é `(message, args, client)` — nunca `(interaction)`.
- `reply()` usa `fetchReply: true` para devolver uma `Message` real, então `createMessageComponentCollector`
  funciona igual nos dois caminhos. Botões/menus **não** passam pelo router de `interactionCreate`;
  cada handler é dono do próprio collector. Modais são roteados por prefixo de `customId`, e os
  botões de `justificativa_*` também — decisão da staff pode demorar horas e o collector morre no
  primeiro restart, então o estado vive na tabela e o botão continua valendo depois de deploy.
- Quando o handler precisa de opções tipadas (número, canal, texto longo), ele testa `if (message.interaction)`
  e lê `message.interaction.options.getX(...)`, com fallback para parse de `args` no caminho prefixo.
  Ver `handleEditWarn`, `handleCadastrarMissao`, `handleEscrever`, `handleAddCoins`.

Adicionar um comando exige **três** edições: o handler no módulo correspondente, a entrada em `commands`
+ aliases em [src/commands.js](src/commands.js), e o `SlashCommandBuilder` em
[src/slash/builders/](src/slash/builders/) (`public.js` / `admin.js` / `economy.js`). Esquecer o builder
faz o comando existir só por prefixo. Limite de 100 slash commands por guild.

Três comandos existem **só por prefixo**, de propósito: `crz`, `wam` e `bam` (brincadeira/interno).
Não assuma que é esquecimento e não crie builder pra eles sem pedir.

Para saber quantos comandos existem, rode `node .claude/skills/checar/check.mjs` — **não confie nos
comentários de contagem** nos arquivos de builder, eles desatualizam a cada comando novo.

Os aliases incluem dezenas de typos e apelidos internos de membros (`.deiucu`, `.pizzolho` → `daily`).
Isso é intencional, não sujeira — não "limpe" sem pedir.

As aliases do `.daily` **compradas na loja** não ficam aqui: moram em `tgg_coins_daily_aliases`
(alias + `discord_id` e nome de quem comprou), carregadas no boot por
[src/dailyAliases.js](src/dailyAliases.js) e consultadas no `index.js` quando o `COMMAND_ALIASES` não
acha. O item da loja é o de `type = 'DAILY_ALIAS'`: o bot pede a palavra, grava e só então cobra.
As 25 que eram comentário `// Nome` em `commands.js` foram migradas para a tabela (23/10/2026);
Brraga, Korch, Wamaala e Kay ficaram com `discord_id` vazio, sem cadastro que batesse.

### Camadas

| Camada | Arquivos | Papel |
| :-- | :-- | :-- |
| Entrada | [index.js](index.js), [src/interactions.js](src/interactions.js) | login, rate limit 5s/usuário (staff isento), permissão de canal, try/catch global |
| Roteamento | [src/commands.js](src/commands.js) | mapa alias → nome → handler |
| Handlers | [src/public.js](src/public.js), [src/admin.js](src/admin.js), [src/tggCoinsCommands.js](src/tggCoinsCommands.js) | um handler por comando, monta embeds e collectors |
| Lógica de apoio | [src/handlers/](src/handlers/) | ramos de compra (`buyHandlers`), cálculo de missões, quiz — extraído dos handlers grandes |
| Dados | [src/db.js](src/db.js), [src/tggCoins.js](src/tggCoins.js), [src/guild.js](src/guild.js), [src/moderation.js](src/moderation.js) | acesso Supabase — handler novo deve passar por aqui (o `admin.js` ainda tem 3 chamadas diretas legadas) |
| APIs externas | [src/brawlhalla.js](src/brawlhalla.js), [src/nicknameSync.js](src/nicknameSync.js) | Brawlhalla API (stats, clã, guild points) |
| Sincronização | [src/discord.js](src/discord.js) | mapas de cargo e a lógica de aplicar cargos por rank/ELO |
| Agendamento | [src/scheduler/cron.js](src/scheduler/cron.js), [src/services/](src/services/) | crons e loops de fundo |
| Config | [config/index.js](config/index.js), [config/emojis.js](config/emojis.js) | IDs de cargo/canal, emojis customizados |
| Idioma | [src/i18n/](src/i18n/) | tradutor por cargo (EU/NA em inglês) e as traduções — ver [Idioma por cargo](#idioma-por-cargo-pten) |

### Permissões (três mecanismos independentes)

1. **Canal** — `checkChannelPermission` / `checkInteractionChannelPermission` em
   [utils/permissions.js](utils/permissions.js): allowlist de canais e categorias em código.
   Admins/officers passam em qualquer canal. No caminho prefixo a mensagem barrada é apagada.
2. **`adminOnly(handler)` / `leaderOnly(handler)`** — wrappers que checam o **banco** (`users.role` =
   `admin`/`officer` e `active`), não os cargos do Discord. Quase todo handler em `admin.js` é
   `export const handleX = adminOnly(async (message, args, client) => {...})`.
3. **`hasPermission(member, nível)`** — hierarquia por cargo do Discord (`ROLE_HIERARCHY`,
   1=assistant/helper … 6=leader), usada *dentro* dos handlers para graduar ações (warn exige 2,
   ban exige 3). `assistant` e `helper` dividem o nível 1 de propósito — `getMemberLevel` usa
   `Math.max`, então empate não é problema.

`LEADER_ID` e `ALLOWED_USER_IDS` são IDs fixos no código. `ALLOWED_USER_IDS` está marcado como deprecated.

`BOT_ADMIN_USER_IDS` é a exceção explícita do operador para administradores do bot. Os IDs configurados
passam em `isAdmin` e têm nível mínimo 4 em `getMemberLevel`, mesmo sem cargo de staff. Cargos mais altos
continuam valendo, e `leaderOnly` mantém sua checagem independente. A lista vazia preserva as regras
anteriores. Essa configuração só afeta as checagens internas; a visibilidade dos slash commands ainda
segue as permissões do Discord. Use o prefixo `.` se o Discord não exibir um comando restrito.

### Idioma por cargo (pt/en)

Quem tem o cargo **EU** ou **NA** recebe o bot em inglês; o resto, em português (pedido do usuário,
14/09/2026). Os IDs ficam em `idiomas` na [config](config/index.js). É por cargo e não pelo idioma do
app do Discord porque a mensagem de prefixo não traz idioma nenhum. Por enquanto passam por aqui o
`.profile` (e o `.limpar-perfil`) e a **DM de inatividade** — a da marcação da quarta 06:10
([weeklyInactiveService.js](src/services/weeklyInactiveService.js)), em `en/inatividade.js`
(decisão do usuário, 23/09/2026). Era uma segunda DM, a do lembrete, até ele virar só ping no
canal (21/10/2026). O **aviso no canal dos inativos continua em português** — é uma mensagem só para a lista inteira, e mensagem de canal não tem como
seguir o cargo de cada um. A intenção é levar o resto dos comandos, um de cada vez.

**A chave é a própria frase em português.** O código continua legível e português não tem dicionário:

```js
const t = tradutor(message);   // message (o shim do slash também serve), interaction, GuildMember ou 'pt'/'en'
createErrorEmbed(t('Membro inválido'), t('<@{id}> não é membro ativo da guilda.', { id }));
```

Em português sai a frase como está; em inglês, a tradução de [src/i18n/en/](src/i18n/en/), um arquivo por
assunto no formato `{ 'frase em português': 'English phrase' }`. Arquivo novo entra no `TRADUCOES` de
[index.js](src/i18n/index.js); `en/comum.js` guarda o que vários comandos repetem (acesso negado, canal
errado, erro interno). `t.idioma` diz qual idioma saiu e `t.numero(n)` formata no padrão dele (1.000 × 1,000).

Levar um comando antigo para os dois idiomas é: pôr `const t = tradutor(message)` no começo do handler,
envolver cada frase em `t(...)` e escrever o inglês em `en/`. Frase sem tradução **não quebra** — sai em
português e loga `[I18N]` uma vez.

O preço da frase como chave: **mudou o português, a tradução se solta** e a frase volta a sair em português.
A checagem estática pega isso — lê todo `t('...')` do código e lista o que não tem inglês. Para ela
enxergar, a frase dentro do `t()` tem que ser um texto só, sem `+` nem `${}`: frase longa fica numa linha
longa. Frase que chega por variável (`t(estilo.nome)`, nome de tier e de categoria) passa sem conferência,
e quem avisa é o `[I18N]` no log. Plural que muda a frase vira duas frases (`'{n} dia'` e `'{n} dias'`), e
tradução pode ser função quando o português resolve com "(s)" e o inglês não.

Decisões de quem vê o quê, que valem como modelo:

- **Resposta** vai no idioma de quem usou o comando ou clicou no botão.
- **O que fica no canal para todos** (o cartão do `.profile`) vai no idioma de quem pediu, e esse idioma
  é gravado no `customId` dos botões. Sem isso, o dono clicar em "Vitrine" num cartão pedido por outra
  pessoa redesenharia o cartão no idioma do dono. Cartão antigo, sem o sufixo, fica em português.
- **DM** vai no idioma de quem recebe (a DM do `.limpar-perfil`, não o de quem limpou).
- **Log e aviso de staff** em log-guilda continuam em português; log de console, em inglês.
- **Descrição de slash command** não tem como seguir o cargo: a lista é montada pelo Discord antes de o
  bot saber quem é. Ela usa `setDescriptionLocalizations` (idioma do app), como o `/profile`.

Nome e descrição das insígnias moram no **catálogo**, no campo `en` de cada entrada, e não num
dicionário: renomear uma insígnia continua sendo editar uma entrada só.

### IDs hardcoded

Cargos, canais e categorias vivem como strings literais em [config/index.js](config/index.js),
[src/discord.js](src/discord.js) (`ROLE_MAP`, `SYSTEM_ROLES`, `ELO_ROLES`) e
[utils/permissions.js](utils/permissions.js).
Ao adicionar um cargo/canal, coloque em `config/index.js` e importe; não espalhe literais nos handlers.

Os tiers de ELO **Bronze e Tin** em `ELO_ROLES` leem env vars que não existem e caem em `''`, então
`syncMemberEloRoles` os pula. **Isso é decisão do usuário (jul/2026): esses elos não são considerados na
guilda.** Não é bug e não deve ser "corrigido" — deixe as entradas onde estão.

### Sincronização de cargos

`runSync` (rank pelo `users.role`) e `runEloSync` (cargo de ELO pelo maior peak entre 1v1/2v2/3v3) iteram
membro a membro, `guild.members.fetch` individual, e **zeram a flag `need_update`** ao final de cada usuário.
Daí existirem dois pares de getters em `db.js`: `getUsers`/`getUsersWithElo` (só `need_update = true`, usados
no cron horário) e `getAllUsers`/`getAllUsersWithElo` (todos os ativos, usados no full sync das 3h e no `.sync-all`).

Contas alt são resolvidas por `alt_ids` → `resolveBrawlhallaId()`, com cache em memória carregado uma vez
por `loadAliases()`. Estatísticas de uma alt específica precisam de `fetchPlayerStatsNoResolve`.

### Semana de missões

A semana começa **quinta-feira 06:00** (`getMissionWeekStart`) e termina na quarta seguinte. A referência de
inatividade é outra: `getLastWednesdayReference` (quarta retrasada). Essas duas âncoras aparecem em quase toda
query de conquista/missão/inatividade — usar a errada zera o progresso da semana silenciosamente.
Todos os cálculos de data usam o fuso local do processo; os crons declaram `timezone: 'America/Sao_Paulo'`.

### A arte das missões

[src/services/missoesImagem.js](src/services/missoesImagem.js) monta o PNG do post colando quatro
prints do jogo sobre um fundo fixo, tudo em [assets/missoes/](assets/missoes/). **O nome do arquivo
é o slug do `TEMPLATES`** (`ouro-2v2.png`), e é só isso que liga missão a imagem — não há tabela
de-para. Print novo entra com o nome certo e funciona.

Três coisas que parecem defeito e não são:

- **O card do slot 1 vem com o botão destacado** (`INICIAR LOBBY` em ciano/rosa). É a seleção
  padrão que o jogo dá ao primeiro card ao abrir a tela, não mouse por cima: medido em 12/08/2026,
  11 dos 12 prints do slot 1 têm o destaque e nenhum dos 6 dos outros slots tem. Print do slot 1
  **sem** destaque é que está fora do padrão.
- **A arte mostra o primeiro tier e o texto do post o último.** O card diz "Alcance a onda 4" e a
  descrição diz "onda 20"; o alvo da imagem é 500 e o do texto, 16. Não existe print "certo" — o
  tier avança durante a semana. Decisão do usuário (12/08/2026): a imagem é ilustração, o texto
  carrega a informação.
- **O passo entre os slots (420) é menor que a largura do card (462).** Os cards são paralelogramos
  que se encaixam; a sobra de um entra no vão do vizinho.

O recorte de cada card é medido em execução (`trim` do sharp), não fixado numa tabela, justamente
para o usuário poder reexportar um print sem ninguém remedir coordenada.

### `player_weekly_info` — nunca sobrescrever

A linha de base semanal de cada conta é gravada por um **cron do site TGG (fora deste repo), a cada 15 min**,
que só insere se não existir. O bot também escreve nela via `ensurePlayerWeeklyInfo`
([src/tggCoins.js](src/tggCoins.js)), chamada por `.entrou` e `.add-account`. Regras a manter:

- Só `insert` quando ausente. Nunca `update`/`upsert` — as conquistas comparam inicial × atual, e sobrescrever
  zera ou paga progresso indevidamente.
- Convenção do cron: `initial_elo_1v1` = 0 quando não há partidas, mas `initial_elo_2v2`/`initial_elo_3v3` = **1200**.
- `games` = `stats.games`; `guild_xp` = `clan.personal_xp`; `guild_points` = `personal_points` da API nova.

### Tipos de conquista (`tgg_coins_achievements.type`)

`ELO`, `WINS`, `GAMES` e `CONTRIBUICAO`. As linhas nascem no cron da quinta 06:00 (ver abaixo) ou à
mão no painel do site; `WINS` só existe pelo painel. Cada tipo tem uma entrada em `typeConfig` ([src/handlers/tggCoinsHandlers.js](src/handlers/tggCoinsHandlers.js))
e um ramo em `checkMissionCompletion` ([src/tggCoins.js](src/tggCoins.js)) — tipo novo exige os dois.
`getTypeConfig` normaliza acento e caixa, então `CONTRIBUIÇÃO` e `contribuicao` resolvem igual.

`CONTRIBUICAO` = guild points ganhos na semana, medidos como `personal_points` atual menos
`player_weekly_info.guild_points`. O `mode` é só rótulo (ex.: `Guilda`), não passa por `getModeFields`.
Conta alt só entra se estiver na guilda da TGG (compara `guild_id` com `BRAWLHALLA_CLAN_ID`), nos dois
lados da conta.

**Base 0 tem dois significados** e a diferença é o `join_date`: quem entrou na guilda **durante a semana**
começou do zero de verdade e o progresso conta normal; para quem já estava na guilda, 0 quer dizer *base
não registrada* — aí o progresso não é calculado, porque somar contra 0 leria o acumulado inteiro (dezenas
de milhares) como ganho da semana e pagaria a conquista na hora. Medido em 05/08/2026: 20 membros ativos
nessa situação, 9 deles passariam de um alvo de 10k instantaneamente.

**O valor atual sai de `/v1/guild/members` (rota em lote), não de `/v1/player/guild`.** Uma chamada com
cache resolve todas as contas, e a rota individual devolve **404 intermitente** quando é chamada conta a
conta — num lote de 77 consultas seguidas ela falhou na maioria, inclusive para membros que respondem
normalmente quando consultados sozinhos. É a explicação mais provável para os zeros em `player_weekly_info`,
já que o cron do site percorre centenas de contas por essa rota a cada 15 min. `ensurePlayerWeeklyInfo`
também usa o lote primeiro, caindo na rota individual só para conta fora da guilda (alt).

O mesmo vale para `/v1/player/stats` e as demais rotas por conta, e piora com concorrência: 32
chamadas simultâneas deram 18× `502` (02/09/2026). Varredura conta a conta precisa repetir o `404` antes
de aceitar, refazer em série quem sobrou e manter poucas chamadas em voo — o padrão está em `lerApi`
([src/services/insigniasLeitura.js](src/services/insigniasLeitura.js)).

### Contribuição da semana: MVP e inativação

As duas rotinas leem o **mesmo** número, de [src/services/contribuicaoSemanal.js](src/services/contribuicaoSemanal.js):
guild points atuais (rota em lote `/v1/guild/members`) menos `player_weekly_info.guild_points` da
semana de missões. Alt não entra — as duas medem a conta que está na guilda. Quem não pôde ser
medido volta com `motivo` (`SEM_BASE`, `BASE_ZERADA`, `FORA_DA_GUILDA`) em vez de sumir: 0 e "não
sei" são coisas diferentes, e tratar os dois como 0 daria MVP a quem não jogou e inativaria quem jogou.

O `.lb-guilda` lê o mesmo número (ordenação e embed em
[src/handlers/publicHandlers.js](src/handlers/publicHandlers.js)), filtrando `FORA_DA_GUILDA`: mostra quem tem cadastro **e** está na guilda do jogo. A rota devolve 643
contas (11/08/2026) mas a base semanal só existe para as cadastradas — sem o filtro, dois terços da
lista seria `—`. Registro incompleto da API (sem `rank`/`join_date`/`guild_points`, 38 das 643) vira
`points: null`, que o cálculo continua lendo como 0 e o leaderboard mostra como `—`. Desde 02/09/2026
a rota devolve o plantel atual, com cerca de um dia de atraso para quem sai (204 contas em 13/09, 9
delas com saída registrada no mesmo dia): o filtro continua certo, mas os números acima são de quando
ela misturava ex-membros.

O `.lb-guilda` também marca com 🏅 quem está elegível ao MVP, chamando `selecionarMvpsDasLinhas`
(a parte pura de `calcularMvpsDaSemana`, extraída para os dois lados usarem a mesma regra em vez de
recopiar o ranking). É prévia da quarta: mesma ordenação, mesmo `ocupaVaga`, mesmo fechamento na
última vaga — inclusive o efeito de officer que aparece depois do corte ficar de fora.

**MVP (quarta 06:00)** — cargo `weeklyMvp.roleId` para os 14 primeiros. Staff recebe sem ocupar
vaga; a contagem fecha quando a 14ª vaga é preenchida, então officer que aparece depois fica de
fora. Staff aqui é quem é staff em **qualquer** das duas fontes (`users.role` **ou** o `rank` do
jogo): medido em 08/08/2026, 6 pessoas divergiam entre as duas, nas duas direções.

A mesma lista, staff incluída, vai para `weekly_mvp_history` (Destaque e Dinastia do `.profile`)
com `week_start` = a quinta que abriu a semana, **antes** do cargo: o MVP é decidido pelo ranking, e
um cargo que falha não pode deixar a semana de fora, porque semana faltando quebra a Dinastia de
todos. Rodar de novo espelha a lista nova, como o cargo.

**Prêmio do top 3** — a mesma rodada paga 250/200/150 TGG Coins (`weeklyMvp.premios`) para as três
maiores contribuições, no formato do `.addcoins`: transação de tipo `TOP 1 SEMANA 13/08/2026` mais o
saldo somado. Aqui é o **ranking puro, staff incluída** (decisão do usuário, 18/08/2026) — ao
contrário das vagas do cargo, onde staff aparece sem ocupar lugar; por isso a colocação do prêmio é
o índice na lista, não o campo `posicao`. A semana no tipo é a **trava contra pagamento duplo**: o
cargo pode ser reaplicado à vontade, moeda não. Quem já recebeu qualquer prêmio daquela semana é
pulado, mesmo que o ranking tenha virado entre duas rodadas. Cargo, prêmio e anúncio falham
separado, e o 💰 do embed só sai para quem ficou mesmo com as moedas.

**Inativação (quarta 06:10)** — grava em `weekly_inactive_players`, aplica o cargo de inativo,
manda DM e avisa no canal. Substitui a página `relatorio_inativar.php` do site, que media **XP**
(sistema antigo) e não contribuição.

> **Avisos de inatividade pausados (06/12/2026).** `inactivePlayers.messageEnabled = false` desliga
> todo aviso automático desta área: DM da marcação, ping diário no canal dos inativos, chamada da
> staff no domingo e anúncios em log-guilda (`saíram da lista` / `não consegui mandar DM`). A rotina
> continua fazendo o trabalho de bastidor: calcula a semana, grava a lista, aplica e remove o cargo
> de inativo, e o `.active` segue funcionando no canal dos inativos. Religar = voltar a flag para
> `true` em [config/index.js](config/index.js).

**Tolerância na inativação**: o corte é `LIMIAR_INATIVACAO` (mínimo menos `TOLERANCIA_INATIVACAO`,
hoje 3% → 970), não os 1.000 cheios. É folga para erro de leitura da API de guild points: o desvio
normal é de 1 a 10 pontos, mas em 08/2026 um membro com 1.020 foi lido como 902. Começou em 10% e
o usuário fechou em 3% depois de três semanas conferindo a leitura (02/09/2026): 30 pontos cobrem o
desvio que aparece na prática, e a folga larga poupava quem simplesmente não jogou.
A **regra continua sendo 1.000** — é o que a DM, o anúncio e o lembrete de domingo
cobram; a folga só decide quem é marcado. Quem cai nela vira `poupados` com motivo `TOLERANCIA`, e a
prévia do `.inativar` mostra a contagem. O lembrete de domingo passa `limiar: CONTRIBUICAO_MINIMA`
de propósito: lá o objetivo é empurrar para fora da fronteira, não poupar.

**A medição só vale entre quarta 06:00 e quinta 06:00.** Antes o número é parcial; depois,
`player_weekly_info` já virou para a semana nova e a conta dá ~0 para todo mundo — rodar numa
quinta de manhã inativaria a guilda inteira. `semanaFechada()` trava as duas pontas com uma
condição só, e vale para o cron e para o `.inativar`.

**Blindagem** (`inactivity_shields`): quem nunca é inativado. Officer e admin não precisam de linha
— são pulados pelo `users.role`. Membro específico entra por insert manual no Supabase (`weeks`
nulo = permanente). O `.justificativa <motivo> <semanas>` do membro cria a linha como `pendente`,
que **não protege nada** até um officer/admin aprovar pelos botões no canal de log-guilda.

O pedido vai com um **dossiê** para a staff decidir sem rodar `.scan`: contribuição da semana
(tirada de `calcularContribuicaoSemanal()`, o mesmo número que decide a inativação — ler de outra
fonte faria o embed discordar da quarta-feira), jogos totais e da semana, e o resumo do histórico
de inatividade. Fonte que falha vira "indisponível" no campo, nunca erro no pedido. O botão
`📋 Justificativas` abre a lista completa em mensagem efêmera, paginada; como a mensagem do pedido
vive por horas, a página vai no `customId` (`justificativa_histpg_<pedido>_<página>`) e cada clique
é consulta nova — **não use collector aqui**, ele morre no primeiro restart.

**A DM sai uma vez só, na marcação da quarta 06:10.** Depois disso quem cobra é o **lembrete
diário das 12:00** ([inactivePlayers.js](src/services/inactivePlayers.js)), só com ping no canal
dos inativos — decisão do usuário (21/10/2026): eram ping e DM de 3 em 3h, e a mesma pessoa era
cobrada no privado várias vezes por dia pela mesma semana. É cron e não intervalo porque o
intervalo disparava no boot, e cada restart pingava a lista de novo. A **liberação** de quem já bateu
o mínimo continua de 3 em 3h (e antes de cada lembrete): ela não pinga ninguém, e o cargo de
inativo não pode ficar 24h em quem já se resolveu.

**DM da marcação que não chegou é dita em voz alta**, num embed à parte em log-guilda, sem ping,
e grava `dms_falhadas = 1`. DM fechada é o caso em que a cobrança automática não serve para nada
— a pessoa é pingada num canal que talvez nem abra; dizer isso passa o trabalho para a staff, que
chama no privado do jeito que um bot não consegue, e evita remover alguém por um silêncio que
nunca foi escolha dele.

**O `.active` mostra o histórico na própria resposta**: quantas justificativas a pessoa já deu e,
a partir de 2, há quantas semanas seguidas (pedido do usuário, 21/10/2026). A saída automática
por contribuição não conta como justificativa, e a sequência para na primeira semana em que ela
não esteve na lista ou não justificou.

### Faixa baixa de contribuição (quarta 06:20)

[contribuicaoNaFaixa.js](src/services/contribuicaoNaFaixa.js) é **o outro lado da régua**: a
inativação pega quem ficou abaixo de 1.000 numa semana, isto pega quem fica entre
`contribuicaoNaFaixa.minimo` e `.maximo` (1.000 e 2.000) por `.semanas` (3) seguidas e por isso
nunca é pego. Sozinha, cada uma dessas semanas é um número que ninguém questiona; juntas, são o
padrão que a staff precisa ver. O alerta não pune nada — marca `@Officer` para **conversar**, e diz
que o ticket é aberto em suporte (`.suporteChannelId`).

Por isso o embed traz **jogos e contribuição de cada semana**: quem jogou muito e pontuou pouco é
conversa diferente de quem mal apareceu, e sem os dois o officer teria que rodar `.scan` em cada um
antes de saber qual dos dois está olhando.

**As três semanas não são medidas do mesmo jeito**, e não dá para uniformizar:

- A que **acabou de fechar** sai de `calcularContribuicaoSemanal()` — leitura viva, porque a base
  da semana seguinte só existe na quinta. É o que fixa o horário: dentro da janela quarta 06:00 →
  quinta 06:00, a mesma de `semanaFechada()`.
- As anteriores saem de `player_weekly_info`: contribuição é a base da semana seguinte menos a
  dela, e jogos é `final_games - games` **na mesma linha** (`final_games > 0` é o que diz que a
  semana chegou a fechar — mesma guarda do `.scan`).

**Semana que não pôde ser medida desclassifica o membro**, nunca conta como 0: acusar alguém de um
padrão de três semanas com uma em branco é acusar por falta de dado. Quem entrou há menos de três
semanas cai fora por consequência, que é o certo.

Duas armadilhas já tratadas:

- **`week_start` chega do Postgres como `2026-09-03T06:00:00`** e `getMissionWeekStart()` monta
  `2026-09-03 06:00:00`. A consulta casa os dois sem reclamar; quem não casa é o `Map` em memória,
  e o sintoma é um alerta que nunca acha ninguém, sem erro no log. `chaveDaSemana()` normaliza os
  dois lados. As outras rotinas escaparam porque filtram a semana no SQL e indexam só por conta.
- **`games` em 0 é base não registrada**, como o `guild_points` zerado: quem está na guilda há
  semanas tem milhares de partidas, então subtrair de 0 lê a carreira inteira como a semana —
  medido em 23/09/2026, um membro saiu com 19.250 jogos numa semana.

**Contribuição é só da conta da guilda, jogos somam todas as contas vinculadas** — as duas
tabelas, `alt_ids` (`.corrigir-id`) e `tgg_coins_achievements_alts` (`.add-account`), por
`getContasVinculadasEmLote`. Não é inconsistência: quem pontua é a conta que está na guilda, mas
jogo é jogo em qualquer conta, e quem passou pelo `.corrigir-id` joga numa e pontua em outra.
Medido em 23/09/2026: ST4RKINHO- e DABLIUU_NickzZz apareciam com **0 jogos** em três semanas
seguidas ganhando 1.000+ pontos, porque o `games` da conta da guilda está congelado; somando a
vinculada viram 6/52 e 190/111. Decisão do usuário. Conta sem base utilizável na semana **não
entra na soma** em vez de contar 0 — alt vinculada depois simplesmente não tem linha.

Jogos são medidos **depois** do filtro e só para quem entra no embed (`maxLinhas`): levantar as
contas e ler a API de 197 membros para usar as de uma dúzia é trabalho jogado fora, e a rota por
conta falha calado em rajada. **A semana corrente é tudo ou nada** — se qualquer conta com base
utilizável não puder ser lida, a semana vira `—`, porque somar só as que responderam mostraria
menos jogos do que a pessoa fez, e "jogou pouco" é a leitura que o officer não pode tirar errada.
A rodada **não** é abortada: contribuição já está medida e o alerta sem jogos ainda serve. O
`[FAIXA]` loga quantos membros ficaram sem leitura, senão não dá para distinguir "ninguém jogou"
de "a API estava fora" (medido em 23/09/2026: 16 de 17 em `503`).

São **dois membros por linha**, e isso exige um truque: campo `inline` sozinho empacota **três**
por linha, não dois. Um campo de largura zero (`​`, não-inline) fecha a linha depois de cada
par, e é o único jeito de fixar duas — o Discord não tem controle de colunas. Ele vai **entre** os
pares, nunca no fim, senão sobra uma faixa vazia embaixo. Consequência no teto: cada membro gasta
1,5 dos 25 campos do embed, daí `maxPorEmbed` (10).

A lista é **quebrada em vários embeds na mesma mensagem**, nunca cortada: lista que cabe num embed
só é coincidência, não regra. O teto de `maxLinhas` (30) sai dos **6.000 caracteres somando todos
os embeds**, com ~160 por membro. A menção vai na primeira linha do campo porque é por ela que o
officer chega na pessoa; o apelido do jogo sozinho não dá para clicar.

O alerta **fica calado quando não há ninguém** — ao contrário do resumo da inativação, aqui a
semana normal é a vazia, e um embed toda quarta treinaria a staff a não abrir o canal.
`montarAlerta` ainda sabe montar a lista vazia e aceita `comPing: false`: é por onde uma prévia
entra, se um dia fizer falta. Existiu um `.faixa-baixa` para conferir o embed com dados reais antes
do primeiro cron, e ele foi removido depois do teste (23/09/2026) — não é comando esquecido.

**Chamada da staff (domingo 06:00)** — `avisarRemocaoDeInativos`
([avisoRemocaoInativos.js](src/services/avisoRemocaoInativos.js)) posta no **canal dos inativos**
quem continua marcado, com quantos avisos cada um já ignorou, pingando **só** `@Officer`
(`inactivePlayers.removalNotice.officerRoleId`). Os listados não são pingados: já levam ping
todo dia e a mensagem é sobre eles, não para eles. Domingo e não quarta porque a semana ainda não
fechou — três dias de conversa ainda salvam a vaga. E no canal dos inativos, não na log-guilda,
porque é onde a conversa com essas pessoas acontece.

A contagem sai de `avisos_enviados` e `dms_falhadas`, duas colunas de `weekly_inactive_players`
que **o bot escreve**: `avisos_enviados` sobe a cada lembrete diário, e `dms_falhadas` é gravada
uma vez, na marcação, porque é a única DM da semana.

São contadores de verdade, e não `(agora - created_at) / intervalo`, porque o número é a
justificativa para tirar alguém da guilda: derivar do tempo contaria como tentativa todo ciclo em
que o bot esteve fora do ar, e mentiria a favor da remoção. Sem as colunas (`42703`) a leitura
loga o SQL que falta e devolve `null` — as duas rotinas seguem sem contar, porque deixar de
avisar a lista inteira por causa de um contador seria pior. Ler-somar-gravar aqui é seguro, ao contrário da pontuação dos tickets:
ninguém digita esses dois números no Supabase, e o update é agrupado pelo valor final, então a
lista inteira vira ~2 requisições. `dms_falhadas > 0` é o que marca 📪 na lista de domingo:
aí o silêncio não é resposta, é canal fechado.

Os avisos automáticos de missões, MVP, inativação, duelo e pedido de blindagem vão todos para
**log-guilda** (`1536704688689516624`), para não misturar log com chat. A única saída que também
vai para fora dali é o **post das missões em guild-updates** (`1451542963854508227`) — o aviso em
log-guilda continua existindo do mesmo jeito, com o link de correção; o post é outro público
(a guilda, com ping do `@TGG`) e não substitui o aviso. Os botões de
`justificativa_*` não passam pela allowlist de canal (só `isChatInputCommand` passa), então mover
o pedido de canal não quebra a aprovação. O canal dos inativos (`inactivePlayers.channelId`)
continua sendo outro — é onde o lembrete diário é postado e o único lugar onde `.active` funciona.

### Loja (`.shop` / `.buy`)

As categorias saem de `getCategory(type)` ([tggCoins.js](src/tggCoins.js)): `ROLE*` → Cargos,
`SERVICE` → Serviços, `COACH` → Coaching, o resto → Geral. O `.buy` usa o `shopState` salvo pelo
`.shop` (TTL de 2 min); item `COACH` tem handler próprio porque o preço varia por coach escolhido.

`loja.coachingEnabled` ([config/index.js](config/index.js)) desliga a categoria Coaching: ela some
do seletor e do título, e o `.buy` recusa item `COACH` mesmo com estado salvo antes do deploy. Os
preços e coaches continuam em `tgg_coins_coach_prices`/`tgg_coins_coachs` — religar não perde nada.

### Cargos personalizados

O item `CUSTOM_ROLE` da loja cobra e grava um **crédito** em `tgg_coins_custom_roles` (`role_id`
nulo); o cargo nasce do modal do botão "Criar meu cargo" — nome, cor, segunda cor (degradê) e ícone
por upload. Crédito em vez de criar na compra porque o modal precisa de um clique depois do `.buy`, e
fechar o modal sem querer não pode perder 4.500 moedas: o `.cargo` mostra o botão de novo. O
cargo é criado **logo abaixo do separador `=- Custom -=`** (`cargosPersonalizados.separadorRoleId`).

Só o dono (`owner_discord_id`) edita, dá e tira — conferido no banco a cada clique, então o painel
pode ser aberto por qualquer um sem risco. Dar põe no `tgg_coins_inventory` da pessoa e equipa com a
mesma regra do `.inv` (uma cor por vez); tirar apaga dos dois. Nome só barra link (decisão do usuário,
31/10/2026: palavrão faz parte da graça dos cargos). Roteado pelo prefixo `cargoperso_` em
[interactions.js](src/interactions.js), sem collector, para o painel sobreviver a restart.

O backtrack de 31/10/2026 casou cada compra antiga com o cargo criado no mesmo minuto (a data sai
do snowflake do cargo): 7 donos. Três compras sem cargo que batesse viraram crédito (dead_49,
meme_d13w, ailette). Iluminado, Infiltrado, luv sic, Esse gajo e um rabolho, Pedinte, Devedor,
amor do kin e ULTRA LÍDER ficaram **sem dono de propósito** — são cargos de brincadeira ou da staff.

### Hall da vergonha

`.warn`, `.mute`, `.kick` e `.ban` postam a punição no 🔕｜hall-da-vergonha (`hallDaVergonha.channelId`)
por [hallDaVergonha.js](src/services/hallDaVergonha.js), no lugar do Apolo. O post mostra **só quem
tomou** — nunca quem aplicou (decisão do usuário, 19/10/2026). O limite é de **2 warns**
(`LIMITE_WARNS`, 28/10/2026): o 1º só registra, o 2º bane, e o ban automático posta também. Ficam de
fora o mute da loja, o `.crz` e `.mute` acima de 60 dias (brincadeira da staff, não punição) e os desfazeres (`.unmute`, `.unwarn`, `.edit-warn`): o canal é vitrine, não log. Post que
falha só loga; a punição já foi aplicada.

### Boas-vindas no #joins

`guildMemberAdd` → [boasVindas.js](src/services/boasVindas.js) manda `Bem-vindo(a), @membro!` com a
imagem que o Apolo fazia: fundo em `assets/boasvindas/fundo.png`, título, avatar e username. As medidas
foram tiradas da imagem do Apolo (800×500) e conferidas sobrepondo as duas. A única diferença pedida é a
faixa do nick, que acompanha a largura dele em vez de ser fixa. As fontes são Liberation Sans e Serif,
que têm as medidas de Arial e Times (as do Apolo) e vêm no repo porque a VM pode não ter fonte nenhuma. O
listener roda **também em dev**: com a VM parada, quem entra ainda precisa ser recebido. Se o desenho
falhar, a mensagem sai sem imagem.

**Cargo de fila de espera** (`tickets.filaDeEsperaRoleId`): quando alguém ganha o cargo,
[filaDeEspera.js](src/services/filaDeEspera.js) faz ghost ping no entrar-na-guilda (manda a menção e
apaga) e manda DM com o canal e o vídeo do `.video-guilda` — o link vai numa mensagem à parte para o
Discord mostrar o player. DM fechada só loga: o ping já levou a pessoa ao canal. Roda nos dois modos,
como as boas-vindas. O `members.fetch()` do boot existe por isso: sem o membro no cache o
`GuildMemberUpdate` não é emitido.

### Fila de espera por tickets

Os canais são criados pelo **Ticket Tool** (bot de terceiros) na categoria `cards`
(`1460768037518180352`). O bot não os cria e só apaga um caso, o ticket sem resposta do autor em
24h (ver abaixo) — no resto ele observa, pontua e ordena.

**Quem abriu o ticket** sai das *permission overwrites* do canal: o Ticket Tool dá acesso ao autor
com uma overwrite individual, e tirando bots e staff sobra ele. Medido em 14/08/2026: resolveu
todos os tickets abertos, sem uma divergência. Tópico do canal e primeira mensagem existem como
plano B em [ticketQueue.js](src/services/ticketQueue.js) e o `.scan-tickets` mostra os três lado a
lado — a primeira mensagem só é lida quando a overwrite não fecha sozinha, porque custa uma
requisição por canal.

**Pontuação** (`ticket_activity`, view `vw_ticket_pontos`):

```
(mensagens_iniciais + mensagens_contadas)
  + ((horas_call_iniciais + segundos_call_contados/3600) × 30)
  + prioridade
```

As colunas são divididas por **quem escreve**: `*_iniciais` e `prioridade` são digitadas pela staff
no Supabase, `*_contadas` são do bot. É o que permite zerar um lado sem perder o outro. A soma
acontece no Postgres (`incrementar_atividade_ticket`), nunca lendo-somando-gravando no bot — senão
o valor que a staff digitasse entre a leitura e a escrita seria sobrescrito.

Só conta quem tem **ticket aberto**, e mensagem conta em qualquer canal, inclusive no próprio
ticket. Tempo de call exige a intent `GuildVoiceStates` (não é privilegiada) e **não tem como ser
recuperado do passado** — só existe do dia em que ligou.

**O ciclo de 1 min** ([ticketActivity.js](src/services/ticketActivity.js)) faz, nessa ordem:
reconcilia a tabela com a categoria, credita quem está em call agora, grava os contadores, grava o
estado das conversas, cobra os pendentes, cobra o `@auxiliar` nos tickets sem responsável, tira do
filtro de inatividade quem respondeu no
próprio ticket e, por último, recalcula a ordem se algum ticket foi encerrado. Nada vai ao banco no momento do evento; tudo acumula em
memória. O preço é perder até um ciclo se o processo cair, e é aceito porque a pontuação é
comparativa. `TICKET_CYCLE_SECONDS` calibra sem editar código.

**Reconciliação, não evento.** `channelCreate`/`channelDelete` só chegam com o bot de pé: ticket
aberto durante um deploy nunca seria cadastrado e o sintoma — a pessoa não pontuar — é invisível.
Comparar categoria × tabela se conserta sozinho depois de qualquer janela offline. Canal que saiu
da categoria é fechado; canal que voltou é **reaberto** explicitamente, senão o insert com
`ignoreDuplicates` o ignora calado e ele fica fora da fila para sempre.

O diff é calculado contra a memória **antes** de qualquer escrita, então em regime o ciclo é uma
consulta só. Sem isso, rodar de 1 em 1 min mandaria as ~60 linhas ao banco para descartar todas.

**Responsável** é escolhido por botão (`ticket_assumir`), postado pelo bot **só em ticket
recém-cadastrado** — é por isso que `inserirTicketsNovos` devolve os IDs inseridos e não a
contagem. Exige helper+ e o `update` é condicionado a `responsavel_discord_id is null`, então dois
cliques não se atropelam. Trocar depois é edição manual no Supabase; não existe "largar".
O card puxa `tickets.auxiliarRoleId` com um **ping seco no `content`**, sem repetir nada do embed;
sem o ID de cargo ele sai sem ping, porque é o card que faz o ticket andar.

Junto do card sai um **segundo** embed, com a print modelo de nome + ID
(`assets/tickets/nome-e-id.png`), pedindo que o candidato mande a dele. Mensagem separada porque o
público é outro — o card é para a staff, o pedido é para quem abriu o ticket — e bilíngue como
tudo o que fica no canal do ticket. Falhar o pedido não cancela o card; o inverso cancelaria o
ticket inteiro, porque sem o card ninguém assume.

Na mesma mensagem do pedido vai o **aviso do prazo**: ticket sem resposta de quem abriu nas
primeiras 24h (`ticketSemResposta.horas`) é deletado. Quem apaga é
[ticketSemResposta.js](src/services/ticketSemResposta.js), de hora em hora no `:30`, com registro
em log-guilda sem ping (decisão do usuário, 21/10/2026). Três regras que parecem detalhe:

- **Só a fala do autor salva o ticket** — staff escrevendo para um candidato que sumiu não conta.
- **O prazo corre do aviso, não da criação do canal.** Ticket aberto com o bot fora do ar recebe
  o aviso atrasado, e contar da criação daria menos tempo do que o aviso promete.
- **Ticket sem o aviso nunca é apagado**: é de antes da regra, e ninguém leu o prazo nele. O aviso
  é reconhecido pelo título (`TITULO_AVISO_PRAZO`), então mudar o título solta os tickets que já
  receberam o antigo.

Ticket com "entrou" no nome fica de fora, e quem já foi conferido não é relido (`Set` em memória;
depois de um restart cada ticket aberto é lido uma vez). O canal apagado sai da fila pela
reconciliação do ciclo seguinte, como qualquer ticket fechado pelo Ticket Tool.

**Ticket que ninguém assume é cobrado a cada 2h** ([ticketSemResponsavel.js](src/services/ticketSemResponsavel.js)):
ping em `tickets.auxiliarRoleId` no próprio ticket, com o botão de assumir junto — em ticket com
dias de conversa o card original fica longe demais para a staff rolar até ele, e botão antigo
continua valendo porque o `update` é condicionado a `responsavel_discord_id is null`. Roda no ciclo
de 1 min e não em cron próprio: a consulta já filtra quem passou das 2h, então a resolução sai de
graça. Repete enquanto ninguém assumir, mas respeita a janela de silêncio das 20h às 08h (decisão
do usuário, 23/09/2026). O estado é `ticket_queue.aviso_sem_responsavel_em`, e **sem a coluna a
rotina não começa** (`42703` → loga o SQL que falta): o ping sairia, o carimbo falharia e o cargo
inteiro seria marcado de minuto em minuto. Em modo dev é só logado — o canal é o de produção.

**As DMs são assimétricas de propósito** ([ticketNudge.js](src/services/ticketNudge.js)):

- **staff** — cobrança por tempo, quando o autor falou por último e não foi respondido. **São dois
  prazos, não um**: a primeira DM sai `PRIMEIRO_AVISO_MS` depois da mensagem do autor (15 min) e as
  seguintes de `REPETICAO_AVISO_MS` em `REPETICAO_AVISO_MS` (1h). Eles respondem a perguntas
  diferentes — quanto o autor pode esperar × de quanto em quanto tempo vale insistir com a mesma
  pessoa — e por isso `getTicketsPendentes` recebe os dois: com um número só, baixar a primeira
  cobrança para 15 min baixaria junto a repetição. Decisão do usuário (23/09/2026); antes os dois
  eram 1h. **DM fechada vira ping no próprio ticket**, com o responsável marcado — é a única forma
  de a cobrança chegar, e de quebra torna visível quem está com o bot silenciado. Resposta de
  **qualquer** staff zera a pendência, e o botão
  **"mensagem lida"** da própria DM também: nem todo gif ou emoji do autor pede resposta, e sem
  essa saída o bot cobrava de hora em hora por algo já resolvido. Ele grava
  `ultima_msg_lado = 'responsavel'` em vez de coluna nova — o campo já significa "quem deu o
  último passo", e ler é um passo. O id da mensagem vai no `customId` para o botão valer só para
  aquela mensagem: clique atrasado não pode silenciar uma que chegou depois. A confirmação do
  clique diz **qual** ticket foi silenciado (`<#canal>`): a DM some do topo ao ser editada, e sem
  isso o responsável fica com um "pronto" sem saber de qual dos tickets dele.
- **autor** — só quando é mencionado no próprio ticket, um ping = uma DM, na hora. Se a DM não
  entrar, o bot **responde no ticket** dizendo que o autor não foi avisado. Sem isso a menção
  falha em silêncio: quem chamou acha que avisou, o autor nunca soube, e o ticket fica parado
  esperando um lado que não foi cutucado. O retorno vai no canal, e não na DM de quem pingou,
  porque assim serve para a staff toda — e porque essa DM pode estar fechada do mesmo jeito.

A primeira versão cobrava os dois lados por tempo e nunca silenciava: como sempre existe um
"último lado", todo ticket parado gerava DM para alguém, para sempre. O filtro
`ultima_msg_lado = 'autor'` mora no SQL por isso. Gravar a conversa vem **antes** da cobrança no
mesmo ciclo, senão quem respondeu há segundos levaria DM pela resposta que já deu — e responder
zera `ultimo_aviso_em`, senão o outro lado herdaria a janela de silêncio do aviso anterior.

**Janela de silêncio das 20h às 08h**: nenhuma DM de ticket sai, nem para staff nem para autor, e
o ping do `@auxiliar` também não.
Ping na janela é **descartado**, não guardado; a cobrança por tempo se resolve sozinha, porque é
recalculada a cada ciclo e sai às 08h. Vale só para os avisos de ticket — aplicar global silenciaria
a inativação da quarta, que manda DM às 06:10.

**Filtro de inatividade (07:00 todo dia)** —
[ticketInatividade.js](src/services/ticketInatividade.js). Quem está na posição
**`ticketInatividade.posicaoMinima` ou pior** (hoje **10**) e
passou **4 dias** sem mensagem nem call é chamado **no próprio ticket**, com ping, e tem um dia
para dar sinal; se não der, a rodada seguinte chama o **responsável** no lugar dele. As duas
etapas viram um resumo em log-guilda, sem ping. Corte, horário e prazo são decisão do usuário
(31/08/2026).

**Entrar e sair da régua medem coisas diferentes, de propósito.** Entra quem sumiu do servidor:
`ticket_activity.atualizado_em`, a mesma leitura que alimenta a pontuação da fila (mensagem em
qualquer canal mais tempo de call) — **a data da última interação já existia**, sem coluna nova
para medir. Sai só quem **escreve dentro do próprio ticket**: o aviso faz uma pergunta ("ainda tem
interesse?") e voltar a conversar em outro canal não a responde. A consequência é deliberada — quem
volta a aparecer no servidor mas ignora o ticket **é escalado do mesmo jeito**, e a escalada nem
reconfere a posição, porque a pergunta foi feita em público no ticket dele e continua sem resposta.

Linha criada por `garantirAtividade` nasce com a data do cadastro, então quem nunca falou conta a
partir de quando entrou na fila e não como se estivesse parado desde sempre. O corte de posição sai
do cálculo vivo (`getTicketsAbertos`), não da coluna `posicao`, que é foto do último recálculo.

A saída é gravada **no ciclo de 1 min**, não na rodada das 07:00: `gravarConversas` devolve os
canais em que o autor falou e o ciclo chama `limparAvisoSeAutorFalou`. Tem que ser ali porque
`ultima_msg_lado` guarda só o **último** lado — se o autor responde e a staff responde em seguida,
a fala do autor sumiria do registro. Daí o `Set` separado em [ticketNudge.js](src/services/ticketNudge.js).

O estado das duas etapas mora em `aviso_inatividade_em` e `aviso_inatividade_staff_em`, duas
colunas de `ticket_queue`. Sem elas a rotina **não começa**: o aviso sairia, o carimbo falharia e
a mesma pessoa levaria o mesmo ping todo dia às 07h. A checagem é feita na linha já lida, sem
consulta extra.

**Ticket órfão (mesma rodada das 07:00)** — [ticketOrfaos.js](src/services/ticketOrfaos.js) avisa
no próprio ticket, marcando o responsável, quando quem abriu **já não está no servidor**. Avisa
uma vez só, carimbando `ticket_queue.aviso_saiu_em`: o responsável pode estar segurando o ticket
de propósito, e um ping toda manhã treina a staff a ignorar o canal. Se a pessoa voltar, o carimbo
é apagado e um novo sumiço volta a avisar. O bot **não fecha nem apaga o canal** — quem cria e
apaga é o Ticket Tool.

A presença sai de `getMembrosPresentes` ([ticketQueue.js](src/services/ticketQueue.js)): o fetch em
lote pelo gateway devolve **só quem existe**, então a lista inteira custa uma requisição em vez de
um `fetch` por pessoa estourando 10007 uma a uma. Ele devolve `null` — e não um `Set` vazio —
quando a leitura falha, porque ler "saíram todos" anunciaria a fila inteira como órfã.

A mesma leitura faz o filtro de inatividade **pular quem saiu**: perguntar "ainda tem interesse?"
a quem não está mais aqui não tem resposta possível, e o caso dele já tem aviso próprio na mesma
rodada. As duas rotinas dividem o cron com try/catch separados — são assuntos independentes e uma
falhar não pode cancelar a outra.

**Cron `0 1 * * *`** ([ticketReorder.js](src/services/ticketReorder.js)) recalcula posição, renomeia
`guild-<nick>-<posição>` e reordena os canais; `.organize-tickets` força o mesmo agora. Uma vez por
dia porque **renomear canal é limitado a 2×/10min por canal** — o nome é foto do último recálculo,
e isso é decisão do usuário (14/08/2026), não limitação escondida.

**Ticket encerrado também dispara o recálculo**, mas com **2h de espera**: quem entra na
guilda sai da fila e todo mundo abaixo sobe uma posição, e esperar as 01:00 deixaria a fila
mostrando um número errado pelo resto do dia — só que cada recálculo escreve no canal de todo
mundo que mudou de lugar, e disparar na hora enchia os tickets de aviso (decisão do usuário,
02/09/2026). A janela é contada do **primeiro** fechamento pendente, não do último recálculo:
cinco fechamentos em menos de 2h viram **um** recálculo, 2h depois do primeiro; um fechamento
isolado 3h depois abre janela nova e gera o segundo. Ticket novo não dispara nada: ele entra no
fim da fila e não mexe na posição de ninguém. Em modo dev o recálculo por
fechamento só é logado — o ciclo roda em dev, mas o cron diário não, e renomear ~60 canais reais a
partir do processo local seria efeito novo.

O rename **troca só o número do fim e preserva o resto do nome**, sem assumir prefixo — mesma regra
do `.organize-tickets` de antes. A primeira versão exigia `guild-` literal e por isso não
reconhecia `guilda-fulano-3`: o nick saía nulo e o canal nunca era renomeado. A base sai do **nome
atual do canal**, não da coluna, para correção manual da staff sobreviver ao cron. Empate desempata
por `aberto_em`, senão a ordem trocava sozinha entre dois dias e renomearia canal à toa. Só quem
**mudou de posição** recebe aviso, e **só no canal, nunca DM**.

### Aviso de modo errado no procurando-jogo

O bloco de ranked alterna entre `ranked-2v2` e `ranked-3v3` toda semana, então metade do tempo a
partida que alguém chama no `procurando-jogo` (`1466501462594158684`) não avança missão nenhuma.
[avisoModoDaSemana.js](src/services/avisoModoDaSemana.js) observa o canal e responde à mensagem
lembrando qual é a missão e quanto falta para o mínimo.

**A conferência é contra as quatro missões da semana, não contra o bloco que alterna.** A posição 1
do ciclo passa por `ouro-2v2`, `platina-2v2` e `diamante-2v2`: nessas semanas o 2v2 conta mesmo com
a ranked sendo 3v3, e cobrar ali seria dar informação errada. A fonte é o cadastro
(`weekly_missions`), com a previsão do ciclo como plano B — correção da staff pelo site tem que
valer aqui também. Os modos saem do **texto da missão** por regex, nos dois lados, então cadastro
editado à mão continua sendo entendido.

**Missão concluída (`status = 'done'`) sai da conta**, porque depois dela o modo não rende mais —
o que sobra é guild battle, e para isso não adianta trocar de fila. Some o motivo de avisar quando
a missão do modo certo fechou, e volta o motivo de avisar quando é a do modo citado que fechou
(semana de `ouro-2v2` concluída com a ranked 3v3 aberta).

Quem é avisado é exatamente quem o lembrete de domingo avisaria — `calcularQuemFalta()`, que já
carrega as isenções de staff, blindado, recém-chegado e sem medição. Repetir a regra aqui faria o
canal cobrar quem a quarta-feira não vai cobrar.

Detalhes que parecem sobra e não são: mensagem que cita **os dois** modos não gera aviso (quem
escreve "bora 3v3, ou 2v2 se faltar gente" já sabe da missão); `1v1` fica fora porque não é o bloco
que alterna; o cooldown é de 1h por pessoa; e em modo dev
o aviso só é logado, nunca enviado — o canal é o de produção.

### Média histórica de contribuição

Guild points totais divididos pelas semanas de guilda, em
[src/services/mediaHistorica.js](src/services/mediaHistorica.js). É a leitura de longo prazo, o
oposto da contribuição da semana — e é o que "média de contribuição" quer dizer sem qualificação:
a média *da semana* mede quantas contas existem, não como alguém rende (decisão do usuário,
12/08/2026). Lida pelo `.scan` (um membro) e pelo `.ia` (guilda inteira), pela mesma função.

O divisor de cada membro é o tempo desde **03/12/2025**, quando os guild points passaram a existir,
ou desde a entrada na guilda para quem chegou depois — dividir o total de quem está há duas semanas
pelas 36 da guilda mede a idade da guilda, não a pessoa. E ele é **fracionário**: contar semanas
inteiras dividia 13 dias e meio por 1 e dobrava a média de quem entrou há pouco (medido em
12/08/2026: 18.244/semana virando ~9.400, com o membro saindo do 3º lugar da guilda).

O ranking do `.ia` só lista quem tem **4 semanas ou mais**; a média da guilda conta todos. Sem esse
piso a ponta de baixo era quase toda de quem entrou nos últimos dias (51 dos 196 medidos, 7 dos 8
últimos colocados). O corte sai dito no rodapé e no `dados` — lista cortada tem que dizer que foi.

### Movimentação da guilda

`guild_membership_history` é escrita pelo cron do site (`automations/guild_history.php`) a cada 15 min,
com `action` em `entrou`/`saiu`/`promovido`/`rebaixado` (medido em 11/08/2026: 639/478/124/10 linhas).
O bot **só lê**: a cada quarto de hora + 5 min, `avisarMovimentacao`
([src/services/guildHistoryService.js](src/services/guildHistoryService.js)) procura linhas novas e
posta um embed em log-guilda, com um campo por ação. `action` fora dessas quatro é ignorada no aviso,
mas ainda avança a marca — senão a rotina releria a mesma linha para sempre.

O controle do que já foi avisado é a coluna **`avisado`** (`boolean not null default false`), a
**única** coluna desta tabela que o bot escreve — exceção deliberada ao "site escreve, bot lê",
porque o estado precisa sobreviver a rodar o bot de outra máquina, coisa que arquivo local não faz.
O cron do site não precisa saber da coluna: o `default false` marca cada linha nova como pendente.
O histórico antigo foi zerado com um `update ... set avisado = true` na criação da coluna, senão o
primeiro boot despejaria as ~1.250 linhas de uma vez.

A marcação vem **depois** do envio dar certo, então falha do Discord repete o aviso em vez de
engoli-lo. Se a coluna não existir (`42703`), a rotina loga o SQL que falta e desiste da passada, em
vez de estourar a cada 15 min.
O aviso anota o estado no cadastro do bot, que é o que gera trabalho para a staff: quem saiu do jogo e
continua `active` segue contando em sync, missões e inatividade; quem entrou e não tem cadastro ainda
precisa do `.entrou`. **Não existe comando de saída** — a desativação é feita fora do bot.

**Saída abre vaga, e vaga chama a fila.** Quando a leva tem pelo menos um `saiu`, o mesmo aviso sai
com ping em `tickets.auxiliarRoleId` e um campo listando os próximos tickets a chamar — **uma vaga,
um ticket**: saíram três, entram os três primeiros. É o único ping deste aviso; o resto continua
sendo log, e as menções de membro existem só para a staff saber de quem se trata.

A lista sai de `getProximosDaFila` ([ticketQueue.js](src/services/ticketQueue.js)), pela **ordem
viva** e não pela coluna `posicao`, que é foto do último recálculo — chamar o próximo pela posição
de ontem chamaria a pessoa errada. **Ticket com "entrou" no nome fica de fora**: é de quem já foi
aceito e não fechou o canal, continua na categoria e continua pontuando, e sem o filtro a vaga
mandaria a staff chamar quem já está dentro. A marca é o nome do canal, e não uma coluna, porque
quem renomeia é a staff — o bot não fica sabendo da aceitação por nenhum outro caminho.

Falha ao ler a fila devolve lista vazia e o aviso sai como sempre saiu: a movimentação é o assunto
principal e não pode ser perdida porque o Supabase tossiu.

### Duelo semanal de guildas

O jogo pareia 1º×2º, 3º×4º, 5º×6º pela classificação corrente. **O campo `rank` de
`/v1/guild/stats` é essa posição** — não é o acumulado de guild points: medido em 05/08/2026,
BURLA tinha mais pontos que WSE (5,0M × 4,4M) e rank muito pior (178º × 39º), e a guilda dos
próprios devs aparece em 27.614º. O que explica as inversões é atividade recente.

Não existe endpoint de ranking de guildas (13 caminhos sondados, todos 404) e o espaço de
`guild_id` é esparso demais para varrer (3 guildas em ~80 IDs sondados; nem os vizinhos de
396943 respondem). Por isso o topo é mantido à mão em **`guild_registry`** (só `guild_id`)
e o oponente sai de uma leitura do `rank` de cada monitorada.

O cron roda **quinta 06:00**, no minuto em que a semana vira, e grava com o `week_start` da
semana que está começando (`getMissionWeekStart()`, a mesma âncora das missões que rodam neste
mesmo minuto). Não sobrescreve semana já cadastrada. Sem oponente no rank alvo (guilda nova no
topo), avisa a staff chamando o líder em vez de gravar palpite — e o aviso de falha pede o
cadastro manual dos dois números, porque a linha feita à mão é a única que nasce sem XP.

**Guild points e XP saem da mesma leitura.** Eram duas rotinas em dois horários (duelo na quarta
09:00, XP na quinta 06:00) porque os dois números têm calendários diferentes: guild points param
na quarta 06:00, quando as missões fecham, mas **XP se ganha em qualquer partida** e continua
subindo da quarta para a quinta. A quinta 06:00 respeita os dois de uma vez — o guild point já
está parado há 24h e o XP é lido na virada — e é decisão do usuário (02/09/2026), que reduziu as
duas rotinas a uma chamada de API por guilda e um `insert` por lado, sem o `update` de
preenchimento posterior.

O `.duel` mostra, dos dois lados, o total (`xp` de `/v1/guild/stats`) e o ganho da semana — que é
diferença entre duas capturas, como tudo o mais: o `xp` acumula desde a atualização de guildas. O
`legacy_xp` (o acumulado da era anterior) **não é gravado**: é fixo e imutável, então diferença
entre duas leituras dele é sempre 0. XP que a API não devolveu fica `null` em vez de 0, e o
`.duel` mostra `—`; 0 faria a semana seguinte ler o acumulado inteiro como ganho.

### `.ia` — pergunta em linguagem natural

Disponível para membros somente no canal `ia.channelId` (`1437416406038872225`), sem exceção para
staff/admin. O handler verifica o canal e usa [iaSafety.js](src/services/iaSafety.js) na pergunta
e no embed completo antes de publicar. Filtro indisponível ou decisão inválida não libera conteúdo.
Veja [a política SFW](docs/ia-content-policy.md). Logs não registram perguntas ou argumentos crus.

Nos relatórios da guilda, a IA **não calcula os indicadores**. Ela escolhe qual função responde e
escreve a frase em português a partir do resultado. Todo número sai dos mesmos serviços que decidem
o MVP, a inativação e o `.duel` — se a IA somasse dados crus, o `.ia` daria um número que discorda
da quarta-feira, que é exatamente o que [contribuicaoSemanal.js](src/services/contribuicaoSemanal.js)
existe para evitar.

Cada ferramenta é um **par**: a declaração que a IA lê e o executor que roda no bot, ambos em
[src/handlers/iaHandlers.js](src/handlers/iaHandlers.js). `conversa_livre` atende cumprimentos e
assuntos gerais sem consultar banco ou API. Ela usa `INSTRUCAO_CONVERSA`; os relatórios usam
`INSTRUCAO_RESPOSTA` e só podem afirmar os dados recebidos. `informacoes_da_guilda` aproveita a v0
para metadados; jogos continuam disponíveis sem GP. `executarConsultaIa` transforma falhas de
disponibilidade em dados explicitamente indisponíveis, sem inventar números nem abortar a conversa.

O que volta para a IA leva só apelido do jogo e números — `discord_id` e `brawlhalla_id` nunca saem
daqui, porque o free tier pode usar o conteúdo para treino.

Número sem unidade a IA batiza sozinha, e ela chamou guild points de **XP** (12/08/2026) — no jogo
XP é outra medida, ganha em qualquer partida, e é a que *não* conta como contribuição. Por isso a
unidade vai dita no `dados` (`UNIDADE`) **e** em `INSTRUCAO_RESPOSTA`: quem redige é uma segunda
chamada, que não enxerga a instrução de roteamento. `perguntas.mjs` reprova resposta que diga "XP".

Ressalva também não pode soar como ausência: `missoes_da_semana` com `quando: 'proxima'` responde
pela **previsão do ciclo** (a semana seguinte só é cadastrada na quinta 06:00), e na primeira versão
o `dados` dizia "ainda não foi cadastrada" — o modelo leu isso como falta de dado e respondeu "não
tenho essa informação" com as quatro missões na mão. O `dados` afirma a lista e põe a ressalva
depois; `INSTRUCAO_RESPOSTA` proíbe recusar tendo recebido dados. O erro espelho é apresentar a
previsão como cadastro, e `perguntas.mjs` cobra os dois lados.

Pela mesma razão o `ranking_contribuicao` devolve os dois totais da semana com o nome dizendo de
quem é cada um: `ganho_da_guilda_nesta_semana` (o que a staff vê no jogo) e
`soma_do_que_os_membros_ganharam`, que é sempre maior e **não** é o total da guilda (ver a mecânica
de tier em [API do Brawlhalla](#api-do-brawlhalla)). Campo genérico como `total_da_semana` é o que
faz a IA escolher o maior e a resposta discordar da tela.

Executor recebe `(args, contexto)`, e `contexto.discordId` é quem perguntou. É o que faz "quanto eu
contribuí?" funcionar: a declaração manda deixar `nome` vazio na primeira pessoa e o executor
resolve pelo cadastro. Procurar "eu" no apelido casaria com meia guilda, então a resolução é por
`discord_id`, nunca por texto.

Duas ferramentas dividem o assunto "contribuição" e é fácil uma roubar a pergunta da outra:
`media_de_contribuicao` é a **média histórica** (ver acima) e responde "média" sem período dito;
`ranking_contribuicao` é a **semana corrente**, e leva junto o resumo dela — quantos pontuaram,
quantos zeraram, média e mediana da semana — que é o que responde "a semana tá fraca?".

Quem decide o roteamento é a `description` de cada ferramenta, então mexer numa pode roubar
pergunta da vizinha. Depois de qualquer edição ali, rode
`node .claude/skills/checar/perguntas.mjs` — a lista de perguntas de referência é o que separa
"consertei" de "troquei um erro por outro". Com Gemini, a segunda chamada precisa devolver o
`thoughtSignature` da primeira; sem ele os modelos Gemini 3 recusam com 400 e a frase some do embed.
Com Ollama, a escolha usa tool calling com alternativa por JSON Schema; a redação recebe o resultado
como mensagem `tool`. O tom da Lady Vera fica só em `INSTRUCAO_RESPOSTA`, sem interferir no roteamento.
Ver [docs/ia-ollama.md](docs/ia-ollama.md) para o Qwen 4B e a conexão privada do PC à VPS.
Ver [docs/ia-openai.md](docs/ia-openai.md) para OpenAI direto na VPS. `.env.openai.local` contém a
configuração privada para preencher e nunca deve entrar no Git. Sua existência local não troca
o provedor em produção; a ativação exige aplicar as variáveis na VPS com a chave válida.

Mexeu no **executor**, rode `node .claude/skills/checar/executores.mjs`, que é outra pergunta e
outro script: um mede qual ferramenta a IA escolhe, o outro o que a ferramenta produz. Os dois
existem porque o roteamento marcou 19/19 enquanto todo embed cortava lista em 15 linhas sem avisar
(11/08/2026). Lista longa **sempre** termina em `… e mais N` — corte calado faz resposta parcial
passar por completa, e ninguém tem como saber.

### Cadastro automático das conquistas

[weeklyAchievementsService.js](src/services/weeklyAchievementsService.js) grava as linhas de
`tgg_coins_achievements` na quinta 06:00, no mesmo cron das missões e logo depois delas, e avisa a
staff em log-guilda com o link de correção. Substitui o preenchimento à mão em
`cadastro_conquistas.php`, que continua valendo para ajuste e para `WINS`.

**A conquista é a tradução da missão em recompensa individual**: a guilda pontua pela missão, o
membro ganha TGG Coins por chegar nos tiers. Por isso o que a semana pede sai das **missões dela**,
não de um ciclo próprio — dois calendários paralelos divergiriam na primeira semana de correção, e
o membro veria conquista de 3v3 numa semana de 2v2.

O que cada semana gera (decisão do usuário, 31/08/2026):

| Tipo | Quando | Tiers (alvo → recompensa) |
| :-- | :-- | :-- |
| `CONTRIBUICAO` (`Guilda`) | toda semana | 1.000 → 10, 5.000 → 40, 10.000 → 50 |
| `GAMES` (ranked da semana) | toda semana | 10 → 10, 25 → 15, 50 → 25, 100 → 50 |
| `ELO` (modo da missão) | só quando a semana tem missão de patamar | o elo do patamar → 100 |

O modo do `GAMES` acompanha a missão `ranked-2v2`/`ranked-3v3` (`Ranked NvN com membro da guilda`),
que alterna toda semana. O `ELO` sai da missão de patamar da posição 1, que existe em 9 das 12
semanas do ciclo — nas outras três (horda-pesadelo, horda, walker-attack) não há elo a perseguir e
nenhuma linha é criada. **O alvo do `ELO` não é o alvo da missão**: a missão fala em guild points
(125, 100) e a conquista, em elo — os números saem de `ELO_POR_PATAMAR` (ouro 1390, platina 1680,
diamante 2000), os mesmos cortes de `ELO_ROLES` em [src/discord.js](src/discord.js).

Os modos saem do **texto** da missão por regex, como no aviso de modo do procurando-jogo, e a fonte
é o cadastro (`weekly_missions`) com a previsão do ciclo como plano B: correção da staff pelo site
tem que valer aqui, e se o cadastro das missões falhar as conquistas ainda saem certas. Missão que
não casa com padrão nenhum não vira conquista — inventar uma a partir do ciclo faria o membro
perseguir um alvo que a semana não pede. Semana sem `GAMES` é anomalia e sai **dita no embed**, não
no log: sem isso ninguém descobre até alguém reclamar.

**Não sobrescreve semana que já tem conquista.** Ao contrário do cargo de MVP, que pode ser
reaplicado à vontade, conquista duplicada vira pagamento duplicado — e é o que torna a rotina
repetível depois de um restart.

### Insígnias do `.profile`

Cortadas por assunto: [insigniasCatalogo.js](src/services/insigniasCatalogo.js) diz **o que** cada
insígnia mede e os cortes; [insigniasLeitura.js](src/services/insigniasLeitura.js) lê banco e API e
monta um contexto por membro; [insigniasMotor.js](src/services/insigniasMotor.js) transforma contexto em
tier e grava em `profile_badges`. Banco em [src/insignias.js](src/insignias.js), SQL das tabelas em
[docs/sql/insignias.sql](docs/sql/insignias.sql). Insígnia nova quase sempre é só uma entrada no catálogo.

`chave` é o que fica gravado e **nunca muda**; `nome` é o que o membro vê e pode mudar à vontade.

**`null` é "não sei", nunca zero.** Leitura que falhou não gera linha e o tier gravado fica como estava:
insígnia não pode sumir do perfil porque a API tossiu às 4 da manhã. O tier só cai por motivo real
(warn, streak quebrada, inativação), e cada insígnia declara `acumulacao` — `atual` segue o valor medido,
`recorde` nunca desce e é obrigatória no que vem das rotas por conta da v1, que falham calado.

**Vitórias ranked são da temporada, não da vida inteira** (medido em 13/09/2026: veterano com 63 mil
vitórias e 24 de ranked 1v1). Com `recorde` a insígnia guarda a melhor temporada medida; somar
temporadas exigiria gravar o fechamento de cada uma.

**A rota base (level, lendas, vitórias, dano, horas, arma) lê a v0, temporariamente.** Com conta
vinculada, a v1 devolve a última conta vinculada em que a pessoa jogou, e não a pedida: um membro com
level 100 e Scarlet 49 saía com 84 e 34 (14/09/2026). O bug foi reportado à Brawlhalla. Quando for
corrigido, `lerGeral` volta para a v1 e os afetados rodam o sync do cartão. Enquanto isso, a rodada
das 04:00 passa das 180 chamadas por 15 min da v0 e fica esperando o limitador, que é o mesmo do
`.stats`: um `.stats` feito durante a varredura pode demorar. O sync não derruba valor inflado,
porque o `recorde` segura o que a conta errada deu a mais. Detalhes na pegadinha 7 de
[docs/brawlhalla-api.md](docs/brawlhalla-api.md).

**Mensagens e call** somam a exportação do Apolo de 13/09/2026 (`player_activity.*_iniciais`) com o que
[insigniasAtividade.js](src/services/insigniasAtividade.js) conta depois dela (`*_contadas`): só membro
ativo, sem o canal de AFK, gravado a cada 5 min. Ler-somar-gravar é seguro aqui porque ninguém digita as
`*_contadas` e o contador não roda em dev. Importar uma exportação nova exige zerar as `*_contadas` na
mesma hora — senão o período entre a exportação antiga e a nova é contado duas vezes.

**Curioso** lê `help_usage`, que o próprio `.help` grava na primeira vez de cada membro (só insert, sem
esperar a resposta do comando). Não há dado anterior a 14/09/2026: quem usou antes precisa usar de novo.

**Explorador** lê `site_logins`, a única tabela das insígnias que o bot **só lê**: quem grava é o site, em
`load-session.php` (repo `TGG`), uma vez por sessão. Fica no guard das páginas e não no OAuth porque o
cookie do site dura 30 dias e quem já estava logado nunca passaria pelo login. Um acesso basta; não há
dado anterior ao deploy do site.

**Trégua** lê `topson_mentions` (um dia por pessoa que marcou o Topson, `insignias.topsonId`) e
`profile_badge_launches` (o dia em que o contador ligou pela primeira vez, gravado pelo próprio bot). Vale a
**maior** sequência de dias inteiros sem marcar, do lançamento até ontem, inclusive para quem nunca marcou.
Só a menção escrita no texto conta — `message.mentions.users` também traz o autor de mensagem respondida,
e resposta não é marcação. Marcar o cargo `@Leader` (`STAFF_ROLE_IDS.leader`) conta como marcar o Topson
(decisão do usuário, 14/09/2026); antes dessa data, só a menção direta era registrada. Marcação feita com o bot fora do ar não é registrada, e o contador só roda em
produção, como o de mensagens.

**Cartão do `.profile`**: [perfilCartao.js](src/services/perfilCartao.js) só desenha, com os dados prontos;
[perfilHandlers.js](src/handlers/perfilHandlers.js) junta os dados e guarda o PNG em memória com a
assinatura do que ele desenha — mudou qualquer coisa, ou virou o dia, sai desenho novo. `@napi-rs/canvas`
é carregado sob demanda pelo mesmo motivo do `sharp`. As fontes de reserva em `assets/fonts` (Noto Sans,
Symbols 2 e JP) não são enfeite: 12 dos 195 nicks usam caractere que a Montserrat não tem, e a biblioteca
não cai sozinha para fonte do sistema (14/09/2026). Pelo mesmo motivo o emoji precisa de fonte própria
(`NotoColorEmoji-COLRv1.ttf`, 5 MB; a versão bitmap tem 25 MB e desenha igual): sem ela, emoji vira
quadrado vazio. Ela vem antes da Symbols 2 só na mensagem, senão ❤️ sai sem cor; no nick vem no fim, para
★ e ✔ continuarem texto. O desenho das insígnias é provisório até a arte do usuário.

A mensagem do perfil passa por [filtroDeTexto.js](src/services/filtroDeTexto.js) antes de salvar: link ou
palavrão **bloqueia** e devolve o texto na resposta, em vez de trocar por asterisco. A lista casa palavra
inteira (senão "cu" pegaria "cuidado"), com raízes só para flexão que não começa palavra comum. "Pica" e
"rola" ficam de fora de propósito, porque são gíria do chat. O que escapar sai pelo `.limpar-perfil`.

Os botões do cartão (vitrine, mensagem, sync, todas as insígnias) são roteados pelo prefixo `perfil_` em
[interactions.js](src/interactions.js), com o dono e o ID da mensagem do cartão no `customId`, e redesenham
o cartão no canal depois de salvar. Só "todas as insígnias" é de quem vê; o resto, do dono. A vitrine é
**posicional** (`profiles.vitrine` guarda null no espaço vazio) e, na primeira edição, a automática vira a
escolhida. `.limpar-perfil` (helper+) apaga a mensagem, avisa por DM e registra em log-guilda — cartões já
enviados continuam com a imagem antiga, porque é imagem.

Armadilhas que o cálculo já trata e não devem ser "simplificadas":

- Leitura de tabela inteira pagina: o PostgREST corta todo select em 10.000 linhas sem erro.
- Recorde semanal ignora semana com base 0 e par de semanas não adjacente — sem isso o recorde de 1v1
  saía 385 vitórias em 7 dias, que eram 157.
- A streak do `.daily` vale a **maior**, e a coluna guarda o número antigo de quem já perdeu (63
  linhas em 13/09/2026): ele conta, porque foi feito de verdade, e o `recorde` o segura quando a pessoa
  recomeça do 1.
- `vw_tgg_coins_wallet_total`, que o Cofre lê, **não é o saldo**, apesar do nome: é a soma de toda entrada
  de moeda, sem descontar gasto (326 de 326 carteiras batem, 14/09/2026). É exatamente o "total ganho de
  todo tipo" que a insígnia quer. O saldo de verdade fica em `tgg_coins_wallet.balance`.
- Semanas sem inativar não passam do tempo de guilda, e na quarta antes das 06:10 a âncora recua uma
  semana, porque a inativação daquele dia ainda não rodou.
- `birthdays.user_id` é int8 e precisa de `::text`, senão o snowflake perde os últimos dígitos.
- As rotas de modo (`ranked_1v1`, `ranked_3v3`, `teams`) perdem leituras numa varredura da guilda
  inteira mesmo com ritmo de 300 ms (13/09/2026: 145 membros com vitória de 1v1 contra ~180 reais). É 404
  vindo da origem — o Cloudflare responde `DYNAMIC` e furar cache com parâmetro não muda nada — e
  intermitente: a mesma rajada de 60 chamadas deu 13 falhas numa hora e zero na seguinte. Nada na
  resposta diz quem devia ter registro (`region_ranks` vem vazio). Quem resolve é o `recorde`: o que falta
  numa noite entra numa das seguintes, e o log de cada rodada mostra quantas leituras de modo ficaram sem
  registro, antes e depois da repescagem. Não troque o `recorde` dessas insígnias por `atual`.

### API do Brawlhalla

Referência completa em [docs/brawlhalla-api.md](docs/brawlhalla-api.md): endpoints, schemas, o que ainda
está na v0 depreciada e as pegadinhas. Dois pontos que atravessam o código todo:

A integração dos comandos usa a camada unificada de `brawlhallaService.js`, exposta pelas funções
sem o sufixo `NewAPI` em `brawlhalla.js`. Ela combina metadados v0 com GP v1 pelo ID e devolve o mesmo
formato; `requireGuildPoints` é verdadeiro por padrão e só interfaces podem usar dados parciais.
Falha de uma rota não bloqueia as outras. Contadores semanais continuam na fonte v0 do cron do site.

- **Contribuição = guild points**, ganhos nas missões semanais. É o que a staff avalia e é a unidade do
  limiar de inatividade (1.000/semana). **XP não conta como contribuição** — ganha-se em qualquer
  partida, inclusive contra bots, e serve só para medir volume de jogo.
- **Total da guilda é semanal.** Por pedido do usuário (20/11/2026), `guild_points` de
  `/v1/guild/stats` segue o reset semanal documentado: `.guild`, `.duel` e IA usam o valor atual,
  sem subtrair capturas antigas. O cache não atravessa a virada de semana. Os pontos individuais
  mantêm o cálculo por diferença de `player_weekly_info`, pois seus schemas não especificam reset.
- **O ponto do membro e o ponto da guilda não são a mesma contagem.** O membro pontua a cada partida
  que avança uma missão; a **guilda** só pontua quando um **tier** da missão fecha (uma missão tem
  vários: 5 partidas → 500, 15 → 1.000, 30 → 2.000…), mais as guild battles. Enquanto ninguém fecha o
  tier seguinte, os membros somam e a guilda não — medido em 12/08/2026: 432.826 somando membro a
  membro contra 343.497 do lado da guilda, na mesma semana. **Somar os membros não dá o total da
  guilda**, e é o da guilda que a staff vê no jogo: ele sai de `calcularGanhoDaGuildaNaSemana()`
  ([dueloSemanal.js](src/services/dueloSemanal.js)), usando diretamente o total semanal da API.
  As capturas de `guild_weekly_guild_points` e `guild_duels` continuam históricas; a diferença
  contra elas é usada apenas para o XP acumulado.

O histórico de guild points anterior a **agosto/2026 não é confiável** (a API devolvia valores errados,
corrigida pouco antes de 04/08/2026). Não monte análise de membro em cima dele.

### Cache

Dois caches em disco, ambos no `.gitignore`:

- `cache/` — por jogador (`player_<id>.json`) e compartilhado (`shared.json`), TTL de 5 min,
  gerenciado em [src/brawlhalla.js](src/brawlhalla.js). Há dois rate limiters próprios (v1: 2000 req / 5 min;
  v0: 180 req / 15 min) que *esperam* em vez de falhar.
  Quando a chamada falha, os fetchers devolvem o cache **vencido**, sem limite de idade — exceto
  em **5xx**: aí o `apiFetch` lança erro com `apiForaDoAr` e o texto `MENSAGEM_API_FORA_DO_AR`, e
  o catch global responde um aviso em vez de "erro inesperado". Cache de dias atrás fica abaixo
  da base semanal e dava jogos negativos no `.scan` (16/09/2026, manutenção do jogo).
- `.brawlhalla-clan-cache.json` — snapshot do clã, atualizado por `fetchBrawlhallaClanData()`.
  `syncNicknames` prefere o cache e só chama a API se o arquivo não existir; `.refresh-cache` força atualização.

### Jobs de fundo

Todos registrados no `ClientReady`:

- Cron `0 * * * *` — refresh do clã + `runSync` + `runEloSync` + `syncNicknames` (só `need_update`).
- Cron `0 3 * * *` — full sync (todos os ativos).
- Cron `0 0 * * *` — cargos de aniversário; `0 6 * * *` — publica MOTD (buscado de `teamtgg.com.br/api/motd.php`).
- Cron `0 6 * * 4` — cadastra as 4 missões da semana e, em seguida, as conquistas que saem delas
  ([src/services/weeklyAchievementsService.js](src/services/weeklyAchievementsService.js), ver acima);
  try/catch separados, porque a segunda cai na previsão do ciclo se a primeira falhar. As missões fazem **duas** saídas independentes
  ([src/services/weeklyMissionsService.js](src/services/weeklyMissionsService.js)): o aviso da staff em
  log-guilda (embed, com o link de correção) e o post da guilda em guild-updates (markdown, arte e ping
  do `@TGG`). Uma falhar não cancela a outra — é o aviso que permite corrigir cadastro divergente antes
  de alguém reclamar. Cada posição tem seu ciclo (12, 1, 2 e 3 semanas), ancorado em 06/08/2026. Não
  sobrescreve semana que já tem missão. Os textos espelham `$missionTemplates` de `cadastro_missao.php`,
  no repo do site — mudou lá, mude aqui; o `nome` curto de cada missão só existe aqui, é o que vira o
  `##` do post.
- Cron `0 12 * * 0` — lembrete de contribuição no tgg-geral + DM para quem ainda não bateu os 1.000
  ([src/services/contributionReminderService.js](src/services/contributionReminderService.js)).
  Mesmo público e mesmas isenções da inativação, exceto que quem já está na lista da semana passada
  continua sendo avisado. As menções vão em lotes de 80: 100 usuários é o teto de `allowedMentions`
  e ~90 menções já estouram os 2.000 caracteres da mensagem.
- Cron `0 6 * * 0` — chama a staff no canal dos inativos sobre quem não respondeu aos avisos
  ([src/services/avisoRemocaoInativos.js](src/services/avisoRemocaoInativos.js)). Ver acima.
  **Pausado** por `inactivePlayers.messageEnabled`.
- Cron `0 6 * * 3` — troca os MVPs da semana
  ([src/services/weeklyMvpService.js](src/services/weeklyMvpService.js)). Ver abaixo.
- Cron `10 6 * * 3` — inativa quem ficou abaixo do limiar (1.000 menos a tolerância) de contribuição
  ([src/services/weeklyInactiveService.js](src/services/weeklyInactiveService.js)). Ver abaixo.
- Cron `20 6 * * 3` — alerta quem está na faixa 1.000–2.000 há 3 semanas
  ([src/services/contribuicaoNaFaixa.js](src/services/contribuicaoNaFaixa.js)). Agendamento próprio
  e não um passo da inativação: são decisões diferentes (uma marca, a outra chama para conversar) e
  a inativação não pode ser adiada pela leitura de três semanas. Ver acima.
- Cron `0 6 * * 4` — cadastra o duelo da semana que começa, com guild points e XP das duas
  guildas na mesma leitura ([src/services/guildDuelService.js](src/services/guildDuelService.js)).
  Agendamento próprio, e não um terceiro passo do bloco das missões: assunto diferente e, sobretudo,
  não pode ficar atrás delas na fila — o cadastro das missões é o trecho mais demorado da quinta e o
  XP continua subindo enquanto ele roda. Ver abaixo.
- Cron `5,20,35,50 * * * *` — avisa entradas, saídas, promoções e rebaixamentos na guilda do jogo
  ([src/services/guildHistoryService.js](src/services/guildHistoryService.js)). Ver abaixo.
- Cron `0 12 * * *` — lembrete no canal dos inativos, só ping
  ([src/services/inactivePlayers.js](src/services/inactivePlayers.js)). Ver acima.
  **Pausado** por `inactivePlayers.messageEnabled`.
- Cron `5 12 * * *` — detecta a virada de season e registra a nova em `season`
  ([src/services/detectorDeSeason.js](src/services/detectorDeSeason.js)). A API não diz quando a
  season vira; o sinal é o contador de jogos ranqueados 1v1 voltar para trás. Sorteia 5 membros com
  10+ jogos na base (maior `initial_games_1v1` das duas últimas semanas — duas porque a season vira
  na quarta e a base nasce na quinta, já da season nova) e só conta como virada se **os 5** caírem
  (decisão do usuário, 28/10/2026). `started_at` é a quarta da virada, porque o `.games` soma um dia
  e usa a base de quinta 06:00. Nos 30 dias depois de uma season a rotina nem roda: a base da semana
  anterior ainda é da season velha e tudo "cairia" de novo. Leitura que falha não vira falso
  positivo — o fetcher devolve o cache antigo, que nunca é menor que o valor real.
- Cron `30 * * * *` — apaga ticket sem resposta do autor em 24h
  ([src/services/ticketSemResposta.js](src/services/ticketSemResposta.js)). Ver acima.
- Cron `0 7 * * *` — cobra quem está parado na fila por tickets
  ([src/services/ticketInatividade.js](src/services/ticketInatividade.js)) e avisa ticket cujo
  autor saiu do servidor ([src/services/ticketOrfaos.js](src/services/ticketOrfaos.js)). Ver acima.
- Cron `0 1 * * *` — recalcula a ordem da fila por tickets ([src/services/ticketReorder.js](src/services/ticketReorder.js)). Ver acima.
- Cron `0 4 * * *` — recalcula as insígnias do `.profile` de todo membro ativo
  ([src/services/insigniasMotor.js](src/services/insigniasMotor.js)). Ver acima.
- `setInterval` — ciclo da fila por tickets (1 min, `TICKET_CYCLE_SECONDS`): reconciliação,
  contadores de mensagem e call, cobrança de resposta pendente, saída do filtro de inatividade de
  quem escreveu no próprio ticket, e recálculo da ordem quando algum ticket foi encerrado. Roda **também em modo dev**
  (decisão do usuário, 14/08/2026) — dois processos com o mesmo token contam cada mensagem duas
  vezes, então pare a VM antes de subir local.
- `setInterval` — contador de mensagens e call das insígnias (5 min,
  [src/services/insigniasAtividade.js](src/services/insigniasAtividade.js)). **Só em produção**, ao
  contrário do ciclo dos tickets: a contagem é permanente e dois processos contariam em dobro.
- `setInterval` — liberação de inativos que já bateram o mínimo (3h, e 5s depois do boot). Não pinga.
- `restoreMutes` / `restoreTemporaryWarnings` — reagendam expirações persistidas em `mutes` / `warnings`
  depois de um restart.

## Skills do projeto

Em [.claude/skills/](.claude/skills/), versionadas junto com o código:

- **`checar`** — checagem estática (`node .claude/skills/checar/check.mjs`), offline e em 2s. Use antes
  de commitar e depois de mexer em comando. A mesma skill traz
  `node .claude/skills/checar/perguntas.mjs`, que mede o roteamento do `.ia` contra as perguntas de
  referência — gasta cota da API e leva ~80s, então é script à parte e só depois de mexer em
  `FERRAMENTAS`. São as duas únicas verificações que rodam sem subir o bot.
- **`novo-comando`** — as três edições obrigatórias para adicionar um comando, no padrão do repo.
- **`publicar`** — checagem + commit no padrão + checkbox do roadmap do README.

## Banco (Supabase)

Sem migrations no repo — o schema vive no Supabase. Domínios principais:

- **Membros**: `users` (`discord_id`, `brawlhalla_id`, `role`, `active`, `need_update`), `alt_ids`,
  `player_elo_history`, view `vw_player_elo_max`.
- **Semana/atividade**: `player_weekly_info`, `weekly_missions`, `weekly_inactive_players`,
  `inactivity_shields`, `guild_weekly_guild_points` (`total_guild_points` e `total_xp`,
  gravados juntos na quinta 06:00), `guild_duels` (idem, `guild_points` e `xp`), `season`.
- **Economia (TGG Coins)**: `tgg_coins_wallet`, `_transactions`, `_shop`, `_shop_roles`, `_shop_exitlag`,
  `_purchases`, `_inventory`, `_service_providers`, `_coach_prices`, `_daily_streak`, `_achievements`,
  `_achievements_alts`, `_achievements_finished`, `_daily_aliases`, `_custom_roles`, view `vw_tgg_coins_wallet_total`.
  A variante `tgg_coins_event_*` é a carteira paralela de eventos/tickets — mesma lógica, tabelas separadas.
  O `tipo` do `.addcoins` é o **rótulo** da transação (GIFT, CHAMPIONSHIP…), não a moeda — o
  comando só dá TGG-Coins. No slash ele tem autocomplete (`AUTOCOMPLETES` em
  [src/interactions.js](src/interactions.js)) com os tipos manuais já usados, para "GIFT" e "Gift"
  não virarem dois tipos; os automáticos ficam de fora pela lista `TIPOS_AUTOMATICOS` de
  `getTiposManuaisDeTransacao` — tipo automático novo entra lá também.
- **Fila por tickets**: `ticket_queue` (inclui `aviso_sem_responsavel_em`, o carimbo da cobrança do
  `@auxiliar`), `ticket_activity`, view `vw_ticket_pontos`, função `incrementar_atividade_ticket`.
- **Moderação/diversos**: `warnings`, `mutes`, `motd`, `birthdays`, `tgg_quiz_completed`, `contador_crz`.
- **Insígnias do `.profile`**: `profile_badges`, `profile_badge_tiers`, `profiles`, `weekly_mvp_history`,
  `player_activity` — SQL em [docs/sql/insignias.sql](docs/sql/insignias.sql).

## Convenções

- Toda saída ao usuário é **embed**, via os builders de [utils/discordUtils.js](utils/discordUtils.js)
  (`createErrorEmbed`, `createSuccessEmbed`, `createLoadingEmbed`, `createWarningEmbed`).
  Listas longas usam `createPagination`; ações destrutivas usam `awaitConfirmation`.
  O `time` de `createPagination` é a vida útil **absoluta** do collector, e o padrão são 60s — lista
  com muitas páginas fica inalcançável do meio para o fim. Passe `idle` (reinicia a cada clique) e um
  `time` maior de teto, como faz o `.lb-guilda`. Os outros comandos paginados ainda estão nos 60s.
- Texto voltado ao usuário em **português (pt-BR)**, e em inglês para os cargos EU e NA nos comandos que já
  passam pelo tradutor (ver [Idioma por cargo](#idioma-por-cargo-pten)); logs em inglês com prefixo entre colchetes
  (`[CRON]`, `[ELO ADD]`, `[WeeklyInfo]`).
- Erros: handlers deixam a exceção subir para o try/catch de `index.js`/`interactions.js`, que responde um
  embed de erro genérico. Falhas de API externa que não devem abortar o fluxo são engolidas com
  `.catch(() => {})` e um `console.warn`.
- Emojis customizados do servidor ficam em [config/emojis.js](config/emojis.js) — usar `EMOJIS.x`, não colar o ID.
- O README lista um roadmap com itens marcados; ao concluir algo que está lá, atualize o checkbox.

### Onde a função mora

O corte é por **assunto**, não por tipo. "Todo comando aqui, toda função ali" produz um saco único
que cresce para sempre; o que paga é separar o que **muda por motivo próprio** ou o que **mais de um
lugar precisa**. [src/services/contribuicaoSemanal.js](src/services/contribuicaoSemanal.js) é o
modelo: 123 linhas, importado por MVP, inativação, lembrete de domingo e `.scan` — se cada um
calculasse do seu jeito, a prévia de domingo discordaria da quarta-feira. Já `parseColor` em
[src/admin.js](src/admin.js) é usado por um handler 20 linhas acima: extrair só custaria um pulo
entre arquivos.

Na prática:

- Função de apoio usada por **um** handler fica no mesmo arquivo, logo abaixo dele. Não extraia.
- Usada por **dois ou mais**, ou que carrega regra de negócio que precisa bater entre rotinas →
  arquivo próprio em [src/services/](src/services/) (regra) ou [src/handlers/](src/handlers/) (apoio de UI).
- Arquivo passando de **~800 linhas** é sinal de corte, mas o corte tira um **assunto inteiro**
  (handler + os helpers dele), nunca "as funções". Os alvos abertos hoje são o bloco de justificativa
  em `public.js` (~410 linhas) e o de warns em `admin.js` (~490).
- Não faça reorganização de arquivo grande "de passagem" — só quando a tarefa já for mexer nele.
  Não há teste; verificação é rodar o bot no Discord.

### Comentários

Comentário explica **por quê**, nunca **o quê** — linha que traduz o código para português é ruído.
Passando de 3 linhas, o conteúdo pertence a este arquivo ou a [docs/](docs/), não inline. A exceção
é decisão não recuperável lendo o código, e essa vale ouro: por que base 0 tem dois significados
([contribuicaoSemanal.js:65](src/services/contribuicaoSemanal.js#L65)), por que a tolerância existe,
por que Bronze e Tin ficam de fora. Nesses casos, registre a **data da medição** junto.
