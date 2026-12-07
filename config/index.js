
// deprecated
export const ALLOWED_USER_IDS = ['1447168951963353209', '252249131202904074', '1475984881640280126', '469616482721071134'];

// Staff Roles ID's
export const STAFF_ROLE_IDS = {
  assistant: '1514285348971085864', // mesmo nível do helper
  helper: '1467177078204924168',
  moderator: '1461777581983535289',
  supervisor: '1437445763721592892',
  administrator: '1466951488730431518',
  viceLeader: '1465154307002470596',
  leader: '1437427830286717009',
}

// Admins do bot definidos pelo operador: acesso administrativo sem depender de cargo no Discord.
// O ID fica no ambiente da instalação, nunca fixado no código.
export const BOT_ADMIN_USER_IDS = new Set(
  (process.env.BOT_ADMIN_USER_IDS || '').split(/[\s,]+/).filter(id => /^\d{17,20}$/.test(id)),
);

// Idioma das respostas por cargo do Discord (ver src/i18n/index.js). Quem não tem nenhum destes recebe português.
export const idiomas = {
  en: [
    '1536339002238705734', // EU
    '1543642248585937057', // NA
  ],
};

// Modo dev: sobe o bot sem nada que afete o servidor real - sem registrar slash
// commands, sem crons, sem lembrete de inativos, sem restaurar mutes/warns.
//
//   npm start      -> produção (a VM usa esse, nunca precisa de ajuste)
//   npm run dev    -> desenvolvimento
//
// Aceita a flag --dev ou BOT_MODE=dev no ambiente. Sem nenhum dos dois, é produção.
// Ver docs/modo-dev.md.
const devPorFlag = process.argv.includes('--dev');
const devPorEnv = (process.env.BOT_MODE || '').trim().toLowerCase() === 'dev';

export const runtime = {
  isDev: devPorFlag || devPorEnv,
  // Escotilha para testar comando novo: registra os slash commands mesmo em dev.
  // Em produção o registro acontece sempre.
  registerCommandsInDev:
    process.argv.includes('--register-commands') || process.env.DEV_REGISTER_COMMANDS === 'true',
};

export const discord = {
  token: process.env.DISCORD_TOKEN,
  guildId: process.env.DISCORD_GUILD_ID,
  applicationId: '1470608096056447006',
};

export const supabase = {
  url: process.env.SUPABASE_URL,
  serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  anonKey: process.env.SUPABASE_ANON_KEY,
};

export const brawlhalla = {
  apiKey: process.env.BRAWLHALLA_API_KEY,
  clanId:'396943',
};

// Consulta em linguagem natural (`.ia`) - ver src/services/iaProvider.js.
// A IA só escolhe qual função do bot responde a pergunta e escreve a frase; todo número sai do
// código, das mesmas funções que decidem o MVP e a inativação.
const iaProvider = (process.env.IA_PROVIDER || 'gemini').trim().toLowerCase();
const iaTimeout = Number(process.env.IA_TIMEOUT_MS);
export const ia = {
  channelId: '1437416406038872225', // IA somente em #comandos, inclusive staff e admins.
  provedor: iaProvider,
  apiKey: process.env.GEMINI_API_KEY,
  openaiApiKey: process.env.OPENAI_API_KEY,
  openaiReasoningEffort: process.env.OPENAI_REASONING_EFFORT || 'none',
  ollamaUrl: process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
  // Flash Lite, não Flash: o free tier do `gemini-3.6-flash` dá 20 requisições por dia e cada
  // pergunta gasta duas (escolher a ferramenta + redigir), então eram 10 perguntas por dia. O
  // 3.5-flash-lite dá 500 (medido em 11/08/2026), e a tarefa aqui é roteamento, não raciocínio.
  // Precisa ser um modelo com function calling - Gemma e os de embedding/tradução não servem.
  // Modelo aposentado devolve 404: conferir em ai.google.dev/gemini-api/docs/models e trocar por
  // env, sem mexer no código.
  modelo: iaProvider === 'openai' ? process.env.OPENAI_MODEL || 'gpt-6-luna' : iaProvider === 'ollama' ? process.env.OLLAMA_MODEL || 'qwen3.5:4b' : process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  // A leitura de contribuição já gasta alguns segundos antes da IA entrar; 20s é o teto de cada
  // uma das duas chamadas, para o comando não ficar pendurado se o provedor engasgar.
  timeoutMs: Number.isFinite(iaTimeout) && iaTimeout >= 1000 && iaTimeout <= 120000 ? iaTimeout : iaProvider === 'gemini' ? 20_000 : 60_000,
  maxPergunta: 300,
};

