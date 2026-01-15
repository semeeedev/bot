// index.js
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const {
  Client,
  GatewayIntentBits,
  Partials,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ChannelSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  Events,
  PermissionFlagsBits,
  EmbedBuilder,
} = require('discord.js');

const TOKEN = process.env.BOT_TOKEN;
const GUILD_ID = process.env.GUILD_ID || null;
const OWNER_ID = process.env.OWNER_ID || null;
const PORT = process.env.PORT || 3000;
const CONFIG_FILE = path.join(__dirname, 'config.json');
const PREFIX = process.env.PREFIX || '!';
const EPHEMERAL = 64;

if (!TOKEN) {
  console.error('ERRO: defina BOT_TOKEN nas variáveis de ambiente.');
  process.exit(1);
}

function loadConfig() {
  try {
    if (!fs.existsSync(CONFIG_FILE)) return {};
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8') || '{}');
  } catch (err) {
    console.error('Erro lendo config.json:', err);
    return {};
  }
}
function saveConfig(cfg) {
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
  } catch (err) {
    console.error('Erro salvando config.json:', err);
  }
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  partials: [Partials.Channel],
});

const app = express();
app.get('/', (req, res) => res.send('Bot rodando.'));
app.listen(PORT, () => console.log(`Servidor web ouvindo na porta ${PORT}`));

// sessions in-memory
const sessions = {};

// helper builders (menu/panels)
function buildMenuComponent(menuCfg) {
  const opt1_label = (menuCfg && menuCfg.opt1_label) ? menuCfg.opt1_label : 'Opção 1 — Ir para o canal';
  const opt1_desc = (menuCfg && menuCfg.opt1_desc) ? menuCfg.opt1_desc : (menuCfg && menuCfg.targetChannelId ? `Abre <#${menuCfg.targetChannelId}>` : 'Canal não configurado');

  const opt2_label = (menuCfg && menuCfg.opt2_label) ? menuCfg.opt2_label : 'Opção 2 — Manual / Instruções';
  const opt2_desc = (menuCfg && menuCfg.opt2_desc) ? menuCfg.opt2_desc : (menuCfg && menuCfg.manualText ? 'Mostra o manual configurado' : 'Manual não configurado');

  function parseEmojiForOption(e) {
    if (!e) return undefined;
    const m = e.match(/^<a?:(\w+):(\d+)>$/);
    if (m) {
      return { id: m[2], name: m[1], animated: e.startsWith('<a:') };
    }
    return { name: e };
  }

  const options = [
    {
      label: (opt1_label || '').slice(0, 100),
      description: (opt1_desc || '').slice(0, 100),
      value: `opt1::${menuCfg && menuCfg.targetChannelId ? menuCfg.targetChannelId : ''}`,
      emoji: parseEmojiForOption(menuCfg && menuCfg.opt1_emoji),
    },
    {
      label: (opt2_label || '').slice(0, 100),
      description: (opt2_desc || '').slice(0, 100),
      value: `opt2::${menuCfg && menuCfg.manualText ? '1' : '0'}`,
      emoji: parseEmojiForOption(menuCfg && menuCfg.opt2_emoji),
    },
  ];

  const select = new StringSelectMenuBuilder()
    .setCustomId('persistent_menu_select')
    .setPlaceholder('Escolha uma opção')
    .addOptions(options);

  return new ActionRowBuilder().addComponents(select);
}

function buildSetupPanelButtons(postChannelId, authorId) {
  const makeId = (action) => `setup_btn::${postChannelId}::${action}::${authorId}`;

  const b1 = new ButtonBuilder().setCustomId(makeId('opt1')).setLabel('Configurar Opção 1').setStyle(ButtonStyle.Primary);
  const b2 = new ButtonBuilder().setCustomId(makeId('opt2')).setLabel('Configurar Opção 2').setStyle(ButtonStyle.Primary);
  const b3 = new ButtonBuilder().setCustomId(makeId('header')).setLabel('Configurar Header').setStyle(ButtonStyle.Secondary);
  const b4 = new ButtonBuilder().setCustomId(makeId('linkmsg')).setLabel('Configurar Texto de Link').setStyle(ButtonStyle.Secondary);
  const b5 = new ButtonBuilder().setCustomId(makeId('finish')).setLabel('Concluir').setStyle(ButtonStyle.Success);

  return [new ActionRowBuilder().addComponents(b1, b2), new ActionRowBuilder().addComponents(b3, b4, b5)];
}

function findMenuByMessageId(guildCfg, messageId) {
  if (!guildCfg || !guildCfg.menus) return null;
  for (const key of Object.keys(guildCfg.menus)) {
    const menu = guildCfg.menus[key];
    if (menu.messageId === messageId) return { key, menu };
  }
  return null;
}

function clearSession(guildId, authorId) {
  if (!sessions[guildId]) return;
  const s = sessions[guildId][authorId];
  if (s && s.timeout) clearTimeout(s.timeout);
  delete sessions[guildId][authorId];
  if (Object.keys(sessions[guildId]).length === 0) delete sessions[guildId];
}

async function upsertPanelMessage(menuCfg) {
  const ch = await client.channels.fetch(menuCfg.postChannelId);
  if (!ch || !ch.isTextBased()) throw new Error('Canal inválido para postar painel');

  if (menuCfg.messageId) {
    const existing = await ch.messages.fetch(menuCfg.messageId).catch(() => null);
    if (existing) {
      const row = buildMenuComponent(menuCfg);
      await existing.edit({ content: menuCfg.headerText || 'Menu:', components: [row] }).catch(()=>{});
      return existing;
    }
  }

  const fetched = await ch.messages.fetch({ limit: 50 }).catch(() => null);
  if (fetched) {
    for (const m of fetched.values()) {
      if (m.author && m.author.id === client.user.id && m.content === (menuCfg.headerText || 'Menu:')) {
        const row = buildMenuComponent(menuCfg);
        await m.edit({ components: [row] }).catch(()=>{});
        menuCfg.messageId = m.id;
        return m;
      }
    }
  }

  const row = buildMenuComponent(menuCfg);
  const sent = await ch.send({ content: menuCfg.headerText || 'Menu:', components: [row] });
  menuCfg.messageId = sent.id;
  return sent;
}

