import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  EmbedBuilder,
} from 'discord.js';
import type { Reminder } from '@prisma/client';
import { prisma } from '../db';
import { PRIORITIES, REPEAT_LABEL, type Priority } from '../utils/format';
import { nextOccurrence, ts } from '../utils/time';
import { getUserTz } from '../utils/users';
import { buildTeamReport } from './teamReport';
import { DateTime } from 'luxon';

export function reminderButtons(id: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`fu:rem:done:${id}`).setLabel('Erledigt').setEmoji('✅').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`fu:rem:snooze:${id}:10`).setLabel('10 Min.').setEmoji('💤').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`fu:rem:snooze:${id}:60`).setLabel('1 Std.').setEmoji('💤').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`fu:rem:snooze:${id}:1440`).setLabel('Morgen').setEmoji('💤').setStyle(ButtonStyle.Secondary),
  );
}

export function reminderEmbed(r: Reminder, opts: { overdue?: boolean; assignedBy?: string } = {}): EmbedBuilder {
  const p = PRIORITIES[r.priority as Priority] ?? PRIORITIES.normal;
  const e = new EmbedBuilder()
    .setColor(opts.overdue ? 0xed4245 : p.color)
    .setTitle(`${opts.overdue ? '🚨 Überfällig' : '⏰ Erinnerung'}: ${r.title}`)
    .addFields(
      { name: 'Fällig', value: `${ts(r.dueAt, 'f')} (${ts(r.dueAt, 'R')})`, inline: true },
      { name: 'Priorität', value: `${p.emoji} ${p.label}`, inline: true },
      { name: 'Wiederholung', value: REPEAT_LABEL[r.repeat] ?? 'einmalig', inline: true },
    )
    .setFooter({ text: `ID #${r.id}` });
  if (r.description) e.setDescription(r.description.slice(0, 1500));
  if (opts.assignedBy) e.addFields({ name: 'Zugewiesen von', value: `<@${opts.assignedBy}>`, inline: true });
  return e;
}

/** Sendet eine Erinnerung per DM. Gibt false zurück, wenn DMs geschlossen sind – es wird NIE öffentlich ausgeliefert. */
export async function sendReminderDm(client: Client, r: Reminder, overdue = false): Promise<boolean> {
  try {
    const user = await client.users.fetch(r.userId);
    await user.send({
      embeds: [reminderEmbed(r, { overdue, assignedBy: r.teamTask && r.createdBy !== r.userId ? r.createdBy : undefined })],
      components: [reminderButtons(r.id)],
    });
    return true;
  } catch (err) {
    console.warn(`[reminder] DM an ${r.userId} fehlgeschlagen (Erinnerung #${r.id}):`, (err as Error).message);
    return false;
  }
}

export async function processDueReminders(client: Client) {
  const now = new Date();

  // 1) Fällige Erinnerungen (auch verpasste nach einem Neustart)
  const due = await prisma.reminder.findMany({
    where: { status: 'open', dueAt: { lte: now }, lastNotifiedAt: null },
    orderBy: { dueAt: 'asc' },
    take: 50,
  });
  for (const r of due) {
    await sendReminderDm(client, r);
    if (r.repeat !== 'none') {
      const tz = await getUserTz(r.userId);
      let next = r.dueAt;
      let guard = 0;
      do {
        next = nextOccurrence(next, r.repeat, tz);
      } while (next <= now && ++guard < 1000);
      await prisma.reminder.update({ where: { id: r.id }, data: { dueAt: next, lastNotifiedAt: null, nagCount: 0 } });
    } else {
      await prisma.reminder.update({ where: { id: r.id }, data: { lastNotifiedAt: now } });
    }
  }

  // 2) Nachfassen bei überfälligen, nicht erledigten Aufgaben (max. 3x, alle 24 Std.)
  const nagBefore = new Date(now.getTime() - 24 * 3600_000);
  const overdue = await prisma.reminder.findMany({
    where: { status: 'open', repeat: 'none', lastNotifiedAt: { lt: nagBefore }, nagCount: { lt: 3 } },
    take: 50,
  });
  for (const r of overdue) {
    await sendReminderDm(client, r, true);
    await prisma.reminder.update({ where: { id: r.id }, data: { lastNotifiedAt: now, nagCount: { increment: 1 } } });
  }
}

/** Wöchentlicher Teambericht (Montag ab 09:00 Uhr Berlin) in den konfigurierten Kanal. */
export async function processWeeklyReports(client: Client) {
  const nowBerlin = DateTime.now().setZone('Europe/Berlin');
  if (nowBerlin.weekday !== 1 || nowBerlin.hour < 9) return;
  const configs = await prisma.guildConfig.findMany({ where: { reportChannelId: { not: null } } });
  for (const cfg of configs) {
    if (cfg.lastReportAt && Date.now() - cfg.lastReportAt.getTime() < 6 * 24 * 3600_000) continue;
    try {
      const channel = await client.channels.fetch(cfg.reportChannelId!);
      if (!channel?.isTextBased() || !('send' in channel)) continue;
      const embed = await buildTeamReport(cfg.guildId, 7);
      await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
      await prisma.guildConfig.update({ where: { guildId: cfg.guildId }, data: { lastReportAt: new Date() } });
    } catch (err) {
      console.warn(`[report] Wochenbericht für ${cfg.guildId} fehlgeschlagen:`, (err as Error).message);
    }
  }
}

export async function cleanupPending() {
  await prisma.pendingCommitment.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 24 * 3600_000) } } });
}

export function startReminderScheduler(client: Client) {
  const safe = (name: string, fn: () => Promise<unknown>) => () =>
    fn().catch((e) => console.error(`[scheduler:${name}]`, e));
  setInterval(safe('reminders', () => processDueReminders(client)), 15_000);
  setInterval(safe('reports', () => processWeeklyReports(client)), 30 * 60_000);
  setInterval(safe('cleanup', cleanupPending), 60 * 60_000);
  void safe('reminders', () => processDueReminders(client))();
}
