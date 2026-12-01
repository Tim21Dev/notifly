import { ChannelType, Client, Events, Message, PermissionFlagsBits } from 'discord.js';
import type { Guild } from 'discord.js';
import { prisma } from './db';
import { commandMap } from './commands';
import { handleCommitButton, handleCommitModal } from './handlers/commit';
import { handleReminderButton } from './handlers/reminderButtons';
import { handleTicketButton, handleTicketModal } from './handlers/ticketComponents';
import { handleAuditEntry } from './services/antinuke';
import { analyzeMessage } from './services/detector';
import { startReminderScheduler } from './services/reminders';
import { recordTicketActivity, startTicketScheduler } from './services/tickets';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { parseJsonArray, truncate } from './utils/format';
import { getGuildConfig } from './utils/guildConfig';
import { getUserSettings } from './utils/users';

const cooldown = new Map<string, number>();

export function registerEvents(client: Client) {
  client.once(Events.ClientReady, (c) => {
    console.log(`✅ FollowUp läuft als ${c.user.tag} auf ${c.guilds.cache.size} Server(n).`);
    startReminderScheduler(c);
    startTicketScheduler(c);
  });

  client.on(Events.InteractionCreate, async (i) => {
    try {
      if (i.isChatInputCommand()) return void (await commandMap.get(i.commandName)?.execute(i));
      if (i.isAutocomplete()) return void (await commandMap.get(i.commandName)?.autocomplete?.(i));

      if (i.isButton() || i.isModalSubmit()) {
        const [ns, module] = i.customId.split(':');
        if (ns !== 'fu') return;
        if (i.isButton()) {
          if (module === 'rem') return void (await handleReminderButton(i));
          if (module === 'commit') return void (await handleCommitButton(i));
          if (module === 'ticket') return void (await handleTicketButton(i));
        } else {
          if (module === 'commit') return void (await handleCommitModal(i));
          if (module === 'ticket') return void (await handleTicketModal(i));
        }
      }
    } catch (err) {
      console.error('[interaction]', err);
      if (i.isRepliable()) {
        const msg = { content: '❌ Da ist etwas schiefgelaufen. Bitte versuche es erneut.', ephemeral: true };
        if (i.deferred || i.replied) await i.followUp(msg).catch(() => undefined);
        else await i.reply(msg).catch(() => undefined);
      }
    }
  });

  client.on(Events.MessageCreate, async (msg) => {
    try {
      if (msg.author.bot || !msg.guildId) return;
      // Ticket-Aktivität (günstiger Vorfilter über den Kanalnamen)
      if (msg.channel.type === ChannelType.GuildText && msg.channel.name.startsWith('ticket-')) {
        await recordTicketActivity(msg.channelId, msg.author.id);
      }
      await handleDetection(msg);
    } catch (err) {
      console.error('[messageCreate]', err);
    }
  });

  // Anti-Nuke: Audit-Log-Einträge kommen mit dem verantwortlichen Nutzer direkt als Event (Intent: GuildModeration)
  client.on(Events.GuildAuditLogEntryCreate, (entry, guild) => {
    handleAuditEntry(entry, guild).catch((e) => console.error('[antinuke]', e));
  });

  // Neuer Server: kurze Willkommensnachricht mit dem Hinweis auf /setup schnell
  client.on(Events.GuildCreate, (guild) => {
    sendWelcome(guild).catch((e) => console.error('[guildCreate]', e));
  });

  // Ticketkanal manuell gelöscht -> Ticket als gelöscht markieren
  client.on(Events.ChannelDelete, (channel) => {
    prisma.ticket
      .updateMany({ where: { channelId: channel.id, status: { not: 'deleted' } }, data: { status: 'deleted', closedAt: new Date() } })
      .catch(() => undefined);
  });
}

