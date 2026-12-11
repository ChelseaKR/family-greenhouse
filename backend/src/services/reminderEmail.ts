/**
 * Copy + layout for the daily plant-care reminder.
 *
 * Split out of `services/reminders.ts` so the fan-out keeps doing delivery
 * (markers, leases, channel plans) and this file does nothing but turn already-
 * read data into words. Everything here is pure: no DynamoDB, no clock beyond
 * the `now` it is handed, no environment. That is what makes the honesty rules
 * below testable.
 *
 * ## The rules this file exists to hold
 *
 * 1. **Name the thing.** The reminder used to be two integers and a link to a
 *    filtered list. It had `Task[]` in scope and threw it away. Every row now
 *    names its plant, its task, how overdue it is, and links to that plant.
 *
 * 2. **A subset always states the true total.** Same rule, and the same
 *    reasoning, as `digest.composeDigestEmail`: under-reporting is the
 *    dangerous direction for a care product, because it reassures precisely
 *    the households that most need the nudge. `rows` is the member's COMPLETE
 *    list; the caps below are a display concern and the counts stay true.
 *
 * 3. **Never print a zero as information.** `5 ready for some catch-up care,
 *    0 coming up soon` told the reader nothing and cost a clause. A count of
 *    zero is simply omitted from the summary.
 *
 * 4. **A failed read is never rendered as a value.** This is the repo's named
 *    defect class (ADR 0010). Four places it could bite here, all handled by
 *    the types rather than by care:
 *      - `ReminderTaskRow.plantName: string | null` — null renders as an
 *        explicit "we could not load this plant's name", never as a name.
 *      - `ReminderTaskRow.taskLabel: string | null` — null renders as
 *        "unnamed care task", never as the literal enum value `custom` (the
 *        bug `digest.taskTypeLabel` still has).
 *      - `CoverageNote.name: string | null` — null renders as "a household
 *        member whose name we could not load". The old code did
 *        `members.find(...)?.name ?? t.assignedToName ?? 'a housemate'`, which
 *        turned a failed member lookup into a person apparently named "a
 *        housemate".
 *      - `DueState` has an explicit `unknown` member, so an unparseable
 *        `nextDue` can never become `NaN days overdue`.
 *
 * 5. **Localised.** Every string is in both catalogs below and selected by
 *    `locale`. `reminders.ts` resolves that per recipient from the
 *    `emailLocale` preference through `services/email/locale.ts`, falling back
 *    to English when nobody has chosen; the push and SMS bodies fanned out
 *    from `notifier.sendToUser` inherit the same language.
 */
import type { HouseholdMember } from '../models/types.js';
import { t } from './email/catalog.js';
import { renderEmail, type EmailBlock } from './email/template.js';
import { REMINDER_EMAIL_COPY, capitalizeFirst } from './reminderEmailCopy.js';
import { celsiusToFahrenheit, roundCelsius } from '../utils/temperature.js';

export type ReminderLocale = 'en' | 'es';

export const REMINDER_LOCALES: readonly ReminderLocale[] = ['en', 'es'];

/** How many of the member's own tasks the body lists. The rest are counted. */
export const MAX_LISTED_ASSIGNED = 6;
/** How many unclaimed tasks the body lists. The rest are counted. */
export const MAX_LISTED_UNCLAIMED = 4;

/**
 * How overdue one task is. `unknown` is a real, distinct state: the row's
 * `nextDue` did not parse, so we know there is a task and do not know when it
 * was due. Collapsing that into `overdue: 0` — or into `NaN days`, which is
 * what the digest's arithmetic does — would be the defect class again.
 */
export type DueState =
  | { kind: 'overdue'; days: number }
  | { kind: 'today' }
  | { kind: 'upcoming' }
  | { kind: 'unknown' };

export interface ReminderTaskRow {
  /** Null ONLY when the plant's name could not be resolved. Never a fallback. */
  plantName: string | null;
  /** Null ONLY when a custom task carries no `customType`. Never `'custom'`. */
  taskLabel: string | null;
  due: DueState;
  /** Nobody is assigned, so any member may claim it. */
  upForGrabs: boolean;
  /** Deep link to this row's own plant. */
  url: string;
  /**
   * The task this row is. Never rendered; carried so the caller can bind the
   * reply address to exactly the rows the email numbered (#667).
   */
  taskId?: string;
}

