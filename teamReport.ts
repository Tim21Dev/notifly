import { EmbedBuilder } from 'discord.js';
import { prisma } from '../db';
import { truncate } from '../utils/format';

export async function buildTeamReport(guildId: string, days = 7): Promise<EmbedBuilder> {
  const since = new Date(Date.now() - days * 24 * 3600_000);
  const now = new Date();
  const tasks = await prisma.reminder.findMany({
    where: {
      guildId,
      teamTask: true,
      OR: [{ status: 'open' }, { createdAt: { gte: since } }, { completedAt: { gte: since } }],
    },
  });

  const per = new Map<string, { done: number; open: number; overdue: number }>();
  const row = (id: string) => per.get(id) ?? per.set(id, { done: 0, open: 0, overdue: 0 }).get(id)!;
  let created = 0;
  let done = 0;
  let open = 0;
  let overdue = 0;

  for (const t of tasks) {
    if (t.createdAt >= since) created++;
    const r = row(t.userId);
    if (t.status === 'done' && t.completedAt && t.completedAt >= since) {
      done++;
      r.done++;
    } else if (t.status === 'open') {
      open++;
      r.open++;
      if (t.dueAt < now) {
        overdue++;
        r.overdue++;
      }
    }
  }

  const lines = [...per.entries()]
    .sort((a, b) => b[1].done - a[1].done)
    .slice(0, 15)
    .map(([id, v]) => `<@${id}> – ✅ ${v.done} · 📌 ${v.open} · 🚨 ${v.overdue}`);

  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`📊 Teambericht – letzte ${days} Tage`)
    .addFields(
      { name: 'Neu erstellt', value: String(created), inline: true },
      { name: 'Erledigt', value: String(done), inline: true },
      { name: 'Offen', value: String(open), inline: true },
      { name: 'Überfällig', value: String(overdue), inline: true },
      { name: 'Pro Mitarbeiter (erledigt · offen · überfällig)', value: truncate(lines.join('\n') || 'Keine Team-Aufgaben.', 1024) },
    )
    .setTimestamp();
}
