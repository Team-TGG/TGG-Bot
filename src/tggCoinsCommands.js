// Comandos da TGG-Coins
import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, StringSelectMenuBuilder, ButtonStyle, ComponentType } from 'discord.js';
import * as tggCoins from './tggCoins.js';
import { getUserByDiscordId, getMissionWeekStart, formatDateBR, getMissionWeekEnd, resolveBrawlhallaId, loadAliases } from './db.js';
import { fetchPlayerStats, fetchPlayerStatsNoResolve, fetchGuildMembers } from './brawlhalla.js';
import { createErrorEmbed, createSuccessEmbed, createLoadingEmbed, sendCleanMessage, createPagination, awaitConfirmation } from '../utils/discordUtils.js';
import { adminOnly, ROLE_HIERARCHY, hasPermission } from '../utils/permissions.js';
import { EMOJIS } from '../config/emojis.js';
import { STAFF_ROLE_IDS, loja as lojaConfig } from '../config/index.js';
import { buyHandlers, typeConfig, getTypeConfig, buildHeader, buildMissionText, getDailyReward, QUIZ_REWARD, quizQuestions, shuffleArray, OPTION_LETTERS } from './handlers/tggCoinsHandlers.js';

// Cargos relacionados às TGG-Coins (IDs dos cargos no Discord)
export const TGG_COINS_ROLES = {
  MVP_SEMANAL:  '1448466041997889769',  // MVP Semanal
  VIP:          '1490462353995731054',  // VIP
  BOOSTER:      '1437560273031528470'   // Booster
};

// Funções auxiliares

// Função pra rodar o daily normalmente, também é chamada quando o usuário recupera a streak
async function runDaily(target, member, discordId, streak, eventStreak, recovered) {
  const activeEvent = await tggCoins.getActiveEvent();

  const {reward: baseReward, message: streakMessageBase} = getDailyReward(streak);

  let reward = baseReward;
  let streakMessage = streakMessageBase;

  if (recovered) {
    streakMessage += `\n💸 Streak recuperada por 300 moedas!`;
  }

  let multiplier = 1;
  let bonusDetails = [];

  if (member.roles.cache.has(TGG_COINS_ROLES.MVP_SEMANAL)) {
    multiplier += 0.4;
    bonusDetails.push('✨ MVP Semanal (+40%)');
  }

  if (member.roles.cache.has(TGG_COINS_ROLES.VIP)) {
    multiplier += 0.2;
    bonusDetails.push('💎 VIP (+20%)');
  }

  const original = reward;
  reward = Math.round(reward * multiplier);
  const bonus = reward - original;

  let bonusMessage = '';
  if (bonus > 0) {
    bonusMessage = `\n${bonusDetails.join('\n')}\n💰 Bônus total: +${bonus} TGG-Coins`;
  }

  await tggCoins.upsertUserStreak(discordId, streak);

  let ticketBalance = null;
  let ticketReward = 0;

  // Se tiver evento, mexe no streak do evento
  if (activeEvent && eventStreak) {
    await tggCoins.upsertEventUserStreak(discordId, eventStreak);

    ticketReward = getDailyReward(eventStreak).reward;

    // VIP NÃO multiplica tickets
    if (member.roles.cache.has(TGG_COINS_ROLES.MVP_SEMANAL)) {
      ticketReward = Math.floor(ticketReward * 1.4);
    }
  }

  await tggCoins.addTransaction(discordId, reward, 'DAILY', 'Recompensa diária');
  const newBalance = await tggCoins.updateBalance(discordId, reward);

  // Verifica se tem algum evento ativo, caso tenha, adiciona os tickets para o usuário
  if (activeEvent) {
    await tggCoins.addTicketTransaction(discordId, activeEvent.id, ticketReward, 'DAILY', 'Tickets do evento (daily)');
    ticketBalance = await tggCoins.updateTicketBalance(discordId, ticketReward);
  }

  const replyMethod = target.edit.bind(target);

  // Embed caso não tenha evento ativo
  if (!activeEvent) {
    return replyMethod({
      embeds: [
        createSuccessEmbed(
          'TGG Coins recebidas!', 
          `${EMOJIS.TGGcoin} +${reward} TGG-Coins\n${streakMessage}${bonusMessage}\n\nSaldo atual: **${newBalance.toLocaleString('pt-BR')}**`
        )
      ],
      components: []
    });
  }

  // Embed caso tenha evento ativo
  return replyMethod({
    embeds: [
      createSuccessEmbed(
        'Recompensas recebidas!',
        `💰 Ganhos de hoje
        +${reward} TGG-Coins ${EMOJIS.TGGcoin}
        +${ticketReward} Tickets ${EMOJIS.tickets}

        ${streakMessage}
        ${EMOJIS.tickets} Streak do Evento: ${eventStreak} dias
        ${bonusMessage}

        📦 Saldos atuais
        ${EMOJIS.TGGcoin} TGG-Coins: **${newBalance.toLocaleString('pt-BR')}**
        ${EMOJIS.tickets} Tickets: **${ticketBalance.toLocaleString('pt-BR')}**`
      )
    ],
    components: []
  });
}

// ---- .daily ----
export async function handleDaily(message) {
  const loading = await message.reply({ embeds: [createLoadingEmbed(`${EMOJIS.loading} Resgatando daily...`)] });

  try {
    const discordId = message.author.id;

    // Verifica se o usuário é ativo
    const user = await getUserByDiscordId(discordId);

    if (!user || !user.active) {
      return loading.edit({
        embeds: [
          createErrorEmbed('Acesso Negado', 'Você não está na guilda.')
        ]
      });
    }

    // Pega o horário do último daily
    const lastDaily = await tggCoins.getLastDaily(discordId);
    const streakData = await tggCoins.getUserStreak(discordId);

    const activeEvent = await tggCoins.getActiveEvent();
    const eventStreakData = activeEvent ? await tggCoins.getEventUserStreak(discordId) : null;

    const now = new Date();

    // Normalização para usar o daily às 00:00
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);

    // Próximo reset (00:00 do próximo dia)
    const nextReset = new Date(today);
    nextReset.setDate(nextReset.getDate() + 1);

    const remainingMs = nextReset - now;
    const hoursLeft = Math.floor(remainingMs / (1000 * 60 * 60));
    const minutesLeft = Math.floor((remainingMs % (1000 * 60 * 60)) / (1000 * 60));
    const secondsLeft = Math.floor((remainingMs % (1000 * 60)) / 1000);

    let streak = 1;
    let eventStreak = activeEvent ? 1 : null;
    let recovered = false;

    const RECOVERY_COST = 300;

    if (lastDaily) {
      const last = new Date(lastDaily.created_at);

      const lastDay = new Date(last);
      lastDay.setHours(0, 0, 0, 0);

      const diffDays = Math.floor((today - lastDay) / (1000 * 60 * 60 * 24));

      // Bloquear dailys no mesmo dia
      if (diffDays === 0) {
        return loading.edit({
          embeds: [
            createErrorEmbed(
              'Daily já resgatado',
              `Você já resgatou hoje.\n\n⏳ Reset em ${hoursLeft}h ${minutesLeft}m ${secondsLeft}s`
            )
          ]
        });
      }

      // Continua streak se tiver resgatado ontem, senão perde a streak
      if (diffDays === 1) {
        streak = (streakData?.streak || 0) + 1;

        if (activeEvent) {
          eventStreak = (eventStreakData?.streak || 0) + 1;
        }
      }

      // Se perdeu o streak (não resgatou ontem), dá opção de recuperar se a streak for maior que 0, senão começa do 1
      else if (diffDays === 2) {
        if (streakData?.streak > 0) {
          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId(`recover_${discordId}`)
              .setLabel('Recuperar streak')
              .setStyle(ButtonStyle.Success),

            new ButtonBuilder()
              .setCustomId(`skip_${discordId}`)
              .setLabel('Ignorar')
              .setStyle(ButtonStyle.Secondary)
          );

          await loading.edit({
            embeds: [
              createErrorEmbed(
                'Streak perdida!',
                `Você perdeu sua streak de **${streakData.streak} dia(s)**.\n\nDeseja recuperar por **${RECOVERY_COST} moedas**?\n\n⏳ Reset em ${hoursLeft}h ${minutesLeft}m ${secondsLeft}s`
              )
            ],
            components: [row]
          });

          const filter = i => i.user.id === discordId;
          const collector = loading.createMessageComponentCollector({
            filter,
            time: 30000,
            max: 1
          });

          collector.on('collect', async (interaction) => {
            try {
              await interaction.deferUpdate();
              let finalStreak = 1;
              let finalEventStreak = activeEvent ? 1 : null;

              if (interaction.customId.startsWith('recover')) {
                const balance = await tggCoins.getBalance(discordId);

                if (balance >= RECOVERY_COST) {
                  await tggCoins.addTransaction(
                    discordId,
                    -RECOVERY_COST, 
                    'STREAK_RECOVERY', 
                    'Recuperação de streak'
                  );
                  
                  await tggCoins.updateBalance(discordId, -RECOVERY_COST);

                  finalStreak = (streakData?.streak || 0) + 1;
                  recovered = true;

                  if (activeEvent) {
                    finalEventStreak = (eventStreakData?.streak || 0) + 1;
                  }
                }
              }

              await runDaily(loading, message.member, discordId, finalStreak, finalEventStreak, recovered);

            } catch (err) {
              console.error(err);

              if (loading.editable) {
                await loading.edit({
                  embeds: [createErrorEmbed('Erro', 'Ocorreu um erro ao processar sua recompensa.')],
                  components: []
                }).catch(() => {});
              }
            }
          });

          collector.on('end', async (collected) => {
            if (collected.size === 0) {
              await loading.edit({
                embeds: [
                  createErrorEmbed(
                    'Tempo esgotado',
                    `Você não respondeu a tempo.\n\n⏳ Reset em ${hoursLeft}h ${minutesLeft}m ${secondsLeft}s`
                  )
                ],
                components: []
              });
            }
          });

          return;
        }

        streak = 1;

        if(activeEvent){
          eventStreak = 1;
        }
      }

      // Se perder mais de um dia, perde a streak normalmente
      else {
        streak = 1;

        if(activeEvent){
          eventStreak = 1;
        }
      }
    }

    // Fluxo normal da função
    return runDaily(loading, message.member, discordId, streak, eventStreak, recovered);

  } catch (err) {
    return loading.edit({
      embeds: [createErrorEmbed('Erro no daily', err.message)]
    });
  }
}

