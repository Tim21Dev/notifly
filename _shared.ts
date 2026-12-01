import type { AutocompleteInteraction, ChatInputCommandInteraction, GuildMember } from 'discord.js';
import type { Reminder } from '@prisma/client';
import { prisma } from '../db';
import { getGuildConfig } from '../utils/guildConfig';
import { isTeamManager } from '../utils/perms';
import { truncate } from '../utils/format';

/** Autocomplete für die Option "id": zeigt die eigenen offenen Erinnerungen. */
export async function reminderAutocomplete(i: AutocompleteInteraction) {
  const focused = i.options.getFocused().toString().toLowerCase();
  const items = await prisma.reminder.findMany({
    where: { userId: i.user.id, status: 'open' },
    orderBy: { dueAt: 'asc' },
    take: 50,
  });
  await i.respond(
    items
      .filter((r) => `#${r.id} ${r.title}`.toLowerCase().includes(focused))
      .slice(0, 25)
      .map((r) => ({ name: truncate(`#${r.id} ${r.title}`, 90), value: r.id })),
  );
}

export type Access = 'owner' | 'manager' | 'creator' | null;

/** Wer darf eine Erinnerung ändern? Persönliche: nur der Besitzer. Team-Aufgaben: Assignee, Ersteller und Team-Manager. */
export async function resolveAccess(i: ChatInputCommandInteraction, r: Reminder): Promise<Access> {
  if (r.userId === i.user.id) return 'owner';
  if (!r.teamTask || !r.guildId || i.guildId !== r.guildId) return null;
  if (r.createdBy === i.user.id) return 'creator';
  const cfg = await getGuildConfig(r.guildId);
  const member = i.member as GuildMember | null;
  if (member && isTeamManager(member, cfg)) return 'manager';
  return null;
}