// normalize hex color like #fff or fff or #ffffff
function normalizeHexColor(input) {
  if (!input) return null;
  let s = String(input).trim();
  if (s.startsWith('#')) s = s.slice(1);
  if (/^[0-9A-Fa-f]{3}$/.test(s)) s = s.split('').map(c => c + c).join('');
  if (/^[0-9A-Fa-f]{6}$/.test(s)) return `#${s.toUpperCase()}`;
  return null;
}

// basic URL validation
function isHttpUrl(u) {
  if (!u) return false;
  return /^https?:\/\/\S+$/i.test(u.trim());
}

// --- prefix commands (menu etc) ---
client.on('messageCreate', async (message) => {
  try {
    if (message.author.bot) return;
    if (!message.guild) return;

    const content = message.content.trim();
    if (!content.startsWith(PREFIX)) return;

    const args = content.slice(PREFIX.length).trim().split(/\s+/);
    const cmd = args.shift()?.toLowerCase();

    if (cmd === 'menu') {
      if (!message.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
        await message.reply('Você precisa de "Gerenciar Servidor" para usar este comando.');
        return;
      }

      try { await message.delete().catch(() => null); } catch {}

      const select = new StringSelectMenuBuilder()
        .setCustomId(`setup_choice::${message.author.id}::${message.channel.id}`)
        .setPlaceholder('Escolha a função a configurar')
        .addOptions([
          { label: 'Menu de Compra', description: 'Criar/editar o painel de compra no servidor', value: 'menu_compra' },
          { label: 'Calculadora Robux', description: 'Criar painel de calculadora de Robux/Reais', value: 'calculadora_robux' },
          { label: 'Cancelar', description: 'Encerra o menu de configuração', value: 'cancel' },
        ]);

      const row = new ActionRowBuilder().addComponents(select);
      await message.channel.send({ content: `${message.author}, escolha a função para configurar:`, components: [row] });
      return;
    }

    // remove-menu and set-profile kept (omitted here for brevity)...
    if (cmd === 'remove-menu') {
      if (!message.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
        await message.reply('Você precisa de "Gerenciar Servidor" para usar este comando.');
        return;
      }

      const cfg = loadConfig();
      const guildId = message.guild.id;
      const guildCfg = cfg[guildId];

      if (!guildCfg || !guildCfg.menus || Object.keys(guildCfg.menus).length === 0) {
        await message.reply('Nenhuma configuração de menu encontrada neste servidor.');
        return;
      }

      const mentioned = message.mentions.channels.first();
      try {
        if (mentioned) {
          const pid = mentioned.id;
          const menu = guildCfg.menus[pid];
          if (menu) {
            try {
              const ch = await client.channels.fetch(menu.postChannelId);
              const msg = await ch.messages.fetch(menu.messageId).catch(() => null);
              if (msg) await msg.delete().catch(()=>{});
            } catch (err) {
              console.warn('Falha ao deletar mensagem do menu:', err);
            }
            delete guildCfg.menus[pid];
            if (Object.keys(guildCfg.menus).length === 0) delete cfg[guildId].menus;
            saveConfig(cfg);
            await message.reply(`Menu removido do canal ${mentioned}.`);
            return;
          } else {
            await message.reply('Não encontrei menu configurado para esse canal.');
            return;
          }
        } else {
          for (const key of Object.keys(guildCfg.menus)) {
            const menu = guildCfg.menus[key];
            try {
              const ch = await client.channels.fetch(menu.postChannelId);
              const msg = await ch.messages.fetch(menu.messageId).catch(() => null);
              if (msg) await msg.delete().catch(()=>{});
            } catch (err) {
              console.warn('Falha ao deletar mensagem do menu:', err);
            }
          }
          delete cfg[guildId].menus;
          saveConfig(cfg);
          await message.reply('Todos os menus deste servidor foram removidos.');
          return;
        }
      } catch (err) {
        console.error('Erro removendo menu:', err);
        await message.reply(`Erro ao remover menu: ${err.message}`);
        return;
      }
    }

    if (cmd === 'set-profile') {
      const sub = args.shift();
      if (!sub) {
        await message.reply('Uso: `k.set-profile username <novo_nome>` ou `k.set-profile avatar <url>` (apenas OWNER_ID).');
        return;
      }
      if (message.author.id !== OWNER_ID) {
        await message.reply('Apenas o dono do bot (OWNER_ID) pode usar este comando.');
        return;
      }
      if (sub === 'username') {
        const newName = args.join(' ').trim();
        if (!newName) return await message.reply('Forneça o novo username.');
        try {
          await client.user.setUsername(newName);
          await message.reply(`Username alterado para: ${newName}`);
        } catch (err) {
          console.error('Erro alterando username:', err);
          await message.reply(`Erro ao alterar username: ${err.message}`);
        }
        return;
      } else if (sub === 'avatar') {
        const url = args[0];
        if (!url) return await message.reply('Forneça a URL da imagem.');
        try {
          const res = await fetch(url);
          if (!res.ok) throw new Error('Falha ao baixar a imagem');
          const buf = Buffer.from(await res.arrayBuffer());
          await client.user.setAvatar(buf);
          await message.reply('Avatar alterado com sucesso.');
        } catch (err) {
          console.error('Erro alterando avatar:', err);
          await message.reply(`Erro ao alterar avatar: ${err.message}`);
        }
        return;
      } else {
        await message.reply('Subcomando desconhecido. Use `username` ou `avatar`.');
        return;
      }
    }

  } catch (err) {
    console.error('Erro no messageCreate handler:', err);
  }
});

