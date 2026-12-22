import { describe, expect, it } from 'vitest';
import {
  cleanWeight,
  convertWeight,
  formatLoad,
  fromKg,
  parseLoadInput,
  roundDownToIncrement,
  roundToIncrement,
  roundUpToIncrement,
  toKg,
} from '../src/units';

describe('units', () => {
  it('uses the exact canonical pound conversion', () => {
    expect(toKg(1, 'lb')).toBe(0.45359237);
    expect(toKg(135, 'lb')).toBeCloseTo(61.23496995, 8);
    expect(fromKg(100, 'lb')).toBeCloseTo(220.46226218487757, 8);
    expect(toKg(100, 'kg')).toBe(100);
    expect(convertWeight(100, 'kg', 'kg')).toBe(100);
    expect(convertWeight(135, 'lb', 'kg')).toBeCloseTo(61.23496995, 8);
  });

  it('round-trips through canonical kg without display drift', () => {
    const entered = 62.5;
    const kg = toKg(entered, 'kg');
    expect(fromKg(kg, 'kg')).toBe(entered);
    const lbs = toKg(135, 'lb');
    expect(cleanWeight(fromKg(lbs, 'lb'), 2)).toBe(135);
  });

  it('rounds to available increments in both directions', () => {
    expect(roundDownToIncrement(97.3, 2.5)).toBe(95);
    expect(roundDownToIncrement(100, 2.5)).toBe(100);
    expect(roundUpToIncrement(97.3, 2.5)).toBe(97.5);
    expect(roundToIncrement(97.4, 2.5)).toBe(97.5);
    expect(roundDownToIncrement(5, 0)).toBe(5);
  });

  it('parses touch load input with units and validation range', () => {
    expect(parseLoadInput('100', 'kg')).toEqual({ ok: true, value: 100, unit: 'kg', kg: 100 });
    const lb = parseLoadInput('135 lb', 'kg');
    expect(lb.ok).toBe(true);
    if (lb.ok) {
      expect(lb.unit).toBe('lb');
      expect(lb.kg).toBeCloseTo(61.235, 3);
    }
    const bareInLb = parseLoadInput('45', 'lb');
    expect(bareInLb.ok).toBe(true);
    if (bareInLb.ok) expect(bareInLb.kg).toBeCloseTo(20.4117, 3);
    expect(parseLoadInput('0', 'kg').ok).toBe(true);
    expect(parseLoadInput('-5', 'kg').ok).toBe(false);
    expect(parseLoadInput('much', 'kg').ok).toBe(false);
    expect(parseLoadInput('', 'kg').ok).toBe(false);
    expect(parseLoadInput('501 kg', 'kg').ok).toBe(false);
    expect(parseLoadInput('1103 lb', 'kg').ok).toBe(false);
    expect(parseLoadInput('80 kilos', 'kg').ok).toBe(true);
  });

  it('formats loads in the display unit', () => {
    expect(formatLoad(100, 'kg')).toBe('100 kg');
    expect(formatLoad(toKg(135, 'lb'), 'lb')).toBe('135 lb');
  });
});
