import { SlashCommandBuilder } from 'discord.js';
import { prisma } from '../db';
import type { Command } from '../types';
import { parseDurationMinutes, parseNatural, ts } from '../utils/time';
import { getUserTz } from '../utils/users';
import { reminderAutocomplete } from './_shared';

export const snooze: Command = {
  data: new SlashCommandBuilder()
    .setName('snooze')
    .setDescription('Verschiebt eine Erinnerung')
    .addIntegerOption((o) => o.setName('id').setDescription('Erinnerung').setRequired(true).setAutocomplete(true))
    .addStringOption((o) =>
      o.setName('dauer').setDescription('z.B. 30m, 2h, 1d – oder ein Zeitpunkt wie "morgen 9 Uhr" (Standard: 10m)'),
    ),
  autocomplete: reminderAutocomplete,
  async execute(i) {
    const r = await prisma.reminder.findUnique({ where: { id: i.options.getInteger('id', true) } });
    if (!r || r.userId !== i.user.id || r.status !== 'open') {
      return i.reply({ content: '❌ Erinnerung nicht gefunden.', ephemeral: true });
    }
    const input = i.options.getString('dauer') ?? '10m';
    const minutes = parseDurationMinutes(input);
    const dueAt = minutes ? new Date(Date.now() + minutes * 60_000) : parseNatural(input, await getUserTz(i.user.id));
    if (!dueAt || dueAt.getTime() < Date.now()) {
      return i.reply({ content: '❌ Ungültige Dauer. Beispiele: `30m`, `2h`, `1d`, `morgen 9 Uhr`.', ephemeral: true });
    }
    await prisma.reminder.update({ where: { id: r.id }, data: { dueAt, lastNotifiedAt: null, nagCount: 0 } });
    return i.reply({ content: `💤 **${r.title}** verschoben auf ${ts(dueAt, 'f')} (${ts(dueAt, 'R')}).`, ephemeral: true });
  },
};
