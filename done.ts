import { SlashCommandBuilder } from 'discord.js';
import { prisma } from '../db';
import type { Command } from '../types';
import { reminderAutocomplete, resolveAccess } from './_shared';

export const done: Command = {
  data: new SlashCommandBuilder()
    .setName('done')
    .setDescription('Markiert eine Aufgabe als erledigt')
    .addIntegerOption((o) => o.setName('id').setDescription('Aufgabe').setRequired(true).setAutocomplete(true)),
  autocomplete: reminderAutocomplete,
  async execute(i) {
    const r = await prisma.reminder.findUnique({ where: { id: i.options.getInteger('id', true) } });
    if (!r || (await resolveAccess(i, r)) === null) return i.reply({ content: '❌ Aufgabe nicht gefunden.', ephemeral: true });
    if (r.status === 'done') return i.reply({ content: 'Diese Aufgabe ist bereits erledigt.', ephemeral: true });
    await prisma.reminder.update({ where: { id: r.id }, data: { status: 'done', completedAt: new Date() } });
    return i.reply({
      content: `✅ **${r.title}** erledigt.${r.repeat !== 'none' ? ' Die Wiederholung wurde beendet.' : ''}`,
      ephemeral: true,
    });
  },
};