export const inactivePlayers = {
  inactiveRoleId: '1468593277363290304',
  // Canal dos inativos: onde o lembrete diário é postado e o único lugar onde `.active` funciona.
  // Não confundir com `avisoChannelId` — este aqui é o canal em que o inativo interage.
  channelId: '1468600851290521692',
  // Anúncio da inativação semanal (quarta 06:10, src/services/weeklyInactiveService.js).
  avisoChannelId: '1536704688689516624', // log-guilda
  // Desliga **todos** os avisos automáticos de inatividade: DM da marcação, ping diário,
  // chamada da staff no domingo e anúncios em canal. A marcação da quarta, o cargo de inativo,
  // a liberação de quem bateu o mínimo e o `.active` no `channelId` continuam funcionando.
  // Pausado pelo usuário em 06/12/2026; religar = voltar para true.
  messageEnabled: false,
  // Chamada da staff, domingo 06:00, no próprio `channelId`
  // (ver src/services/avisoRemocaoInativos.js). Vai no canal dos inativos e não na log-guilda
  // de propósito: é onde a conversa com essas pessoas acontece, e o membro ler que a staff está
  // decidindo ainda é uma chance de ele aparecer.
  removalNotice: {
    officerRoleId: '1437427655950467242', // @Officer — único ping da mensagem
  },
};

// Pedidos de blindagem do `.justificativa`: onde a staff aprova ou recusa
// (ver src/services/weeklyInactiveService.js e o roteamento em src/interactions.js).
export const justificativas = {
  channelId: '1536704688689516624', // log-guilda
};

// Lembrete de domingo 12:00 para quem ainda não bateu a contribuição mínima
// (ver src/services/contributionReminderService.js). A semana só fecha na quarta 06:00, mas
// domingo ainda dá tempo de correr atrás. messageEnabled desliga o lembrete inteiro (canal + DM)
// no cron; sem channelId só o post do canal é pulado — as DMs continuariam saindo.
export const contributionReminder = {
  channelId: '1440865671150829648', // tgg-geral
  // Pausado pelo usuário em 15/11/2026.
  messageEnabled: false,
};

// Aviso no procurando-jogo quando alguém chama partida no modo que não é o da semana
// (ver src/services/avisoModoDaSemana.js). Sem channelId o aviso inteiro fica desligado.
export const avisoModoDaSemana = {
  channelId: '1466501462594158684', // procurando-jogo
};

export const tickets = {
  filaDeEsperaRoleId: '1466815420630565069',
  entrarNaGuildaChannelId: '1484570233124421692',
  filaGuildaChannelId: '1473760891676786801',
  // Quem atende ticket. É marcado no próprio ticket a cada 2h enquanto ninguém assume
  // (ver src/services/ticketSemResponsavel.js). Sem ele essa cobrança fica desligada.
  auxiliarRoleId: '1527468795894042685',
};

// Alerta de quem fica na faixa baixa de contribuição por várias semanas seguidas — quarta 06:20,
// logo depois da inativação (ver src/services/contribuicaoNaFaixa.js). É o outro lado da régua:
// a inativação pega quem ficou abaixo de 1.000, isto pega quem passa raspando toda semana e
// ninguém nota. Sem channelId o alerta é pulado; sem officerRoleId ele sai sem ping.
export const contribuicaoNaFaixa = {
  minimo: 1000,
  maximo: 2000,
  semanas: 3,
  channelId: '1536704688689516624', // log-guilda
  officerRoleId: '1437427655950467242', // @Officer - único ping da mensagem
  suporteChannelId: '1461132037908856964', // suporte - onde a conversa com o membro é aberta
  // A lista é quebrada em vários embeds na mesma mensagem. O teto de um embed são 25 campos, e
  // cada membro gasta 1,5 deles (o separador que fecha a linha a cada par), então 10 por embed
  // dão 15 campos e sobra folga.
  maxPorEmbed: 10,
  // Teto de segurança da mensagem inteira: os **6.000 caracteres somando todos os embeds**. Com
  // ~160 por membro, acima de ~35 o Discord recusa a mensagem inteira. Cada membro listado também
  // custa uma chamada de API para os jogos da semana corrente. O que passar daqui sai contado no
  // rodapé, nunca cortado em silêncio.
  maxLinhas: 30,
};