// ---- .balance ----
export async function handleBalance(message) {
  try {
    let discordId = message.author.id;
    const args = message.content.trim().split(/\s+/);
    const mentionMatch = message.content.match(/<@!?(\d+)>/);

    if (mentionMatch) {
      discordId = mentionMatch[1];
    } else if (args[1] && /^\d+$/.test(args[1])) {
      discordId = args[1];
    }

    const user = await getUserByDiscordId(discordId);
    if (!user || !user.active) {
      return message.reply({
        embeds: [createErrorEmbed('Acesso Negado', 'Você não está na guilda.')]
      });
    }

    const targetMember = await message.guild.members
      .fetch(discordId)
      .catch(() => null);

    const displayName = targetMember
      ? targetMember.displayName
      : user.nickname || 'Usuário';

    const balance = await tggCoins.getBalance(discordId);
    const activeEvent = await tggCoins.getActiveEvent();

    let description = `${EMOJIS.TGGcoin} Você possui **${balance.toLocaleString('pt-BR')} TGG-Coins**`;

    if (activeEvent) {
      const ticketBalance = await tggCoins.getEventBalance(discordId);
      description += `\n${EMOJIS.tickets} Você possui **${ticketBalance.toLocaleString('pt-BR')} Tickets**`;
    }

    return message.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x5865f2)
          .setTitle(`${EMOJIS.TGGcoin} Seu saldo`)
          .setDescription(description)
          .setTimestamp()
      ]
    });

  } catch (err) {
    return message.reply({
      embeds: [createErrorEmbed('Erro', err.message)]
    });
  }
}

// ---- .historico ----
export async function handleHistorico(message, args) {
  try {
    let targetId = message.author.id;

    // Permite mencionar usuário ou passar ID
    if (args?.length) {
      const mention = message.mentions.users.first();

      if (mention) {
        targetId = mention.id;
      } else if (/^\d+$/.test(args[0])) {
        targetId = args[0];
      }
    }

    const user = await getUserByDiscordId(targetId);
    if (!user || !user.active) {
      return message.reply({
        embeds: [createErrorEmbed('Acesso Negado', 'Você não está na guilda.')]
      });
    }

    const limit = 5;

    async function generateEmbed(page) {
      const { data, total } = await tggCoins.getTransactions(targetId, page, limit);

      const totalPages = Math.ceil(total / limit) || 1;

      if (data.length === 0) {
        return new EmbedBuilder()
          .setColor(0xed4245)
          .setTitle('📜 Histórico vazio')
          .setDescription('Nenhuma transação encontrada.');
      }

      const description = data.map(t => {
        const date = new Date(t.created_at).toLocaleString('pt-BR');

        const sinal = t.amount >= 0 ? '+' : '-';

        return `**${sinal}${Math.abs(t.amount).toLocaleString('pt-BR')}** | ${t.description}\n${date}`;
      }).join('\n\n');

      return new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(targetId === message.author.id ? '📜 Seu histórico' : '📜 Histórico do usuário')
        .setDescription(description)
        .setFooter({ text: `Página ${page}/${totalPages}` })
        .setTimestamp();
    }

    await createPagination(message, {
      getEmbed: generateEmbed,
      getTotalPages: async () => {
        const { total } = await tggCoins.getTransactions(targetId, 1, limit);
        return Math.ceil(total / limit) || 1;
      },
    });

  } catch (err) {
    return message.reply({
      embeds: [createErrorEmbed('Erro', err.message)]
    });
  }
}

// ---- .leaderboard ----
export async function handleLeaderboard(message) {
  try {
    const limit = 10;

    // Ver se algum evento está ativo para colocar o leaderboard de tickets
    const activeEvent = await tggCoins.getActiveEvent();
    const hasEvent = !!activeEvent;

    // Carregar membros no cache uma vez
    await message.guild.members.fetch();

    let mode = 'COINS';

    // Guarda informação em um cache
    const cache = {coins: null, totalCoins: null, tickets: null, streak: null};

    // Carrega o leaderboard inteiro de uma vez
    cache.coins = await tggCoins.getLeaderboard(1, 9999);

    // Carrega leaderboard de moedas totais
    cache.totalCoins = await tggCoins.getTotalCoinsLeaderboard(1, 9999);

    // Carrega o leaderboard de tickets apenas se tiver evento
    if (hasEvent) {
      cache.tickets = await tggCoins.getEventLeaderboard(1, 9999);
    }

    // Carrega leaderboard de streak sempre
    cache.streak = await tggCoins.getStreakLeaderboard(1, 9999);

    async function generateEmbed(page) {

      const source =
        mode === 'TICKETS'
          ? cache.tickets
          : mode === 'TOTAL'
            ? cache.totalCoins
            : mode === 'STREAK'
              ? cache.streak
              : cache.coins;

      const total = source.total;
      const totalPages = Math.ceil(total / limit) || 1;

      if (page > totalPages) page = totalPages;

      const start = (page - 1) * limit;
      const pageData = source.data.slice(start, start + limit);

      if (pageData.length === 0) {
        return new EmbedBuilder()
          .setColor(0xed4245)
          .setTitle('🏆 Leaderboard vazio');
      }

      const description = await Promise.all(
        pageData.map(async (user, index) => {
          const position = (page - 1) * limit + index + 1;

          let username = `ID: ${user.discord_id}`;

          // Usa cache primeiro
          const member = message.guild.members.cache.get(user.discord_id);

          if (member) {
            username = member.displayName;
          }

          const medal =
            position === 1 ? '🥇' :
            position === 2 ? '🥈' :
            position === 3 ? '🥉' :
            `#${position}`;

          const value = mode === 'TICKETS'
            ? `${(user.balance ?? 0).toLocaleString('pt-BR')} Tickets`
            : mode === 'STREAK'
              ? `🔥 ${user.streak ?? 0} dia(s)`
              : `${(user.balance ?? 0).toLocaleString('pt-BR')} TGG-Coins`;

          return `${medal} **${username}** - ${value}`;
        })
      );

      return new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(
          mode === 'TICKETS'
            ? '🎟️ Leaderboard de Tickets'
            : mode === 'TOTAL'
              ? '🏆 Leaderboard de Coins Totais'
              : mode === 'STREAK'
                ? '🔥 Leaderboard de Streak'
                : '🏆 Leaderboard'
        )
        .setDescription(description.join('\n'))
        .setFooter({text: mode === 'TOTAL'
              ? `Página ${page}/${totalPages} • Total de moedas já adquiridas`
              : `Página ${page}/${totalPages}`
        })
        .setTimestamp();
    }

    await createPagination(message, {
      getEmbed: generateEmbed,
      getTotalPages: () => {
        const source = mode === 'TICKETS' ? cache.tickets : mode === 'TOTAL' ? cache.totalCoins : mode === 'STREAK' ? cache.streak : cache.coins;
        return Math.ceil(source.total / limit) || 1;
      },
      prevId: 'prev_lb',
      nextId: 'next_lb',
      extraButtons: () => [
        new ButtonBuilder()
          .setCustomId('toggle_total')
          .setLabel(mode === 'TOTAL' ? 'Ver Atuais' : 'Ver Totais')
          .setEmoji(EMOJIS.TGGcoin)
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('toggle_streak')
          .setLabel(mode === 'STREAK' ? 'Ver Coins' : 'Ver Streak')
          .setEmoji('🔥')
          .setStyle(ButtonStyle.Secondary),
        ...(hasEvent ? [
          new ButtonBuilder()
            .setCustomId('toggle_mode')
            .setLabel(mode === 'TICKETS' ? 'Ver TGG Coins' : 'Ver Tickets')
            .setEmoji(mode === 'TICKETS' ? EMOJIS.TGGcoin : EMOJIS.tickets)
            .setStyle(ButtonStyle.Secondary)
        ] : [])
      ],
      onExtra: async (interaction, page) => {
        if (interaction.customId === 'toggle_total') {
          mode = mode === 'TOTAL' ? 'COINS' : 'TOTAL';
          return 1;
        }
        if (interaction.customId === 'toggle_streak') {
          mode = mode === 'STREAK' ? 'COINS' : 'STREAK';
          return 1;
        }
        if (interaction.customId === 'toggle_mode') {
          mode = mode === 'TICKETS' ? 'COINS' : 'TICKETS';
          return 1;
        }
      },
    });

  } catch (err) {
    return message.reply({
      embeds: [createErrorEmbed('Erro', err.message)]
    });
  }
}

