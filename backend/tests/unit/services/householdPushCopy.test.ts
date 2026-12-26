import { describe, expect, it } from 'vitest';
import {
  composeHouseholdPushBody,
  type HouseholdPushInput,
} from '../../../src/services/householdPushCopy.js';

const cases: Array<[HouseholdPushInput, string, string]> = [
  [
    { kind: 'member_left', releasedTasks: 0 },
    'The household record is intact.',
    'El historial del hogar sigue intacto.',
  ],
  [
    { kind: 'member_left', releasedTasks: 2, caretakerSeats: 1 },
    'They had 2 tasks with their name on them. Those are now up for grabs. One caretaker seat they created was turned off.',
    'Tenía 2 tareas a su nombre; ahora están libres para quien pueda tomarlas. Se desactivó una plaza de cuidador que creó.',
  ],
  [
    { kind: 'up_for_grabs', plantNames: ['Monstera'], totalCount: 1 },
    'Monstera. If it suits you, claim it and everyone else will see it has a name on it.',
    'Monstera. Si te viene bien, tómala y el resto del hogar verá que ya tiene a alguien.',
  ],
  [
    // Five listed of nine: the count is of the real total, not the list.
    { kind: 'up_for_grabs', plantNames: ['Monstera', 'Fern', 'Aloe', 'Ivy', 'Fig'], totalCount: 9 },
    'Monstera, Fern, and 7 more. Claim whichever suit you and everyone else will see they have a name on them.',
    'Monstera, Fern y 7 más. Toma las que te vengan bien y el resto del hogar verá que ya tienen a alguien.',
  ],
  [
    { kind: 'coverage', startDate: '2026-09-03', endDate: '2026-09-10' },
    'From September 3, 2026 to September 10, 2026. While those dates are running, their tasks arrive in your daily reminders.',
    'Del 3 de septiembre de 2026 al 10 de septiembre de 2026. Durante esas fechas, sus tareas te llegarán a ti en los recordatorios diarios.',
  ],
  [
    { kind: 'coverage', startDate: 'nonsense', endDate: '2026-09-10' },
    'While they are away, their tasks arrive in your daily reminders.',
    'Durante su ausencia, sus tareas te llegarán a ti en los recordatorios diarios.',
  ],
  [
    // Two tasks on one plant name it once.
    { kind: 'care_credit', plantNames: ['Monstera', 'Monstera'], totalCount: 2 },
    "Monstera. There's nothing for you to do.",
    'Monstera. No hay nada que tengas que hacer.',
  ],
];

describe('composeHouseholdPushBody', () => {
  it.each(cases)('writes %o in both languages', (input, en, es) => {
    expect(composeHouseholdPushBody(input, 'en')).toBe(en);
    expect(composeHouseholdPushBody(input, 'es')).toBe(es);
  });
});