export interface CoverageNote {
  /** Resolved member name, or null when the lookup FAILED. */
  name: string | null;
  /** ISO end of their vacation window, or null when it is not known. */
  awayUntil: string | null;
}

/**
 * What the reminder knows about today's weather.
 *
 * `unavailable` is a first-class member because the `reminders` Lambda does
 * not receive `OPENWEATHER_API_KEY` until the Terraform change in this PR is
 * applied — and even afterwards a household may have no saved location, or the
 * provider may be down. An unread forecast renders NOTHING. It must never
 * become "no rain expected", which is a claim we cannot make.
 */
export type ReminderClimate =
  { status: 'unavailable' } | { status: 'read'; rain: boolean; frostLowC: number | null };

export interface ReminderEmailInput {
  /**
   * The member's COMPLETE row list, most urgent first. The composer lists a
   * capped subset and reports this array's real length.
   */
  rows: ReminderTaskRow[];
  /** Who this member is covering for, and why. Empty when nobody. */
  covering: CoverageNote[];
  climate: ReminderClimate;
  locale: ReminderLocale;
  /** IANA zone the recipient's dates are rendered in. */
  timeZone: string;
  /**
   * How many of this member's tasks are old enough that the DAILY reminder no
   * longer lists them (see `REMINDER_OVERDUE_DECAY_DAYS` in `reminders.ts`).
   *
   * They are not in `rows` — that is the point — but they are stated, as one
   * count, because rule 2 above does not stop applying when the subset is
   * chosen by age. What is cut is the guilt loop: a task 90 days overdue was
   * being renamed every morning with a number that grew forever, and nobody
   * needs to be told that ninety times.
   */
  restingCount: number;
  /** The age at which a task starts resting, so the copy and the constant
   *  cannot drift apart. */
  restingAfterDays: number;
  /**
   * The email carries a reply address (#667, ADR 0031): number EVERY listed
   * row — the up-for-grabs ones continue after the member's own — and say how
   * to reply. Omitted or false renders the email exactly as before.
   */
  replyHint?: boolean;
}

export interface ReminderComposition {
  subject: string;
  /** Full email body. `notifier` appends the payload URL as the footer. */
  body: string;
  /** One line for space-constrained channels (SMS is one 140-byte segment). */
  shortBody: string;
  /**
   * The rows the body LISTS, in the order it numbers them when `replyHint`
   * is set: position i is the row printed as `i + 1.`. The reply address is
   * bound to exactly these, so a reply can never name a row the email left
   * out (the capped remainder, the resting count).
   */
  listed: ReminderTaskRow[];
}

interface Counts {
  /** Past due by a whole day or more. */
  overdue: number;
  /** Past due, but less than a day — the digest's "ready for a little care today". */
  today: number;
  /** Not yet due, inside the 24h window. */
  upcoming: number;
  /** `nextDue` did not parse. Counted, never guessed at. */
  unknown: number;
  /** Unassigned, and therefore claimable. A SUBSET of the four above. */
  unclaimed: number;
  total: number;
}

// ---------------------------------------------------------------------------
// Copy catalogs. Both locales carry every key; `localeParity` in the unit tests
// fails if one gains a key the other lacks.
// ---------------------------------------------------------------------------

interface Copy {
  subjectPrefix: string;
  /** Summary fragments. `one` / `other` are separate entries because Spanish
   *  agreement differs from English pluralisation and a ternary cannot say so. */
  overdueFragment: { one: string; other: string };
  todayFragment: { one: string; other: string };
  upcomingFragment: { one: string; other: string };
  unknownFragment: { one: string; other: string };
  /** Appended to the summary. Unclaimed tasks are ALSO counted in the
   *  fragments above — they are a subset, not a fourth bucket — so the wording
   *  has to say "including" or the reader adds them twice. */
  unclaimedSuffix: (count: string, one: boolean) => string;
  /** Joins the summary fragments, e.g. "a, b and c". */
  fragmentJoin: string;
  fragmentLastJoin: string;
  summarySentence: (summary: string) => string;
  assignedHeading: string;
  unclaimedHeading: string;
  showingSubset: (listed: number, total: number) => string;
  /** States the rows age took out of today's list, and where they still are. */
  restingNote: (count: string, one: boolean, days: string) => string;
  overdueDays: (days: number) => string;
  dueToday: string;
  dueUpcoming: string;
  dueUnknown: string;
  unnamedPlant: string;
  unnamedTask: string;
  taskTypes: Record<'water' | 'fertilize' | 'prune' | 'repot', string>;
  coveringNamedUntil: (name: string, date: string) => string;
  coveringNamed: (name: string) => string;
  coveringUnresolved: string;
  climateRain: string;
  /** `lowC` and `lowF` are the same whole-degree reading, already formatted
   *  for the locale. English leads with Fahrenheit; Spanish uses Celsius. */
  climateFrost: (lowC: string, lowF: string) => string;
  footerHint: string;
  /** How to act by replying, when the email lists exactly one task. */
  replyHintOne: string;
  /** The same, for a numbered list. */
  replyHintMany: string;
}

