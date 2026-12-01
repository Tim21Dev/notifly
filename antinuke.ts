import {
  AuditLogEvent,
  EmbedBuilder,
  Guild,
  GuildAuditLogsEntry,
  PermissionFlagsBits,
  PermissionsBitField,
} from 'discord.js';
import type { GuildConfig } from '@prisma/client';
import { parseJsonArray } from '../utils/format';
import { getGuildConfig } from '../utils/guildConfig';

export type ActionKey =
  | 'channelDelete'
  | 'channelCreate'
  | 'roleDelete'
  | 'ban'
  | 'kick'
  | 'webhookCreate'
  | 'permChange'
  | 'botAdd';

export const ACTION_LABEL: Record<ActionKey, string> = {
  channelDelete: 'Channel gelöscht',
  channelCreate: 'Channel erstellt',
  roleDelete: 'Rolle gelöscht',
  ban: 'Mitglied gebannt',
  kick: 'Mitglied gekickt',
  webhookCreate: 'Webhook erstellt',
  permChange: 'Gefährliche Rollenrechte vergeben',
  botAdd: 'Bot hinzugefügt',
};

export interface Threshold {
  limit: number;
  windowSec: number;
}

export const DEFAULT_THRESHOLDS: Record<ActionKey, Threshold> = {
  channelDelete: { limit: 3, windowSec: 30 },
  channelCreate: { limit: 8, windowSec: 30 },
  roleDelete: { limit: 3, windowSec: 30 },
  ban: { limit: 4, windowSec: 30 },
  kick: { limit: 4, windowSec: 30 },
  webhookCreate: { limit: 4, windowSec: 60 },
  permChange: { limit: 3, windowSec: 60 },
  botAdd: { limit: 2, windowSec: 300 },
};

export function getThresholds(cfg: GuildConfig): Record<ActionKey, Threshold> {
  let custom: Partial<Record<ActionKey, Threshold>> = {};
  try {
    custom = JSON.parse(cfg.nukeThresholds);
  } catch {
    /* ignorieren */
  }
  return { ...DEFAULT_THRESHOLDS, ...custom };
}

const DANGEROUS =
  PermissionFlagsBits.Administrator |
  PermissionFlagsBits.ManageGuild |
  PermissionFlagsBits.ManageRoles |
  PermissionFlagsBits.ManageChannels |
  PermissionFlagsBits.BanMembers |
  PermissionFlagsBits.KickMembers |
  PermissionFlagsBits.ManageWebhooks;

// ---- Gleitendes Zeitfenster pro (Server, Nutzer, Aktion) ----
const buckets = new Map<string, number[]>();
const recentlyPunished = new Map<string, number>();

function record(guildId: string, userId: string, action: ActionKey, windowSec: number): number {
  const key = `${guildId}:${userId}:${action}`;
  const now = Date.now();
  const arr = (buckets.get(key) ?? []).filter((t) => now - t < windowSec * 1000);
  arr.push(now);
  buckets.set(key, arr);
  return arr.length;
}

setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of buckets) if (!arr.length || now - arr[arr.length - 1] > 10 * 60_000) buckets.delete(k);
  for (const [k, t] of recentlyPunished) if (now - t > 5 * 60_000) recentlyPunished.delete(k);
}, 5 * 60_000).unref();

/** Ordnet einen Audit-Log-Eintrag einer überwachten Aktion zu. `immediate` = sofort auslösen (z.B. @everyone bekommt Admin). */
function classify(entry: GuildAuditLogsEntry, guild: Guild): { action: ActionKey; immediate: boolean } | null {
  switch (entry.action) {
    case AuditLogEvent.ChannelDelete:
      return { action: 'channelDelete', immediate: false };
    case AuditLogEvent.ChannelCreate:
      return { action: 'channelCreate', immediate: false };
    case AuditLogEvent.RoleDelete:
      return { action: 'roleDelete', immediate: false };
    case AuditLogEvent.MemberBanAdd:
      return { action: 'ban', immediate: false };
    case AuditLogEvent.MemberKick:
      return { action: 'kick', immediate: false };
    case AuditLogEvent.WebhookCreate:
      return { action: 'webhookCreate', immediate: false };
    case AuditLogEvent.BotAdd:
      return { action: 'botAdd', immediate: false };
    case AuditLogEvent.RoleUpdate: {
      const ch = entry.changes.find((c) => (c.key as string) === 'permissions') as { old?: unknown; new?: unknown } | undefined;
      if (!ch) return null;
      const oldP = new PermissionsBitField((ch.old ?? 0) as never).bitfield;
      const newP = new PermissionsBitField((ch.new ?? 0) as never).bitfield;
      const added = newP & ~oldP;
      if ((added & DANGEROUS) === 0n) return null;
      // Gefährliche Rechte für @everyone (Rollen-ID = Server-ID) -> sofort reagieren
      const everyone = entry.targetId === guild.id && (added & PermissionFlagsBits.Administrator) !== 0n;
      return { action: 'permChange', immediate: everyone };
    }
    default:
      return null;
  }
}

