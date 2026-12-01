import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Message, TextChannel } from 'discord.js';
import type { Ticket } from '@prisma/client';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const transcriptPath = (guildId: string, number: number) =>
  path.join('data', 'transcripts', guildId, `ticket-${String(number).padStart(4, '0')}.html`);

/** Erstellt ein HTML-Transkript (max. 5000 Nachrichten), speichert es lokal und gibt es zurück. */
export async function generateTranscript(channel: TextChannel, ticket: Ticket): Promise<{ buffer: Buffer; name: string }> {
  const all: Message[] = [];
  let before: string | undefined;
  for (let n = 0; n < 50; n++) {
    const batch = await channel.messages.fetch({ limit: 100, before });
    if (!batch.size) break;
    all.push(...batch.values());
    before = batch.last()!.id;
    if (batch.size < 100) break;
  }
  all.reverse();

  const creator = await channel.client.users.fetch(ticket.creatorId).catch(() => null);
  const staff = ticket.claimedBy ? await channel.client.users.fetch(ticket.claimedBy).catch(() => null) : null;
  const fmt = (d: Date | null) => (d ? d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : '–');

  const rows = all
    .map((m) => {
      const att = [...m.attachments.values()]
        .map((a) => `<div class="att">📎 <a href="${esc(a.url)}">${esc(a.name ?? 'Anhang')}</a></div>`)
        .join('');
      const emb = m.embeds.length ? `<div class="att">[${m.embeds.length} Embed(s)]</div>` : '';
      return `<div class="msg"><span class="t">${fmt(m.createdAt)}</span> <b>${esc(m.author.tag)}</b>${m.author.bot ? ' <i>BOT</i>' : ''}<div>${esc(m.content).replace(/\n/g, '<br>')}</div>${att}${emb}</div>`;
    })
    .join('\n');

  const num = String(ticket.number).padStart(4, '0');
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Ticket #${num}</title>
<style>body{font-family:system-ui,sans-serif;background:#1e1f22;color:#dbdee1;max-width:900px;margin:2rem auto;padding:0 1rem}
h1{font-size:1.4rem}.meta{background:#2b2d31;padding:1rem;border-radius:8px;line-height:1.7}
.msg{padding:.5rem 0;border-bottom:1px solid #2b2d31}.t{color:#80848e;font-size:.8rem}.att{color:#00a8fc;font-size:.9rem}a{color:#00a8fc}</style></head><body>
<h1>Ticket #${num} – Transkript</h1>
<div class="meta"><b>Ersteller:</b> ${esc(creator?.tag ?? ticket.creatorId)}<br>
<b>Zuständig:</b> ${esc(staff?.tag ?? (ticket.claimedBy ?? 'niemand'))}<br>
<b>Erstellt:</b> ${fmt(ticket.createdAt)}<br><b>Geschlossen:</b> ${fmt(ticket.closedAt)}<br>
<b>Nachrichten:</b> ${all.length}</div><h2>Verlauf</h2>
${rows || '<i>Keine Nachrichten.</i>'}
<p class="t">Hinweis: Anhänge sind Discord-CDN-Links und können mit der Zeit ablaufen.</p></body></html>`;

  const file = transcriptPath(ticket.guildId, ticket.number);
  await mkdir(path.dirname(file), { recursive: true });
  const buffer = Buffer.from(html, 'utf8');
  await writeFile(file, buffer);
  return { buffer, name: `ticket-${num}.html` };
}

export async function readTranscript(guildId: string, number: number): Promise<Buffer | null> {
  try {
    return await readFile(transcriptPath(guildId, number));
  } catch {
    return null;
  }
}
