import { KG_PER_LB, type Unit } from '@asc/contracts';

/** Exact canonical conversion: 1 lb = 0.45359237 kg. */
export function toKg(value: number, unit: Unit): number {
  return unit === 'kg' ? value : value * KG_PER_LB;
}

export function fromKg(kg: number, unit: Unit): number {
  return unit === 'kg' ? kg : kg / KG_PER_LB;
}

export function convertWeight(value: number, from: Unit, to: Unit): number {
  if (from === to) return value;
  return fromKg(toKg(value, from), to);
}

/** Display increment for a unit; default 2.5 kg or 5 lb. */
export function defaultIncrement(unit: Unit): number {
  return unit === 'kg' ? 2.5 : 5;
}

/** Converts a display increment to canonical kg. */
export function incrementToKg(value: number, unit: Unit): number {
  return toKg(value, unit);
}

export function roundToIncrement(value: number, increment: number): number {
  if (increment <= 0) return value;
  return Math.round(value / increment) * increment;
}

export function roundDownToIncrement(value: number, increment: number): number {
  if (increment <= 0) return value;
  // Guard against floating-point noise (e.g. 2.4999999 -> 2.5).
  return Math.floor((value + 1e-9) / increment) * increment;
}

export function roundUpToIncrement(value: number, increment: number): number {
  if (increment <= 0) return value;
  return Math.ceil((value - 1e-9) / increment) * increment;
}

/** Trims floating-point artefacts for display without inventing precision. */
export function cleanWeight(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Formats a load in the display unit. The original entered value is preserved
 * by callers; this is display-only and never round-trips back into storage.
 */
export function formatLoad(kg: number, unit: Unit): string {
  const value = cleanWeight(fromKg(kg, unit), 2);
  const text = Number.isInteger(value) ? String(value) : String(value);
  return `${text} ${unit}`;
}

export type LoadInputResult =
  | { ok: true; value: number; unit: Unit; kg: number }
  | { ok: false; error: string };

/** Touch/keyboard load entry validation: 0–500 kg after canonical conversion. */
export function parseLoadInput(raw: string, unit: Unit): LoadInputResult {
  const text = raw.trim();
  if (text.length === 0) return { ok: false, error: 'Enter a load.' };
  const match = /^(\d+(?:[.,]\d+)?)\s*(kg|kgs|kilo|kilos|kilograms?|lb|lbs|pound|pounds?)?$/i.exec(text);
  if (!match) return { ok: false, error: 'Load must be a number, optionally with kg or lb.' };
  const numeric = Number((match[1] ?? '').replace(',', '.'));
  if (!Number.isFinite(numeric) || numeric < 0) return { ok: false, error: 'Load cannot be negative.' };
  const unitToken = match[2]?.toLowerCase();
  let resolvedUnit: Unit = unit;
  if (unitToken) {
    resolvedUnit = unitToken.startsWith('k') ? 'kg' : 'lb';
  }
  const kg = toKg(numeric, resolvedUnit);
  if (kg > 500) return { ok: false, error: 'Load must be 500 kg (about 1102 lb) or less for logging.' };
  return { ok: true, value: numeric, unit: resolvedUnit, kg: cleanWeight(kg, 4) };
}
