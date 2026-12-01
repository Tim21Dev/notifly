import {
  ChannelType,
  EmbedBuilder,
  Guild,
  GuildMember,
  OverwriteResolvable,
  PermissionFlagsBits as P,
  Role,
  TextChannel,
} from 'discord.js';
import { getGuildConfig, updateGuildConfig } from '../utils/guildConfig';
import { parseJsonArray } from '../utils/format';
import { buildPanel, ensureCategories } from './tickets';

export interface QuickSetupOptions {
  staffRole: Role | null;
  panelChannel: TextChannel | null;
  detectionChannel: TextChannel | null;
  postPanel: boolean;
  invoker: GuildMember;
}

/** Rechte, die der Bot für die Einrichtung (und den Betrieb) mindestens braucht. */
const REQUIRED: [bigint, string][] = [
  [P.ManageChannels, 'Kanäle verwalten'],
  [P.ManageRoles, 'Rollen verwalten'],
  [P.ViewChannel, 'Kanäle ansehen'],
  [P.SendMessages, 'Nachrichten senden'],
  [P.EmbedLinks, 'Links einbetten'],
  [P.AttachFiles, 'Dateien anhängen'],
  [P.ReadMessageHistory, 'Nachrichtenverlauf lesen'],
];

export function missingSetupPermissions(guild: Guild): string[] {
  const me = guild.members.me;
  if (!me) return ['(Bot-Mitglied nicht geladen)'];
  return REQUIRED.filter(([p]) => !me.permissions.has(p)).map(([, n]) => n);
}

const BOT_BASE = [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory];

/** Nur Staff (+ Bot + ausführende Person) darf den Kanal sehen. */
function privateOverwrites(guild: Guild, staffRoleId: string, invokerId: string): OverwriteResolvable[] {
  return [
    { id: guild.id, deny: [P.ViewChannel] },
    { id: staffRoleId, allow: [P.ViewChannel, P.ReadMessageHistory, P.SendMessages] },
    { id: invokerId, allow: [P.ViewChannel, P.ReadMessageHistory, P.SendMessages] },
    { id: guild.client.user.id, allow: BOT_BASE },
  ];
}

const existingText = (guild: Guild, id: string | null | undefined): TextChannel | null => {
  if (!id) return null;
  const ch = guild.channels.cache.get(id);
  return ch && ch.type === ChannelType.GuildText ? ch : null;
};

/**
 * Richtet FollowUp mit einem Befehl ein. Mehrfaches Ausführen ist unkritisch:
 * vorhandene Rollen/Kanäle aus der Konfiguration werden wiederverwendet.
 */
