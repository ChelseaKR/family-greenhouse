/**
 * How a temperature reads on screen. English: Fahrenheit first, Celsius in
 * parentheses — "30°F (-1°C)". Every other language keeps the Celsius-only
 * form it already had ("-1°C").
 *
 * The data and every threshold stay in Celsius (the weather provider and the
 * backend's frost and heat lines are Celsius). This only changes what a
 * reader sees.
 *
 * The Fahrenheit figure is converted from the Celsius figure as displayed
 * (rounded to a whole degree), not from the raw reading, so the two numbers
 * always agree with each other. backend/src/utils/temperature.ts follows the
 * same rule, so the dashboard, the climate tips and the reminder email print
 * the same pair for the same reading.
 *
 * Also registered as the i18next `temperature` formatter in ../i18n/index.ts,
 * so a catalog string can write `{{low, temperature}}` for a Celsius value.
 */

/** Whole-degree Celsius exactly as the copy shows it. `-0` reads as `0`. */
export function roundCelsius(celsius: number): number {
  return Math.round(celsius) || 0;
}

/** The whole-degree Fahrenheit figure shown beside a rounded Celsius one. */
export function celsiusToFahrenheit(celsius: number): number {
  return Math.round((roundCelsius(celsius) * 9) / 5 + 32) || 0;
}

function isEnglish(language: string | undefined): boolean {
  return (language ?? 'en').split('-')[0].toLowerCase() === 'en';
}

/** "30°F (-1°C)" in English, "-1°C" in any other language. */
export function formatTemperature(celsius: number, language?: string): string {
  const c = roundCelsius(celsius);
  if (!isEnglish(language)) return `${c}°C`;
  return `${celsiusToFahrenheit(celsius)}°F (${c}°C)`;
}