// Estado temporário para a loja (Cada usuário tem seu próprio index de loja)
const shopState = new Map();
const SHOP_STATE_TTL = 2 * 60 * 1000; // Expira em 2 minutos

// ---- .shop ----
export async function handleShop(message, args) {
  try {
    const discordId = message.author.id;

    const user = await getUserByDiscordId(discordId);
    if (!user || !user.active) {
      return message.reply({
        embeds: [createErrorEmbed('Acesso Negado', 'Você não está na guilda.')]
      });
    }

    const member = await message.guild.members.fetch(discordId);

    const limit = 5;

    const categoryNames = {
      GERAL: '📦 Geral',
      CARGOS: '🎭 Cargos',
      SERVICOS: '🛠️ Serviços',
      ...(lojaConfig.coachingEnabled ? { COACHING: '🎓 Coaching' } : {}),
    };

    let category = 'GERAL';
    let page = 1;

    const allItems = await tggCoins.getShopItems(1, 9999);

    function getFiltered() {
      const filtered = allItems.data.filter(item => {
        if (tggCoins.getCategory(item.type) !== category) return false;

        if (item.type === 'ROLE_VIP') {
          return member.roles.cache.has(TGG_COINS_ROLES.VIP) || member.roles.cache.has(TGG_COINS_ROLES.BOOSTER);
        }

        return true;
      });

      // Colocar itens de evento em primeiro
      return filtered.sort((a, b) => {
        const aEvent = a.type === 'EVENT' || a.type === 'EVENT_ROLE';
        const bEvent = b.type === 'EVENT' || b.type === 'EVENT_ROLE';

        if (aEvent && !bEvent) return -1;
        if (!aEvent && bEvent) return 1;

        return 0;
      });
    }

    function getPageItems() {
      const filtered = getFiltered();
      const start = (page - 1) * limit;
      return filtered.slice(start, start + limit);
    }

    async function generateEmbed() {
      const filtered = getFiltered();
      const totalPages = Math.ceil(filtered.length / limit) || 1;

      if (page > totalPages) page = totalPages;

      const pageItems = getPageItems();

      const coachRanges = {};

      for (let i = 0; i < pageItems.length; i++) {
        const item = pageItems[i];

        if (item.type === 'COACH') {
          coachRanges[item.id] = await tggCoins.getCoachPriceRange(item.id);
        }
      }

      const hasEvent = allItems.data.some(item => item.type === 'EVENT' || item.type === 'EVENT_ROLE');

      const balance = await tggCoins.getBalance(discordId);
      const eventBalance = hasEvent ? await tggCoins.getEventBalance(discordId) : null;

      let balanceText = `${EMOJIS.TGGcoin} **${balance.toLocaleString('pt-BR')}**`;

      if (hasEvent) {
        balanceText += ` • ${EMOJIS.tickets} **${eventBalance.toLocaleString('pt-BR')}**`;
      }

      shopState.set(discordId, {
        category,
        items: filtered,
        createdAt: Date.now()
      });

      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`🛒 Loja • ${categoryNames[category]}`)
        .setFooter({ text: `• Para comprar um item, digite .buy <número do item>\nPágina ${page}/${totalPages}` });

      // Saldo no topo da loja
      let description = `💰 Seus saldos: ${balanceText}`;

      // Aviso de booster na loja
      if (member.roles.cache.has(TGG_COINS_ROLES.BOOSTER)) {
        description += `\n🔥 Você possui **desconto de Booster (5%)** ativo!`;
      }

      embed.setDescription(description);

      // Se não tiver itens, mostra mensagem de loja vazia
      if (!pageItems.length) {
        embed.setDescription('Nenhum item nesta categoria.');
        return embed;
      }

      pageItems.forEach((item, index) => {
        const position = (page - 1) * limit + index + 1;

        let extra = '';
        if (item.is_unique) extra += ' 🔒 Único';
        if (item.stock !== null) extra += ` • Estoque: ${item.stock}`;

        const finalPrice = tggCoins.getDiscountedPrice(member, item);

        let priceText;

        // Se for um item de coach, mostra a faixa de preço ao invés de um preço fixo, e uma observação que o preço varia conforme o coach escolhido, já que cada coach tem um preço diferente e o usuário escolhe o coach depois de comprar o item, então não tem como mostrar um preço fixo na loja
        if (item.type === 'COACH') {
          const range = coachRanges[item.id];

          if (range) {
            priceText =
              `${EMOJIS.TGGcoin} **${range.min.toLocaleString('pt-BR')} ~ ${range.max.toLocaleString('pt-BR')} TGG-Coins**\n` +
              `👨‍🏫 Valor varia conforme o coach escolhido`;
          } else {
            priceText = `👨‍🏫 Valor definido pelo coach`;
          }
        }
        // Se for um item de evento, mostra o preço em tickets ao invés de coins, e não mostra desconto de booster (desconto não se aplica a itens de evento)
        else if (item.type === 'EVENT' || item.type === 'EVENT_ROLE') {
          priceText = `${EMOJIS.tickets} **${item.price.toLocaleString('pt-BR')} Tickets**`;
        } else if (finalPrice === 0) {
          priceText = `🆓 **Grátis para Booster**`;
        } else {
          priceText = `${EMOJIS.TGGcoin} **${finalPrice.toLocaleString('pt-BR')} TGG-Coins**`;

          if (finalPrice < item.price) {
            priceText = `~~${item.price.toLocaleString('pt-BR')}~~ → ${priceText} 🔥`;
          }
        }

        // Colocar emoji caso seja item de evento
        const emoji = item.type === 'EVENT' || item.type === 'EVENT_ROLE' ? '🎉 ' : '';

        embed.addFields({
          name: `#${position} • ${emoji}${item.name}`,
          value: `${item.description || 'Sem descrição'}\n${priceText}${extra}`,
          inline: false
        });
      });

      return embed;
    }

    function getComponents(filteredLength) {
      const totalPages = Math.ceil(filteredLength / limit) || 1;

      const select = new StringSelectMenuBuilder()
        .setCustomId('shop_category')
        .setPlaceholder('📂 Escolha uma categoria')
        .addOptions([
          { label: '📦 Geral', value: 'GERAL', default: category === 'GERAL' },
          { label: '🎭 Cargos', value: 'CARGOS', default: category === 'CARGOS' },
          { label: '🛠️ Serviços', value: 'SERVICOS', default: category === 'SERVICOS' },
          ...(lojaConfig.coachingEnabled
            ? [{ label: '🎓 Coaching', value: 'COACHING', default: category === 'COACHING' }]
            : [])
        ]);

      const buttons = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('shop_prev')
          .setLabel('⬅️')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(page === 1),

        new ButtonBuilder()
          .setCustomId('shop_next')
          .setLabel('➡️')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(page >= totalPages)
      );

      return [
        new ActionRowBuilder().addComponents(select),
        buttons
      ];
    }

    const filteredInitial = getFiltered();

    const msg = await message.reply({
      embeds: [await generateEmbed()],
      components: getComponents(filteredInitial.length)
    });

    const collector = msg.createMessageComponentCollector({ time: 60000 });

    collector.on('collect', async (interaction) => {
        try {
          if (interaction.user.id !== discordId) {
            return interaction.reply({
              content: 'Você não pode usar isso.',
              ephemeral: true
            });
          }

          if (interaction.customId === 'shop_category') {
            category = interaction.values[0];
            page = 1;
          }

          if (interaction.customId === 'shop_prev') {
            page--;
          }

          if (interaction.customId === 'shop_next') {
            page++;
          }

          const filtered = getFiltered();

          await interaction.update({
            embeds: [await generateEmbed()],
            components: getComponents(filtered.length)
          });

        } catch (err) {
          console.error(err);
        }
    });

  } catch (err) {
    return message.reply({
      embeds: [createErrorEmbed('Erro na loja', err.message)]
    });
  }
}

