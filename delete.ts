import { SlashCommandBuilder } from 'discord.js';
import { prisma } from '../db';
import type { Command } from '../types';
import { reminderAutocomplete, resolveAccess } from './_shared';

export const del: Command = {
  data: new SlashCommandBuilder()
    .setName('delete')
    .setDescription('Löscht eine Erinnerung')
    .addIntegerOption((o) => o.setName('id').setDescription('Erinnerung').setRequired(true).setAutocomplete(true)),
  autocomplete: reminderAutocomplete,
  async execute(i) {
    const r = await prisma.reminder.findUnique({ where: { id: i.options.getInteger('id', true) } });
    const access = r ? await resolveAccess(i, r) : null;
    // Team-Aufgaben darf der Assignee nur erledigen, nicht löschen
    if (!r || !access || (r.teamTask && access === 'owner' && r.createdBy !== i.user.id)) {
      return i.reply({ content: '❌ Erinnerung nicht gefunden oder keine Berechtigung.', ephemeral: true });
    }
    await prisma.reminder.delete({ where: { id: r.id } });
    return i.reply({ content: `🗑️ **${r.title}** gelöscht.`, ephemeral: true });
  },
};
