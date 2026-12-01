import { GuildMember, PermissionFlagsBits } from 'discord.js';
import type { Ticket } from '@prisma/client';
import { prisma } from '../db';
import { isStaff } from './tickets';

/** Fehlermeldungen beginnen mit "❌" (werden vom Aufrufer ephemeral ausgegeben). */
export async function claimTicket(ticket: Ticket, userId: string): Promise<string> {
  if (ticket.status !== 'open') return '❌ Das Ticket ist geschlossen.';
  if (ticket.claimedBy === userId) return '❌ Du hast dieses Ticket bereits übernommen.';
  if (ticket.claimedBy) return `❌ Dieses Ticket gehört bereits <@${ticket.claimedBy}>. Nutze /ticket uebertragen.`;
  await prisma.ticket.update({
    where: { id: ticket.id },
    data: { claimedBy: userId, firstResponseAt: ticket.firstResponseAt ?? new Date(), lastActivityAt: new Date(), warnedAt: null },
  });
  return `🙋 <@${userId}> hat dieses Ticket übernommen.`;
}

export async function unclaimTicket(ticket: Ticket, member: GuildMember): Promise<string> {
  if (!ticket.claimedBy) return '❌ Dieses Ticket ist nicht übernommen.';
  if (ticket.claimedBy !== member.id && !member.permissions.has(PermissionFlagsBits.ManageGuild)) {
    return '❌ Nur der zuständige Mitarbeiter oder ein Admin kann das Ticket freigeben.';
  }
  await prisma.ticket.update({ where: { id: ticket.id }, data: { claimedBy: null } });
  return `🔓 Ticket von <@${ticket.claimedBy}> freigegeben.`;
}

export async function transferTicket(ticket: Ticket, actor: GuildMember, target: GuildMember): Promise<string> {
  if (ticket.claimedBy !== actor.id && !actor.permissions.has(PermissionFlagsBits.ManageGuild)) {
    return '❌ Nur der zuständige Mitarbeiter oder ein Admin kann das Ticket übertragen.';
  }
  if (target.user.bot || !(await isStaff(target, ticket.categoryKey))) return '❌ Das Ziel ist kein Staff-Mitglied dieser Kategorie.';
  await prisma.ticket.update({ where: { id: ticket.id }, data: { claimedBy: target.id } });
  return `🔁 Ticket von ${ticket.claimedBy ? `<@${ticket.claimedBy}>` : 'niemandem'} an <@${target.id}> übertragen.`;
}