// Filtro de inatividade dentro da fila, todo dia 07:00
// (ver src/services/ticketInatividade.js). Só vale do `posicaoMinima` para trás: quem está perto
// de entrar já está sendo conversado pela staff, e cobrar interação de quem é o próximo da fila
// não faz sentido.
export const ticketInatividade = {
  posicaoMinima: 10,
  diasParado: 4,
  // Prazo do membro para dar sinal antes de o responsável ser chamado. A verificação é diária,
  // então na prática a escalada cai na rodada do dia seguinte.
  horasParaEscalar: 24,
  channelId: '1536704688689516624', // log-guilda - resumo para a staff
};

// Ticket apagado quando quem abriu não escreve nada nas primeiras `horas`, de hora em hora
// (ver src/services/ticketSemResposta.js). O prazo também sai no aviso postado no ticket novo.
export const ticketSemResposta = {
  horas: 24,
  channelId: '1536704688689516624', // log-guilda - registro do que foi apagado
};

// Detecção de season nova, todo dia 12:00 (ver src/services/detectorDeSeason.js). Não há endpoint
// que diga quando a season vira: o sinal é o contador de jogos ranqueados 1v1 voltar para trás. Só
// conta como reset se TODAS as `amostra` contas lidas caírem (decisão do usuário, 28/10/2026).
export const deteccaoDeSeason = {
  amostra: 5,
  // Conta com poucos jogos na base não diz nada: cair de 2 para 0 também acontece por leitura vazia.
  minimoDeJogosNaBase: 10,
  // Leitura que falha não conta como amostra; desiste depois de tantas tentativas.
  maxTentativas: 15,
  // Seasons duram ~13 semanas. Logo depois de uma virada a base da semana anterior ainda é da
  // season velha e tudo "cai" de novo — esse intervalo impede registrar a mesma virada duas vezes.
  diasMinimosEntreSeasons: 30,
  channelId: '1536704688689516624', // log-guilda
};

export const birthdays = {
  roleId: '1478478167961370845',
  channelId: '1437416350183325727',
};

export const tggCoinsEvents = {
  anunciosChannelId: '1437415122837573695', // Canal de anúncios
};

// Loja TGG-Coins (`.shop`/`.buy`, ver src/tggCoinsCommands.js). `coachingEnabled: false` tira a
// categoria Coaching do seletor e bloqueia a compra de item COACH; os itens continuam no banco,
// então religar basta voltar para true. Não afeta o resto da loja nem históricos já pagos.
export const loja = {
  coachingEnabled: false,
};

// Cadastro automático das missões, toda quinta 06:00 (ver src/services/weeklyMissionsService.js).
// Sem channelId as missões continuam sendo cadastradas - só o anúncio é pulado.
//
// São duas saídas com públicos diferentes, e uma não substitui a outra: o aviso da staff em
// log-guilda existe pra alguém conferir o cadastro contra o jogo, e o post em guild-updates é
// a chamada para a guilda, com a arte e o ping. Cada uma falha por conta própria.
export const weeklyMissions = {
  channelId: '1536704688689516624', // log-guilda - registro para a staff
  correcaoUrl: 'https://teamtgg.com.br/cadastro_missao', // onde corrigir divergência
  postChannelId: '1451542963854508227', // guild-updates - post para a guilda
  roleId: '1437441679572471940',        // @TGG - sem isso o post sai sem ping
};

