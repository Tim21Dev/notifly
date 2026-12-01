import { EmbedBuilder, GuildMember, SlashCommandBuilder } from 'discord.js';
import type { Reminder } from '@prisma/client';
import { prisma } from '../db';
import { buildTeamReport } from '../services/teamReport';
import { reminderButtons, reminderEmbed } from '../services/reminders';
import type { Command } from '../types';
import { chunkLines, parsePriority, reminderLine } from '../utils/format';
import { getGuildConfig } from '../utils/guildConfig';
import { isTeamManager } from '../utils/perms';
import { parseNatural, ts } from '../utils/time';
import { getUserTz } from '../utils/users';

export const team: Command = {
  data: new SlashCommandBuilder()
    .setName('team')
    .setDescription('Team-Aufgaben verwalten')
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName('zuweisen')
        .setDescription('Weist einem Mitglied eine Aufgabe zu')
        .addUserOption((o) => o.setName('mitglied').setDescription('Wer soll die Aufgabe übernehmen?').setRequired(true))
        .addStringOption((o) => o.setName('aufgabe').setDescription('Aufgabe').setRequired(true).setMaxLength(200))
        .addStringOption((o) => o.setName('zeit').setDescription('Frist, z.B. "freitag 12 Uhr"').setRequired(true))
        .addStringOption((o) =>
          o.setName('prioritaet').setDescription('Priorität').addChoices({ name: '🟢 Niedrig', value: 'low' }, { name: '🟡 Normal', value: 'normal' }, { name: '🔴 Hoch', value: 'high' }),
        )
        .addStringOption((o) => o.setName('beschreibung').setDescription('Details').setMaxLength(1000)),
    )
    .addSubcommand((s) =>
      s
        .setName('uebergeben')
        .setDescription('Übergibt eine Team-Aufgabe an ein anderes Mitglied')
        .addIntegerOption((o) => o.setName('id').setDescription('Aufgaben-ID').setRequired(true))
        .addUserOption((o) => o.setName('mitglied').setDescription('Neuer Verantwortlicher').setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('offen')
        .setDescription('Offene Team-Aufgaben anzeigen')
        .addUserOption((o) => o.setName('mitglied').setDescription('Nur Aufgaben dieses Mitglieds')),
    )
    .addSubcommand((s) => s.setName('ueberfaellig').setDescription('Überfällige Team-Aufgaben anzeigen'))
    .addSubcommand((s) =>
      s
        .setName('bericht')
        .setDescription('Teambericht erstellen')
        .addIntegerOption((o) => o.setName('tage').setDescription('Zeitraum in Tagen (Standard 7)').setMinValue(1).setMaxValue(90)),
    ),

  async execute(i) {
    if (!i.inGuild() || !i.guildId) return;
    const cfg = await getGuildConfig(i.guildId);
    const member = i.member as GuildMember;
    if (!isTeamManager(member, cfg)) {
      return i.reply({ content: '❌ Dafür brauchst du die Team-Rolle oder die Berechtigung „Server verwalten“.', ephemeral: true });
    }
    const sub = i.options.getSubcommand();
    // Es werden ausschließlich Team-Aufgaben (teamTask = true) angezeigt – nie private Erinnerungen.
    const base = { guildId: i.guildId, teamTask: true, status: 'open' } as const;

    if (sub === 'zuweisen') {
      const target = i.options.getUser('mitglied', true);
      if (target.bot) return i.reply({ content: '❌ Bots können keine Aufgaben übernehmen.', ephemeral: true });
      const dueAt = parseNatural(i.options.getString('zeit', true), await getUserTz(i.user.id));
      if (!dueAt || dueAt.getTime() < Date.now() - 30_000) {
        return i.reply({ content: '❌ Ungültige oder vergangene Frist.', ephemeral: true });
      }
      const r = await prisma.reminder.create({
        data: {
          userId: target.id,
          guildId: i.guildId,
          createdBy: i.user.id,
          teamTask: true,
          title: i.options.getString('aufgabe', true),
          description: i.options.getString('beschreibung'),
          dueAt,
          priority: parsePriority(i.options.getString('prioritaet')),
        },
      });
      const sent = await notifyAssignee(i, r);
      return i.reply({
        content: `📌 Aufgabe \`#${r.id}\` **${r.title}** an <@${target.id}> zugewiesen (Frist ${ts(dueAt, 'f')}).${sent ? '' : '\n⚠️ Die DM konnte nicht zugestellt werden – bitte persönlich informieren.'}`,
        allowedMentions: { parse: [] },
        ephemeral: true,
      });
    }

    if (sub === 'uebergeben') {
      const target = i.options.getUser('mitglied', true);
      const r = await prisma.reminder.findFirst({ where: { id: i.options.getInteger('id', true), ...base } });
      if (!r || target.bot) return i.reply({ content: '❌ Team-Aufgabe nicht gefunden.', ephemeral: true });
      const updated = await prisma.reminder.update({
        where: { id: r.id },
        data: { userId: target.id, lastNotifiedAt: null, nagCount: 0 },
      });
      const sent = await notifyAssignee(i, updated);
      return i.reply({
        content: `🔁 Aufgabe \`#${r.id}\` von <@${r.userId}> an <@${target.id}> übergeben.${sent ? '' : '\n⚠️ DM nicht zustellbar.'}`,
        allowedMentions: { parse: [] },
        ephemeral: true,
      });
    }

    if (sub === 'offen' || sub === 'ueberfaellig') {
      const user = sub === 'offen' ? i.options.getUser('mitglied') : null;
      const list = await prisma.reminder.findMany({
        where: { ...base, ...(user ? { userId: user.id } : {}), ...(sub === 'ueberfaellig' ? { dueAt: { lt: new Date() } } : {}) },
        orderBy: { dueAt: 'asc' },
        take: 40,
      });
      if (!list.length) return i.reply({ content: sub === 'offen' ? 'Keine offenen Team-Aufgaben. 🎉' : 'Nichts überfällig. 🎉', ephemeral: true });
      const lines = list.map((r) => `${reminderLine(r)} → <@${r.userId}>`);
      const embed = new EmbedBuilder()
        .setColor(sub === 'offen' ? 0x5865f2 : 0xed4245)
        .setTitle(sub === 'offen' ? '📌 Offene Team-Aufgaben' : '🚨 Überfällige Team-Aufgaben');
      chunkLines(lines).slice(0, 5).forEach((c, idx) => embed.addFields({ name: idx === 0 ? `${list.length} Aufgabe(n)` : '\u200b', value: c }));
      return i.reply({ embeds: [embed], allowedMentions: { parse: [] }, ephemeral: true });
    }

    // bericht
    const embed = await buildTeamReport(i.guildId, i.options.getInteger('tage') ?? 7);
    return i.reply({ embeds: [embed], allowedMentions: { parse: [] }, ephemeral: true });
  },
};

async function notifyAssignee(i: Parameters<Command['execute']>[0], r: Reminder): Promise<boolean> {
  try {
    const user = await i.client.users.fetch(r.userId);
    await user.send({
      content: `📌 Dir wurde auf **${i.guild?.name ?? 'einem Server'}** eine Aufgabe zugewiesen:`,
      embeds: [reminderEmbed(r, { assignedBy: r.createdBy })],
      components: [reminderButtons(r.id)],
    });
    return true;
  } catch {
    return false;
  }
}