// --- interactions ---
client.on(Events.InteractionCreate, async (interaction) => {
  try {
    const cfg = loadConfig();

    // setup_choice handler
    if (interaction.isStringSelectMenu() && interaction.customId && interaction.customId.startsWith('setup_choice::')) {
      const parts = interaction.customId.split('::');
      const authorId = parts[1];
      const originChannelId = parts[2];

      if (interaction.user.id !== authorId) {
        return await interaction.reply({ content: 'Apenas o autor do comando pode escolher a função a configurar.', flags: EPHEMERAL });
      }

      const selection = interaction.values[0];
      await interaction.reply({ content: `Você escolheu: ${selection}. Instruções serão enviadas neste canal.`, flags: EPHEMERAL });

      const originChannel = await client.channels.fetch(originChannelId).catch(() => null);
      if (!originChannel || !originChannel.isTextBased()) return;

      if (selection === 'cancel') {
        await originChannel.send({ content: `${interaction.user}, operação cancelada.` });
        return;
      }

      // menu_compra flow kept (omitted here for brevity)...

      // Calculadora Robux flow (embed + editable title/desc/color/price + optional images/icons)
      if (selection === 'calculadora_robux') {
        const guildId = interaction.guildId;
        sessions[guildId] = sessions[guildId] || {};
        if (sessions[guildId][authorId]) clearSession(guildId, authorId);

        sessions[guildId][authorId] = {
          calc_postChannelId: null,
          setupMessageId: null,
          originChannelId,
          timeout: null,
          locked: false,
          // defaults
          embedTitle: 'Calculadora EcliPse',
          embedDescription: 'Para saber os preços dos robux selecione uma das opções em baixo.',
          embedColor: '#6A0DAD',
          // price per 1000 net robux (R$)
          pricePer1000Net: 38,
          // gross needed per 1000 net (gamepass) (robux bruto)
          grossPer1000Net: 1430,
          // optional embed media
          embedImage: null,
          embedThumbnail: null,
          embedFooterText: null,
          embedFooterIcon: null,
          embedAuthorName: null,
          embedAuthorIcon: null,
          embedTimestamp: false,
        };

        const postSelect = new ChannelSelectMenuBuilder()
          .setCustomId(`select_calc_post::${authorId}`)
          .setPlaceholder('Selecione o canal onde a Calculadora será postada')
          .setMaxValues(1);

        // embed config buttons (added image/thumbnail/footer/author/timestamp)
        const btnEmbedTitle = new ButtonBuilder().setCustomId(`calc_embed::${authorId}::title`).setLabel('Embed Título').setStyle(ButtonStyle.Secondary);
        const btnEmbedDesc = new ButtonBuilder().setCustomId(`calc_embed::${authorId}::desc`).setLabel('Embed Descrição').setStyle(ButtonStyle.Secondary);
        const btnEmbedColor = new ButtonBuilder().setCustomId(`calc_embed::${authorId}::color`).setLabel('Embed Cor').setStyle(ButtonStyle.Secondary);
        const btnEmbedPrice = new ButtonBuilder().setCustomId(`calc_embed::${authorId}::price`).setLabel('Preço por 1000').setStyle(ButtonStyle.Secondary);

        const btnEmbedImage = new ButtonBuilder().setCustomId(`calc_embed::${authorId}::image`).setLabel('Banner (image)').setStyle(ButtonStyle.Secondary);
        const btnEmbedThumb = new ButtonBuilder().setCustomId(`calc_embed::${authorId}::thumbnail`).setLabel('Thumbnail').setStyle(ButtonStyle.Secondary);
        const btnEmbedFooter = new ButtonBuilder().setCustomId(`calc_embed::${authorId}::footer`).setLabel('Footer texto').setStyle(ButtonStyle.Secondary);
        const btnEmbedFooterIcon = new ButtonBuilder().setCustomId(`calc_embed::${authorId}::footerIcon`).setLabel('Footer ícone').setStyle(ButtonStyle.Secondary);
        const btnEmbedAuthor = new ButtonBuilder().setCustomId(`calc_embed::${authorId}::author`).setLabel('Author nome').setStyle(ButtonStyle.Secondary);
        const btnEmbedAuthorIcon = new ButtonBuilder().setCustomId(`calc_embed::${authorId}::authorIcon`).setLabel('Author ícone').setStyle(ButtonStyle.Secondary);
        const btnEmbedTimestamp = new ButtonBuilder().setCustomId(`calc_embed::${authorId}::timestamp`).setLabel('Toggle Timestamp').setStyle(ButtonStyle.Secondary);

        const btnCalcCreate = new ButtonBuilder().setCustomId(`calc_btn_create::${authorId}`).setLabel('Criar Calculadora').setStyle(ButtonStyle.Success);
        const btnCalcCancel = new ButtonBuilder().setCustomId(`calc_btn_cancel::${authorId}`).setLabel('Cancelar').setStyle(ButtonStyle.Danger);

        // layout rows (respecting 5-component max per row)
        const rows = [
          new ActionRowBuilder().addComponents(postSelect), // channel select
          new ActionRowBuilder().addComponents(btnEmbedTitle, btnEmbedDesc, btnEmbedColor, btnEmbedPrice), // 4
          new ActionRowBuilder().addComponents(btnEmbedImage, btnEmbedThumb, btnEmbedFooter, btnEmbedFooterIcon), // 4
          new ActionRowBuilder().addComponents(btnEmbedAuthor, btnEmbedAuthorIcon, btnEmbedTimestamp), // 3
          new ActionRowBuilder().addComponents(btnCalcCreate, btnCalcCancel), // create/cancel
        ];

        const content = `${interaction.user}, selecione o canal para publicar a *Calculadora de Robux* abaixo:\n\n` +
          `• Canal de publicação: (não definido)\n\n` +
          `Você pode configurar título, descrição, cor, cotação (R$ por 1000), além de banner, thumbnail, footer, author e timestamp. Use os botões acima e depois clique em "Criar Calculadora".`;

        const setupMsg = await originChannel.send({ content, components: rows });
        sessions[guildId][authorId].setupMessageId = setupMsg.id;

        sessions[guildId][authorId].timeout = setTimeout(async () => {
          try {
            const sess = sessions[guildId] && sessions[guildId][authorId];
            if (sess && sess.setupMessageId) {
              const ch = await client.channels.fetch(sess.originChannelId).catch(() => null);
              if (ch && ch.isTextBased()) {
                const msg = await ch.messages.fetch(sess.setupMessageId).catch(() => null);
                if (msg) {
                  await msg.edit({ content: `${interaction.user}, tempo esgotado para configuração. Execute \`${PREFIX}menu\` novamente.`, components: [] }).catch(()=>{});
                }
              }
            }
          } catch (err) {
          } finally {
            clearSession(guildId, authorId);
          }
        }, 3 * 60 * 1000);

        return;
      }
    }

    // channel select handlers
    if (interaction.isChannelSelectMenu() && interaction.customId) {
      if (interaction.customId.startsWith('select_calc_post::')) {
        const parts = interaction.customId.split('::');
        const authorId = parts[1];
        if (interaction.user.id !== authorId) return await interaction.reply({ content: 'Você não pode configurar isto (somente o autor do setup pode).', flags: EPHEMERAL });

        const selectedChannelId = interaction.values[0];
        const guildId = interaction.guildId;
        const sess = sessions[guildId] && sessions[guildId][authorId];
        if (!sess) return await interaction.reply({ content: 'Sessão de configuração não encontrada ou expirada. Execute o comando novamente.', flags: EPHEMERAL });

        sess.calc_postChannelId = selectedChannelId;

        try {
          const originCh = await client.channels.fetch(sess.originChannelId).catch(()=>null);
          if (originCh && originCh.isTextBased()) {
            const setupMsg = await originCh.messages.fetch(sess.setupMessageId).catch(()=>null);
            if (setupMsg) {
              const content =
                `${interaction.user}, selecione o canal para publicar a *Calculadora de Robux* abaixo:\n\n` +
                `• Canal de publicação: ${sess.calc_postChannelId ? `<#${sess.calc_postChannelId}>` : '(não definido)'}\n\n` +
                `Embed atual:\n• Título: ${sess.embedTitle}\n• Descrição: ${sess.embedDescription}\n• Cor: ${sess.embedColor}\n• Cotação: R$ ${sess.pricePer1000Net} por 1000 robux límpidos\n• Banner: ${sess.embedImage ? 'definido' : '(não definido)'}\n• Thumbnail: ${sess.embedThumbnail ? 'definido' : '(não definido)'}\n• Footer: ${sess.embedFooterText ? sess.embedFooterText : '(não definido)'}\n• Author: ${sess.embedAuthorName ? sess.embedAuthorName : '(não definido)'}\n• Timestamp: ${sess.embedTimestamp ? 'ativado' : 'desativado'}\n\n` +
                `Quando selecionar o canal, clique em "Criar Calculadora".`;
              await setupMsg.edit({ content }).catch(()=>{});
            }
          }
        } catch (err) {
          console.warn('Erro ao atualizar setup message (calc):', err);
        }

        await interaction.reply({ content: 'Canal selecionado (só você vê).', flags: EPHEMERAL });
        return;
      }
    }

    // button handlers (embed config, create/cancel, calculator actions)
    if (interaction.isButton() && interaction.customId) {
      // embed config buttons (calc_embed::authorId::field)
      if (interaction.customId.startsWith('calc_embed::')) {
        const parts = interaction.customId.split('::');
        const authorId = parts[1];
        const field = parts[2];
        if (interaction.user.id !== authorId) return await interaction.reply({ content: 'Apenas o autor pode configurar a embed.', flags: EPHEMERAL });

        const guildId = interaction.guildId;
        const sess = sessions[guildId] && sessions[guildId][authorId];
        if (!sess) return await interaction.reply({ content: 'Sessão não encontrada/expirada.', flags: EPHEMERAL });

        // title, desc, color, price already handled by modals earlier
        if (field === 'title') {
          const input = new TextInputBuilder().setCustomId('embedTitle').setLabel('Título da embed').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(256);
          const modal = new ModalBuilder().setCustomId(`modal_calc_embed::${authorId}::title`).setTitle('Configurar Título da Embed').addComponents(new ActionRowBuilder().addComponents(input));
          try { await interaction.showModal(modal); } catch (err) { console.error(err); return await interaction.reply({ content: 'Não foi possível abrir o modal.', flags: EPHEMERAL }); }
          return;
        } else if (field === 'desc') {
          const input = new TextInputBuilder().setCustomId('embedDesc').setLabel('Descrição da embed').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(2000);
          const modal = new ModalBuilder().setCustomId(`modal_calc_embed::${authorId}::desc`).setTitle('Configurar Descrição da Embed').addComponents(new ActionRowBuilder().addComponents(input));
          try { await interaction.showModal(modal); } catch (err) { console.error(err); return await interaction.reply({ content: 'Não foi possível abrir o modal.', flags: EPHEMERAL }); }
          return;
        } else if (field === 'color') {
          const input = new TextInputBuilder().setCustomId('embedColor').setLabel('Cor da embed (hex, ex: #FF0000)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(7);
          const modal = new ModalBuilder().setCustomId(`modal_calc_embed::${authorId}::color`).setTitle('Configurar Cor da Embed').addComponents(new ActionRowBuilder().addComponents(input));
          try { await interaction.showModal(modal); } catch (err) { console.error(err); return await interaction.reply({ content: 'Não foi possível abrir o modal.', flags: EPHEMERAL }); }
          return;
        } else if (field === 'price') {
          const input = new TextInputBuilder().setCustomId('embedPrice').setLabel('Preço por 1000 robux límpidos (R$)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(10).setPlaceholder('Ex: 38');
          const modal = new ModalBuilder().setCustomId(`modal_calc_embed::${authorId}::price`).setTitle('Configurar Preço por 1000').addComponents(new ActionRowBuilder().addComponents(input));
          try { await interaction.showModal(modal); } catch (err) { console.error(err); return await interaction.reply({ content: 'Não foi possível abrir o modal.', flags: EPHEMERAL }); }
          return;
        } else if (field === 'image') {
          const input = new TextInputBuilder().setCustomId('embedImage').setLabel('URL do banner (image)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(2000).setPlaceholder('https://... (jpg/png/gif)');
          const modal = new ModalBuilder().setCustomId(`modal_calc_embed::${authorId}::image`).setTitle('Configurar Banner (image)').addComponents(new ActionRowBuilder().addComponents(input));
          try { await interaction.showModal(modal); } catch (err) { console.error(err); return await interaction.reply({ content: 'Não foi possível abrir o modal.', flags: EPHEMERAL }); }
          return;
        } else if (field === 'thumbnail') {
          const input = new TextInputBuilder().setCustomId('embedThumbnail').setLabel('URL da thumbnail').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(2000).setPlaceholder('https://... (jpg/png/gif)');
          const modal = new ModalBuilder().setCustomId(`modal_calc_embed::${authorId}::thumbnail`).setTitle('Configurar Thumbnail').addComponents(new ActionRowBuilder().addComponents(input));
          try { await interaction.showModal(modal); } catch (err) { console.error(err); return await interaction.reply({ content: 'Não foi possível abrir o modal.', flags: EPHEMERAL }); }
          return;
        } else if (field === 'footer') {
          const input = new TextInputBuilder().setCustomId('embedFooter').setLabel('Texto do footer').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(2048);
          const modal = new ModalBuilder().setCustomId(`modal_calc_embed::${authorId}::footer`).setTitle('Configurar Footer').addComponents(new ActionRowBuilder().addComponents(input));
          try { await interaction.showModal(modal); } catch (err) { console.error(err); return await interaction.reply({ content: 'Não foi possível abrir o modal.', flags: EPHEMERAL }); }
          return;
        } else if (field === 'footerIcon') {
          const input = new TextInputBuilder().setCustomId('embedFooterIcon').setLabel('URL do ícone do footer').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(2000).setPlaceholder('https://... (jpg/png)');
          const modal = new ModalBuilder().setCustomId(`modal_calc_embed::${authorId}::footerIcon`).setTitle('Configurar Footer ícone').addComponents(new ActionRowBuilder().addComponents(input));
          try { await interaction.showModal(modal); } catch (err) { console.error(err); return await interaction.reply({ content: 'Não foi possível abrir o modal.', flags: EPHEMERAL }); }
          return;
        } else if (field === 'author') {
          const input = new TextInputBuilder().setCustomId('embedAuthor').setLabel('Nome do author').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(256);
          const modal = new ModalBuilder().setCustomId(`modal_calc_embed::${authorId}::author`).setTitle('Configurar Author nome').addComponents(new ActionRowBuilder().addComponents(input));
          try { await interaction.showModal(modal); } catch (err) { console.error(err); return await interaction.reply({ content: 'Não foi possível abrir o modal.', flags: EPHEMERAL }); }
          return;
        } else if (field === 'authorIcon') {
          const input = new TextInputBuilder().setCustomId('embedAuthorIcon').setLabel('URL do ícone do author').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(2000).setPlaceholder('https://... (jpg/png)');
          const modal = new ModalBuilder().setCustomId(`modal_calc_embed::${authorId}::authorIcon`).setTitle('Configurar Author ícone').addComponents(new ActionRowBuilder().addComponents(input));
          try { await interaction.showModal(modal); } catch (err) { console.error(err); return await interaction.reply({ content: 'Não foi possível abrir o modal.', flags: EPHEMERAL }); }
          return;
        } else if (field === 'timestamp') {
          // toggle
          sess.embedTimestamp = !sess.embedTimestamp;
          // update setup message summary
          try {
            const originCh = await client.channels.fetch(sess.originChannelId).catch(()=>null);
            if (originCh && originCh.isTextBased()) {
              const setupMsg = await originCh.messages.fetch(sess.setupMessageId).catch(()=>null);
              if (setupMsg) {
                const content =
                  `${interaction.user}, selecione o canal para publicar a *Calculadora de Robux* abaixo:\n\n` +
                  `• Canal de publicação: ${sess.calc_postChannelId ? `<#${sess.calc_postChannelId}>` : '(não definido)'}\n\n` +
                  `Embed atual:\n• Título: ${sess.embedTitle}\n• Descrição: ${sess.embedDescription}\n• Cor: ${sess.embedColor}\n• Cotação: R$ ${sess.pricePer1000Net} por 1000 robux límpidos\n• Banner: ${sess.embedImage ? 'definido' : '(não definido)'}\n• Thumbnail: ${sess.embedThumbnail ? 'definido' : '(não definido)'}\n• Footer: ${sess.embedFooterText ? sess.embedFooterText : '(não definido)'}\n• Author: ${sess.embedAuthorName ? sess.embedAuthorName : '(não definido)'}\n• Timestamp: ${sess.embedTimestamp ? 'ativado' : 'desativado'}\n\n` +
                  `Quando selecionar o canal, clique em "Criar Calculadora".`;
                await setupMsg.edit({ content }).catch(()=>{});
              }
            }
          } catch (err) {}
          return await interaction.reply({ content: `Timestamp ${sess.embedTimestamp ? 'ativado' : 'desativado'}.`, flags: EPHEMERAL });
        }
      }

      // create / cancel buttons for calculator (calc_btn_create::authorId / calc_btn_cancel::authorId)
      if (interaction.customId.startsWith('calc_btn_create::') || interaction.customId.startsWith('calc_btn_cancel::')) {
        const parts = interaction.customId.split('::');
        const action = parts[0];
        const authorId = parts[1];
        if (interaction.user.id !== authorId) return await interaction.reply({ content: 'Apenas o autor do setup pode usar este botão.', flags: EPHEMERAL });

        const guildId = interaction.guildId;
        const sess = sessions[guildId] && sessions[guildId][authorId];
        if (!sess) return await interaction.reply({ content: 'Sessão não encontrada ou expirada.', flags: EPHEMERAL });

        if (action === 'calc_btn_cancel') {
          try {
            const originCh = await client.channels.fetch(sess.originChannelId).catch(()=>null);
            if (originCh && originCh.isTextBased()) {
              const tmp = await originCh.messages.fetch(sess.setupMessageId).catch(()=>null);
              if (tmp) await tmp.delete().catch(()=>{});
              const confirm = await originCh.send(`${interaction.user}, configuração cancelada.`);
              setTimeout(() => confirm.delete().catch(()=>{}), 4000);
            }
          } catch {}
          clearSession(guildId, authorId);
          return await interaction.reply({ content: 'Configuração cancelada.', flags: EPHEMERAL });
        }

        if (action === 'calc_btn_create') {
          if (!sess.calc_postChannelId) return await interaction.reply({ content: 'Selecione o canal antes de criar a calculadora.', flags: EPHEMERAL });

          try {
            const postChannel = await client.channels.fetch(sess.calc_postChannelId);
            if (!postChannel || !postChannel.isTextBased()) return await interaction.reply({ content: 'Canal inválido para postar a calculadora.', flags: EPHEMERAL });

            // build embed using session configured fields and validate URLs where needed
            const embed = new EmbedBuilder()
              .setTitle(sess.embedTitle || 'Calculadora de Robux')
              .setDescription(sess.embedDescription || 'Use os botões abaixo para calcular Robux ↔ Reais.')
              .setColor(normalizeHexColor(sess.embedColor) || '#6A0DAD');

            if (sess.embedImage && isHttpUrl(sess.embedImage)) embed.setImage(sess.embedImage);
            if (sess.embedThumbnail && isHttpUrl(sess.embedThumbnail)) embed.setThumbnail(sess.embedThumbnail);
            if (sess.embedFooterText) {
              const footer = { text: sess.embedFooterText };
              if (sess.embedFooterIcon && isHttpUrl(sess.embedFooterIcon)) footer.iconURL = sess.embedFooterIcon;
              embed.setFooter(footer);
            }
            if (sess.embedAuthorName) {
              const author = { name: sess.embedAuthorName };
              if (sess.embedAuthorIcon && isHttpUrl(sess.embedAuthorIcon)) author.iconURL = sess.embedAuthorIcon;
              embed.setAuthor(author);
            }
            if (sess.embedTimestamp) embed.setTimestamp();

            embed.addFields([
              { name: 'Informação', value: 'Para saber os preços dos robux selecione uma das opções em baixo.' },
              { name: 'Cotação', value: `R$ ${sess.pricePer1000Net} por 1000 robux límpidos (padrão: ${sess.grossPer1000Net} → 1000)` },
            ]);

            // buttons for actions
            const btnRobuxToReais = new ButtonBuilder().setCustomId(`calc_ro2re::${sess.calc_postChannelId}`).setLabel('Robux para reais').setStyle(ButtonStyle.Primary);
            const btnReaisToRobux = new ButtonBuilder().setCustomId(`calc_re2ro::${sess.calc_postChannelId}`).setLabel('Reais para Robux').setStyle(ButtonStyle.Primary);
            const rows = [new ActionRowBuilder().addComponents(btnRobuxToReais, btnReaisToRobux)];

            const panelMsg = await postChannel.send({ embeds: [embed], components: rows });

            // persist config
            const cfgAll = loadConfig();
            cfgAll[interaction.guildId] = cfgAll[interaction.guildId] || {};
            cfgAll[interaction.guildId].calculators = cfgAll[interaction.guildId].calculators || {};
            cfgAll[interaction.guildId].calculators[sess.calc_postChannelId] = {
              postChannelId: sess.calc_postChannelId,
              messageId: panelMsg.id,
              // store the configured values:
              pricePer1000Net: Number(sess.pricePer1000Net),
              grossPer1000Net: Number(sess.grossPer1000Net),
              embedTitle: sess.embedTitle,
              embedDescription: sess.embedDescription,
              embedColor: sess.embedColor,
              embedImage: sess.embedImage,
              embedThumbnail: sess.embedThumbnail,
              embedFooterText: sess.embedFooterText,
              embedFooterIcon: sess.embedFooterIcon,
              embedAuthorName: sess.embedAuthorName,
              embedAuthorIcon: sess.embedAuthorIcon,
              embedTimestamp: sess.embedTimestamp || false,
            };
            saveConfig(cfgAll);

            // remove setup message
            try {
              const originCh = await client.channels.fetch(sess.originChannelId).catch(()=>null);
              if (originCh && originCh.isTextBased()) {
                const tmp = await originCh.messages.fetch(sess.setupMessageId).catch(()=>null);
                if (tmp) await tmp.delete().catch(()=>{});
              }
            } catch {}

            clearSession(guildId, authorId);
            return await interaction.reply({ content: 'Calculadora criada com sucesso (painel publicado no canal escolhido).', flags: EPHEMERAL });
          } catch (err) {
            console.error('Erro criando calculadora:', err);
            return await interaction.reply({ content: `Erro ao criar calculadora: ${err.message}`, flags: EPHEMERAL });
          }
        }
      }

      // calculator panel buttons clicked by users -> open modal
      if (interaction.customId.startsWith('calc_ro2re::') || interaction.customId.startsWith('calc_re2ro::')) {
        const parts = interaction.customId.split('::');
        const kind = parts[0]; // calc_ro2re or calc_re2ro
        const postChannelId = parts[1];

        if (kind === 'calc_ro2re') {
          // modal asks for the AMOUNT OF ROBUX (LÍMPIOS) you want to receive
          const input = new TextInputBuilder().setCustomId('robuxAmount').setLabel('Quantos Robux (límpidos) deseja?').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20);
          const modal = new ModalBuilder().setCustomId(`modal_calc_ro2re::${postChannelId}`).setTitle('Robux → Reais (límpidos)').addComponents(new ActionRowBuilder().addComponents(input));
          try { await interaction.showModal(modal); } catch (err) { console.error(err); return await interaction.reply({ content: 'Não foi possível abrir o modal.', flags: EPHEMERAL }); }
          return;
        } else {
          // reais -> robux
          const input = new TextInputBuilder().setCustomId('reaisAmount').setLabel('Valor em Reais (R$)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20);
          const modal = new ModalBuilder().setCustomId(`modal_calc_re2ro::${postChannelId}`).setTitle('Reais → Robux (límpidos)').addComponents(new ActionRowBuilder().addComponents(input));
          try { await interaction.showModal(modal); } catch (err) { console.error(err); return await interaction.reply({ content: 'Não foi possível abrir o modal.', flags: EPHEMERAL }); }
          return;
        }
      }
    }

    // modal submits
    if (interaction.isModalSubmit() && interaction.customId) {
      // embed config modal
      if (interaction.customId.startsWith('modal_calc_embed::')) {
        const parts = interaction.customId.split('::');
        const authorId = parts[1];
        const field = parts[2];
        if (interaction.user.id !== authorId) return await interaction.reply({ content: 'Você não tem permissão para enviar este formulário.', flags: EPHEMERAL });
        const guildId = interaction.guildId;
        const sess = sessions[guildId] && sessions[guildId][authorId];
        if (!sess) return await interaction.reply({ content: 'Sessão de configuração não encontrada (expirada).', flags: EPHEMERAL });

        if (field === 'title') {
          sess.embedTitle = interaction.fields.getTextInputValue('embedTitle').trim();
        } else if (field === 'desc') {
          sess.embedDescription = interaction.fields.getTextInputValue('embedDesc').trim();
        } else if (field === 'color') {
          const col = interaction.fields.getTextInputValue('embedColor').trim();
          const normalized = normalizeHexColor(col);
          if (!normalized) return await interaction.reply({ content: 'Cor inválida. Informe no formato hex (ex: #FF0000).', flags: EPHEMERAL });
          sess.embedColor = normalized;
        } else if (field === 'price') {
          const raw = interaction.fields.getTextInputValue('embedPrice').trim().replace(',', '.');
          const n = parseFloat(raw);
          if (isNaN(n) || n <= 0) return await interaction.reply({ content: 'Preço inválido. Informe um número maior que 0 (ex: 38).', flags: EPHEMERAL });
          sess.pricePer1000Net = Math.round(n * 100) / 100;
        } else if (field === 'image') {
          const v = interaction.fields.getTextInputValue('embedImage').trim();
          if (!isHttpUrl(v)) return await interaction.reply({ content: 'URL inválida para image. Use http(s)://', flags: EPHEMERAL });
          sess.embedImage = v;
        } else if (field === 'thumbnail') {
          const v = interaction.fields.getTextInputValue('embedThumbnail').trim();
          if (!isHttpUrl(v)) return await interaction.reply({ content: 'URL inválida para thumbnail. Use http(s)://', flags: EPHEMERAL });
          sess.embedThumbnail = v;
        } else if (field === 'footer') {
          sess.embedFooterText = interaction.fields.getTextInputValue('embedFooter').trim();
        } else if (field === 'footerIcon') {
          const v = interaction.fields.getTextInputValue('embedFooterIcon').trim();
          if (!isHttpUrl(v)) return await interaction.reply({ content: 'URL inválida para ícone do footer. Use http(s)://', flags: EPHEMERAL });
          sess.embedFooterIcon = v;
        } else if (field === 'author') {
          sess.embedAuthorName = interaction.fields.getTextInputValue('embedAuthor').trim();
        } else if (field === 'authorIcon') {
          const v = interaction.fields.getTextInputValue('embedAuthorIcon').trim();
          if (!isHttpUrl(v)) return await interaction.reply({ content: 'URL inválida para ícone do author. Use http(s)://', flags: EPHEMERAL });
          sess.embedAuthorIcon = v;
        }

        // update setup summary
        try {
          const originCh = await client.channels.fetch(sess.originChannelId).catch(()=>null);
          if (originCh && originCh.isTextBased()) {
            const setupMsg = await originCh.messages.fetch(sess.setupMessageId).catch(()=>null);
            if (setupMsg) {
              const content =
                `${interaction.user}, selecione o canal para publicar a *Calculadora de Robux* abaixo:\n\n` +
                `• Canal de publicação: ${sess.calc_postChannelId ? `<#${sess.calc_postChannelId}>` : '(não definido)'}\n\n` +
                `Embed atual:\n• Título: ${sess.embedTitle}\n• Descrição: ${sess.embedDescription}\n• Cor: ${sess.embedColor}\n• Cotação: R$ ${sess.pricePer1000Net} por 1000 robux límpidos\n• Banner: ${sess.embedImage ? 'definido' : '(não definido)'}\n• Thumbnail: ${sess.embedThumbnail ? 'definido' : '(não definido)'}\n• Footer: ${sess.embedFooterText ? sess.embedFooterText : '(não definido)'}\n• Author: ${sess.embedAuthorName ? sess.embedAuthorName : '(não definido)'}\n• Timestamp: ${sess.embedTimestamp ? 'ativado' : 'desativado'}\n\n` +
                `Quando selecionar o canal, clique em "Criar Calculadora".`;
              await setupMsg.edit({ content }).catch(()=>{});
            }
          }
        } catch (err) {
          console.warn('Erro ao atualizar setup message após modal_calc_embed:', err);
        }

        await interaction.reply({ content: 'Embed / cotação atualizada com sucesso.', flags: EPHEMERAL });
        return;
      }

      // Robux -> Reais modal submit
      if (interaction.customId.startsWith('modal_calc_ro2re::')) {
        const parts = interaction.customId.split('::');
        const postChannelId = parts[1];

        const cfgAll = loadConfig();
        const gId = interaction.guildId;
        const calcCfg = (cfgAll[gId] && cfgAll[gId].calculators && cfgAll[gId].calculators[postChannelId]) ? cfgAll[gId].calculators[postChannelId] : null;

        const pricePer1000Net = (calcCfg && calcCfg.pricePer1000Net) ? Number(calcCfg.pricePer1000Net) : 38;
        const grossPer1000Net = (calcCfg && calcCfg.grossPer1000Net) ? Number(calcCfg.grossPer1000Net) : 1430;

        const inputRaw = interaction.fields.getTextInputValue('robuxAmount').trim().replace(/\D/g, '');
        const netRobux = parseInt(inputRaw, 10);
        if (isNaN(netRobux) || netRobux <= 0) {
          return await interaction.reply({ content: 'Quantidade inválida. Insira apenas números inteiros (Robux límpidos).', flags: EPHEMERAL });
        }

        const reais = (netRobux / 1000) * pricePer1000Net;
        const reaisFormatted = Number(reais).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const grossNeeded = Math.ceil(netRobux * grossPer1000Net / 1000);

        const reply = `Resultado (considerando ${grossPer1000Net} → 1000 e R$${pricePer1000Net} por 1000 límpidos):
• Robux límpidos solicitados: ${netRobux}
• Valor aproximado em R$: R$ ${reaisFormatted}
• Valor a colocar na gamepass (robux bruto): ${grossNeeded} robux`;

        return await interaction.reply({ content: reply, flags: EPHEMERAL });
      }

      // Reais -> Robux modal submit
      if (interaction.customId.startsWith('modal_calc_re2ro::')) {
        const parts = interaction.customId.split('::');
        const postChannelId = parts[1];

        const cfgAll = loadConfig();
        const gId = interaction.guildId;
        const calcCfg = (cfgAll[gId] && cfgAll[gId].calculators && cfgAll[gId].calculators[postChannelId]) ? cfgAll[gId].calculators[postChannelId] : null;

        const pricePer1000Net = (calcCfg && calcCfg.pricePer1000Net) ? Number(calcCfg.pricePer1000Net) : 38;
        const grossPer1000Net = (calcCfg && calcCfg.grossPer1000Net) ? Number(calcCfg.grossPer1000Net) : 1430;

        const raw = interaction.fields.getTextInputValue('reaisAmount').trim().replace(',', '.');
        const reais = parseFloat(raw);
        if (isNaN(reais) || reais <= 0) {
          return await interaction.reply({ content: 'Valor inválido. Insira um número em reais (ex.: 38 ou 12.50).', flags: EPHEMERAL });
        }

        const netRobux = Math.floor((reais / pricePer1000Net) * 1000);
        const grossNeeded = Math.ceil(netRobux * grossPer1000Net / 1000);

        const reply = `Com R$ ${Number(reais).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} você recebe aproximadamente:
• Robux límpidos: ${netRobux}
• Valor a colocar na gamepass (robux bruto): ${grossNeeded} robux`;

        return await interaction.reply({ content: reply, flags: EPHEMERAL });
      }
    }

    // persistent public menu select (unchanged)
    if (interaction.isStringSelectMenu() && interaction.customId === 'persistent_menu_select') {
      const value = interaction.values[0];
      const guildId = interaction.guildId;
      const guildCfg = cfg[guildId];
      if (!guildCfg || !guildCfg.menus) {
        return await interaction.reply({ content: 'Configuração do menu não encontrada.', flags: EPHEMERAL });
      }

      const found = findMenuByMessageId(guildCfg, interaction.message.id);
      let menuCfg = found ? found.menu : null;
      if (!menuCfg) {
        const alt = guildCfg.menus && guildCfg.menus[interaction.channelId] ? guildCfg.menus[interaction.channelId] : null;
        if (alt) menuCfg = alt;
      }
      if (!menuCfg) return await interaction.reply({ content: 'Menu não encontrado para esta mensagem.', flags: EPHEMERAL });

      if (value.startsWith('opt1::')) {
        const channelId = value.split('::')[1];
        if (!channelId) return await interaction.reply({ content: 'Canal destino não configurado.', flags: EPHEMERAL });
        const url = `https://discord.com/channels/${guildId}/${channelId}`;
        const template = menuCfg.linkMessage || 'Abra este link para ir ao canal: {url}';
        const replyText = template.includes('{url}') ? template.replace(/\{url\}/g, url) : `${template}\n${url}`;
        return await interaction.reply({ content: replyText, flags: EPHEMERAL });
      } else if (value.startsWith('opt2::')) {
        if (!menuCfg.manualText) return await interaction.reply({ content: 'Manual não configurado neste painel.', flags: EPHEMERAL });
        return await interaction.reply({ content: `Manual:\n\n${menuCfg.manualText}`, flags: EPHEMERAL });
      }
    }
  } catch (err) {
    console.error('Erro ao processar interação:', err);
    try {
      if (interaction && !interaction.replied) await interaction.reply({ content: 'Ocorreu um erro ao processar sua interação.', flags: EPHEMERAL });
    } catch {}
  }
});

process.on('unhandledRejection', (err) => console.error('Unhandled promise rejection:', err));

client.login(TOKEN);