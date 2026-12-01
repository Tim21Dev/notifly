import { ChannelType, GuildMember, PermissionFlagsBits, SlashCommandBuilder, TextChannel } from 'discord.js';
import { missingSetupPermissions, runQuickSetup } from '../services/quickSetup';
import type { Command } from '../types';
import { parseJsonArray } from '../utils/format';
import { getGuildConfig, updateGuildConfig } from '../utils/guildConfig';

/** Nur normale Textkanäle (keine Threads/Voice) als Ziel zulassen. */
const pickText = (ch: unknown): TextChannel | null =>
  ch && typeof ch === 'object' && (ch as { type?: number }).type === ChannelType.GuildText ? (ch as TextChannel) : null;

export const setup: Command = {
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('FollowUp konfigurieren (Admin)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName('schnell')
        .setDescription('Richtet alles mit einem Befehl ein: Staff-Rolle, private Kanäle, Ticketpanel')
        .addRoleOption((o) => o.setName('staffrolle').setDescription('Vorhandene Support-Rolle (leer = wird neu erstellt)'))
        .addChannelOption((o) => o.setName('panelkanal').setDescription('Kanal für das Ticketpanel (Standard: dieser Kanal)').addChannelTypes(ChannelType.GuildText))
        .addChannelOption((o) => o.setName('erkennungskanal').setDescription('Optional: Zusagenerkennung in diesem Kanal aktivieren').addChannelTypes(ChannelType.GuildText))
        .addBooleanOption((o) => o.setName('panel').setDescription('Ticketpanel posten? (Standard: ja)')),
    )
    .addSubcommand((s) =>
      s
        .setName('erkennung-hinzufuegen')
        .setDescription('Aktiviert die Zusagenerkennung in einem Kanal')
        .addChannelOption((o) => o.setName('kanal').setDescription('Kanal').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('erkennung-entfernen')
        .setDescription('Deaktiviert die Zusagenerkennung in einem Kanal')
        .addChannelOption((o) => o.setName('kanal').setDescription('Kanal').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)),
    )
    .addSubcommand((s) => s.setName('erkennung-liste').setDescription('Zeigt Kanäle mit aktiver Zusagenerkennung'))
    .addSubcommand((s) =>
      s.setName('teamrolle').setDescription('Rolle, die Team-Aufgaben verwalten darf').addRoleOption((o) => o.setName('rolle').setDescription('Rolle').setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('berichtskanal')
        .setDescription('Kanal für den automatischen Wochenbericht (Mo 09:00)')
        .addChannelOption((o) => o.setName('kanal').setDescription('Kanal').addChannelTypes(ChannelType.GuildText).setRequired(true)),
    )
    .addSubcommand((s) =>
      s.setName('ticket-staffrolle').setDescription('Standard-Support-Rolle für Tickets').addRoleOption((o) => o.setName('rolle').setDescription('Rolle').setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('ticket-log')
        .setDescription('Kanal für Transkripte & Ticket-Logs (nur für Staff sichtbar machen!)')
        .addChannelOption((o) => o.setName('kanal').setDescription('Kanal').addChannelTypes(ChannelType.GuildText).setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('ticket-inaktivitaet')
        .setDescription('Warnung/Auto-Close für inaktive Tickets')
        .addIntegerOption((o) => o.setName('warnung_stunden').setDescription('Warnung nach X Std. Inaktivität (0 = aus)').setMinValue(0).setMaxValue(720).setRequired(true))
        .addIntegerOption((o) => o.setName('schliessen_stunden').setDescription('Schließen X Std. nach der Warnung').setMinValue(1).setMaxValue(720).setRequired(true)),
    ),

  async execute(i) {
    if (!i.guildId) return;
    const sub = i.options.getSubcommand();
    const cfg = await getGuildConfig(i.guildId);
    const reply = (content: string) => i.reply({ content, ephemeral: true, allowedMentions: { parse: [] } });

    if (sub === 'schnell') {
      const missing = missingSetupPermissions(i.guild!);
      if (missing.length) {
        return reply(
          `❌ Dem Bot fehlen Rechte: **${missing.join(', ')}**.\n` +
            'Gib der Bot-Rolle diese Rechte (Servereinstellungen → Rollen) oder lade ihn mit dem Einladungslink neu ein, dann `/setup schnell` erneut ausführen.',
        );
      }
      await i.deferReply({ ephemeral: true });
      try {
        const embed = await runQuickSetup(i.guild!, {
          staffRole: i.options.getRole('staffrolle') as import('discord.js').Role | null,
          panelChannel: pickText(i.options.getChannel('panelkanal') ?? i.channel),
          detectionChannel: i.options.getChannel('erkennungskanal') as TextChannel | null,
          postPanel: i.options.getBoolean('panel') ?? true,
          invoker: i.member as GuildMember,
        });
        return void (await i.editReply({ embeds: [embed], allowedMentions: { parse: [] } }));
      } catch (err) {
        console.error('[setup schnell]', err);
        return void (await i.editReply(
          '❌ Die Einrichtung ist unterwegs fehlgeschlagen (vermutlich fehlende Rechte oder ein Serverlimit). Bereits Erstelltes bleibt bestehen – du kannst `/setup schnell` einfach erneut ausführen.',
        ));
      }
    }

    switch (sub) {
      case 'erkennung-hinzufuegen': {
        const ch = i.options.getChannel('kanal', true);
        const list = new Set(parseJsonArray(cfg.detectionChannels));
        list.add(ch.id);
        await updateGuildConfig(i.guildId, { detectionChannels: JSON.stringify([...list]) });
        return reply(`🔎 Zusagenerkennung in <#${ch.id}> aktiviert. Erkannte Zusagen werden nur dem Verfasser per DM vorgeschlagen.`);
      }
      case 'erkennung-entfernen': {
        const ch = i.options.getChannel('kanal', true);
        const list = parseJsonArray(cfg.detectionChannels).filter((id) => id !== ch.id);
        await updateGuildConfig(i.guildId, { detectionChannels: JSON.stringify(list) });
        return reply(`🔕 Zusagenerkennung in <#${ch.id}> deaktiviert.`);
      }
      case 'erkennung-liste': {
        const list = parseJsonArray(cfg.detectionChannels);
        return reply(list.length ? `Aktive Kanäle: ${list.map((id) => `<#${id}>`).join(', ')}` : 'Keine Kanäle freigegeben.');
      }
      case 'teamrolle': {
        const role = i.options.getRole('rolle', true);
        await updateGuildConfig(i.guildId, { teamRoleId: role.id });
        return reply(`👥 Team-Rolle: <@&${role.id}>`);
      }
      case 'berichtskanal': {
        const ch = i.options.getChannel('kanal', true);
        await updateGuildConfig(i.guildId, { reportChannelId: ch.id });
        return reply(`📊 Wochenbericht geht jeden Montag um 09:00 (Berlin) nach <#${ch.id}>.`);
      }
      case 'ticket-staffrolle': {
        const role = i.options.getRole('rolle', true);
        await updateGuildConfig(i.guildId, { ticketStaffRoleId: role.id });
        return reply(`🎫 Standard-Staffrolle: <@&${role.id}> (kann pro Kategorie mit /ticket kategorie überschrieben werden).`);
      }
      case 'ticket-log': {
        const ch = i.options.getChannel('kanal', true);
        await updateGuildConfig(i.guildId, { ticketLogChannelId: ch.id });
        return reply(`🗂️ Transkripte werden in <#${ch.id}> abgelegt. Stelle sicher, dass nur Staff den Kanal sehen kann.`);
      }
      case 'ticket-inaktivitaet': {
        const warn = i.options.getInteger('warnung_stunden', true);
        const close = i.options.getInteger('schliessen_stunden', true);
        await updateGuildConfig(i.guildId, { inactivityHours: warn, autoCloseHours: close });
        return reply(warn === 0 ? '⏸️ Inaktivitäts-Automatik deaktiviert.' : `⏱️ Warnung nach **${warn} Std.**, automatisches Schließen **${close} Std.** nach der Warnung.`);
      }
    }
  },
};