/** Einstiegspunkt: wird für jedes Audit-Log-Event des Servers aufgerufen (Event guildAuditLogEntryCreate). */
export async function handleAuditEntry(entry: GuildAuditLogsEntry, guild: Guild): Promise<void> {
  const cfg = await getGuildConfig(guild.id);
  if (!cfg.antiNukeEnabled) return;

  const executorId = entry.executorId;
  if (!executorId) return;
  if (executorId === guild.client.user.id || executorId === guild.ownerId) return;
  if (parseJsonArray(cfg.nukeWhitelist).includes(executorId)) return;

  const hit = classify(entry, guild);
  if (!hit) return;
  const t = getThresholds(cfg)[hit.action];

  if (hit.action === 'botAdd') {
    await sendLog(guild, cfg, new EmbedBuilder()
      .setColor(0xfee75c)
      .setTitle('🤖 Bot hinzugefügt')
      .setDescription(`<@${executorId}> hat <@${entry.targetId}> eingeladen. Prüfe, ob das beabsichtigt war.`)
      .setTimestamp());
  }

  const count = record(guild.id, executorId, hit.action, t.windowSec);
  if (hit.immediate || count >= t.limit) {
    await punish(guild, cfg, executorId, hit.action, hit.immediate ? t.limit : count, t.windowSec);
  }
}

async function punish(guild: Guild, cfg: GuildConfig, userId: string, action: ActionKey, count: number, windowSec: number) {
  const key = `${guild.id}:${userId}`;
  if (Date.now() - (recentlyPunished.get(key) ?? 0) < 60_000) return; // keine Doppelbestrafung
  recentlyPunished.set(key, Date.now());

  const reason = `FollowUp Anti-Nuke: ${ACTION_LABEL[action]} (${count}× in ${windowSec}s)`;
  const results: string[] = [];
  const member = await guild.members.fetch(userId).catch(() => null);
  const mode = cfg.nukePunishment;

  try {
    if (!member) {
      if (mode === 'ban') {
        await guild.bans.create(userId, { reason });
        results.push('🔨 Gebannt (nicht mehr auf dem Server)');
      } else results.push('ℹ️ Nutzer ist nicht (mehr) auf dem Server');
    } else if (member.user.bot && !member.kickable) {
      results.push('⚠️ Bot konnte nicht entfernt werden (Rollenhierarchie – Bot-Rolle von FollowUp weiter nach oben schieben!)');
    } else if (mode === 'ban' || member.user.bot) {
      if (mode === 'ban' && member.bannable) {
        await member.ban({ reason });
        results.push('🔨 Gebannt');
      } else if (member.kickable) {
        await member.kick(reason);
        results.push('👢 Gekickt');
      } else results.push('⚠️ Konnte nicht entfernt werden (Rollenhierarchie)');
    } else if (mode === 'kick') {
      if (member.kickable) {
        await member.kick(reason);
        results.push('👢 Gekickt');
      } else results.push('⚠️ Konnte nicht gekickt werden (Rollenhierarchie)');
    } else {
      // "strip": alle Rollen entziehen, die der Bot verwalten darf
      const botTop = guild.members.me?.roles.highest.position ?? 0;
      const removable = member.roles.cache.filter((r) => r.id !== guild.id && !r.managed && r.position < botTop);
      if (removable.size) {
        await member.roles.remove(removable, reason);
        results.push(`🧹 ${removable.size} Rolle(n) entzogen: ${removable.map((r) => r.name).join(', ').slice(0, 300)}`);
      } else {
        results.push('⚠️ Keine entziehbaren Rollen (Rollenhierarchie)');
      }
    }
  } catch (err) {
    results.push(`❌ Bestrafung fehlgeschlagen: ${(err as Error).message}`);
  }

  const embed = new EmbedBuilder()
    .setColor(0xed4245)
    .setTitle('🚨 Anti-Nuke ausgelöst')
    .addFields(
      { name: 'Täter', value: `<@${userId}> (\`${userId}\`)`, inline: true },
      { name: 'Aktion', value: `${ACTION_LABEL[action]} – ${count}× in ${windowSec}s`, inline: true },
      { name: 'Reaktion', value: results.join('\n') || '–' },
    )
    .setTimestamp();
  await sendLog(guild, cfg, embed);
  const owner = await guild.fetchOwner().catch(() => null);
  await owner?.send({ content: `Anti-Nuke auf **${guild.name}**:`, embeds: [embed] }).catch(() => undefined);
}

async function sendLog(guild: Guild, cfg: GuildConfig, embed: EmbedBuilder) {
  if (!cfg.nukeLogChannelId) return;
  const ch = await guild.channels.fetch(cfg.nukeLogChannelId).catch(() => null);
  if (ch?.isTextBased() && 'send' in ch) await ch.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => undefined);
}

/** Prüft, ob der Bot alle nötigen Rechte hat. */
export function missingBotPermissions(guild: Guild): string[] {
  const me = guild.members.me;
  if (!me) return ['(Bot-Mitglied nicht geladen)'];
  const needed: [bigint, string][] = [
    [PermissionFlagsBits.ViewAuditLog, 'Audit-Log anzeigen'],
    [PermissionFlagsBits.ManageRoles, 'Rollen verwalten'],
    [PermissionFlagsBits.KickMembers, 'Mitglieder kicken'],
    [PermissionFlagsBits.BanMembers, 'Mitglieder bannen'],
  ];
  return needed.filter(([p]) => !me.permissions.has(p)).map(([, n]) => n);
}
