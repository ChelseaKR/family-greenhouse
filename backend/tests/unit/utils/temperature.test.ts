import { describe, expect, it } from 'vitest';
import {
  celsiusToFahrenheit,
  formatTemperature,
  roundCelsius,
} from '../../../src/utils/temperature.js';

describe('celsiusToFahrenheit', () => {
  it('converts whole degrees', () => {
    expect(celsiusToFahrenheit(0)).toBe(32);
    expect(celsiusToFahrenheit(100)).toBe(212);
    expect(celsiusToFahrenheit(-40)).toBe(-40);
    expect(celsiusToFahrenheit(2)).toBe(36);
    expect(celsiusToFahrenheit(5)).toBe(41);
    expect(celsiusToFahrenheit(-1)).toBe(30);
  });

  // Converted from the whole-degree Celsius the reader sees, so the pair
  // printed together always agrees (and matches frontend/src/utils/temperature.ts).
  it('converts from the displayed whole-degree Celsius', () => {
    expect(celsiusToFahrenheit(33.6)).toBe(93);
    expect(celsiusToFahrenheit(-0.6)).toBe(30);
  });
});

describe('roundCelsius', () => {
  it('never prints negative zero', () => {
    expect(Object.is(roundCelsius(-0.4), 0)).toBe(true);
    expect(roundCelsius(4.5)).toBe(5);
  });
});

describe('formatTemperature', () => {
  it('leads with °F and keeps °C in parentheses', () => {
    expect(formatTemperature(-1)).toBe('30°F (-1°C)');
    expect(formatTemperature(-0.6)).toBe('30°F (-1°C)');
    expect(formatTemperature(35)).toBe('95°F (35°C)');
    expect(formatTemperature(-0.4)).toBe('32°F (0°C)');
  });
});