// Cadastro automático das conquistas do .conquistas, toda quinta 06:00, logo depois das missões
// (ver src/services/weeklyAchievementsService.js). Sem channelId as conquistas continuam sendo
// cadastradas - só o aviso da staff é pulado.
export const weeklyAchievements = {
  channelId: '1536704688689516624', // log-guilda - registro para a staff
  correcaoUrl: 'https://teamtgg.com.br/cadastro_conquistas', // onde corrigir divergência
};

// MVP da semana, trocado sozinho na quarta 06:00 (ver src/services/weeklyMvpService.js).
// `limite` são as vagas de contagem: officers/admins e o líder recebem o cargo enquanto a
// contagem corre, mas não ocupam vaga. Sem channelId o cargo continua sendo trocado - só o
// anúncio é pulado.
export const weeklyMvp = {
  roleId: '1448466041997889769',
  channelId: '1536704688689516624', // log-guilda
  limite: 14,
  // Prêmio em TGG Coins pelas três maiores contribuições da semana. Aqui é o topo do ranking
  // puro: staff concorre e recebe igual, ao contrário das vagas do cargo, onde ela não ocupa lugar.
  premios: { 1: 250, 2: 200, 3: 150 },
};

// Insígnias do .profile, recalculadas às 04:00 (ver src/services/insigniasMotor.js).
export const insignias = {
  // O cargo VIP da loja (ROLE, 5.000). Existe também "Cargos de cor (VIP)" (ROLE_VIP, 1.000), que
  // é o que o VIP destrava — a insígnia é de comprar o VIP, não o que ele compra.
  vipShopId: '5dc0490c-1cc9-4df2-af7f-ddb0365af618',
  // Trégua. O Topson é o líder hoje, mas a insígnia é sobre a pessoa, por isso não usa LEADER_ID.
  topsonId: '252249131202904074',
};

// .profile (ver src/handlers/perfilHandlers.js). Em teste até o lançamento: assistant para cima e só aqui,
// sem isenção (pedido do usuário, 14/09/2026). No lançamento vai para Comandos (1437416406038872225), staff isenta.
export const perfil = {
  channelId: '1437504463375175936', // Comandos Staff
  logChannelId: '1536704688689516624', // log-guilda - mensagem de perfil apagada pela staff
  mensagemMax: 150,
  syncCooldownMs: 15 * 60 * 1000,
};

// Warn, mute, kick e ban da staff postados em público (ver src/services/hallDaVergonha.js).
// Sem channelId a punição continua sendo aplicada - só o post é pulado.
export const hallDaVergonha = {
  channelId: '1522264218311852252', // 🔕｜hall-da-vergonha
};

// Fim de mute reagendado depois de restart (ver src/services/muteManager.js). O canal onde o
// .mute foi dado não é gravado, então o aviso vai para cá.
export const mutes = {
  logChannelId: '1536704688689516624', // log-guilda
};

// Cargos personalizados da loja (ver src/cargosPersonalizados.js): nascem logo abaixo do separador.
export const cargosPersonalizados = {
  separadorRoleId: '1497685633039077396', // =- Custom -=
};

// Boas-vindas com imagem a quem entra no servidor (ver src/services/boasVindas.js), no lugar do Apolo.
export const boasVindas = {
  channelId: '1437416576189202484', // joins
};

// Duelo semanal de guildas, cadastrado sozinho na quinta 06:00 (ver src/services/guildDuelService.js).
export const guildDuel = {
  ourGuildId: '396943',
  channelId: '1536704688689516624', // log-guilda
};

// Aviso de movimentação na guilda do jogo - entrou, saiu, promovido, rebaixado
// (ver src/services/guildHistoryService.js). A tabela `guild_membership_history` é alimentada
// pelo cron do site a cada 15 min; o bot só lê e avisa.
export const guildHistory = {
  channelId: '1536704688689516624', // log-guilda
  // Teto por ação em cada aviso: leva grande vira uma linha de resumo em vez de estourar
  // o limite de 1024 caracteres do campo do embed.
  maxPorAcao: 15,
};

export const motd = {
  url: 'https://teamtgg.com.br/api/motd.php',
  channelId: '1437416481343406122', // Principal
};

// Vídeo explicativo da guilda (.video-guilda / .explicacao)
export const videoGuilda = {
  message: {
    channelId: '1448392117410857092',
    messageId: '1532359890855530626',
  },
};