async function handleDetection(msg: Message) {
  const cfg = await getGuildConfig(msg.guildId!);
  const channels = parseJsonArray(cfg.detectionChannels);
  const parentId = msg.channel.isThread() ? msg.channel.parentId : null;
  if (!channels.includes(msg.channelId) && !(parentId && channels.includes(parentId))) return;

  const settings = await getUserSettings(msg.author.id);
  if (!settings.detectionOptIn) return;

  const det = analyzeMessage(msg.content, settings.timezone);
  if (!det) return;

  // Doppelte Vorschläge vermeiden: Cooldown, gleiche offene Erinnerung/Anfrage, Obergrenze offener Anfragen
  const last = cooldown.get(msg.author.id) ?? 0;
  if (Date.now() - last < 60_000) return;
  const [dupReminder, dupPending, pendingCount] = await Promise.all([
    prisma.reminder.findFirst({ where: { userId: msg.author.id, status: 'open', title: det.title } }),
    prisma.pendingCommitment.findFirst({ where: { userId: msg.author.id, content: det.title } }),
    prisma.pendingCommitment.count({ where: { userId: msg.author.id } }),
  ]);
  if (dupReminder || dupPending || pendingCount >= 10) return;
  cooldown.set(msg.author.id, Date.now());

  await prisma.pendingCommitment.create({
    data: {
      messageId: msg.id,
      userId: msg.author.id,
      guildId: msg.guildId!,
      channelId: msg.channelId,
      content: det.title,
      suggestedDue: det.dueAt,
      suggestedRepeat: det.repeat,
    },
  });

  const embed = new EmbedBuilder()
    .setColor(0xfee75c)
    .setTitle('Du hast möglicherweise eine Aufgabe übernommen!')
    .setDescription(`**Deine Nachricht:**\n> ${truncate(msg.content, 400).replace(/\n/g, '\n> ')}\n\n[Zur Nachricht](${msg.url})\n\nMöchtest du eine Erinnerung erhalten?`)
    .setFooter({ text: `Server: ${msg.guild?.name ?? ''} · Erkennung abschalten: /settings erkennung` });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`fu:commit:create:${msg.id}`).setLabel('Erinnerung erstellen').setEmoji('⏰').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`fu:commit:ignore:${msg.id}`).setLabel('Ignorieren').setStyle(ButtonStyle.Secondary),
  );

  // Datenschutz: nur per DM. Sind DMs aus, wird NICHTS im Kanal ausgegeben.
  try {
    await msg.author.send({ embeds: [embed], components: [row] });
  } catch {
    await prisma.pendingCommitment.delete({ where: { messageId: msg.id } }).catch(() => undefined);
  }
}

/** Willkommensnachricht: Systemkanal -> erster beschreibbarer Textkanal -> DM an den Owner. */
async function sendWelcome(guild: Guild) {
  if (guild.joinedTimestamp && Date.now() - guild.joinedTimestamp > 2 * 60_000) return; // kein Neubeitritt (z. B. Server nach Ausfall wieder verfügbar)
  const existing = await prisma.guildConfig.findUnique({ where: { guildId: guild.id } });
  if (existing?.ticketStaffRoleId) return; // Server war schon eingerichtet (Bot wurde neu eingeladen)

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('👋 Danke für die Einladung von FollowUp!')
    .setDescription(
      'FollowUp bringt **Erinnerungen & Aufgaben**, ein **Ticket-System** und **Anti-Nuke-Schutz** auf deinen Server.\n\n' +
        '**Einrichtung in 10 Sekunden:** Ein Admin tippt `/setup schnell`.\n' +
        'Das erstellt die Staff-Rolle, private Kanäle für Transkripte und Berichte und postet das Ticketpanel.\n\n' +
        '🛡️ Anti-Nuke (nur Server-Owner): `/antinuke aktivieren`\n' +
        '⏰ Persönliche Erinnerungen: `/remind`',
    );

  const me = guild.members.me;
  const canSend = (ch: import('discord.js').GuildBasedChannel | null | undefined) =>
    !!ch && ch.type === ChannelType.GuildText && !!me && !!ch.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]);

  const target =
    (canSend(guild.systemChannel) ? guild.systemChannel : null) ??
    guild.channels.cache.find((c) => canSend(c)) ??
    null;
  if (target && target.type === ChannelType.GuildText) {
    await target.send({ embeds: [embed] }).catch(() => undefined);
    return;
  }
  const owner = await guild.fetchOwner().catch(() => null);
  await owner?.send({ content: `FollowUp wurde auf **${guild.name}** hinzugefügt:`, embeds: [embed] }).catch(() => undefined);
}
