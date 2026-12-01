import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  GuildMember,
  ModalBuilder,
  ModalSubmitInteraction,
  PermissionFlagsBits,
  TextChannel,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import type { GuildConfig, Ticket, TicketCategory } from '@prisma/client';
import { prisma } from '../db';
import { parseJsonArray, PRIORITIES, truncate, type Priority } from '../utils/format';
import { getGuildConfig } from '../utils/guildConfig';
import { formatDuration, ts } from '../utils/time';
import { generateTranscript } from './transcript';

export const MAX_OPEN_TICKETS_PER_USER = 3;

export const DEFAULT_CATEGORIES = [
  { key: 'support', label: 'Allgemeiner Support', emoji: '🛠️', description: 'Hilfe & allgemeine Fragen', questions: ['Worum geht es?', 'Beschreibe dein Anliegen'] },
  { key: 'complaint', label: 'Beschwerden', emoji: '📢', description: 'Beschwerden über Mitglieder oder Team', questions: ['Worüber/über wen beschwerst du dich?', 'Was ist passiert?', 'Beweise (Links, IDs)'] },
  { key: 'application', label: 'Bewerbungen', emoji: '📝', description: 'Bewirb dich für das Team', questions: ['Für welche Position bewirbst du dich?', 'Erzähle etwas über dich', 'Relevante Erfahrung'] },
  { key: 'bug', label: 'Bugmeldungen', emoji: '🐛', description: 'Fehler melden', questions: ['Was ist der Fehler?', 'Schritte zum Reproduzieren', 'Erwartetes Verhalten'] },
  { key: 'partnership', label: 'Partnerschaften', emoji: '🤝', description: 'Partnerschaftsanfragen', questions: ['Name deines Projekts/Servers', 'Link & Mitgliederzahl', 'Was schlägst du vor?'] },
  { key: 'other', label: 'Sonstige Anliegen', emoji: '❓', description: 'Alles andere', questions: ['Dein Anliegen'] },
];

export async function ensureCategories(guildId: string): Promise<TicketCategory[]> {
  const existing = await prisma.ticketCategory.findMany({ where: { guildId }, orderBy: { id: 'asc' } });
  if (existing.length) return existing;
  for (const c of DEFAULT_CATEGORIES) {
    await prisma.ticketCategory.create({
      data: { guildId, key: c.key, label: c.label, emoji: c.emoji, description: c.description, questions: JSON.stringify(c.questions) },
    });
  }
  return prisma.ticketCategory.findMany({ where: { guildId }, orderBy: { id: 'asc' } });
}

export const staffRoleIdFor = (cat: TicketCategory | null, cfg: GuildConfig) => cat?.staffRoleId ?? cfg.ticketStaffRoleId ?? null;

export async function isStaff(member: GuildMember, categoryKey?: string): Promise<boolean> {
  if (member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  const cfg = await getGuildConfig(member.guild.id);
  const cat = categoryKey
    ? await prisma.ticketCategory.findUnique({ where: { guildId_key: { guildId: member.guild.id, key: categoryKey } } })
    : null;
  const roleId = staffRoleIdFor(cat, cfg);
  return !!roleId && member.roles.cache.has(roleId);
}

export const ticketNumber = (n: number) => String(n).padStart(4, '0');

const btn = (id: string, label: string, style: ButtonStyle, emoji: string) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setEmoji(emoji);

export const openTicketButtons = () =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(
    btn('fu:ticket:close', 'Schließen', ButtonStyle.Danger, '🔒'),
    btn('fu:ticket:claim', 'Übernehmen', ButtonStyle.Primary, '🙋'),
  );
export const closedTicketButtons = () =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(
    btn('fu:ticket:reopen', 'Wieder öffnen', ButtonStyle.Success, '🔓'),
    btn('fu:ticket:delete', 'Löschen', ButtonStyle.Danger, '🗑️'),
  );

/** Ticket-Panel (Buttons pro Kategorie, max. 5 pro Zeile). */
export async function buildPanel(guildId: string, guildName: string) {
  const cats = await ensureCategories(guildId);
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`🎫 Support – ${guildName}`)
    .setDescription(
      'Wähle eine Kategorie, um ein Ticket zu eröffnen.\n\n' + cats.map((c) => `${c.emoji} **${c.label}** – ${c.description}`).join('\n'),
    );
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let n = 0; n < cats.length && n < 25; n += 5) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        cats.slice(n, n + 5).map((c) => btn(`fu:ticket:open:${c.key}`, truncate(c.label, 80), ButtonStyle.Secondary, c.emoji)),
      ),
    );
  }
  return { embeds: [embed], components: rows };
}

