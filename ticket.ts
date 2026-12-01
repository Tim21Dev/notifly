import {
  AttachmentBuilder,
  ChannelType,
  ChatInputCommandInteraction,
  EmbedBuilder,
  GuildMember,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextChannel,
} from 'discord.js';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { readTranscript } from '../services/transcript';
import { claimTicket, transferTicket, unclaimTicket } from '../services/ticketActions';
import {
  DEFAULT_CATEGORIES,
  buildPanel,
  closeTicket,
  deleteTicket,
  ensureCategories,
  isStaff,
  reopenTicket,
  ticketInfoEmbed,
  ticketNumber,
  ticketStatsEmbed,
} from '../services/tickets';
import type { Command } from '../types';
import { PRIORITIES, type Priority } from '../utils/format';

const NO_PINGS = { parse: [] as never[] };
const sub = (n: string, d: string) => (s: import('discord.js').SlashCommandSubcommandBuilder) => s.setName(n).setDescription(d);

export const ticket: Command = {
  data: new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Ticket-System')
    .setDMPermission(false)
    .addSubcommand((s) =>
      s.setName('panel').setDescription('Postet das Ticketpanel (Admin)').addChannelOption((o) => o.setName('kanal').setDescription('Zielkanal (Standard: aktueller Kanal)').addChannelTypes(ChannelType.GuildText)),
    )
    .addSubcommand(sub('schliessen', 'Schließt dieses Ticket'))
    .addSubcommand(sub('oeffnen', 'Öffnet dieses Ticket wieder'))
    .addSubcommand(sub('loeschen', 'Löscht dieses Ticket (Staff)'))
    .addSubcommand(sub('uebernehmen', 'Ticket übernehmen (Claim)'))
    .addSubcommand(sub('freigeben', 'Ticket freigeben (Unclaim)'))
    .addSubcommand((s) => s.setName('uebertragen').setDescription('Ticket an anderen Mitarbeiter übertragen').addUserOption((o) => o.setName('mitarbeiter').setDescription('Neuer Zuständiger').setRequired(true)))
    .addSubcommand((s) => s.setName('hinzufuegen').setDescription('Mitglied zum Ticket hinzufügen').addUserOption((o) => o.setName('mitglied').setDescription('Mitglied').setRequired(true)))
    .addSubcommand((s) => s.setName('entfernen').setDescription('Mitglied aus dem Ticket entfernen').addUserOption((o) => o.setName('mitglied').setDescription('Mitglied').setRequired(true)))
    .addSubcommand((s) =>
      s
        .setName('prioritaet')
        .setDescription('Priorität des Tickets setzen')
        .addStringOption((o) => o.setName('stufe').setDescription('Stufe').setRequired(true).addChoices({ name: '🟢 Niedrig', value: 'low' }, { name: '🟡 Normal', value: 'normal' }, { name: '🔴 Hoch', value: 'high' })),
    )
    .addSubcommand(sub('nutzer', 'Zeigt alle Nutzer mit Zugriff auf das Ticket'))
    .addSubcommand(sub('info', 'Zeigt Ticketinformationen'))
    .addSubcommand((s) => s.setName('statistik').setDescription('Ticket- und Mitarbeiterstatistiken (Staff)').addUserOption((o) => o.setName('mitarbeiter').setDescription('Nur für diesen Mitarbeiter')))
    .addSubcommand((s) => s.setName('transkript').setDescription('Transkript abrufen (Staff)').addIntegerOption((o) => o.setName('nummer').setDescription('Ticketnummer').setRequired(true).setMinValue(1)))
    .addSubcommand((s) =>
      s
        .setName('kategorie')
        .setDescription('Kategorie konfigurieren (Admin)')
        .addStringOption((o) => o.setName('kategorie').setDescription('Welche Kategorie?').setRequired(true).addChoices(...DEFAULT_CATEGORIES.map((c) => ({ name: c.label, value: c.key }))))
        .addRoleOption((o) => o.setName('staffrolle').setDescription('Rolle mit Zugriff auf diese Kategorie'))
        .addChannelOption((o) => o.setName('ordner').setDescription('Discord-Kategorie, in der Tickets erstellt werden').addChannelTypes(ChannelType.GuildCategory))
        .addStringOption((o) => o.setName('fragen').setDescription('Modal-Fragen, getrennt mit | (max. 5, je max. 45 Zeichen)').setMaxLength(500))
        .addStringOption((o) => o.setName('name').setDescription('Anzeigename').setMaxLength(60)),
    ),

  async execute(i) {
    if (!i.guild || !i.guildId) return;
    const member = i.member as GuildMember;
    const action = i.options.getSubcommand();
    const err = (msg: string) => i.reply({ content: msg, ephemeral: true });

    // ---- Befehle ohne Ticketkanal ----
    if (action === 'panel') {
      if (!member.permissions.has(PermissionFlagsBits.ManageGuild)) return err('❌ Dafür brauchst du „Server verwalten“.');
      const target = (i.options.getChannel('kanal') ?? i.channel) as TextChannel;
      await target.send(await buildPanel(i.guildId, i.guild.name));
      return err(`✅ Panel gepostet in <#${target.id}>.`);
    }

    if (action === 'kategorie') {
      if (!member.permissions.has(PermissionFlagsBits.ManageGuild)) return err('❌ Dafür brauchst du „Server verwalten“.');
      await ensureCategories(i.guildId);
      const key = i.options.getString('kategorie', true);
      const data: Prisma.TicketCategoryUpdateInput = {};
      const role = i.options.getRole('staffrolle');
      const folder = i.options.getChannel('ordner');
      const name = i.options.getString('name');
      const q = i.options.getString('fragen');
      if (role) data.staffRoleId = role.id;
      if (folder) data.parentId = folder.id;
      if (name) data.label = name;
      if (q) {
        const list = q.split('|').map((s) => s.trim()).filter(Boolean).slice(0, 5);
        if (list.some((s) => s.length > 45)) return err('❌ Jede Frage darf max. 45 Zeichen lang sein (Discord-Limit).');
        if (list.length) data.questions = JSON.stringify(list);
      }
      if (!Object.keys(data).length) return err('Nichts zu ändern – gib mindestens eine Option an.');
      await prisma.ticketCategory.update({ where: { guildId_key: { guildId: i.guildId, key } }, data });
      return err('✅ Kategorie aktualisiert. Poste das Panel neu (`/ticket panel`), damit Änderungen an Namen sichtbar werden.');
    }

    if (action === 'statistik') {
      if (!(await isStaff(member))) return err('❌ Nur für Staff.');
      const staffUser = i.options.getUser('mitarbeiter');
      return i.reply({ embeds: [await ticketStatsEmbed(i.guildId, staffUser?.id)], ephemeral: true, allowedMentions: NO_PINGS });
    }

    if (action === 'transkript') {
      const number = i.options.getInteger('nummer', true);
      const t = await prisma.ticket.findUnique({ where: { guildId_number: { guildId: i.guildId, number } } });
      if (!t) return err('❌ Ticket nicht gefunden.');
      if (!(await isStaff(member, t.categoryKey))) return err('❌ Nur berechtigte Mitarbeiter dürfen Transkripte abrufen.');
      const buf = await readTranscript(i.guildId, number);
      if (!buf) return err('❌ Für dieses Ticket existiert noch kein Transkript (es wird beim Schließen erstellt).');
      return i.reply({ files: [new AttachmentBuilder(buf, { name: `ticket-${ticketNumber(number)}.html` })], ephemeral: true });
    }

    // ---- Befehle im Ticketkanal ----
    const t = await prisma.ticket.findUnique({ where: { channelId: i.channelId } });
    if (!t) return err('❌ Dieser Befehl funktioniert nur in einem Ticket-Kanal.');
    const staff = await isStaff(member, t.categoryKey);
    const isCreator = t.creatorId === i.user.id;
    const channel = i.channel as TextChannel;
    const needStaff = () => err('❌ Nur Staff darf das.');

    switch (action) {
      case 'schliessen': {
        if (!staff && !isCreator) return needStaff();
        if (t.status !== 'open') return err('Das Ticket ist bereits geschlossen.');
        await i.deferReply({ ephemeral: true });
        await closeTicket(i.client, t, i.user.id);
        return i.editReply('🔒 Ticket geschlossen.');
      }
      case 'oeffnen': {
        if (!staff && !isCreator) return needStaff();
        const ok = await reopenTicket(i.client, t);
        return i.reply({ content: ok ? `🔓 Ticket wieder geöffnet von <@${i.user.id}>.` : '❌ Das Ticket ist nicht geschlossen.', ephemeral: !ok, allowedMentions: NO_PINGS });
      }
      case 'loeschen': {
        if (!staff) return needStaff();
        await i.reply('🗑️ Ticket wird in 5 Sekunden gelöscht (Transkript wird gesichert).');
        return deleteTicket(i.client, t, i.user.id);
      }
      case 'uebernehmen': {
        if (!staff) return needStaff();
        return replyResult(i, await claimTicket(t, i.user.id));
      }
      case 'freigeben': {
        if (!staff) return needStaff();
        return replyResult(i, await unclaimTicket(t, member));
      }
      case 'uebertragen': {
        if (!staff) return needStaff();
        const target = await i.guild.members.fetch(i.options.getUser('mitarbeiter', true).id).catch(() => null);
        if (!target) return err('❌ Mitglied nicht gefunden.');
        return replyResult(i, await transferTicket(t, member, target));
      }
      case 'hinzufuegen': {
        if (!staff) return needStaff();
        const u = i.options.getUser('mitglied', true);
        await channel.permissionOverwrites.edit(u.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true });
        return i.reply({ content: `➕ <@${u.id}> wurde zum Ticket hinzugefügt.`, allowedMentions: { users: [u.id] } });
      }
      case 'entfernen': {
        if (!staff) return needStaff();
        const u = i.options.getUser('mitglied', true);
        if (u.id === t.creatorId) return err('❌ Der Ersteller kann nicht entfernt werden.');
        await channel.permissionOverwrites.delete(u.id).catch(() => undefined);
        return i.reply({ content: `➖ <@${u.id}> wurde aus dem Ticket entfernt.`, allowedMentions: NO_PINGS });
      }
      case 'prioritaet': {
        if (!staff) return needStaff();
        const p = i.options.getString('stufe', true) as Priority;
        await prisma.ticket.update({ where: { id: t.id }, data: { priority: p } });
        return i.reply({ content: `${PRIORITIES[p].emoji} Priorität: **${PRIORITIES[p].label}**` });
      }
      case 'nutzer': {
        if (!staff) return needStaff();
        const users = channel.permissionOverwrites.cache.filter((o) => o.type === 1 && o.allow.has(PermissionFlagsBits.ViewChannel)).map((o) => `<@${o.id}>${o.id === t.creatorId ? ' (Ersteller)' : ''}`);
        return i.reply({ content: `👥 **Zugriff:** ${users.join(', ') || '–'}`, ephemeral: true, allowedMentions: NO_PINGS });
      }
      case 'info': {
        const cat = await prisma.ticketCategory.findUnique({ where: { guildId_key: { guildId: t.guildId, key: t.categoryKey } } });
        const e: EmbedBuilder = ticketInfoEmbed(t, cat);
        const answers = JSON.parse(t.answers) as { q: string; a: string }[];
        for (const a of answers.slice(0, 5)) e.addFields({ name: a.q.slice(0, 256), value: a.a.slice(0, 1024) });
        return i.reply({ embeds: [e], ephemeral: true, allowedMentions: NO_PINGS });
      }
    }
  },
};

function replyResult(i: ChatInputCommandInteraction, msg: string) {
  return i.reply({ content: msg, ephemeral: msg.startsWith('❌'), allowedMentions: NO_PINGS });
}

