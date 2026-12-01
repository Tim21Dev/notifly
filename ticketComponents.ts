import type { ButtonInteraction, GuildMember, ModalSubmitInteraction } from 'discord.js';
import { prisma } from '../db';
import { claimTicket } from '../services/ticketActions';
import {
  MAX_OPEN_TICKETS_PER_USER,
  buildCreateModal,
  closeTicket,
  createTicket,
  deleteTicket,
  isStaff,
  reopenTicket,
} from '../services/tickets';

const NO_PINGS = { parse: [] as never[] };

/** fu:ticket:open:<key> | close | claim | reopen | delete | rate:<ticketId>:<1-5> */
export async function handleTicketButton(i: ButtonInteraction) {
  const [, , action, a, b] = i.customId.split(':');

  if (action === 'rate') {
    const ticket = await prisma.ticket.findUnique({ where: { id: parseInt(a, 10) } });
    if (!ticket || ticket.creatorId !== i.user.id) return i.reply({ content: 'Das ist nicht dein Ticket.', ephemeral: true });
    if (ticket.rating) return i.update({ content: 'Du hast bereits bewertet – danke!', embeds: [], components: [] });
    const rating = Math.min(5, Math.max(1, parseInt(b, 10) || 5));
    await prisma.ticket.update({ where: { id: ticket.id }, data: { rating } });
    return i.update({ content: `Danke für dein Feedback! ${'⭐'.repeat(rating)}`, embeds: [], components: [] });
  }

  if (!i.inGuild() || !i.guild) return;

  if (action === 'open') {
    const cat = await prisma.ticketCategory.findUnique({ where: { guildId_key: { guildId: i.guild.id, key: a } } });
    if (!cat) return i.reply({ content: '❌ Diese Kategorie existiert nicht mehr.', ephemeral: true });
    const open = await prisma.ticket.count({ where: { guildId: i.guild.id, creatorId: i.user.id, status: 'open' } });
    if (open >= MAX_OPEN_TICKETS_PER_USER) {
      return i.reply({ content: `❌ Du hast bereits ${MAX_OPEN_TICKETS_PER_USER} offene Tickets.`, ephemeral: true });
    }
    return i.showModal(buildCreateModal(cat));
  }

  const ticket = await prisma.ticket.findUnique({ where: { channelId: i.channelId } });
  if (!ticket) return i.reply({ content: '❌ Das ist kein Ticket-Kanal.', ephemeral: true });
  const member = i.member as GuildMember;
  const staff = await isStaff(member, ticket.categoryKey);
  const isCreator = ticket.creatorId === i.user.id;

  switch (action) {
    case 'close': {
      if (!staff && !isCreator) return i.reply({ content: '❌ Keine Berechtigung.', ephemeral: true });
      if (ticket.status !== 'open') return i.reply({ content: 'Das Ticket ist bereits geschlossen.', ephemeral: true });
      await i.deferReply({ ephemeral: true });
      await closeTicket(i.client, ticket, i.user.id);
      return i.editReply('🔒 Ticket geschlossen.');
    }
    case 'claim': {
      if (!staff) return i.reply({ content: '❌ Nur Staff kann Tickets übernehmen.', ephemeral: true });
      const msg = await claimTicket(ticket, i.user.id);
      return i.reply({ content: msg, ephemeral: msg.startsWith('❌'), allowedMentions: NO_PINGS });
    }
    case 'reopen': {
      if (!staff && !isCreator) return i.reply({ content: '❌ Keine Berechtigung.', ephemeral: true });
      const ok = await reopenTicket(i.client, ticket);
      return i.reply({ content: ok ? `🔓 Ticket wieder geöffnet von <@${i.user.id}>.` : '❌ Das Ticket kann nicht geöffnet werden.', ephemeral: !ok, allowedMentions: NO_PINGS });
    }
    case 'delete': {
      if (!staff) return i.reply({ content: '❌ Nur Staff kann Tickets löschen.', ephemeral: true });
      await i.reply({ content: '🗑️ Ticket wird in 5 Sekunden gelöscht (Transkript wurde gesichert).' });
      return deleteTicket(i.client, ticket, i.user.id);
    }
  }
}

/** fu:ticket:create:<key> */
export async function handleTicketModal(i: ModalSubmitInteraction) {
  if (!i.guild) return;
  return createTicket(i, i.customId.split(':')[3]);
}