export function buildCreateModal(cat: TicketCategory): ModalBuilder {
  const questions = parseJsonArray(cat.questions).slice(0, 5);
  const modal = new ModalBuilder().setCustomId(`fu:ticket:create:${cat.key}`).setTitle(truncate(cat.label, 45));
  (questions.length ? questions : ['Dein Anliegen']).forEach((q, idx) =>
    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId(`q${idx}`)
          .setLabel(truncate(q, 45))
          .setStyle(idx === 0 ? TextInputStyle.Short : TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(1000),
      ),
    ),
  );
  return modal;
}

export function ticketInfoEmbed(t: Ticket, cat?: TicketCategory | null): EmbedBuilder {
  const p = PRIORITIES[t.priority as Priority] ?? PRIORITIES.normal;
  const e = new EmbedBuilder()
    .setColor(t.status === 'open' ? p.color : 0x747f8d)
    .setTitle(`Ticket #${ticketNumber(t.number)} ${cat ? `· ${cat.emoji} ${cat.label}` : ''}`)
    .addFields(
      { name: 'Ersteller', value: `<@${t.creatorId}>`, inline: true },
      { name: 'Zuständig', value: t.claimedBy ? `<@${t.claimedBy}>` : '– niemand –', inline: true },
      { name: 'Priorität', value: `${p.emoji} ${p.label}`, inline: true },
      { name: 'Status', value: t.status === 'open' ? '🟢 Offen' : '🔴 Geschlossen', inline: true },
      { name: 'Erstellt', value: ts(t.createdAt, 'f'), inline: true },
    );
  if (t.closedAt) e.addFields({ name: 'Geschlossen', value: ts(t.closedAt, 'f'), inline: true });
  return e;
}

export async function createTicket(i: ModalSubmitInteraction, key: string) {
  const guild = i.guild!;
  await i.deferReply({ ephemeral: true });

  const cat = await prisma.ticketCategory.findUnique({ where: { guildId_key: { guildId: guild.id, key } } });
  if (!cat) return i.editReply('❌ Diese Kategorie existiert nicht mehr.');

  const open = await prisma.ticket.count({ where: { guildId: guild.id, creatorId: i.user.id, status: 'open' } });
  if (open >= MAX_OPEN_TICKETS_PER_USER) {
    return i.editReply(`❌ Du hast bereits ${MAX_OPEN_TICKETS_PER_USER} offene Tickets. Bitte schließe zuerst eines.`);
  }

  // Atomar hochzählen -> eindeutige Ticketnummer pro Server
  const counter = await prisma.guildConfig.upsert({
    where: { guildId: guild.id },
    create: { guildId: guild.id, ticketCounter: 1 },
    update: { ticketCounter: { increment: 1 } },
  });
  const number = counter.ticketCounter;
  const cfg = await getGuildConfig(guild.id);

  const questions = parseJsonArray(cat.questions).slice(0, 5);
  const answers = (questions.length ? questions : ['Dein Anliegen']).map((q, idx) => ({ q, a: i.fields.getTextInputValue(`q${idx}`) }));

  const staffRoleId = staffRoleIdFor(cat, cfg);
  const staffRole = staffRoleId && guild.roles.cache.has(staffRoleId) ? staffRoleId : null;
  const base = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks];
  const parent = cat.parentId && guild.channels.cache.get(cat.parentId)?.type === ChannelType.GuildCategory ? cat.parentId : undefined;

  const channel = await guild.channels.create({
    name: `ticket-${ticketNumber(number)}`,
    type: ChannelType.GuildText,
    parent,
    topic: `Ticket #${ticketNumber(number)} · ${cat.label} · Ersteller: ${i.user.tag} (${i.user.id})`,
    permissionOverwrites: [
      { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: i.user.id, allow: base },
      { id: guild.client.user.id, allow: [...base, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages] },
      ...(staffRole ? [{ id: staffRole, allow: [...base, PermissionFlagsBits.ManageMessages] }] : []),
    ],
  });

  const ticket = await prisma.ticket.create({
    data: { guildId: guild.id, number, channelId: channel.id, creatorId: i.user.id, categoryKey: key, answers: JSON.stringify(answers) },
  });

  const embed = ticketInfoEmbed(ticket, cat);
  for (const a of answers) embed.addFields({ name: truncate(a.q, 256), value: truncate(a.a, 1024) });
  await channel.send({
    content: `<@${i.user.id}>${staffRole ? ` <@&${staffRole}>` : ''}`,
    embeds: [embed],
    components: [openTicketButtons()],
    allowedMentions: { users: [i.user.id], roles: staffRole ? [staffRole] : [] },
  });
  if (!staffRole) {
    await channel.send('⚠️ Es ist keine Staff-Rolle konfiguriert (`/setup ticket-staffrolle`). Aktuell sehen nur Mitglieder mit Administrator-Rechten dieses Ticket.');
  }
  return i.editReply(`✅ Dein Ticket wurde erstellt: <#${channel.id}>`);
}