// ---- .buy ----
export async function handleBuy(message, args) {
  try {
    const discordId = message.author.id;
    const member = await message.guild.members.fetch(discordId);

    const user = await getUserByDiscordId(discordId);
    if (!user || !user.active) {
      return message.reply({
        embeds: [createErrorEmbed('Acesso Negado', 'Você não está na guilda.')]
      });
    }

    const position = parseInt(args[0]);

    if (isNaN(position) || position < 1) {
      return message.reply({
        embeds: [createErrorEmbed('Uso inválido', 'Use: `.buy <número do item>`')]
      });
    }

    // Pega o estado da loja do usuário para saber quais itens ele está vendo
    const state = shopState.get(discordId);

    if (!state) {
      return message.reply({
        embeds: [createErrorEmbed('Erro', 'Abra a loja primeiro usando `.shop`.')]
      });
    }

    // Se a loja tiver expirado (2 minutos sem usar), remove o estado e pede para abrir a loja de novo
    if (Date.now() - state.createdAt > SHOP_STATE_TTL) {
      shopState.delete(discordId);

      return message.reply({
        embeds: [createErrorEmbed('Tempo expirado', 'Abra a loja novamente com `.shop`.')]
      });
    }

    const item = state.items[position - 1];

    if (!item) {
      return message.reply({
        embeds: [createErrorEmbed('Item não encontrado', 'Esse item não existe nessa categoria/página.')]
      });
    }


    // Verifica se é um item de evento e se o evento ainda está ativo
    const activeEvent = await tggCoins.getActiveEvent();
    const isEventItem = item.type === 'EVENT' || item.type === 'EVENT_ROLE';

    if (isEventItem && !activeEvent) {
      return message.reply({
        embeds: [createErrorEmbed('Evento encerrado', 'Esse item não pode mais ser comprado.')]
      });
    }

    // Preço final (verifica se o usuario tem desconto (booster) e aplica o desconto)
    const finalPrice = tggCoins.getDiscountedPrice(member, item);

    // Coaching desabilitado: a categoria já sai da loja, mas um estado salvo antes do deploy
    // ainda pode apontar para um item COACH por até 2 minutos.
    if (item.type === 'COACH' && !lojaConfig.coachingEnabled) {
      return message.reply({
        embeds: [createErrorEmbed('Coaching desabilitado', 'A compra de coaching está desativada no momento.')]
      });
    }

    // Se for um item de coach, redireciona para o handler específico de coach, que vai lidar com a escolha do coach e o preço
    if (item.type === 'COACH') {
      const ctx = {message, item, member, discordId};
      return buyHandlers.COACH(ctx);
    }

    // Se for um item único
    if (item.is_unique) {
      const alreadyHas = await tggCoins.hasPurchased(discordId, item.id);
      if (alreadyHas) {
        return message.reply({
          embeds: [createErrorEmbed('Item único', 'Você já comprou este item.')]
        });
      }
    }

    // Se não tiver estoque
    if (item.stock !== null && item.stock <= 0) {
      return message.reply({
        embeds: [createErrorEmbed('Sem estoque', 'Este item acabou.')]
      });
    }

    // Ver o saldo do usuário (Se for item de evento, verifica o saldo de tickets, senão verifica o saldo de coins)
    const balance = isEventItem ? await tggCoins.getEventBalance(discordId) : await tggCoins.getBalance(discordId);

    // Se não tiver saldo suficiente, trava
    if (balance < finalPrice) {
      return message.reply({
        embeds: [createErrorEmbed('Saldo insuficiente', 
              isEventItem
              ? `Você precisa de ${finalPrice.toLocaleString('pt-BR')} Tickets.`
              : `Você precisa de ${finalPrice.toLocaleString('pt-BR')} TGG-Coins.`
          )
        ]
      });
    }

    // Função para botão de executar a compra, usada tanto no fluxo normal quanto após a confirmação
    async function executePurchase() {
      // Uso de Handlers para evitar uso de if/else gigante e facilitar manutenção e adição de novos tipos de item no futuro
      const ctx = {message, item, member, discordId, finalPrice};

      // Executa o handle, caso exista
      const handler = buyHandlers[item.type];

      if (handler) {
        return handler(ctx);
      }

      // Fallback para itens simples que não precisam de um tratamento específico

      // Para itens que são cargos simples
      if (item.type === 'ROLE' && item.role_id) {
        try {
          await member.roles.add(item.role_id);
        } catch (err) {
          console.error('Erro ao adicionar cargo:', err);
        }
      }

      let newBalance;

      // Se for um item de evento, registra a transação de tickets e atualiza o saldo de tickets
      if (isEventItem) {
        await tggCoins.addTicketTransaction(discordId, activeEvent.id, -finalPrice, 'SHOP_PURCHASE', `Compra: ${item.name}`);
        newBalance = await tggCoins.updateTicketBalance(discordId, -finalPrice);
      } else {

        // Adiciona a transação
        await tggCoins.addTransaction(discordId, -finalPrice, 'SHOP_PURCHASE', `Compra: ${item.name}`);

        // Atualizar o saldo
        newBalance = await tggCoins.updateBalance(discordId, -finalPrice);
      }

      // Registrar a compra
      await tggCoins.createPurchase(discordId, item);

      // Diminuir estoque (Se tiver estoque)
      await tggCoins.decreaseStock(item.id, item.stock);

      // Verifica, após diminuir o estoque, se o item é de evento, para ver se o evento acabou
      if (item.type === 'EVENT') {
        await tggCoins.checkAndFinishEvent(message.guild);
      }

      let priceText;

      if (isEventItem) {
        priceText = `**${finalPrice.toLocaleString('pt-BR')} Tickets**`;
      } else {
        priceText = `**${finalPrice.toLocaleString('pt-BR')} TGG-Coins**`;

        // Mensagem extra para quem comprou com desconto
        if (finalPrice < item.price) {
          priceText = `~~${item.price.toLocaleString('pt-BR')}~~ → ${priceText} 🔥 (desconto de Booster aplicado)`;
        }
      }

      return message.reply({
        embeds: [
          createSuccessEmbed(
            'Compra realizada!',
            `Você comprou **${item.name}** por ${priceText}.\nSaldo atual: **${newBalance.toLocaleString('pt-BR')} ${isEventItem ? 'Tickets' : 'TGG-Coins'}**`
          )
        ]
      });
    }

    const confirmEmbed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('🛒 Confirmar compra')
      .setDescription(
        `Deseja comprar **${item.name}** por **${finalPrice.toLocaleString('pt-BR')} ${isEventItem ? 'Tickets' : 'TGG-Coins'}**?`
      );

    const { confirmed, interaction } = await awaitConfirmation(message, confirmEmbed, {
      authorId: discordId,
      time: 30000,
    });

    if (confirmed === null) return;

    if (!confirmed) {
      return interaction.editReply({
        embeds: [createErrorEmbed('Compra cancelada', 'A compra foi cancelada.')],
        components: []
      });
    }

    await interaction.editReply({
      embeds: [createSuccessEmbed('Compra confirmada!', 'Processando compra...')],
      components: []
    });

    return executePurchase();

  } catch (err) {
    return message.reply({
      embeds: [createErrorEmbed('Erro na compra', err.message)]
    });
  }
}

// ---- .inventory ----

// O dropdown do Discord aceita no máximo 25 opções, e há gente com mais cores que isso. A página
// menor que o teto é escolha de leitura, não limitação: 10 cores cabem no embed sem ele virar uma
// parede, e o menu passa a mostrar exatamente o que a página lista.
const CORES_POR_PAGINA = 10;

/**
 * Monta embed e componentes de uma página do inventário.
 *
 * Existe porque a tela é redesenhada em quatro momentos (abertura, troca de página, equipar,
 * remover todas) e antes cada um montava o embed do seu jeito — a lista aparecia com formato
 * diferente dependendo do botão clicado.
 */
