import * as chrono from 'chrono-node';
import { DateTime, IANAZone } from 'luxon';

export const isValidZone = (tz: string) => IANAZone.isValidZone(tz);

/** Discord-Zeitstempel, z.B. <t:123:f> */
export const ts = (d: Date, style: 'f' | 'F' | 'R' | 'd' | 't' = 'f') =>
  `<t:${Math.floor(d.getTime() / 1000)}:${style}>`;

/** Strenges Format: "24.12.2026" + "18:00" in der Zeitzone des Nutzers. */
export function parseStrict(date: string, time: string, tz: string): Date | null {
  const dt = DateTime.fromFormat(`${date.trim()} ${time.trim()}`, 'd.M.yyyy H:mm', { zone: tz });
  return dt.isValid ? dt.toJSDate() : null;
}

/**
 * Freitext ("morgen 18 Uhr", "in 2 Stunden", "next friday 3pm") oder "24.12.2026 18:00".
 * Ohne Uhrzeit wird 09:00 Uhr (Zeitzone des Nutzers) verwendet.
 */
export function parseNatural(input: string, tz: string, now = new Date()): Date | null {
  const text = input.trim();
  if (!text) return null;

  const strict = DateTime.fromFormat(text, 'd.M.yyyy H:mm', { zone: tz });
  if (strict.isValid) return strict.toJSDate();

  const offset = DateTime.fromJSDate(now).setZone(tz).offset; // Minuten
  const ref = { instant: now, timezone: offset };
  const opts = { forwardDate: true };
  const result = chrono.de.parse(text, ref, opts)[0] ?? chrono.en.parse(text, ref, opts)[0];
  if (!result) return null;

  let date = result.date();
  if (!result.start.isCertain('hour')) {
    date = DateTime.fromJSDate(date).setZone(tz).set({ hour: 9, minute: 0, second: 0, millisecond: 0 }).toJSDate();
  }
  return date;
}

/** "30", "30m", "2h", "1d", "2 stunden" -> Minuten */
export function parseDurationMinutes(input: string): number | null {
  const m = input
    .trim()
    .toLowerCase()
    .match(/^(\d+)\s*(m|min|minuten?|minutes?|h|std|stunden?|hours?|d|t|tage?|days?)?$/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  const unit = m[2] ?? 'm';
  if (/^(h|std|stunden?|hours?)$/.test(unit)) return n * 60;
  if (/^(d|t|tage?|days?)$/.test(unit)) return n * 1440;
  return n;
}

export type Repeat = 'none' | 'daily' | 'weekly' | 'monthly';

/** Nächster Termin – rechnet in der Zeitzone des Nutzers, damit die Uhrzeit bei Sommerzeit stabil bleibt. */
export function nextOccurrence(due: Date, repeat: string, tz: string): Date {
  const dt = DateTime.fromJSDate(due).setZone(tz);
  switch (repeat) {
    case 'daily':
      return dt.plus({ days: 1 }).toJSDate();
    case 'weekly':
      return dt.plus({ weeks: 1 }).toJSDate();
    case 'monthly':
      return dt.plus({ months: 1 }).toJSDate();
    default:
      return due;
  }
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '–';
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min} Min.`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} Std. ${min % 60} Min.`;
  return `${Math.floor(h / 24)} Tage ${h % 24} Std.`;
}
