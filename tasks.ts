import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { prisma } from '../db';
import type { Command } from '../types';
import { chunkLines, reminderLine } from '../utils/format';

const WEIGHT: Record<string, number> = { high: 0, normal: 1, low: 2 };

export const tasks: Command = {
  data: new SlashCommandBuilder().setName('tasks').setDescription('Deine Aufgabenübersicht (überfällig zuerst, nach Priorität)'),
  async execute(i) {
    const now = new Date();
    const list = await prisma.reminder.findMany({ where: { userId: i.user.id, status: 'open' }, take: 100 });
    if (!list.length) return i.reply({ content: 'Keine offenen Aufgaben. 🎉', ephemeral: true });

    const sorter = (a: (typeof list)[number], b: (typeof list)[number]) =>
      WEIGHT[a.priority] - WEIGHT[b.priority] || a.dueAt.getTime() - b.dueAt.getTime();
    const overdue = list.filter((r) => r.dueAt < now).sort(sorter);
    const upcoming = list.filter((r) => r.dueAt >= now).sort(sorter);

    const embed = new EmbedBuilder()
      .setColor(overdue.length ? 0xed4245 : 0x57f287)
      .setTitle('📋 Deine Aufgaben')
      .setDescription(`🚨 **${overdue.length}** überfällig · 📌 **${upcoming.length}** anstehend`);
    chunkLines(overdue.map(reminderLine)).slice(0, 2).forEach((c, idx) => embed.addFields({ name: idx === 0 ? '🚨 Überfällig' : '\u200b', value: c }));
    chunkLines(upcoming.map(reminderLine)).slice(0, 3).forEach((c, idx) => embed.addFields({ name: idx === 0 ? '📌 Anstehend' : '\u200b', value: c }));
    embed.setFooter({ text: '🏷️ = Team-Aufgabe' });
    return i.reply({ embeds: [embed], ephemeral: true });
  },
};