function telaDoInventario({ cores, pagina, autorId, equipadaId, cor = 0x5865f2 }) {
  const totalPaginas = Math.max(1, Math.ceil(cores.length / CORES_POR_PAGINA));
  const inicio = pagina * CORES_POR_PAGINA;
  const daPagina = cores.slice(inicio, inicio + CORES_POR_PAGINA);

  const equipada = cores.find(c => c.id === equipadaId) || null;

  const embed = new EmbedBuilder()
    .setColor(cor)
    .setTitle('🎒 Seu Inventário')
    .setDescription([
      `**Cores disponíveis** (${inicio + 1}-${inicio + daPagina.length} de ${cores.length}):`,
      '',
      daPagina.map(c => `${c.id === equipadaId ? '👉' : '•'} ${c.role}`).join('\n'),
      '',
      // A cor equipada pode estar em outra página, então o status vem dito em vez de depender
      // de o 👉 estar à vista.
      equipada ? `Cor equipada: ${equipada.role}` : 'Nenhuma cor equipada.',
    ].join('\n'))
    .setFooter({ text: `Página ${pagina + 1} de ${totalPaginas} • Selecione uma cor no menu para equipar` })
    .setTimestamp();

  const select = new StringSelectMenuBuilder()
    .setCustomId(`inventory_${autorId}`)
    .setPlaceholder('Escolha uma cor')
    .addOptions(daPagina.map(c => ({
      label: c.role.name.slice(0, 100),
      value: c.id,
      description: (c.id === equipadaId ? 'Atualmente equipada' : `Equipar ${c.role.name}`).slice(0, 100),
    })));

  const botoes = [];

  // Quem tem 10 cores ou menos não ganha seta nenhuma: navegação para uma página só é ruído.
  if (totalPaginas > 1) {
    botoes.push(
      new ButtonBuilder()
        .setCustomId(`inventory_pagina_${autorId}_${pagina - 1}`)
        .setEmoji('◀️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(pagina === 0),
      new ButtonBuilder()
        .setCustomId(`inventory_pagina_${autorId}_${pagina + 1}`)
        .setEmoji('▶️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(pagina >= totalPaginas - 1),
    );
  }

  botoes.push(
    new ButtonBuilder()
      .setCustomId(`inventory_remove_${autorId}`)
      .setLabel('Remover todas as cores')
      .setStyle(ButtonStyle.Danger),
  );

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(select),
      new ActionRowBuilder().addComponents(botoes),
    ],
  };
}

export async function handleInventory(message) {
  try {
    const inventory = await tggCoins.getInventory(message.author.id);

    // Se o inventário estiver vazio
    if (!inventory.length) {
      return message.reply({
        embeds: [createErrorEmbed('🎒 Inventário vazio', 'Você ainda não possui nenhuma cor.')]
      });
    }

    // Ordem alfabética: o banco devolve na ordem de compra, que não ajuda ninguém a achar uma cor
    // entre dezenas. Ordenar aqui também fixa a paginação — a página 2 é sempre a mesma página 2.
    const cores = inventory
      .map(item => ({ id: String(item.role_id), role: message.guild.roles.cache.get(item.role_id) }))
      .filter(c => c.role)
      .sort((a, b) => a.role.name.localeCompare(b.role.name, 'pt-BR'));

    // Se for algum cargo inválido (Deletado ou inexistente)
    if (!cores.length) {
      return message.reply({
        embeds: [createErrorEmbed('Erro', 'Nenhum cargo válido foi encontrado no seu inventário.')]
      });
    }

    let pagina = 0;
    let equipadaId = cores.find(c => message.member.roles.cache.has(c.id))?.id || null;

    const autorId = message.author.id;
    const tela = () => telaDoInventario({ cores, pagina, autorId, equipadaId });

    const msg = await message.reply(tela());

    // `idle` em vez de só `time`: com várias páginas, um teto absoluto curto deixa o menu morto
    // no meio da navegação. Cada clique renova os 2 min, com 10 min de teto.
    const collector = msg.createMessageComponentCollector({
      idle: 120000,
      time: 600000
    });

    collector.on('collect', async interaction => {
      try {
        if (interaction.user.id !== autorId) {
          return interaction.reply({
            content: 'Você não pode utilizar este menu.',
            ephemeral: true
          });
        }

        // Troca de página não mexe em cargo nenhum, então nem consulta o banco.
        if (interaction.isButton() && interaction.customId.startsWith('inventory_pagina_')) {
          pagina = Number(interaction.customId.split('_').pop());
          return interaction.update(tela());
        }

        const member = await message.guild.members.fetch(
          interaction.user.id
        );

        const userInventory = await tggCoins.getInventory(interaction.user.id);
        const inventoryRoleIds = userInventory.map(item => String(item.role_id));

        // Botão de remover todas as cores
        if (interaction.isButton()) {

          const rolesToRemove = inventoryRoleIds.filter(roleId => member.roles.cache.has(roleId));

          if (rolesToRemove.length) {
            await member.roles.remove(rolesToRemove);
          }

          equipadaId = null;

          return interaction.update(telaDoInventario({ cores, pagina, autorId, equipadaId, cor: 0xed4245 }));
        }

        // Menu de seleção de cor
        if (!interaction.isStringSelectMenu()) {
          return;
        }

        const selectedRoleId = interaction.values[0];

        const ownsRole = inventoryRoleIds.includes(String(selectedRoleId));

        // Verifica se o usuário possui a cor no inventário
        if (!ownsRole) {
          return interaction.reply({
            embeds: [createErrorEmbed('Erro', 'Você não possui essa cor.')],
            ephemeral: true
          });
        }

        // Remove TODAS as cores do inventário
        const rolesToRemove = inventoryRoleIds.filter(roleId => member.roles.cache.has(roleId));

        if (rolesToRemove.length) {
          await member.roles.remove(rolesToRemove);
        }

        // Adiciona somente a selecionada
        await member.roles.add(selectedRoleId);

        equipadaId = String(selectedRoleId);

        await interaction.update(telaDoInventario({ cores, pagina, autorId, equipadaId, cor: 0x57f287 }));

      } catch (err) {
        console.error(err);

        if (!interaction.replied && !interaction.deferred) {
          await interaction.reply({
            embeds: [createErrorEmbed('Erro', err.message)],
            ephemeral: true
          });
        }
      }
    });

    collector.on('end', async () => {
      try {
        const { components } = tela();

        for (const linha of components) {
          for (const componente of linha.components) componente.setDisabled(true);
        }

        await msg.edit({ components });
      } catch (err) {}
    });

  } catch (err) {
    console.error(err);

    return message.reply({
      embeds: [createErrorEmbed('Erro', err.message)]
    });
  }
}

