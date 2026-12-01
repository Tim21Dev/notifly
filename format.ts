import type { Reminder } from '@prisma/client';
import { ts } from './time';

export const PRIORITIES = {
  low: { label: 'Niedrig', emoji: '🟢', color: 0x57f287 },
  normal: { label: 'Normal', emoji: '🟡', color: 0xfee75c },
  high: { label: 'Hoch', emoji: '🔴', color: 0xed4245 },
} as const;
export type Priority = keyof typeof PRIORITIES;

export function parsePriority(input?: string | null): Priority {
  const v = (input ?? '').trim().toLowerCase();
  if (['low', 'niedrig', 'gering', '1'].includes(v)) return 'low';
  if (['high', 'hoch', 'wichtig', 'dringend', '3'].includes(v)) return 'high';
  return 'normal';
}

export const REPEAT_LABEL: Record<string, string> = {
  none: 'einmalig',
  daily: 'täglich',
  weekly: 'wöchentlich',
  monthly: 'monatlich',
};

export const priorityEmoji = (p: string) => PRIORITIES[p as Priority]?.emoji ?? '🟡';

export function reminderLine(r: Reminder): string {
  const team = r.teamTask ? ' 🏷️' : '';
  const rep = r.repeat !== 'none' ? ` 🔁 ${REPEAT_LABEL[r.repeat]}` : '';
  return `\`#${r.id}\` ${priorityEmoji(r.priority)} **${truncate(r.title, 80)}**${team} – ${ts(r.dueAt, 'f')} (${ts(r.dueAt, 'R')})${rep}`;
}

export const truncate = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** Teilt Zeilen so auf, dass jede Gruppe in ein Embed-Feld (max. 1024 Zeichen) passt. */
export function chunkLines(lines: string[], max = 1000): string[] {
  const out: string[] = [];
  let cur = '';
  for (const l of lines) {
    if (cur.length + l.length + 1 > max) {
      out.push(cur);
      cur = '';
    }
    cur += (cur ? '\n' : '') + l;
  }
  if (cur) out.push(cur);
  return out;
}

export const parseJsonArray = (s: string | null | undefined): string[] => {
  try {
    const v = JSON.parse(s ?? '[]');
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
};
