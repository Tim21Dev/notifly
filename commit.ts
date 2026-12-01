import {
  ActionRowBuilder,
  ButtonInteraction,
  ModalBuilder,
  ModalSubmitInteraction,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { DateTime } from 'luxon';
import { prisma } from '../db';
import { parsePriority } from '../utils/format';
import { parseStrict, ts } from '../utils/time';
import { getUserTz } from '../utils/users';

const input = (id: string, label: string, style: TextInputStyle, opts: { value?: string; placeholder?: string; required?: boolean; max?: number } = {}) =>
  new ActionRowBuilder<TextInputBuilder>().addComponents(
    (() => {
      const t = new TextInputBuilder()
        .setCustomId(id)
        .setLabel(label)
        .setStyle(style)
        .setRequired(opts.required ?? true)
        .setMaxLength(opts.max ?? 200);
      if (opts.value) t.setValue(opts.value.slice(0, opts.max ?? 200));
      if (opts.placeholder) t.setPlaceholder(opts.placeholder);
      return t;
    })(),
  );

/** fu:commit:create:<messageId> | fu:commit:ignore:<messageId> */
export async function handleCommitButton(i: ButtonInteraction) {
  const [, , action, messageId] = i.customId.split(':');
  const pending = await prisma.pendingCommitment.findUnique({ where: { messageId } });
  if (!pending || pending.userId !== i.user.id) {
    return i.update({ content: 'Dieser Vorschlag ist abgelaufen.', embeds: [], components: [] });
  }

  if (action === 'ignore') {
    await prisma.pendingCommitment.delete({ where: { messageId } });
    return i.update({ content: 'Okay, ignoriert. Es wurde keine Erinnerung angelegt.', embeds: [], components: [] });
  }

  const tz = await getUserTz(i.user.id);
  const due = pending.suggestedDue ? DateTime.fromJSDate(pending.suggestedDue).setZone(tz) : null;

  const modal = new ModalBuilder()
    .setCustomId(`fu:commit:modal:${messageId}`)
    .setTitle('Erinnerung erstellen')
    .addComponents(
      input('title', 'Aufgabenbeschreibung', TextInputStyle.Short, { value: pending.content, max: 200 }),
      input('date', `Datum (TT.MM.JJJJ, ${tz})`, TextInputStyle.Short, {
        value: due?.toFormat('dd.MM.yyyy'),
        placeholder: '24.12.2026',
        max: 10,
      }),
      input('time', 'Uhrzeit (HH:mm)', TextInputStyle.Short, { value: due?.toFormat('HH:mm'), placeholder: '18:00', max: 5 }),
      input('priority', 'Priorität (niedrig / normal / hoch)', TextInputStyle.Short, { value: 'normal', required: false, max: 10 }),
      input('description', 'Eigene Beschreibung (optional)', TextInputStyle.Paragraph, { required: false, max: 1000 }),
    );
  return i.showModal(modal);
}

export async function handleCommitModal(i: ModalSubmitInteraction) {
  const messageId = i.customId.split(':')[3];
  const pending = await prisma.pendingCommitment.findUnique({ where: { messageId } });
  if (!pending || pending.userId !== i.user.id) {
    return i.reply({ content: 'Dieser Vorschlag ist abgelaufen.', ephemeral: true });
  }

  const tz = await getUserTz(i.user.id);
  const title = i.fields.getTextInputValue('title').trim();
  const dueAt = parseStrict(i.fields.getTextInputValue('date'), i.fields.getTextInputValue('time'), tz);
  if (!title) return i.reply({ content: '❌ Die Aufgabenbeschreibung darf nicht leer sein.', ephemeral: true });
  if (!dueAt) {
    return i.reply({
      content: '❌ Ungültiges Datum/Uhrzeit. Bitte Format `TT.MM.JJJJ` und `HH:mm` verwenden und den Button erneut drücken.',
      ephemeral: true,
    });
  }
  if (dueAt.getTime() < Date.now() - 60_000) {
    return i.reply({ content: '❌ Der Zeitpunkt liegt in der Vergangenheit.', ephemeral: true });
  }

  const reminder = await prisma.reminder.create({
    data: {
      userId: i.user.id,
      guildId: pending.guildId,
      createdBy: i.user.id,
      title,
      description: i.fields.getTextInputValue('description').trim() || null,
      dueAt,
      priority: parsePriority(i.fields.getTextInputValue('priority')),
      repeat: pending.suggestedRepeat,
    },
  });
  await prisma.pendingCommitment.delete({ where: { messageId } }).catch(() => undefined);

  const content = `✅ Erinnerung \`#${reminder.id}\` erstellt: **${title}** – ${ts(dueAt, 'f')} (${ts(dueAt, 'R')})`;
  if (i.isFromMessage()) return i.update({ content, embeds: [], components: [] });
  return i.reply({ content, ephemeral: true });
}