// ---- .conquistas ----
export async function handleConquistas(message) {
  const loading = await message.reply({ embeds: [createLoadingEmbed(`${EMOJIS.loading} Carregando conquistas...`)] });

  try {
    let discordId = message.author.id;

    const args = message.content.trim().split(/\s+/);

    const mentionMatch = message.content.match(/<@!?(\d+)>/);

    if (mentionMatch) {
      discordId = mentionMatch[1];
    } else if (args[1] && /^\d+$/.test(args[1])) {
      discordId = args[1];
    }

    const targetMember = await message.guild.members
    .fetch(discordId)
    .catch(() => null);

    const displayName = targetMember ? targetMember.displayName : 'Usuário';

    const user = await getUserByDiscordId(discordId);

    if (!user) {
      return loading.edit({
        embeds: [
          createErrorEmbed('Acesso Negado', 'Você não está na guilda.')
        ]
      });
    }

    // Garante que os aliases estão carregados
    await loadAliases();

    // Guild point só existe na conta que está na guilda, e ela não é a que as stats usam: o
    // `.corrigir-id` grava em `alt_ids` a conta da guilda como alt de uma principal que, por
    // definição, está fora dela (os 12 casos ativos, medido em 31/08/2026). Resolver o id antes de
    // medir contribuição levava a consulta para uma conta sem guilda, e as missões de CONTRIBUICAO
    // saíam como "indisponível" para todo mundo que passou pelo `.corrigir-id`.
    const contaDaGuildaId = user.brawlhalla_id ? String(user.brawlhalla_id) : null;

    // Resolve o brawlhalla_id para pegar as quests da conta correta
    if (user.brawlhalla_id) {
      user.brawlhalla_id = resolveBrawlhallaId(String(user.brawlhalla_id));
    }

    // Pega todas as contas do usuário (caso ele tenha mais de uma conta vinculada) para mostrar as missões de todas as contas
    const accountIds = await tggCoins.getAllAccounts(user.brawlhalla_id);

    // Contas que valem para contribuição: as de stats mais a conta da guilda, que pode não estar
    // entre elas. Lista à parte de propósito — a base de elo/vitórias/partidas dessas contas não
    // pode entrar na soma das outras, são jogadores diferentes.
    const contribuicaoIds = [...new Set([...(contaDaGuildaId ? [contaDaGuildaId] : []), ...accountIds])];

    const weekStart = getMissionWeekStart();
    const weekEnd = getMissionWeekEnd();
    console.log('Buscando missões para o período:', weekStart, 'até', weekEnd);
    const missions = await tggCoins.getWeeklyMissions(weekStart, weekEnd);

    // Se não tiver missões cadastradas, mostra mensagem de erro
    if (!missions || missions.length === 0) {
      return loading.edit({
        embeds: [
          createErrorEmbed(
            'Nenhuma missão encontrada',
            'Ainda não há missões cadastradas para esta semana.'
          )
        ]
      });
    }

    // Sem os dados iniciais da semana não existe base de comparação: o progresso seria calculado
    // contra 0 e todas as conquistas seriam pagas de uma vez. O cron do site cria esse registro
    // de 15 em 15 minutos, então quem acabou de entrar precisa esperar a próxima execução.
    const weeklyInfo = await tggCoins.getPlayerMissionProgress(accountIds, weekStart);
    const registeredIds = new Set((weeklyInfo || []).map(row => String(row.brawlhalla_id)));
    const missingIds = accountIds.filter(id => !registeredIds.has(String(id)));

    if (missingIds.length > 0) {
      const isPlural = missingIds.length > 1;

      return loading.edit({
        embeds: [
          createErrorEmbed(
            'Sem Registro Nesta Semana',
            `Ainda não há dados iniciais desta semana para ${isPlural ? 'as contas' : 'a conta'} **${missingIds.join(', ')}**, ` +
            `então não é possível calcular o progresso das conquistas.\n\n` +
            `O registro é criado automaticamente a cada 15 minutos. Tente novamente mais tarde.`
          )
        ]
      });
    }

    // Pega as estatísticas de todas as contas do usuário em paralelo para otimizar o tempo de resposta
    const allStats = [];

    // Contribuição (guild points) não vem nas estatísticas do jogador. Vem da rota em lote da
    // guilda: uma chamada só (com cache de 5 min) para todas as contas. A rota individual
    // (/v1/player/guild) devolve 404 de forma intermitente quando é chamada em sequência.
    const guildPointsByAccount = new Map();

    try {
      const guildMembers = await fetchGuildMembers();
      const membroPorId = new Map(
        (guildMembers.guild_members ?? []).map(m => [String(m.brawlhalla_id), m])
      );

      for (const id of contribuicaoIds) {
        const membro = membroPorId.get(String(id));

        if (membro) {
          // join_date separa base 0 legítima (entrou nesta semana) de base 0 não registrada
          guildPointsByAccount.set(String(id), {
            points: Number(membro.guild_points || 0),
            joinDate: Number(membro.join_date || 0)
          });
        }
      }
    } catch (err) {
      console.warn(`[Conquistas] Não foi possível buscar os membros da guilda: ${err.message}`);
    }

    // Base da semana das contas que contam contribuição. Separada de `weeklyInfo`, que é das contas
    // de stats: as duas listas podem não se cruzar.
    const contribuicaoBaseByAccount = new Map();

    if (guildPointsByAccount.size > 0) {
      const baseRows = await tggCoins.getPlayerMissionProgress([...guildPointsByAccount.keys()], weekStart);

      for (const row of baseRows ?? []) {
        contribuicaoBaseByAccount.set(String(row.brawlhalla_id), row.guild_points);
      }
    }

    for (const id of accountIds) {
      try {
        const stats = await fetchPlayerStatsNoResolve(id);
        allStats.push(stats);

      } catch (err) {
        console.error(`Erro ao buscar ${id}:`, err);
      }

      // delay entre contas pra evitar 429
      await new Promise(resolve => setTimeout(resolve, 600));
    }

    // Agrupa por modo e tipo, criando tiers
    const grouped = {};
    missions.forEach(m => {
      const key = `${m.mode}_${m.type}`;
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(m);
    });

    let activeText = '';
    let index = 1;

    for (const key in grouped) {
      const tierMissions = grouped[key].sort((a, b) => a.target - b.target);
      const { mode, type } = tierMissions[0];

      activeText += await buildMissionText({tierMissions, mode, type, allStats, user, discordId, guildPointsByAccount, contribuicaoBaseByAccount, groupIndex: index++ });
    }

    // Mostrar as conquistas concluídas do usuário (histórico)
    const history = await tggCoins.getUserAchievements(discordId);
    const pageSize = 3;
    let currentPage = 0;

    function buildHistory(page) {
      if (!history?.length) {
        return 'Nenhuma missão concluída ainda.';
      }

      const start = page * pageSize;
      const slice = history.slice(start, start + pageSize);

      let text = '';

      slice.forEach((item, i) => {
        const mission = item.tgg_coins_achievements;
        if (!mission) return;

        const index = start + i;
        const config = getTypeConfig(mission.type);

        if (!config) return;

        text += `**${index + 1}. ${mission.mode}**\n`;

        if (mission.type === 'ELO') {
          text += `${config.icon} Alcançou **${mission.target} de elo**\n`;
        } else {
          text += `${config.icon} ${config.format(mission.target)}\n`;
        }

        text += `💰 +${item.coins_earned} coins\n`;

        if (item.completed_at) {
          const date = item.completed_at.split('T')[0];
          text += `📅 ${formatDateBR(date)}\n`;
        }

        text += `\n`;
      });

      return text;
    }

    // Embeds
    function historyEmbed() {
      return new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`🏆 Missões Concluídas - ${displayName}`)
        .setDescription(buildHistory(currentPage))
        .setFooter({
          text: `Página ${currentPage + 1} de ${Math.max(1, Math.ceil((history?.length || 0) / pageSize))}`
        });
    }

    const activeEmbed = new EmbedBuilder()
      .setColor(0x00ff99)
      .setTitle(`🎯 Missões da Semana - ${displayName}`)
      .setDescription(activeText || 'Nenhuma missão ativa.')
      .setFooter({
        text: `Semana iniciada em ${formatDateBR(weekStart)}`
      });

    const mainRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('active').setLabel('🎯 Ativas').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('history').setLabel('🏆 Concluídas').setStyle(ButtonStyle.Primary)
    );

    const navRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('prev').setLabel('⬅️').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('next').setLabel('➡️').setStyle(ButtonStyle.Secondary)
    );

    const msg = await loading.edit({
      embeds: [activeEmbed],
      components: [mainRow]
    });

    const collector = msg.createMessageComponentCollector({
      time: 60000
    });

    collector.on('collect', async (i) => {
      if (i.user.id !== discordId) {
        return i.reply({ content: 'Você não pode usar isso.', ephemeral: true });
      }

      if (i.customId === 'active') {
        await i.update({ embeds: [activeEmbed], components: [mainRow] });
      }

      if (i.customId === 'history') {
        currentPage = 0;
        await i.update({ embeds: [historyEmbed()], components: [mainRow, navRow] });
      }

      if (i.customId === 'next') {
        currentPage++;
        await i.update({ embeds: [historyEmbed()], components: [mainRow, navRow] });
      }

      if (i.customId === 'prev') {
        currentPage--;
        await i.update({ embeds: [historyEmbed()], components: [mainRow, navRow] });
      }
    });

  } catch (err) {
    return loading.edit({
      embeds: [
        createErrorEmbed('Erro ao carregar conquistas', err.message)
      ]
    });
  }
}