const COPY: Record<ReminderLocale, Copy> = {
  en: {
    subjectPrefix: 'Plant care reminder',
    overdueFragment: { one: '1 overdue', other: '{{count}} overdue' },
    todayFragment: { one: '1 due today', other: '{{count}} due today' },
    upcomingFragment: { one: '1 coming up', other: '{{count}} coming up' },
    unknownFragment: {
      one: '1 with no readable due date',
      other: '{{count}} with no readable due date',
    },
    unclaimedSuffix: (count, one) =>
      one ? ', including 1 nobody has claimed' : `, including ${count} nobody has claimed`,
    fragmentJoin: ', ',
    fragmentLastJoin: ' and ',
    summarySentence: (summary) => `Here is where your household's plant care stands: ${summary}.`,
    assignedHeading: 'Yours, most urgent first:',
    unclaimedHeading: 'Up for grabs — nobody has claimed these, so anyone can:',
    showingSubset: (listed, total) =>
      `Showing ${listed} of ${total}. The full list is linked at the end of this email.`,
    restingNote: (count, one, days) =>
      one
        ? `1 more task has been waiting ${days} days or longer. It is not listed above — your weekly summary still carries it, and it is in the app whenever you want it.`
        : `${count} more tasks have been waiting ${days} days or longer. They are not listed above — your weekly summary still carries them, and they are in the app whenever you want them.`,
    overdueDays: (days) => (days === 1 ? '1 day overdue' : `${days} days overdue`),
    dueToday: 'due today',
    dueUpcoming: 'due in the next 24 hours',
    dueUnknown: 'due date could not be read — please check it in the app',
    unnamedPlant: "a plant whose name we couldn't load",
    unnamedTask: 'unnamed care task',
    taskTypes: { water: 'water', fertilize: 'fertilize', prune: 'prune', repot: 'repot' },
    coveringNamedUntil: (name, date) => `You're covering for ${name}, who is away until ${date}.`,
    coveringNamed: (name) => `You're covering for ${name} while they're away.`,
    coveringUnresolved:
      "You're also covering for a household member whose name we couldn't load — open the app to see who.",
    climateRain:
      "Rain is forecast for your area — outdoor plants likely don't need watering today.",
    climateFrost: (lowC, lowF) =>
      `A low of ${lowF}°F (${lowC}°C) is forecast tonight — bring tender plants indoors.`,
    footerHint: 'Open any plant above to log the care, or see everything here:',
    replyHintOne:
      'Done it already? Reply to this email with "done" and we will mark it done, or with "snooze 2 days" to push it back. We read only the first line of your reply.',
    replyHintMany:
      'Done some already? Reply to this email with "done 1" (or "done 1, 2") and we will mark them done, or with "snooze 2 for 3 days" to push one back. We read only the first line of your reply.',
  },
  es: {
    subjectPrefix: 'Recordatorio de cuidado de plantas',
    overdueFragment: { one: '1 atrasada', other: '{{count}} atrasadas' },
    todayFragment: { one: '1 para hoy', other: '{{count}} para hoy' },
    upcomingFragment: { one: '1 próxima', other: '{{count}} próximas' },
    unknownFragment: {
      one: '1 sin fecha legible',
      other: '{{count}} sin fecha legible',
    },
    unclaimedSuffix: (count, one) =>
      one ? ', incluida 1 que nadie ha tomado' : `, incluidas ${count} que nadie ha tomado`,
    fragmentJoin: ', ',
    fragmentLastJoin: ' y ',
    summarySentence: (summary) => `Así está el cuidado de plantas de tu hogar: ${summary}.`,
    assignedHeading: 'Tuyas, las más urgentes primero:',
    unclaimedHeading: 'Sin asignar: nadie las ha tomado todavía, así que cualquiera puede hacerlo:',
    showingSubset: (listed, total) =>
      `Mostrando ${listed} de ${total}. La lista completa está enlazada al final de este correo.`,
    restingNote: (count, one, days) =>
      one
        ? `Hay 1 tarea más que lleva esperando ${days} días o más. No aparece arriba: tu resumen semanal la sigue incluyendo y está en la aplicación cuando quieras verla.`
        : `Hay ${count} tareas más que llevan esperando ${days} días o más. No aparecen arriba: tu resumen semanal las sigue incluyendo y están en la aplicación cuando quieras verlas.`,
    overdueDays: (days) => (days === 1 ? '1 día de retraso' : `${days} días de retraso`),
    dueToday: 'para hoy',
    dueUpcoming: 'en las próximas 24 horas',
    dueUnknown: 'no se pudo leer la fecha; compruébala en la aplicación',
    unnamedPlant: 'una planta cuyo nombre no pudimos cargar',
    unnamedTask: 'tarea de cuidado sin nombre',
    taskTypes: { water: 'regar', fertilize: 'abonar', prune: 'podar', repot: 'trasplantar' },
    coveringNamedUntil: (name, date) =>
      `Estás cubriendo a ${name}, que está fuera hasta el ${date}.`,
    coveringNamed: (name) => `Estás cubriendo a ${name} mientras está fuera.`,
    coveringUnresolved:
      'También estás cubriendo a un miembro del hogar cuyo nombre no pudimos cargar; abre la aplicación para ver quién es.',
    climateRain:
      'Se espera lluvia en tu zona: las plantas de exterior probablemente no necesiten riego hoy.',
    climateFrost: (lowC) =>
      `Se prevé una mínima de ${lowC} °C esta noche: mete las plantas delicadas en casa.`,
    footerHint: 'Abre cualquier planta de arriba para registrar el cuidado, o velo todo aquí:',
    replyHintOne:
      '¿Ya lo hiciste? Responde a este correo con «hecho» y lo marcaremos como hecho, o con «posponer 2 días» para aplazarlo. Solo leemos la primera línea de tu respuesta.',
    replyHintMany:
      '¿Ya hiciste alguna? Responde a este correo con «hecho 1» (o «hecho 1, 2») y las marcaremos como hechas, o con «posponer 2 por 3 días» para aplazar una. Solo leemos la primera línea de tu respuesta.',
  },
};

