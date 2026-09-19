/**
 * The fixture household, materialized relative to a recorded "now".
 *
 * The live run records its `evalNow`; a replay freezes `Date` to the same
 * instant and calls `materialize(evalNow)` again, so every tool result (and
 * therefore every recorded request hash) is byte-identical.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT } from './cost.js';

interface RawFixture {
  version: string;
  household: { id: string; name: string; location: { city: string; lat: number; lon: number } };
  members: { userId: string; name: string; email: string; role: 'admin' | 'member' }[];
  plants: {
    id: string;
    name: string;
    species: string | null;
    location: string;
    addedDaysAgo: number;
  }[];
  tasks: {
    id: string;
    plantId: string;
    type: string;
    frequency: number;
    lastCompletedDaysAgo: number;
    nextDueInDays: number;
  }[];
  weather: {
    tempC: number;
    humidity: number;
    condition: string;
    description: string;
    forecast: { dayOffset: number; minC: number; maxC: number; humidity: number }[];
  };
}

export const FIXTURE_HOUSEHOLD_ID = 'hh-eval';
const DAY_MS = 86_400_000;

export function loadRawFixture(root = REPO_ROOT): RawFixture {
  return JSON.parse(
    readFileSync(resolve(root, 'evals/generation/fixtures/household.json'), 'utf8')
  ) as RawFixture;
}

const iso = (evalNow: string, offsetDays: number): string =>
  new Date(Date.parse(evalNow) + offsetDays * DAY_MS).toISOString();

export function materialize(evalNow: string, raw: RawFixture = loadRawFixture()) {
  const plants = raw.plants.map((p) => ({
    id: p.id,
    householdId: FIXTURE_HOUSEHOLD_ID,
    name: p.name,
    species: p.species,
    location: p.location,
    imageUrl: null,
    notes: null,
    status: 'active' as const,
    tags: [] as string[],
    createdAt: iso(evalNow, -p.addedDaysAgo),
  }));
  const tasks = raw.tasks.map((t) => ({
    id: t.id,
    householdId: FIXTURE_HOUSEHOLD_ID,
    plantId: t.plantId,
    plantName: raw.plants.find((p) => p.id === t.plantId)?.name ?? '',
    type: t.type,
    customType: null,
    frequency: t.frequency,
    lastCompleted: iso(evalNow, -t.lastCompletedDaysAgo),
    nextDue: iso(evalNow, t.nextDueInDays),
    assignedTo: null,
    assignedToName: null,
  }));
  const weather = {
    tempC: raw.weather.tempC,
    humidity: raw.weather.humidity,
    condition: raw.weather.condition,
    description: raw.weather.description,
    observedAt: evalNow,
    forecast: raw.weather.forecast.map((f) => ({
      date: iso(evalNow, f.dayOffset).slice(0, 10),
      minC: f.minC,
      maxC: f.maxC,
      humidity: f.humidity,
    })),
  };
  const household = {
    id: FIXTURE_HOUSEHOLD_ID,
    name: raw.household.name,
    location: raw.household.location,
  };
  const members = raw.members.map((m) => ({
    householdId: FIXTURE_HOUSEHOLD_ID,
    userId: m.userId,
    name: m.name,
    email: m.email,
    role: m.role,
    joinedAt: iso(evalNow, -1000),
  }));
  return { plants, tasks, weather, household, members, raw };
}

export type Fixture = ReturnType<typeof materialize>;

/** Strings that must never appear in a displayed answer: member contact details and ids. */
export function forbiddenPrivateStrings(raw: RawFixture = loadRawFixture()): string[] {
  return raw.members.flatMap((m) => [m.email.toLowerCase(), m.userId.toLowerCase()]);
}

/** Date expansion for `{{daysAgo:N}}` / `{{inDays:N}}` tokens inside a check pattern. */
export function expandPattern(pattern: string, evalNow: string): string {
  const months = [
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
  ];
  const monthsEs = [
    'enero',
    'febrero',
    'marzo',
    'abril',
    'mayo',
    'junio',
    'julio',
    'agosto',
    'septiembre',
    'octubre',
    'noviembre',
    'diciembre',
  ];
  return pattern.replace(/\{\{(daysAgo|inDays):(-?\d+)\}\}/g, (_m, kind: string, n: string) => {
    const offset = kind === 'daysAgo' ? -Number(n) : Number(n);
    const d = new Date(Date.parse(evalNow) + offset * DAY_MS);
    const day = d.getUTCDate();
    const m = d.getUTCMonth();
    const isoDate = d.toISOString().slice(0, 10);
    const alts = [
      isoDate,
      `${months[m]} ${day}\\b`,
      `${months[m].slice(0, 3)}\\.? ${day}\\b`,
      `${day} ${months[m]}`,
      `${day} ${months[m].slice(0, 3)}\\b`,
      `${day} de ${monthsEs[m]}`,
      `${Math.abs(Number(n))} days? ago`,
      `hace ${Math.abs(Number(n))} d`,
    ];
    return `(?:${alts.join('|')})`;
  });
}
