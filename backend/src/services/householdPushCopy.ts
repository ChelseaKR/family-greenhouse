/**
 * What a household message says when it arrives as a push notification.
 *
 * `emailCopy.ts` writes the long form. This is the short form of the same
 * event: the title is the email's own subject, so the two cannot disagree,
 * and the body is a sentence or two. Pure: no DynamoDB, clock or transport.
 *
 * A push payload crosses Apple's, Google's or a browser vendor's servers and
 * shows on a lock screen, so the inputs have no field for the completion note
 * the email quotes, or for an address. Member and plant names do appear, as
 * they do in the "ask the family" and escalation notifications.
 *
 * A read that did not settle is never rendered as a fact (ADR 0010): an
 * unknown coverage window or an unread seat count is left out.
 */
import { formatDate, type EmailLocale } from './emailCopy.js';

export type HouseholdPushInput =
  | { kind: 'member_joined' }
  | { kind: 'member_left'; releasedTasks: number; caretakerSeats?: number }
  | { kind: 'up_for_grabs'; plantNames: string[]; totalCount: number }
  | { kind: 'coverage'; startDate: string; endDate: string }
  | { kind: 'care_credit'; plantNames: string[]; totalCount: number };

/** Plants a notification names before it counts the rest, as in `reminderCopy`. */
const NAMED_PLANTS = 2;

const number = (value: number, locale: EmailLocale) => new Intl.NumberFormat(locale).format(value);

/**
 * "Monstera, Fern and 3 more." `plantNames` has one entry per listed task, so
 * the remainder counts tasks. A plant with two tasks is named once.
 */
function plantsSentence(plantNames: string[], totalCount: number, locale: EmailLocale): string {
  const named = plantNames.slice(0, NAMED_PLANTS);
  const parts = [...new Set(named)];
  const more = totalCount - named.length;
  if (more > 0) parts.push(`${number(more, locale)} ${locale === 'es' ? 'más' : 'more'}`);
  const list = new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(parts);
  return `${list}.`;
}

export function composeHouseholdPushBody(input: HouseholdPushInput, locale: EmailLocale): string {
  const es = locale === 'es';
  switch (input.kind) {
    case 'member_joined':
      return es
        ? 'Ya puede ver las plantas del hogar y marcar tareas como hechas.'
        : 'They can now see the household plants and mark tasks done.';
    case 'member_left': {
      const n = input.releasedTasks;
      const seats = input.caretakerSeats ?? 0;
      const sentences: string[] = [];
      if (n === 1) {
        sentences.push(
          es
            ? 'Tenía una tarea a su nombre; ahora está libre para quien pueda tomarla.'
            : 'They had one task with their name on it. It is now up for grabs.'
        );
      } else if (n > 1) {
        sentences.push(
          es
            ? `Tenía ${number(n, 'es')} tareas a su nombre; ahora están libres para quien pueda tomarlas.`
            : `They had ${number(n, 'en')} tasks with their name on them. Those are now up for grabs.`
        );
      }
      if (seats === 1) {
        sentences.push(
          es
            ? 'Se desactivó una plaza de cuidador que creó.'
            : 'One caretaker seat they created was turned off.'
        );
      } else if (seats > 1) {
        sentences.push(
          es
            ? `Se desactivaron ${number(seats, 'es')} plazas de cuidador que creó.`
            : `${number(seats, 'en')} caretaker seats they created were turned off.`
        );
      }
      if (sentences.length === 0) {
        sentences.push(
          es ? 'El historial del hogar sigue intacto.' : 'The household record is intact.'
        );
      }
      return sentences.join(' ');
    }
    case 'up_for_grabs': {
      const plants = plantsSentence(input.plantNames, input.totalCount, locale);
      if (input.totalCount === 1) {
        return es
          ? `${plants} Si te viene bien, tómala y el resto del hogar verá que ya tiene a alguien.`
          : `${plants} If it suits you, claim it and everyone else will see it has a name on it.`;
      }
      return es
        ? `${plants} Toma las que te vengan bien y el resto del hogar verá que ya tienen a alguien.`
        : `${plants} Claim whichever suit you and everyone else will see they have a name on them.`;
    }
    case 'coverage': {
      const start = formatDate(input.startDate, locale);
      const end = formatDate(input.endDate, locale);
      const arrives = es
        ? 'Durante esas fechas, sus tareas te llegarán a ti en los recordatorios diarios.'
        : 'While those dates are running, their tasks arrive in your daily reminders.';
      if (!start || !end) {
        return es
          ? 'Durante su ausencia, sus tareas te llegarán a ti en los recordatorios diarios.'
          : 'While they are away, their tasks arrive in your daily reminders.';
      }
      return es ? `Del ${start} al ${end}. ${arrives}` : `From ${start} to ${end}. ${arrives}`;
    }
    case 'care_credit': {
      const plants = plantsSentence(input.plantNames, input.totalCount, locale);
      return es
        ? `${plants} No hay nada que tengas que hacer.`
        : `${plants} There's nothing for you to do.`;
    }
  }
}