export async function closeTicket(client: Client, ticket: Ticket, closedBy: string | null, auto = false): Promise<void> {
  if (ticket.status !== 'open') return;
  const updated = await prisma.ticket.update({
    where: { id: ticket.id },
    data: { status: 'closed', closedAt: new Date(), closedBy },
  });
  const guild = client.guilds.cache.get(ticket.guildId);
  const channel = await guild?.channels.fetch(ticket.channelId).catch(() => null);
  if (!guild || !channel || channel.type !== ChannelType.GuildText) return;

  await channel.permissionOverwrites.edit(ticket.creatorId, { SendMessages: false }).catch(() => undefined);

  // Transkript -> nur im Staff-Logkanal bzw. über /ticket transkript abrufbar
  const cfg = await getGuildConfig(guild.id);
  const transcript = await generateTranscript(channel, updated).catch((e) => {
    console.error('[ticket] Transkript fehlgeschlagen:', e);
    return null;
  });
  if (transcript && cfg.ticketLogChannelId) {
    const log = await guild.channels.fetch(cfg.ticketLogChannelId).catch(() => null);
    if (log?.isTextBased() && 'send' in log) {
      await log
        .send({
          embeds: [
            ticketInfoEmbed(updated).setTitle(`📄 Transkript – Ticket #${ticketNumber(updated.number)}`).addFields({
              name: 'Geschlossen von',
              value: closedBy ? `<@${closedBy}>` : 'Automatisch (Inaktivität)',
              inline: true,
            }),
          ],
          files: [new AttachmentBuilder(transcript.buffer, { name: transcript.name })],
          allowedMentions: { parse: [] },
        })
        .catch(() => undefined);
    }
  }

  await channel.send({
    embeds: [
      new EmbedBuilder()
        .setColor(0x747f8d)
        .setTitle('🔒 Ticket geschlossen')
        .setDescription(
          (auto ? 'Automatisch wegen Inaktivität geschlossen.' : `Geschlossen von <@${closedBy}>.`) +
            '\nStaff kann das Ticket wieder öffnen oder löschen.' +
            (transcript ? '\nEin Transkript wurde erstellt (nur für Staff abrufbar).' : ''),
        ),
    ],
    components: [closedTicketButtons()],
    allowedMentions: { parse: [] },
  });

  // Feedback per DM
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    [1, 2, 3, 4, 5].map((n) => btn(`fu:ticket:rate:${ticket.id}:${n}`, String(n), ButtonStyle.Secondary, '⭐')),
  );
  const creator = await client.users.fetch(ticket.creatorId).catch(() => null);
  await creator
    ?.send({
      embeds: [new EmbedBuilder().setColor(0xfee75c).setTitle(`Wie war dein Support? (Ticket #${ticketNumber(ticket.number)})`).setDescription(`Server: **${guild.name}**\nBitte bewerte von 1 (schlecht) bis 5 (sehr gut).`)],
      components: [row],
    })
    .catch(() => undefined);
}

export async function reopenTicket(client: Client, ticket: Ticket): Promise<boolean> {
  if (ticket.status !== 'closed') return false;
  const guild = client.guilds.cache.get(ticket.guildId);
  const channel = await guild?.channels.fetch(ticket.channelId).catch(() => null);
  if (!channel || channel.type !== ChannelType.GuildText) return false;
  await prisma.ticket.update({
    where: { id: ticket.id },
    data: { status: 'open', closedAt: null, closedBy: null, warnedAt: null, lastActivityAt: new Date() },
  });
  await channel.permissionOverwrites.edit(ticket.creatorId, { SendMessages: true }).catch(() => undefined);
  return true;
}

export async function deleteTicket(client: Client, ticket: Ticket, by: string): Promise<void> {
  if (ticket.status === 'open') await closeTicket(client, ticket, by); // erzeugt vorher das Transkript
  await prisma.ticket.update({ where: { id: ticket.id }, data: { status: 'deleted' } });
  const guild = client.guilds.cache.get(ticket.guildId);
  const channel = await guild?.channels.fetch(ticket.channelId).catch(() => null);
  setTimeout(() => void channel?.delete(`Ticket gelöscht von ${by}`).catch(() => undefined), 5000);
}

