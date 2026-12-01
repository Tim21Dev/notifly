import { SlashCommandBuilder } from 'discord.js';
import { prisma } from '../db';
import type { Command } from '../types';
import { parsePriority, REPEAT_LABEL } from '../utils/format';
import { parseNatural, ts } from '../utils/time';
import { getUserTz } from '../utils/users';

export const remind: Command = {
  data: new SlashCommandBuilder()
    .setName('remind')
    .setDescription('Erstellt eine neue Erinnerung')
    .addStringOption((o) => o.setName('aufgabe').setDescription('Woran soll ich dich erinnern?').setRequired(true).setMaxLength(200))
    .addStringOption((o) =>
      o.setName('zeit').setDescription('z.B. "morgen 18 Uhr", "in 2 Stunden", "next friday 3pm" oder 24.12.2026 18:00').setRequired(true),
    )
    .addStringOption((o) =>
      o
        .setName('wiederholung')
        .setDescription('Wiederholung (Standard: einmalig)')
        .addChoices(
          { name: 'Einmalig', value: 'none' },
          { name: 'Täglich', value: 'daily' },
          { name: 'Wöchentlich', value: 'weekly' },
          { name: 'Monatlich', value: 'monthly' },
        ),
    )
    .addStringOption((o) =>
      o
        .setName('prioritaet')
        .setDescription('Priorität (Standard: normal)')
        .addChoices({ name: '🟢 Niedrig', value: 'low' }, { name: '🟡 Normal', value: 'normal' }, { name: '🔴 Hoch', value: 'high' }),
    )
    .addStringOption((o) => o.setName('beschreibung').setDescription('Optionale Notiz').setMaxLength(1000)),

  async execute(i) {
    const tz = await getUserTz(i.user.id);
    const dueAt = parseNatural(i.options.getString('zeit', true), tz);
    if (!dueAt) {
      return i.reply({
        content: '❌ Ich konnte die Zeit nicht verstehen. Beispiele: `morgen 18 Uhr`, `in 2 Stunden`, `24.12.2026 18:00`.',
        ephemeral: true,
      });
    }
    if (dueAt.getTime() < Date.now() - 30_000) {
      return i.reply({ content: '❌ Dieser Zeitpunkt liegt in der Vergangenheit.', ephemeral: true });
    }
    const repeat = i.options.getString('wiederholung') ?? 'none';
    const r = await prisma.reminder.create({
      data: {
        userId: i.user.id,
        guildId: i.guildId,
        createdBy: i.user.id,
        title: i.options.getString('aufgabe', true),
        description: i.options.getString('beschreibung'),
        dueAt,
        repeat,
        priority: parsePriority(i.options.getString('prioritaet')),
      },
    });
    return i.reply({
      content: `✅ Erinnerung \`#${r.id}\` erstellt: **${r.title}**\n⏰ ${ts(dueAt, 'F')} (${ts(dueAt, 'R')}) · 🔁 ${REPEAT_LABEL[repeat]}\nIch schicke dir die Erinnerung per DM – bitte erlaube Direktnachrichten von Servermitgliedern.`,
      ephemeral: true,
    });
  },
};