// --- .addaccount <brawlhalla_id> ---
export async function handleAddAccount(message, args) {
  const loading = await message.reply({ embeds: [createLoadingEmbed(null, '🔄 Vinculando conta...')] });

  try {
    const discordId = message.author.id;
    const user = await getUserByDiscordId(discordId);

    if (!user || !user.active) {
      return message.reply({
        embeds: [createErrorEmbed('Acesso Negado', 'Você não está na guilda.')]
      });
    }

    const altId = args[0];

    // Só dígitos, como no `.corrigir-id`. Sem isso uma menção (`<@123>`) ou qualquer texto virava
    // um id que seguia para o cache em disco e para a URL da API, e o erro voltava como "conta
    // inválida" — que é outro problema, e manda a pessoa procurar o id certo em vez de o formato.
    if (!altId || !/^\d+$/.test(altId)) {
      return loading.edit({
        embeds: [
          createErrorEmbed(
            'ID inválido',
            'O ID do Brawlhalla é só números, sem `<>` nem menção. Use: `.add-account 123456`'
          )
        ]
      });
    }

    const result = await tggCoins.addAltAccount({ mainId: user.brawlhalla_id, altId });

    if (!result.success) {
      let title = 'Erro ao vincular conta';
      let description = '';

      switch (result.error) {
        case 'SELF':
          description = 'Você não pode adicionar sua própria conta como alt.';
          break;
        case 'ALREADY_OWNED':
          description = 'Essa conta já está vinculada a você.';
          break;
        case 'ALREADY_LINKED':
          description = 'Essa conta já está vinculada a outro usuário.';
          break;
        case 'INVALID':
          description = 'Conta inválida ou não encontrada.';
          break;
        case 'DB_ERROR':
          description = result.message;
          break;
        default:
          description = 'Erro desconhecido.';
      }

      return loading.edit({
        embeds: [createErrorEmbed(title, description)]
      });
    }

    // Cria o registro inicial da semana para a alt, senão as conquistas ficam sem base de comparação
    // até o próximo cron (e todo o histórico da conta contaria como progresso da semana)
    let weeklyInfoNote = '';

    try {
      const weeklyInfo = await tggCoins.ensurePlayerWeeklyInfo(altId);

      weeklyInfoNote = weeklyInfo.created
        ? '\n\n📊 Dados iniciais da semana registrados - as conquistas já contam essa conta.'
        : '\n\n📊 Esta conta já tinha dados iniciais registrados nesta semana.';

    } catch (err) {
      console.error('[AddAccount] Erro ao registrar dados iniciais:', err);
      weeklyInfoNote = '\n\n⚠️ Não foi possível registrar os dados iniciais da semana agora. Eles serão criados automaticamente em até 15 minutos.';
    }

    return loading.edit({
      embeds: [
        new EmbedBuilder()
          .setColor(0x00ff99)
          .setTitle('✅ Conta vinculada')
          .setDescription(`A conta **${result.name} (${altId})** foi vinculada com sucesso.${weeklyInfoNote}`)
      ]
    });

  } catch (err) {
    return loading.edit({
      embeds: [
        createErrorEmbed('Erro inesperado', err.message)
      ]
    });
  }
}

// ---- .streak ----
export async function handleStreak(message) {
  try {
    const discordId = message.author.id;

    const streakData = await tggCoins.getUserStreak(discordId);
    const streak = streakData?.streak || 0;
    const activeEvent = await tggCoins.getActiveEvent();

    let nextBonus = null;
    let daysLeft = null;

    if (streak < 3) {
      nextBonus = 75;
      daysLeft = 3 - streak;
    } else if (streak < 7) {
      nextBonus = 100;
      daysLeft = 7 - streak;
    } else if (streak < 67) {
      nextBonus = 150;
      daysLeft = 67 - streak;
    }

    let description = `Você está com **${streak} dia(s)** de streak.`;

    if (nextBonus !== null) {
      description += `\n\n⏳ Faltam **${daysLeft} dia(s)** para o próximo bônus de **${nextBonus} moedas**.`;
    } else {
      description += `\n\n🏆 Você já atingiu o bônus máximo de **150 moedas**!`;
    }

    // Se tiver algum evento ativo, mostra a streak do evento também, e os bônus relacionados à streak do evento
    if (activeEvent) {
      const eventStreakData = await tggCoins.getEventUserStreak(discordId);
      const eventStreak = eventStreakData?.streak || 0;

      let eventBonus = null;
      let eventDaysLeft = null;

      if (eventStreak < 3) {
        eventBonus = 75;
        eventDaysLeft = 3 - eventStreak;
      } else if (eventStreak < 7) {
        eventBonus = 100;
        eventDaysLeft = 7 - eventStreak;
      } else if (eventStreak < 67) {
        eventBonus = 150;
        eventDaysLeft = 67 - eventStreak;
      }

      description += `\n\n${EMOJIS.tickets} **Streak do Evento:** ${eventStreak} dia(s)`;

      if (eventBonus !== null) {
        description += `\n⏳ Faltam **${eventDaysLeft} dia(s)** para o próximo bônus de **${eventBonus} tickets**.`;
      } else {
        description += `\n🏆 Você já atingiu o bônus máximo de **150 tickets**!`;
      }
    }

    return message.reply({
      embeds: [createSuccessEmbed('🔥 Sua Streak', description)]
    });

  } catch (err) {
    return message.reply({
      embeds: [createErrorEmbed('Erro', err.message)]
    });
  }
}

// --- .quiz ---
const activeQuizzes = new Set();
export async function handleQuiz(message) {
  const discordId = message.author.id;

  try {

    // Bloquear múltiplos quizzes ao mesmo tempo por usuário
    if (activeQuizzes.has(discordId)) {
      return message.reply({
        embeds: [
          createErrorEmbed(
            'Quiz em andamento',
            'Você já possui um quiz ativo.'
          )
        ]
      });
    }

    activeQuizzes.add(discordId);

    // Vê se já completou o quiz
    const alreadyCompleted = await tggCoins.hasCompletedQuiz(discordId);

    let currentQuestion = 0;

    let currentShuffledOptions = shuffleArray(
      quizQuestions[currentQuestion].options
    );

    // Monta o embed da pergunta atual e as opções
    const buildQuestionEmbed = () => {
      const q = quizQuestions[currentQuestion];

      const formattedOptions =
        currentShuffledOptions
          .map((option, index) =>
            `**${OPTION_LETTERS[index]})** ${option.text}`
          )
          .join('\n');

      return new EmbedBuilder()
        .setColor(0xfaa61a)
        .setTitle(`🧠 Quiz TGG (${currentQuestion + 1}/${quizQuestions.length})`)
        .setDescription(`## ${q.question}\n\n${formattedOptions}`);
    };

    // Botões de opções (A, B, C)
    const buildButtons = () => {
      return [
        new ActionRowBuilder().addComponents(
          currentShuffledOptions.map((_, index) =>
            new ButtonBuilder()
              .setCustomId(`quiz_${index}`)
              .setLabel(`Opção ${OPTION_LETTERS[index]}`)
              .setStyle(ButtonStyle.Primary)
          )
        )
      ];
    };

    const quizMessage = await message.reply({
      embeds: [buildQuestionEmbed()],
      components: buildButtons()
    });

    // Collector
    const collector =
      quizMessage.createMessageComponentCollector({
        filter: i => i.user.id === discordId,
        time: 120000
      });

    // Tratar as respostas
    collector.on('collect', async (interaction) => {

      const answerIndex = Number(
        interaction.customId.replace('quiz_', '')
      );
      const selectedOption = currentShuffledOptions[answerIndex];

      // Caso ele o usuário erre, encerra o quiz e mostra mensagem de erro
      if (!selectedOption.correct) {
        activeQuizzes.delete(discordId);

        collector.stop();

        return interaction.update({
          embeds: [
            createErrorEmbed(
              'Resposta incorreta!',
              '❌ Você errou.\n\nUse `.quiz` para tentar novamente.'
            )
          ],
          components: []
        });
      }

      currentQuestion++;

      // Quando encerra o quiz
      if (currentQuestion >= quizQuestions.length) {
        activeQuizzes.delete(discordId);
        collector.stop();

        let rewardMessage = '';

        // Primeira vez completando
        if (!alreadyCompleted) {

          // Premia com coins, marca o quiz como completo e mostra o saldo atualizado
          await tggCoins.markQuizCompleted(discordId);
          await tggCoins.addTransaction(discordId, QUIZ_REWARD, 'QUIZ', 'Recompensa do quiz');
          const newBalance = await tggCoins.updateBalance(discordId, QUIZ_REWARD);

          rewardMessage = `💰 +${QUIZ_REWARD} TGG Coins\n` + `💳 Saldo atual: ${newBalance.toLocaleString('pt-BR')}`;
        }

        // Já recebeu antes
        else {
          rewardMessage = '🔒 Você já recebeu a recompensa deste quiz anteriormente.';
        }

        return interaction.update({
          embeds: [
            createSuccessEmbed(
              'Quiz concluído!',
              `✅ Você acertou todas as perguntas!\n\n${rewardMessage}`
            )
          ],
          components: []
        });
      }

      // Randomiza as opções da próxima pergunta para evitar que o usuário memorize a posição das respostas
      currentShuffledOptions = shuffleArray(
        quizQuestions[currentQuestion].options
      );

      return interaction.update({
        embeds: [buildQuestionEmbed()],
        components: buildButtons()
      });
    });

    // Quando o quiz expira por tempo, remove o quiz ativo e mostra mensagem de erro
    collector.on('end', async (_, reason) => {
      activeQuizzes.delete(discordId);

      if (reason === 'time') {
        await quizMessage.edit({
          embeds: [
            createErrorEmbed(
              'Tempo esgotado',
              '⏰ Você demorou para responder.\n\nUse `.quiz` para tentar novamente.'
            )
          ],
          components: []
        });
      }
    });

  } catch (err) {
    activeQuizzes.delete(discordId);

    return message.reply({
      embeds: [
        createErrorEmbed(
          'Erro no quiz',
          err.message
        )
      ]
    });
  }
}