/** Wird bei jeder Nachricht in Ticketkanälen aufgerufen. */
export async function recordTicketActivity(channelId: string, authorId: string) {
  const t = await prisma.ticket.findUnique({ where: { channelId } });
  if (!t || t.status !== 'open') return;
  const data: { lastActivityAt: Date; warnedAt: null; firstResponseAt?: Date } = { lastActivityAt: new Date(), warnedAt: null };
  if (!t.firstResponseAt && authorId !== t.creatorId) data.firstResponseAt = new Date();
  await prisma.ticket.update({ where: { id: t.id }, data });
}

export async function processTicketAutomation(client: Client) {
  const now = Date.now();
  const tickets = await prisma.ticket.findMany({ where: { status: 'open' } });
  for (const t of tickets) {
    const cfg = await getGuildConfig(t.guildId);
    if (cfg.inactivityHours <= 0) continue;
    const idleMs = now - t.lastActivityAt.getTime();

    if (!t.warnedAt && idleMs >= cfg.inactivityHours * 3600_000) {
      const channel = await client.channels.fetch(t.channelId).catch(() => null);
      if (channel?.isTextBased() && 'send' in channel) {
        const pings = [t.creatorId, t.claimedBy].filter(Boolean) as string[];
        await channel
          .send({
            content: pings.map((id) => `<@${id}>`).join(' '),
            embeds: [
              new EmbedBuilder()
                .setColor(0xfee75c)
                .setTitle('⚠️ Inaktives Ticket')
                .setDescription(`Hier war seit ${formatDuration(idleMs)} nichts los. Das Ticket wird in **${cfg.autoCloseHours} Std.** automatisch geschlossen, wenn niemand schreibt.`),
            ],
            allowedMentions: { users: pings },
          })
          .catch(() => undefined);
      }
      await prisma.ticket.update({ where: { id: t.id }, data: { warnedAt: new Date() } });
    } else if (t.warnedAt && now - t.warnedAt.getTime() >= cfg.autoCloseHours * 3600_000 && t.lastActivityAt < t.warnedAt) {
      await closeTicket(client, t, null, true);
    }
  }
}

export function startTicketScheduler(client: Client) {
  setInterval(() => processTicketAutomation(client).catch((e) => console.error('[scheduler:tickets]', e)), 5 * 60_000);
}

export async function ticketStatsEmbed(guildId: string, staffId?: string | null): Promise<EmbedBuilder> {
  const tickets = await prisma.ticket.findMany({ where: { guildId, ...(staffId ? { claimedBy: staffId } : {}) } });
  const closed = tickets.filter((t) => t.closedAt);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const resp = tickets.filter((t) => t.firstResponseAt).map((t) => t.firstResponseAt!.getTime() - t.createdAt.getTime());
  const handle = closed.map((t) => t.closedAt!.getTime() - t.createdAt.getTime());
  const ratings = tickets.filter((t) => t.rating).map((t) => t.rating!);

  const e = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(staffId ? '📈 Mitarbeiter-Statistik' : '📈 Ticket-Statistik')
    .setDescription(staffId ? `Für <@${staffId}>` : null)
    .addFields(
      { name: 'Gesamt', value: String(tickets.length), inline: true },
      { name: 'Offen', value: String(tickets.filter((t) => t.status === 'open').length), inline: true },
      { name: 'Abgeschlossen', value: String(closed.length), inline: true },
      { name: 'Ø erste Antwort', value: formatDuration(avg(resp)), inline: true },
      { name: 'Ø Bearbeitungszeit', value: formatDuration(avg(handle)), inline: true },
      { name: 'Ø Bewertung', value: ratings.length ? `${avg(ratings).toFixed(2)} ⭐ (${ratings.length})` : '–', inline: true },
    );

  if (!staffId) {
    const per = new Map<string, { n: number; ms: number[] }>();
    for (const t of tickets.filter((x) => x.claimedBy)) {
      const row = per.get(t.claimedBy!) ?? per.set(t.claimedBy!, { n: 0, ms: [] }).get(t.claimedBy!)!;
      row.n++;
      if (t.closedAt) row.ms.push(t.closedAt.getTime() - t.createdAt.getTime());
    }
    const top = [...per.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 10);
    e.addFields({
      name: 'Top-Mitarbeiter (übernommen · Ø Dauer)',
      value: top.length ? top.map(([id, v]) => `<@${id}> – ${v.n} · ${formatDuration(avg(v.ms))}`).join('\n') : '–',
    });
  }
  return e;
}