function plural(
  form: { one: string; other: string },
  count: number,
  locale: ReminderLocale
): string {
  const template = count === 1 ? form.one : form.other;
  return template.replace('{{count}}', new Intl.NumberFormat(locale).format(count));
}

function joinFragments(parts: string[], copy: Copy): string {
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(copy.fragmentJoin)}${copy.fragmentLastJoin}${parts[parts.length - 1]}`;
}

/**
 * The counts sentence, with every zero omitted.
 *
 * The old body read `5 ready for some catch-up care, 0 coming up soon` — the
 * zero was arithmetic (`total - overdue`), not information, and it took up the
 * half of a one-line email that could have named a plant.
 */
function summaryFragments(counts: Counts, locale: ReminderLocale): string[] {
  const copy = COPY[locale];
  const parts: string[] = [];
  if (counts.overdue > 0) parts.push(plural(copy.overdueFragment, counts.overdue, locale));
  if (counts.today > 0) parts.push(plural(copy.todayFragment, counts.today, locale));
  if (counts.upcoming > 0) parts.push(plural(copy.upcomingFragment, counts.upcoming, locale));
  if (counts.unknown > 0) parts.push(plural(copy.unknownFragment, counts.unknown, locale));
  return parts;
}

/** The whole summary clause: the non-zero buckets, plus the claimable note. */
function summaryClause(counts: Counts, locale: ReminderLocale): string {
  const copy = COPY[locale];
  const joined = joinFragments(summaryFragments(counts, locale), copy);
  if (!joined || counts.unclaimed === 0) return joined;
  return (
    joined +
    copy.unclaimedSuffix(
      new Intl.NumberFormat(locale).format(counts.unclaimed),
      counts.unclaimed === 1
    )
  );
}

export function countRows(rows: ReminderTaskRow[]): Counts {
  const counts: Counts = {
    overdue: 0,
    today: 0,
    upcoming: 0,
    unknown: 0,
    unclaimed: 0,
    total: rows.length,
  };
  for (const row of rows) {
    if (row.upForGrabs) counts.unclaimed += 1;
    counts[row.due.kind] += 1;
  }
  return counts;
}

function dueLabel(due: DueState, locale: ReminderLocale): string {
  const copy = COPY[locale];
  switch (due.kind) {
    case 'overdue':
      return copy.overdueDays(due.days);
    case 'today':
      return copy.dueToday;
    case 'upcoming':
      return copy.dueUpcoming;
    default:
      return copy.dueUnknown;
  }
}

/** Localised task-type label. Custom tasks keep the household's own wording. */
export function taskLabelFor(
  type: 'water' | 'fertilize' | 'prune' | 'repot' | 'custom',
  customType: string | null,
  locale: ReminderLocale
): string | null {
  if (type === 'custom') {
    const trimmed = customType?.trim();
    // No label recorded. Return null so the composer says so, rather than
    // printing the enum value `custom` as if it were the task's name — the
    // bug `digest.taskTypeLabel` still has.
    return trimmed ? trimmed : null;
  }
  // An unrecognised type is also "no label", never the raw stored value.
  return COPY[locale].taskTypes[type] ?? null;
}

/**
 * The three phrases one row is made of — plant, task, due — localised, with
 * the same "we could not read it" wording the email uses. Exported for the
 * household chat channel (#674), so a task reads identically in an email and
 * in a family chat and a failed read is never a blank in either.
 */
export function describeRow(
  row: Pick<ReminderTaskRow, 'plantName' | 'taskLabel' | 'due'>,
  locale: ReminderLocale
): { plant: string; task: string; due: string } {
  const copy = COPY[locale];
  return {
    plant: row.plantName ?? copy.unnamedPlant,
    task: row.taskLabel ?? copy.unnamedTask,
    due: dueLabel(row.due, locale),
  };
}

function renderRow(row: ReminderTaskRow, locale: ReminderLocale, bullet: string): string {
  const copy = COPY[locale];
  const plant = row.plantName ?? copy.unnamedPlant;
  const task = row.taskLabel ?? copy.unnamedTask;
  // Continuation indent matches the bullet width so the URL lines up under
  // the row it belongs to in both the numbered and the dashed section.
  const indent = ' '.repeat(bullet.length + 1);
  return `${bullet} ${plant} — ${task}, ${dueLabel(row.due, locale)}\n${indent}${row.url}`;
}

function formatAwayUntil(iso: string, locale: ReminderLocale, timeZone: string): string | null {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  try {
    return new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone,
    }).format(new Date(parsed));
  } catch {
    // A corrupt stored timezone must not lose the whole reminder. Re-render in
    // UTC and say nothing about the zone rather than dropping the sentence.
    return new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(parsed));
  }
}

function coveringLines(
  covering: CoverageNote[],
  locale: ReminderLocale,
  timeZone: string
): string[] {
  const copy = COPY[locale];
  const lines: string[] = [];
  let sawUnresolved = false;
  for (const note of covering) {
    if (note.name === null) {
      // A failed member lookup. Say that, once, instead of inventing a person.
      sawUnresolved = true;
      continue;
    }
    const until = note.awayUntil ? formatAwayUntil(note.awayUntil, locale, timeZone) : null;
    lines.push(until ? copy.coveringNamedUntil(note.name, until) : copy.coveringNamed(note.name));
  }
  if (sawUnresolved) lines.push(copy.coveringUnresolved);
  return lines;
}

function climateLines(climate: ReminderClimate, locale: ReminderLocale): string[] {
  // `unavailable` renders nothing at all. Silence is the only honest output
  // for a forecast we could not read; "no rain expected" would be a claim.
  if (climate.status !== 'read') return [];
  const copy = COPY[locale];
  const lines: string[] = [];
  if (climate.rain) lines.push(copy.climateRain);
  if (climate.frostLowC !== null) {
    const number = new Intl.NumberFormat(locale);
    lines.push(
      copy.climateFrost(
        number.format(roundCelsius(climate.frostLowC)),
        number.format(celsiusToFahrenheit(climate.frostLowC))
      )
    );
  }
  return lines;
}

/**
 * Build the reminder's subject, body and one-line short form.
 *
 * `input.rows` is the member's complete list FOR TODAY. The body lists at most
 * `MAX_LISTED_ASSIGNED` / `MAX_LISTED_UNCLAIMED` rows per section and states
 * each section's real total whenever it is showing a subset.
 *
 * `restingCount` is deliberately outside the counts, and therefore outside the
 * subject and the `shortBody`. The subject describes what this email is asking
 * for today; a subject that grows without bound as a household falls behind is
 * the exact loop `REMINDER_OVERDUE_DECAY_DAYS` exists to cut, and a 140-byte
 * SMS has no room to caveat a number. The body states the count in full, so
 * nothing is hidden — it just is not shouted every morning.
 */
export function composeReminderEmail(input: ReminderEmailInput): ReminderComposition {
  const { locale, timeZone } = input;
  const copy = COPY[locale];
  const counts = countRows(input.rows);
  const summary = summaryClause(counts, locale);

  const subject = summary ? `${copy.subjectPrefix}: ${summary}` : copy.subjectPrefix;

  const assigned = input.rows.filter((r) => !r.upForGrabs);
  const unclaimed = input.rows.filter((r) => r.upForGrabs);
  const listedAssigned = assigned.slice(0, MAX_LISTED_ASSIGNED);
  const listedUnclaimed = unclaimed.slice(0, MAX_LISTED_UNCLAIMED);
  const replyHint = input.replyHint === true;

  const blocks: string[] = [];
  if (summary) blocks.push(copy.summarySentence(summary));

  if (listedAssigned.length > 0) {
    const section = [
      copy.assignedHeading,
      '',
      ...listedAssigned.map((row, i) => renderRow(row, locale, `${i + 1}.`)),
    ];
    if (listedAssigned.length < assigned.length) {
      section.push('', copy.showingSubset(listedAssigned.length, assigned.length));
    }
    blocks.push(section.join('\n'));
  }

  if (listedUnclaimed.length > 0) {
    // Without a reply address the up-for-grabs rows keep their dashes; with
    // one, each needs a number a reply can name, continuing after the
    // member's own rows so no two rows share one.
    const section = [
      copy.unclaimedHeading,
      '',
      ...listedUnclaimed.map((row, i) =>
        renderRow(row, locale, replyHint ? `${listedAssigned.length + i + 1}.` : '-')
      ),
    ];
    if (listedUnclaimed.length < unclaimed.length) {
      section.push('', copy.showingSubset(listedUnclaimed.length, unclaimed.length));
    }
    blocks.push(section.join('\n'));
  }

  const listed = [...listedAssigned, ...listedUnclaimed];

  if (input.restingCount > 0) {
    blocks.push(
      copy.restingNote(
        new Intl.NumberFormat(locale).format(input.restingCount),
        input.restingCount === 1,
        new Intl.NumberFormat(locale).format(input.restingAfterDays)
      )
    );
  }

  const covering = coveringLines(input.covering, locale, timeZone);
  if (covering.length > 0) blocks.push(covering.join('\n'));

  const climate = climateLines(input.climate, locale);
  if (climate.length > 0) blocks.push(climate.join('\n'));

  if (replyHint && listed.length > 0) {
    blocks.push(listed.length === 1 ? copy.replyHintOne : copy.replyHintMany);
  }

  blocks.push(copy.footerHint);

  return {
    subject,
    body: blocks.join('\n\n'),
    // SMS is capped at one 140-byte segment and a browser-push body is a
    // couple of lines, so those channels get the counts sentence only.
    shortBody: summary || copy.subjectPrefix,
    listed,
  };
}

// ---------------------------------------------------------------------------
// The branded email (HTML + text), on top of the composition above.
// ---------------------------------------------------------------------------

/** What the email needs beyond the rows: the links its footer and buttons
 *  carry, and the household's name for the "why you got this" line. All
 *  handed in, so this file stays free of environment and storage. */
export interface ReminderMessageContext {
  /** Null when the household's name could not be read, or it has none:
   *  the footer then says "a household" rather than inventing one. */
  householdName: string | null;
  /** The due-filtered task list: the "and N more" links and the closing button. */
  tasksUrl: string;
  /** The notifications tab of settings: the footer's "Reminder settings". */
  settingsUrl: string;
}

export interface ReminderMessage extends ReminderComposition {
  /**
   * The email's subject: the H1, which says what to do ("Water Monstera and
   * 2 more today"). `subject` above stays the counts line, which push and
   * SMS keep as their title.
   */
  emailSubject: string;
  /** The `text/html` part, from `services/email/template.ts`. */
  html: string;
  /** The `text/plain` part: `body`, the list link and the shared footer. */
  text: string;
}

/**
 * The title: what to do, named after the most urgent row, with the TRUE
 * count of the rest. "today" is appended only when nothing in the list is
 * overdue or unreadable, so the word is never attached to a late task.
 */
function emailTitle(rows: ReminderTaskRow[], locale: ReminderLocale): string {
  const copy = REMINDER_EMAIL_COPY[locale];
  const format = (n: number) => new Intl.NumberFormat(locale).format(n);
  const today = rows.every((r) => r.due.kind === 'today' || r.due.kind === 'upcoming');
  const first = rows[0];
  if (!first || first.plantName === null) {
    return copy.titleCount(format(rows.length), rows.length === 1, today);
  }
  const task = first.taskLabel ? capitalizeFirst(first.taskLabel, locale) : copy.careVerb;
  if (rows.length === 1) return copy.titleOne(task, first.plantName, today);
  return copy.titleMany(task, first.plantName, format(rows.length - 1), today);
}

/**
 * Compose the reminder as a complete email: the text composition above, plus
 * the branded HTML part built from the same rows and the same words.
 *
 * Rules, on top of `composeReminderEmail`'s:
 *
 *   - **The two parts cannot disagree.** The HTML lists exactly `listed`,
 *     in the same order, and when `replyHint` numbers the text it numbers the
 *     HTML the same way, so a reply can name a row from either part. The
 *     text part IS `body` (the tested, reply-bound list), not a second
 *     rendering of it.
 *   - **Overdue work is grouped, not scolded.** Assigned rows are sectioned
 *     by state — catch-up care, due today, coming up — and the per-row due
 *     phrase is `describeRow`'s, shared with push and the family chat.
 *   - **Every row can be acted on.** Each carries a button to its plant,
 *     where the task is marked done. The label says "in the app": there is
 *     no one-tap complete from email (ADR 0021 defers it to the plant-tag
 *     capability), and a button must not promise one.
 *   - **A cap states the true remainder**, as a link to the full list.
 */
export function composeReminderMessage(
  input: ReminderEmailInput,
  context: ReminderMessageContext
): ReminderMessage {
  const composed = composeReminderEmail(input);
  const { locale } = input;
  const copy = REMINDER_EMAIL_COPY[locale];
  const baseCopy = COPY[locale];
  const format = (n: number) => new Intl.NumberFormat(locale).format(n);
  const replyHint = input.replyHint === true;

  const assigned = input.rows.filter((r) => !r.upForGrabs);
  const unclaimed = input.rows.filter((r) => r.upForGrabs);
  const listedAssigned = composed.listed.filter((r) => !r.upForGrabs);
  const listedUnclaimed = composed.listed.filter((r) => r.upForGrabs);

  const rowBlock = (row: ReminderTaskRow): EmailBlock => {
    const described = describeRow(row, locale);
    const number = replyHint ? `${composed.listed.indexOf(row) + 1}. ` : '';
    return {
      kind: 'row',
      title: `${number}${described.plant}`,
      href: row.url,
      // The task and the shared due phrase, e.g. "Water · 6 days overdue". A
      // format rather than copy: the joiner is the same in every language.
      lines: [`${capitalizeFirst(described.task, locale)} · ${described.due}`],
      action: { label: copy.markDone, href: row.url },
    };
  };

  const blocks: EmailBlock[] = [];
  const summary = summaryClause(countRows(input.rows), locale);
  if (summary) blocks.push({ kind: 'text', text: baseCopy.summarySentence(summary) });

  const sections: Array<[string, ReminderTaskRow[]]> = [
    [copy.headingCatchUp, listedAssigned.filter((r) => r.due.kind === 'overdue')],
    [copy.headingToday, listedAssigned.filter((r) => r.due.kind === 'today')],
    [copy.headingSoon, listedAssigned.filter((r) => r.due.kind === 'upcoming')],
    // An unreadable due date is its own group, last (that is where the
    // composition sorts it, and the numbers must stay in order): it is the
    // row most in need of a look, its heading says what to do, and its own
    // phrase says the date could not be read, so it is never presented as
    // late.
    [copy.headingUnknown, listedAssigned.filter((r) => r.due.kind === 'unknown')],
  ];
  for (const [headingText, rows] of sections) {
    if (rows.length === 0) continue;
    blocks.push({ kind: 'heading', text: headingText });
    for (const row of rows) blocks.push(rowBlock(row));
  }
  if (listedAssigned.length < assigned.length) {
    const rest = assigned.length - listedAssigned.length;
    blocks.push({
      kind: 'link',
      label: copy.andMore(format(rest), rest === 1),
      href: context.tasksUrl,
    });
  }

  if (listedUnclaimed.length > 0) {
    blocks.push({ kind: 'heading', text: copy.headingUnclaimed });
    blocks.push({ kind: 'text', text: copy.unclaimedIntro, tone: 'muted' });
    for (const row of listedUnclaimed) blocks.push(rowBlock(row));
    if (listedUnclaimed.length < unclaimed.length) {
      const rest = unclaimed.length - listedUnclaimed.length;
      blocks.push({
        kind: 'link',
        label: copy.andMore(format(rest), rest === 1),
        href: context.tasksUrl,
      });
    }
  }

  if (input.restingCount > 0) {
    blocks.push({
      kind: 'text',
      tone: 'muted',
      text: baseCopy.restingNote(
        format(input.restingCount),
        input.restingCount === 1,
        format(input.restingAfterDays)
      ),
    });
  }

  for (const line of coveringLines(input.covering, locale, input.timeZone)) {
    blocks.push({ kind: 'text', text: line });
  }

  const climate = climateLines(input.climate, locale);
  if (climate.length > 0) {
    blocks.push({ kind: 'heading', text: copy.headingOutside });
    for (const line of climate) blocks.push({ kind: 'text', text: line });
  }

  if (replyHint && composed.listed.length > 0) {
    blocks.push({
      kind: 'text',
      tone: 'muted',
      text: composed.listed.length === 1 ? baseCopy.replyHintOne : baseCopy.replyHintMany,
    });
  }

  blocks.push({ kind: 'button', label: copy.seeAll, href: context.tasksUrl });

  const emailSubject = emailTitle(input.rows, locale);
  const household = context.householdName?.trim();
  const { html, text } = renderEmail(
    {
      locale,
      title: emailSubject,
      // The counts line, which used to be the subject, is the preview text:
      // subject says what to do, preview says how much there is.
      preheader: summary ? `${capitalizeFirst(summary, locale)}.` : baseCopy.subjectPrefix,
      blocks,
      footer: {
        reason: household
          ? t(locale, 'footer.reason.reminder', { household })
          : t(locale, 'footer.reason.reminderGeneric'),
        safety: t(locale, 'footer.safety'),
        links: [{ label: t(locale, 'footer.manageReminders'), href: context.settingsUrl }],
      },
    },
    // The text part is the composition's own body plus the list link, exactly
    // what the email leg sent before it had an HTML part.
    { textBody: `${composed.body}\n\n${context.tasksUrl}` }
  );

  return { ...composed, emailSubject, html, text };
}

/**
 * Resolve one away-assignee's display name.
 *
 * Returns `null` — not a placeholder — when the roster has no row for the user
 * AND the task carries no denormalized name. The previous
 * `?? 'a housemate'` turned exactly that failure into a person's name.
 */
export function resolveCoveredName(
  members: readonly HouseholdMember[],
  userId: string,
  denormalizedName: string | null
): string | null {
  const fromRoster = members.find((m) => m.userId === userId)?.name?.trim();
  if (fromRoster) return fromRoster;
  const fromTask = denormalizedName?.trim();
  return fromTask ? fromTask : null;
}

export const __testing = { COPY, summaryFragments, formatAwayUntil, emailTitle };
