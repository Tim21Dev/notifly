import { parseNatural, type Repeat } from '../utils/time';

export interface Detection {
  score: number;
  title: string;
  dueAt: Date | null;
  repeat: Repeat;
}

/** Wort-Grenzen, die auch mit Umlauten funktionieren. */
const U = (p: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${p})(?![\\p{L}\\p{N}])`, 'iu');

const STRONG: RegExp[] = [
  // Deutsch
  U('ich k(?:ü|ue)mmere mich'),
  U(
    'ich (?:werde|will)\\s+.{0,80}?(?:machen|erledigen|pr(?:ü|ue)fen|(?:ü|ue)berpr(?:ü|ue)fen|bearbeiten|schicken|senden|hochladen|fixen|beheben|ansehen|anschauen|nachschauen|melden|antworten|kl(?:ä|ae)ren|testen|umsetzen|kontaktieren|schreiben|updaten|aktualisieren|erstellen|fertigstellen|liefern|nachreichen|(?:ü|ue)bernehmen|angehen|checken|reviewen|einbauen|ver(?:ö|oe)ffentlichen|posten)',
  ),
  U('ich melde mich'),
  U('ich (?:schau|schaue|sehe|seh|guck|gucke|check|checke) mir\\s+.{0,60}?\\s+an'),
  U('ich (?:ü|ue)bernehme\\s+(?:das|die|den|dies)'),
  U('ich bin dran'),
  // Englisch
  U(
    "i(?:'ll|\\s+will|'m going to|\\s+am going to|'m gonna)\\s+.{0,60}?(?:do|handle|take care|look|check|fix|send|upload|review|update|get back|reply|respond|follow up|work on|finish|complete|deliver|share|test|investigate|process|post|push|merge|ship|release|write|prepare|create|schedule|contact|ping|message|call|deal with|resolve|submit|forward)",
  ),
  U('let me\\s+(?:look|check|handle|take care|investigate|review|fix|see)'),
  U("^(?:i'm |i am )?on it"),
  U("(?:i'm|i am)\\s+looking into"),
];

/** Schwächere Muster: brauchen zusätzlich Zeitangabe oder Adressaten ("dir", "deine", "your"). */
const WEAK: RegExp[] = [
  U(
    'ich (?:erledige|bearbeite|pr(?:ü|ue)fe|(?:ü|ue)berpr(?:ü|ue)fe|schicke|sende|lade|kl(?:ä|ae)re|teste|fixe|behebe|checke|antworte|liefere|reiche|erstelle|aktualisiere|baue|schreibe|mache|setze|schaue|sehe|(?:ü|ue)bernehme|poste|ver(?:ö|oe)ffentliche|bereite)',
  ),
  U('i\\s+(?:handle|send|check|fix|upload|review|update|do|test|share|post|finish|deliver)'),
];

const ADDRESSEE = U('dir|dich|deine|deinen|deinem|deiner|dein|euch|eure|euer|euren|you|your');

const HEDGE = U(
  "vielleicht|eventuell|k(?:ö|oe)nnte|w(?:ü|ue)rde|h(?:ä|ae)tte|falls|wenn|sollte|vermutlich|hoffentlich|maybe|perhaps|might|could|would|should|if|unless|whether|probably|hopefully|we'll see",
);
const PAST = U('gestern|vorhin|bereits|yesterday|already|earlier|letzte woche|last week|last night');
const NEG = U("nicht|kein|keine|keinen|nie|niemals|nichts|not|never|won't|wont|don't|dont|can't|cant|cannot|no");

const TIME_HINT = U(
  'morgen|heute|sp(?:ä|ae)ter|nachher|gleich|abends?|nachmittag|vormittag|(?:ü|ue)bermorgen|n(?:ä|ae)chste woche|wochenende|ende der woche|' +
    'am (?:montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)|bis (?:morgen|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|ende|\\d+)|' +
    'in \\d+ (?:minuten|stunden|tagen|wochen)|\\d{1,2}(?::\\d{2})? ?uhr|' +
    'tomorrow|today|tonight|later|this (?:evening|afternoon|morning|week)|next (?:week|month|monday|tuesday|wednesday|thursday|friday)|' +
    'on (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|by (?:monday|tuesday|wednesday|thursday|friday|eod|end of|tomorrow|tonight)|' +
    'in \\d+ (?:minutes|hours|days|weeks)|asap|soon|eod',
);

const REPEAT_PATTERNS: [Repeat, RegExp][] = [
  ['daily', U('jeden tag|t(?:ä|ae)glich|every day|daily|jeden morgen|jeden abend|every morning|every evening')],
  [
    'weekly',
    U(
      'jede woche|w(?:ö|oe)chentlich|every week|weekly|jeden (?:montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)|every (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)',
    ),
  ],
  ['monthly', U('jeden monat|monatlich|every month|monthly')],
];

/**
 * Prüft eine Nachricht auf eine mögliche Zusage (DE/EN). Bewusst konservativ:
 * Fragen, Bedingungen ("wenn", "if"), Vergangenes und Verneinungen werden verworfen.
 * Erstellt NIE selbst eine Aufgabe – der Nutzer muss zustimmen.
 */
export function analyzeMessage(content: string, tz: string, now = new Date()): Detection | null {
  const text = content
    .replace(/’/g, "'")
    .replace(/<a?:\w+:\d+>/g, '')
    .replace(/^>.*$/gm, '')
    .trim();
  if (text.length < 10 || text.length > 700) return null;

  const sentences = text
    .split(/(?<=[.!?\n])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  let best: { score: number; sentence: string } | null = null;

  for (const raw of sentences) {
    if (raw.endsWith('?')) continue;
    const s = raw.toLowerCase();
    if (HEDGE.test(s) || PAST.test(s)) continue;

    let base = 0;
    let m: RegExpExecArray | null = null;
    for (const re of STRONG) {
      m = re.exec(s);
      if (m) {
        base = 2;
        break;
      }
    }
    if (!m) {
      for (const re of WEAK) {
        m = re.exec(s);
        if (m) {
          base = 1;
          break;
        }
      }
    }
    if (!m) continue;

    // Verneinung nur direkt um die Zusage herum prüfen ("kein Problem, ich kümmere mich" bleibt gültig)
    const span = s.slice(m.index, m.index + m[0].length + 30);
    if (NEG.test(span)) continue;

    let score = base;
    const due = parseNatural(raw, tz, now);
    if (due || TIME_HINT.test(s)) score += 1;
    if (base === 1 && ADDRESSEE.test(s)) score += 1;

    if (score >= 2 && (!best || score > best.score)) best = { score, sentence: raw };
  }

  if (!best) return null;

  const lower = best.sentence.toLowerCase();
  const repeat = REPEAT_PATTERNS.find(([, re]) => re.test(lower))?.[0] ?? 'none';
  return {
    score: best.score,
    title: best.sentence.slice(0, 100),
    dueAt: parseNatural(best.sentence, tz, now),
    repeat,
  };
}
