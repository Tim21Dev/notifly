import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { prisma } from '../db';
import type { Command } from '../types';
import { chunkLines, reminderLine } from '../utils/format';

export const reminders: Command = {
  data: new SlashCommandBuilder().setName('reminders').setDescription('Zeigt alle deine offenen Erinnerungen'),
  async execute(i) {
    const list = await prisma.reminder.findMany({
      where: { userId: i.user.id, status: 'open' },
      orderBy: { dueAt: 'asc' },
      take: 60,
    });
    if (!list.length) return i.reply({ content: 'Du hast keine offenen Erinnerungen. 🎉', ephemeral: true });
    const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('⏰ Deine Erinnerungen');
    chunkLines(list.map(reminderLine)).slice(0, 5).forEach((c, idx) => embed.addFields({ name: idx === 0 ? 'Offen' : '\u200b', value: c }));
    embed.setFooter({ text: 'Erledigen: /done · Verschieben: /snooze · Löschen: /delete' });
    return i.reply({ embeds: [embed], ephemeral: true });
  },
};