// ---- .addcoins (líder) ----
export const handleAddCoins = async (message, args, client) => {
  // Administrator para cima pela hierarquia de cargos do Discord; até 28/10/2026 era só o líder.
  if (!hasPermission(message.member, ROLE_HIERARCHY[STAFF_ROLE_IDS.administrator])) {
    return message.reply({
      embeds: [createErrorEmbed('Acesso Negado', 'Apenas Administrator ou acima pode dar TGG-Coins.')]
    });
  }

  const loading = await message.reply({ embeds: [createLoadingEmbed('💰 Adicionando moedas...')] });

  try {
    let targetId, target, type, description, amount;

    if (message.interaction) {
      // Slash: options tipadas direto
      const u = message.interaction.options.getUser('usuario');
      if (!u) {
        return loading.edit({ embeds: [createErrorEmbed('Erro', 'Mencione um usuário.')] });
      }
      target = u;
      targetId = u.id;
      // Caixa alta como no prefixo: "gift" e "GIFT" não podem virar dois tipos no histórico
      type = message.interaction.options.getString('tipo')?.trim().toUpperCase();
      description = message.interaction.options.getString('descricao');
      amount = message.interaction.options.getInteger('quantidade');
    } else {
      // Prefix fallback
      target = message.mentions.users.first();
      if (!target) {
        return loading.edit({ embeds: [createErrorEmbed('Erro', 'Mencione um usuário.')] });
      }
      targetId = target.id;
      const fullContent = message.content;
      const match = fullContent.match(/\.addcoins\s+<@!?\d+>\s+(\w+)\s+"([^"]+)"\s+(-?\d+)/i);
      if (!match) {
        return loading.edit({
          embeds: [createErrorEmbed('Formato inválido', 'Use:\n`.addcoins @usuario TIPO "descrição" quantidade`')]
        });
      }
      [, type, description, amount] = match;
      type = type.toUpperCase();
      amount = parseInt(amount);
    }

    if (isNaN(amount)) {
      return loading.edit({ embeds: [createErrorEmbed('Erro', 'Quantidade inválida.')] });
    }

    if (!type) type = 'COINS';

    // Verifica usuário
    const user = await getUserByDiscordId(targetId);
    if (!user || !user.active) {
      return loading.edit({
        embeds: [createErrorEmbed('Erro', 'Usuário não está na guilda.')]
      });
    }

    // Transação e balance
    await tggCoins.addTransaction(targetId, amount, type, description);
    const newBalance = await tggCoins.updateBalance(targetId, amount);

    return loading.edit({
      embeds: [
        createSuccessEmbed(
          'Moedas adicionadas!',
          `${target} recebeu **+${amount} TGG-Coins** 💰\n\n` +
          `📌 Tipo: **${type}**\n` +
          `📝 ${description}\n\n` +
          `💳 Novo saldo: **${newBalance.toLocaleString('pt-BR')}**`
        )
      ]
    });

  } catch (err) {
    return loading.edit({
      embeds: [createErrorEmbed('Erro ao adicionar coins', err.message)]
    });
  }
};

/**
 * Autocomplete do `tipo` do /addcoins: sugere os tipos manuais já usados e, se o texto digitado
 * não for um deles, oferece criar o novo. O Discord aceita qualquer texto no fim — a sugestão só
 * evita que "GIFT", "Gift" e "PRESENTE" virem três tipos para a mesma coisa.
 */
export async function autocompleteTipoAddCoins(interaction) {
  const digitado = interaction.options.getFocused().trim().toUpperCase();
  const tipos = await tggCoins.getTiposManuaisDeTransacao();

  // Existentes primeiro: Enter escolhe a primeira sugestão, e "gi" + Enter tem que dar GIFT, não
  // criar o tipo "GI".
  const opcoes = tipos
    .filter(t => t.tipo.toUpperCase().includes(digitado))
    .slice(0, 24)
    .map(t => ({ name: `${t.tipo} (usado ${t.usos}x)`.slice(0, 100), value: t.tipo.slice(0, 100) }));

  if (digitado && !tipos.some(t => t.tipo.toUpperCase() === digitado)) {
    opcoes.push({ name: `Novo tipo: ${digitado}`.slice(0, 100), value: digitado.slice(0, 100) });
  }

  await interaction.respond(opcoes);
}

// ---- .addprovider (admin) ----
export const handleAddProvider = adminOnly(async (message, args, client) => {
  try {
    const discordId = message.author.id;
    const position = parseInt(args[0]);
    const member = message.mentions.members.first();

    if (isNaN(position) || position < 1 || !member) {
      return message.reply({
        embeds: [createErrorEmbed('Uso inválido', 'Use: `.addprovider <posição> @usuário`')]
      });
    }

    const state = shopState.get(discordId);

    if (!state) {
      return message.reply({
        embeds: [createErrorEmbed('Erro', 'Abra a loja primeiro usando `.shop`.')]
      });
    }

    if (Date.now() - state.createdAt > SHOP_STATE_TTL) {
      shopState.delete(discordId);

      return message.reply({
        embeds: [createErrorEmbed('Tempo expirado', 'Abra a loja novamente com `.shop`.')]
      });
    }

    const item = state.items[position - 1];

    if (!item) {
      return message.reply({
        embeds: [createErrorEmbed('Erro', 'Item não encontrado nessa página/categoria.')]
      });
    }

    if (item.type !== 'SERVICE') {
      return message.reply({
        embeds: [createErrorEmbed('Erro', 'Esse item não é um serviço.')]
      });
    }

    const already = await tggCoins.isServiceProvider(item.id, member.id);

    if (already) {
      return message.reply({
        embeds: [createErrorEmbed('Erro', 'Esse usuário já é prestador desse serviço.')]
      });
    }

    await tggCoins.addServiceProvider(item.id, member.id);

    return message.reply({
      embeds: [
        createSuccessEmbed(
          'Prestador adicionado!',
          `${member} agora pode realizar **${item.name}**`
        )
      ]
    });

  } catch (err) {
    return message.reply({
      embeds: [createErrorEmbed('Erro', err.message)]
    });
  }
});

// ---- .removeprovider (admin) ----
export const handleRemoveProvider = adminOnly(async (message, args, client) => {
  try {
    const discordId = message.author.id;
    const position = parseInt(args[0]);
    const member = message.mentions.members.first();

    if (isNaN(position) || position < 1 || !member) {
      return message.reply({
        embeds: [createErrorEmbed('Uso inválido', 'Use: `.removeprovider <posição> @usuário`')]
      });
    }

    const state = shopState.get(discordId);

    if (!state) {
      return message.reply({
        embeds: [createErrorEmbed('Erro', 'Abra a loja primeiro usando `.shop`.')]
      });
    }

    if (Date.now() - state.createdAt > SHOP_STATE_TTL) {
      shopState.delete(discordId);

      return message.reply({
        embeds: [createErrorEmbed('Tempo expirado', 'Abra a loja novamente com `.shop`.')]
      });
    }

    const item = state.items[position - 1];

    if (!item) {
      return message.reply({
        embeds: [createErrorEmbed('Erro', 'Item não encontrado nessa página/categoria.')]
      });
    }

    if (item.type !== 'SERVICE') {
      return message.reply({
        embeds: [createErrorEmbed('Erro', 'Esse item não é um serviço.')]
      });
    }

    const exists = await tggCoins.isServiceProvider(item.id, member.id);

    if (!exists) {
      return message.reply({
        embeds: [createErrorEmbed('Erro', 'Esse usuário não é prestador desse serviço.')]
      });
    }

    await tggCoins.removeServiceProvider(item.id, member.id);

    return message.reply({
      embeds: [
        createSuccessEmbed(
          'Prestador removido!',
          `${member} não pode mais realizar **${item.name}**`
        )
      ]
    });

  } catch (err) {
    return message.reply({
      embeds: [createErrorEmbed('Erro', err.message)]
    });
  }
});

// Limpeza do estado da loja a cada 2 minutos (Remove estados expirados)
setInterval(() => {
  const now = Date.now();

  for (const [userId, state] of shopState.entries()) {
    if (now - state.createdAt > SHOP_STATE_TTL) {
      shopState.delete(userId);
    }
  }
}, 2 * 60 * 1000); // roda a cada 2 minutos
