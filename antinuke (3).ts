import { ChannelType, EmbedBuilder, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import {
  ACTION_LABEL,
  DEFAULT_THRESHOLDS,
  getThresholds,
  missingBotPermissions,
  type ActionKey,
} from '../services/antinuke';
import type { Command } from '../types';
import { parseJsonArray } from '../utils/format';
import { getGuildConfig, updateGuildConfig } from '../utils/guildConfig';

const PUNISH_LABEL: Record<string, string> = { strip: 'Rollen entziehen', kick: 'Kicken', ban: 'Bannen' };

export const antinuke: Command = {
  data: new SlashCommandBuilder()
    .setName('antinuke')
    .setDescription('Anti-Nuke-Schutz (Änderungen nur durch den Server-Owner)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('status').setDescription('Zeigt Status, Schwellen und Bot-Rechte'))
    .addSubcommand((s) => s.setName('aktivieren').setDescription('Schutz einschalten'))
    .addSubcommand((s) => s.setName('deaktivieren').setDescription('Schutz ausschalten'))
    .addSubcommand((s) =>
      s
        .setName('schwelle')
        .setDescription('Grenzwert einstellen, z.B. max. 3 Channel-Löschungen in 30 Sekunden')
        .addStringOption((o) =>
          o.setName('aktion').setDescription('Überwachte Aktion').setRequired(true).addChoices(...(Object.entries(ACTION_LABEL) as [string, string][]).map(([value, name]) => ({ name, value }))),
        )
        .addIntegerOption((o) => o.setName('limit').setDescription('Maximal erlaubte Anzahl').setMinValue(1).setMaxValue(100).setRequired(true))
        .addIntegerOption((o) => o.setName('sekunden').setDescription('Zeitfenster in Sekunden').setMinValue(5).setMaxValue(3600).setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('strafe')
        .setDescription('Reaktion bei Auslösung')
        .addStringOption((o) =>
          o.setName('art').setDescription('Strafe').setRequired(true).addChoices({ name: 'Rollen entziehen (empfohlen)', value: 'strip' }, { name: 'Kicken', value: 'kick' }, { name: 'Bannen', value: 'ban' }),
        ),
    )
    .addSubcommand((s) =>
      s.setName('logkanal').setDescription('Kanal für Alarme').addChannelOption((o) => o.setName('kanal').setDescription('Kanal').addChannelTypes(ChannelType.GuildText).setRequired(true)),
    )
    .addSubcommand((s) => s.setName('whitelist-hinzufuegen').setDescription('Vertrauenswürdigen Nutzer/Bot ausnehmen').addUserOption((o) => o.setName('nutzer').setDescription('Nutzer oder Bot').setRequired(true)))
    .addSubcommand((s) => s.setName('whitelist-entfernen').setDescription('Von der Whitelist entfernen').addUserOption((o) => o.setName('nutzer').setDescription('Nutzer oder Bot').setRequired(true))),

  async execute(i) {
    if (!i.guild || !i.guildId) return;
    const sub = i.options.getSubcommand();
    const cfg = await getGuildConfig(i.guildId);
    const reply = (content: string) => i.reply({ content, ephemeral: true, allowedMentions: { parse: [] } });

    if (sub === 'status') {
      const th = getThresholds(cfg);
      const missing = missingBotPermissions(i.guild);
      const wl = parseJsonArray(cfg.nukeWhitelist);
      const embed = new EmbedBuilder()
        .setColor(cfg.antiNukeEnabled ? 0x57f287 : 0xed4245)
        .setTitle('🛡️ Anti-Nuke')
        .addFields(
          { name: 'Status', value: cfg.antiNukeEnabled ? '🟢 aktiv' : '🔴 aus', inline: true },
          { name: 'Strafe', value: PUNISH_LABEL[cfg.nukePunishment] ?? cfg.nukePunishment, inline: true },
          { name: 'Logkanal', value: cfg.nukeLogChannelId ? `<#${cfg.nukeLogChannelId}>` : '– (nur Owner-DM)', inline: true },
          {
            name: 'Schwellen',
            value: (Object.keys(DEFAULT_THRESHOLDS) as ActionKey[]).map((k) => `• ${ACTION_LABEL[k]}: **${th[k].limit}** in ${th[k].windowSec}s`).join('\n'),
          },
          { name: 'Whitelist', value: wl.length ? wl.map((id) => `<@${id}>`).join(', ') : '–' },
          { name: 'Bot-Rechte', value: missing.length ? `⚠️ Fehlt: ${missing.join(', ')}` : '✅ vollständig' },
        )
        .setFooter({ text: 'Tipp: Die FollowUp-Rolle muss in der Rollenliste möglichst weit oben stehen.' });
      return i.reply({ embeds: [embed], ephemeral: true, allowedMentions: { parse: [] } });
    }

    // Änderungen nur durch den Server-Owner: ein kompromittierter Admin soll den Schutz nicht abschalten können.
    if (i.user.id !== i.guild.ownerId) return reply('❌ Konfigurationsänderungen am Anti-Nuke darf nur der Server-Owner vornehmen.');

    switch (sub) {
      case 'aktivieren': {
        await updateGuildConfig(i.guildId, { antiNukeEnabled: true });
        const missing = missingBotPermissions(i.guild);
        return reply(`🟢 Anti-Nuke aktiviert.${missing.length ? `\n⚠️ Dem Bot fehlen Rechte: ${missing.join(', ')}` : ''}${cfg.nukeLogChannelId ? '' : '\nℹ️ Setze mit `/antinuke logkanal` einen Alarm-Kanal.'}`);
      }
      case 'deaktivieren':
        await updateGuildConfig(i.guildId, { antiNukeEnabled: false });
        return reply('🔴 Anti-Nuke deaktiviert.');
      case 'schwelle': {
        const action = i.options.getString('aktion', true) as ActionKey;
        const th = getThresholds(cfg);
        th[action] = { limit: i.options.getInteger('limit', true), windowSec: i.options.getInteger('sekunden', true) };
        await updateGuildConfig(i.guildId, { nukeThresholds: JSON.stringify(th) });
        return reply(`✅ ${ACTION_LABEL[action]}: max. **${th[action].limit}** in **${th[action].windowSec}s**.`);
      }
      case 'strafe':
        await updateGuildConfig(i.guildId, { nukePunishment: i.options.getString('art', true) });
        return reply('✅ Strafe gespeichert.');
      case 'logkanal': {
        const ch = i.options.getChannel('kanal', true);
        await updateGuildConfig(i.guildId, { nukeLogChannelId: ch.id });
        return reply(`✅ Alarme gehen nach <#${ch.id}>.`);
      }
      case 'whitelist-hinzufuegen': {
        const u = i.options.getUser('nutzer', true);
        const wl = new Set(parseJsonArray(cfg.nukeWhitelist));
        wl.add(u.id);
        await updateGuildConfig(i.guildId, { nukeWhitelist: JSON.stringify([...wl]) });
        return reply(`✅ <@${u.id}> wird nicht überwacht.`);
      }
      case 'whitelist-entfernen': {
        const u = i.options.getUser('nutzer', true);
        const wl = parseJsonArray(cfg.nukeWhitelist).filter((id) => id !== u.id);
        await updateGuildConfig(i.guildId, { nukeWhitelist: JSON.stringify(wl) });
        return reply(`✅ <@${u.id}> von der Whitelist entfernt.`);
      }
    }
  },
};
