import type { ButtonInteraction } from 'discord.js';
import { prisma } from '../db';
import { reminderEmbed } from '../services/reminders';
import { ts } from '../utils/time';

/** fu:rem:done:<id> | fu:rem:snooze:<id>:<minuten> */
export async function handleReminderButton(i: ButtonInteraction) {
  const [, , action, idStr, arg] = i.customId.split(':');
  const id = parseInt(idStr, 10);
  const r = await prisma.reminder.findUnique({ where: { id } });
  if (!r || r.userId !== i.user.id) {
    return i.reply({ content: 'Diese Erinnerung gehört dir nicht oder existiert nicht mehr.', ephemeral: true });
  }
  if (r.status !== 'open') {
    return i.update({ content: 'Bereits erledigt.', embeds: [], components: [] });
  }

  if (action === 'done') {
    await prisma.reminder.update({ where: { id }, data: { status: 'done', completedAt: new Date() } });
    return i.update({ content: `✅ **${r.title}** als erledigt markiert.`, embeds: [], components: [] });
  }

  if (action === 'snooze') {
    const minutes = Math.min(Math.max(parseInt(arg, 10) || 10, 1), 60 * 24 * 30);
    const dueAt = new Date(Date.now() + minutes * 60_000);
    const updated = await prisma.reminder.update({
      where: { id },
      data: { dueAt, lastNotifiedAt: null, nagCount: 0 },
    });
    return i.update({
      content: `💤 Verschoben auf ${ts(dueAt, 'f')}.`,
      embeds: [reminderEmbed(updated)],
      components: [],
    });
  }
}
