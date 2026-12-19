/**
 * How a temperature reads in English copy: Fahrenheit first, Celsius in
 * parentheses — "30°F (-1°C)".
 *
 * Every threshold and comparison in the backend stays in Celsius (the weather
 * provider reports Celsius, and FROST_LOW_C / HEAT_HIGH_C are Celsius). This
 * module only changes what a reader sees.
 *
 * The Fahrenheit figure is converted from the Celsius figure as displayed
 * (rounded to a whole degree), not from the raw reading, so the two numbers
 * in one string always agree with each other: a reader who converts the
 * "(-1°C)" gets the "30°F" printed next to it.
 */

/** Whole-degree Celsius exactly as the copy shows it. `-0` reads as `0`. */
export function roundCelsius(celsius: number): number {
  return Math.round(celsius) || 0;
}

/** The whole-degree Fahrenheit figure shown beside a rounded Celsius one. */
export function celsiusToFahrenheit(celsius: number): number {
  return Math.round((roundCelsius(celsius) * 9) / 5 + 32) || 0;
}

/** "30°F (-1°C)" for a Celsius reading. English copy only. */
export function formatTemperature(celsius: number): string {
  return `${celsiusToFahrenheit(celsius)}°F (${roundCelsius(celsius)}°C)`;
}