export async function runQuickSetup(guild: Guild, opt: QuickSetupOptions): Promise<EmbedBuilder> {
  const done: string[] = [];
  const warn: string[] = [];
  let cfg = await getGuildConfig(guild.id);

  // 1) Staff-Rolle: angegeben > bereits konfiguriert > neu anlegen
  let staffRole: Role;
  const configured = cfg.ticketStaffRoleId ? guild.roles.cache.get(cfg.ticketStaffRoleId) : undefined;
  if (opt.staffRole) {
    staffRole = opt.staffRole;
    done.push(`Staff-Rolle: ${staffRole}`);
  } else if (configured) {
    staffRole = configured;
    done.push(`Staff-Rolle (bereits vorhanden): ${staffRole}`);
  } else {
    staffRole = await guild.roles.create({ name: 'Ticket-Staff', mentionable: false, reason: 'FollowUp /setup schnell' });
    done.push(`Staff-Rolle neu erstellt: ${staffRole} – **füge dort dein Team hinzu**`);
  }
  await updateGuildConfig(guild.id, { ticketStaffRoleId: staffRole.id, ...(cfg.teamRoleId ? {} : { teamRoleId: staffRole.id }) });

  // 2) Privater Bereich für Transkripte + Wochenbericht
  let logCh = existingText(guild, cfg.ticketLogChannelId);
  let reportCh = existingText(guild, cfg.reportChannelId);

  if (!logCh || !reportCh) {
    const category = await guild.channels.create({
      name: '🔒 FollowUp (Staff)',
      type: ChannelType.GuildCategory,
      permissionOverwrites: privateOverwrites(guild, staffRole.id, opt.invoker.id),
      reason: 'FollowUp /setup schnell',
    });
    if (!logCh) {
      logCh = await guild.channels.create({
        name: 'ticket-logs',
        type: ChannelType.GuildText,
        parent: category.id,
        topic: 'Transkripte geschlossener Tickets (nur Staff)',
        permissionOverwrites: privateOverwrites(guild, staffRole.id, opt.invoker.id),
        reason: 'FollowUp /setup schnell',
      });
      done.push(`Transkript-Kanal: ${logCh} (privat)`);
    }
    if (!reportCh) {
      reportCh = await guild.channels.create({
        name: 'wochenbericht',
        type: ChannelType.GuildText,
        parent: category.id,
        topic: 'Automatischer Team-Bericht, montags 09:00 (Berlin)',
        permissionOverwrites: privateOverwrites(guild, staffRole.id, opt.invoker.id),
        reason: 'FollowUp /setup schnell',
      });
      done.push(`Berichtskanal: ${reportCh} (privat)`);
    }
  } else {
    done.push(`Transkript- und Berichtskanal (bereits vorhanden): ${logCh}, ${reportCh}`);
  }
  await updateGuildConfig(guild.id, { ticketLogChannelId: logCh.id, reportChannelId: reportCh.id });

  // 3) Ticket-Kategorien anlegen (Standardkategorien)
  const cats = await ensureCategories(guild.id);
  done.push(`${cats.length} Ticket-Kategorien bereit`);

  // 4) Ticketpanel posten
  if (opt.postPanel) {
    const target = opt.panelChannel;
    if (!target) {
      warn.push('Panel nicht gepostet: Kein Textkanal gefunden. Nutze `/ticket panel kanal:#…`.');
    } else {
      const me = guild.members.me!;
      const perms = target.permissionsFor(me);
      if (!perms?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) {
        warn.push(`Panel nicht gepostet: Dem Bot fehlen Rechte in ${target}. Danach \`/ticket panel kanal:${'#' + target.name}\` ausführen.`);
      } else {
        await target.send(await buildPanel(guild.id, guild.name));
        done.push(`Ticketpanel gepostet in ${target}`);
      }
    }
  }

  // 5) Optional: Zusagenerkennung für einen Kanal
  if (opt.detectionChannel) {
    cfg = await getGuildConfig(guild.id);
    const list = new Set(parseJsonArray(cfg.detectionChannels));
    list.add(opt.detectionChannel.id);
    await updateGuildConfig(guild.id, { detectionChannels: JSON.stringify([...list]) });
    done.push(`Zusagenerkennung aktiv in ${opt.detectionChannel} (nur DM-Vorschläge an den Verfasser)`);
  }

  // 6) Hinweise
  const me = guild.members.me;
  if (me) {
    const above = guild.roles.cache.filter((r) => !r.managed && r.id !== guild.id && r.position > me.roles.highest.position).size;
    if (above > 0) {
      warn.push('Die Rolle des Bots steht nicht ganz oben. Für Anti-Nuke sollte sie in den Servereinstellungen → Rollen **über** den Rollen stehen, die er kontrollieren soll.');
    }
  }

  const embed = new EmbedBuilder()
    .setColor(warn.length ? 0xfee75c : 0x57f287)
    .setTitle('✅ FollowUp ist eingerichtet')
    .setDescription(done.map((l) => `• ${l}`).join('\n'))
    .addFields({
      name: 'Nächste Schritte',
      value:
        '• Team-Mitglieder die Staff-Rolle geben\n' +
        '• Persönliche Erinnerungen: `/remind`\n' +
        '• Schutz vor Server-Raids (nur Server-Owner): `/antinuke aktivieren`',
    });
  if (warn.length) embed.addFields({ name: '⚠️ Hinweise', value: warn.map((l) => `• ${l}`).join('\n').slice(0, 1024) });
  return embed;
}
