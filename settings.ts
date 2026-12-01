import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { prisma } from '../db';
import type { Command } from '../types';
import { isValidZone } from '../utils/time';
import { getUserSettings } from '../utils/users';

export const settings: Command = {
  data: new SlashCommandBuilder()
    .setName('settings')
    .setDescription('Deine persönlichen Einstellungen')
    .addSubcommand((s) => s.setName('anzeigen').setDescription('Zeigt deine Einstellungen'))
    .addSubcommand((s) =>
      s
        .setName('zeitzone')
        .setDescription('Setzt deine Zeitzone')
        .addStringOption((o) => o.setName('zone').setDescription('IANA-Zeitzone, z.B. Europe/Berlin, America/New_York').setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('erkennung')
        .setDescription('Automatische Zusagenerkennung für deine Nachrichten ein-/ausschalten')
        .addBooleanOption((o) => o.setName('aktiv').setDescription('An oder aus').setRequired(true)),
    ),

  async execute(i) {
    const sub = i.options.getSubcommand();
    if (sub === 'zeitzone') {
      const zone = i.options.getString('zone', true).trim();
      if (!isValidZone(zone)) {
        return i.reply({ content: '❌ Unbekannte Zeitzone. Beispiele: `Europe/Berlin`, `Europe/Vienna`, `America/New_York`.', ephemeral: true });
      }
      await prisma.userSettings.upsert({ where: { userId: i.user.id }, create: { userId: i.user.id, timezone: zone }, update: { timezone: zone } });
      return i.reply({ content: `🌍 Zeitzone auf **${zone}** gesetzt.`, ephemeral: true });
    }
    if (sub === 'erkennung') {
      const on = i.options.getBoolean('aktiv', true);
      await prisma.userSettings.upsert({ where: { userId: i.user.id }, create: { userId: i.user.id, detectionOptIn: on }, update: { detectionOptIn: on } });
      return i.reply({
        content: on
          ? '🔎 Zusagenerkennung **aktiviert**: Ich schicke dir eine private Nachricht, wenn ich in freigegebenen Kanälen eine mögliche Zusage von dir erkenne.'
          : '🔕 Zusagenerkennung **deaktiviert**. Deine Nachrichten werden nicht mehr ausgewertet.',
        ephemeral: true,
      });
    }
    const s = await getUserSettings(i.user.id);
    const open = await prisma.reminder.count({ where: { userId: i.user.id, status: 'open' } });
    return i.reply({
      ephemeral: true,
      embeds: [
        new EmbedBuilder()
          .setColor(0x5865f2)
          .setTitle('⚙️ Deine Einstellungen')
          .addFields(
            { name: 'Zeitzone', value: s.timezone, inline: true },
            { name: 'Zusagenerkennung', value: s.detectionOptIn ? 'an' : 'aus', inline: true },
            { name: 'Offene Erinnerungen', value: String(open), inline: true },
          ),
      ],
    });
  },
};
