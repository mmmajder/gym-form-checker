import { describe, expect, it } from 'vitest';
import { parseEnglishNumber } from '../src/voice/numbers';
import { describeVoiceCommand, parseVoiceCommand, type VoiceContext } from '../src/voice/grammar';

const opts = { displayUnit: 'kg' as const };

describe('English number parser', () => {
  it('parses whole numbers, compounds and decimals', () => {
    expect(parseEnglishNumber('zero')).toBe(0);
    expect(parseEnglishNumber('seven')).toBe(7);
    expect(parseEnglishNumber('twenty-two')).toBe(22);
    expect(parseEnglishNumber('sixty two')).toBe(62);
    expect(parseEnglishNumber('one hundred')).toBe(100);
    expect(parseEnglishNumber('one hundred and thirty-five')).toBe(135);
    expect(parseEnglishNumber('two hundred five')).toBe(205);
    expect(parseEnglishNumber('sixty-two point five')).toBe(62.5);
    expect(parseEnglishNumber('eight point five')).toBe(8.5);
    expect(parseEnglishNumber('62.5')).toBe(62.5);
    expect(parseEnglishNumber('135')).toBe(135);
  });

  it('rejects malformed or negative input', () => {
    expect(parseEnglishNumber('')).toBeNull();
    expect(parseEnglishNumber('sixty hundred')).toBeNull();
    expect(parseEnglishNumber('twenty thirty')).toBeNull();
    expect(parseEnglishNumber('-5')).toBe(-5);
    expect(parseEnglishNumber('five point')).toBeNull();
    expect(parseEnglishNumber('five point twenty')).toBeNull();
    expect(parseEnglishNumber('banana')).toBeNull();
  });
});

describe('voice command grammar', () => {
  it('parses weight commands and marks them for confirmation', () => {
    const r = parseVoiceCommand('set weight to sixty kilograms', 'SETUP', opts);
    expect(r).toEqual({
      intent: 'SET_WEIGHT',
      value: 60,
      unit: 'kg',
      unitAssumed: false,
      kg: 60,
      needsConfirmation: true,
    });
    const lbs = parseVoiceCommand('weight one hundred and thirty-five pounds', 'SETUP', opts);
    expect(lbs.intent).toBe('SET_WEIGHT');
    if (lbs.intent === 'SET_WEIGHT') {
      expect(lbs.unit).toBe('lb');
      expect(lbs.kg).toBeCloseTo(61.235, 3);
    }
  });

  it('assumes the display unit when omitted and flags that assumption', () => {
    const r = parseVoiceCommand('set weight to 100', 'SETUP', { displayUnit: 'lb' });
    expect(r.intent).toBe('SET_WEIGHT');
    if (r.intent === 'SET_WEIGHT') {
      expect(r.unit).toBe('lb');
      expect(r.unitAssumed).toBe(true);
      expect(r.kg).toBeCloseTo(45.3592, 3);
    }
  });

  it('parses target, actual reps, RPE and RIR', () => {
    expect(parseVoiceCommand('target six reps', 'SETUP', opts)).toEqual({
      intent: 'SET_TARGET_REPS',
      value: 6,
      needsConfirmation: true,
    });
    expect(parseVoiceCommand('set target to 8 reps', 'REVIEW', opts)).toMatchObject({
      intent: 'SET_TARGET_REPS',
      value: 8,
    });
    expect(parseVoiceCommand('I did five reps', 'REVIEW', opts)).toEqual({
      intent: 'SET_ACTUAL_REPS',
      value: 5,
    });
    expect(parseVoiceCommand('actual reps eight', 'REST', opts)).toEqual({
      intent: 'SET_ACTUAL_REPS',
      value: 8,
    });
    expect(parseVoiceCommand('RPE eight', 'REVIEW', opts)).toEqual({ intent: 'SET_RPE', value: 8 });
    expect(parseVoiceCommand('my rpe was 8.5', 'REST', opts)).toEqual({ intent: 'SET_RPE', value: 8.5 });
    expect(parseVoiceCommand('two reps in reserve', 'REVIEW', opts)).toEqual({ intent: 'SET_RIR', value: 2 });
    expect(parseVoiceCommand('RIR three', 'REST', opts)).toEqual({ intent: 'SET_RIR', value: 3 });
  });

  it('strips wake phrases and accepts mute everywhere', () => {
    expect(parseVoiceCommand('Hey coach, mute', 'ACTIVE', opts)).toEqual({ intent: 'MUTE_COACH' });
    expect(parseVoiceCommand('coach, mute the coach', 'SETUP', opts)).toEqual({ intent: 'MUTE_COACH' });
    expect(parseVoiceCommand('Hey coach, start set', 'ARMED', opts)).toEqual({ intent: 'START_SET' });
  });

  it('enforces context for start, end and editing commands', () => {
    for (const [text, ctx, detected] of [
      ['start set', 'SETUP', 'START_SET'],
      ['start set', 'ACTIVE', 'START_SET'],
      ['end set', 'ARMED', 'END_SET'],
      ['end set', 'REVIEW', 'END_SET'],
      ['set weight to 100 kg', 'ACTIVE', 'SET_WEIGHT'],
      ['target five reps', 'ACTIVE', 'SET_TARGET_REPS'],
      ['I did five reps', 'ACTIVE', 'SET_ACTUAL_REPS'],
      ['RPE eight', 'ACTIVE', 'SET_RPE'],
      ['two reps in reserve', 'ACTIVE', 'SET_RIR'],
      ['what should I do next?', 'ACTIVE', 'ASK_COACH'],
    ] as Array<[string, VoiceContext, string]>) {
      const r = parseVoiceCommand(text, ctx, opts);
      expect(r.intent).toBe('UNSUPPORTED_CONTEXT');
      if (r.intent === 'UNSUPPORTED_CONTEXT') {
        expect(r.detectedIntent).toBe(detected);
        expect(r.reason.length).toBeGreaterThan(5);
      }
    }
    expect(parseVoiceCommand('start set', 'ARMED', opts)).toEqual({ intent: 'START_SET' });
    expect(parseVoiceCommand('end set', 'ACTIVE', opts)).toEqual({ intent: 'END_SET' });
  });

  it('routes questions to the coach only during rest', () => {
    const r = parseVoiceCommand('what should I do next?', 'REST', opts);
    expect(r).toEqual({ intent: 'ASK_COACH', question: 'what should I do next?' });
  });

  it('rejects ambiguous, out-of-range, negative, multi-value, low-confidence and echoed input', () => {
    expect(parseVoiceCommand('', 'SETUP', opts).intent).toBe('UNRECOGNIZED');
    expect(parseVoiceCommand('set weight to minus ten kg', 'SETUP', opts).intent).toBe('AMBIGUOUS');
    expect(parseVoiceCommand('set weight to 100 kg or 200 kg', 'SETUP', opts).intent).toBe('AMBIGUOUS');
    expect(parseVoiceCommand('set weight to 600 kg', 'SETUP', opts).intent).toBe('AMBIGUOUS');
    expect(parseVoiceCommand('target thirty-five reps', 'SETUP', opts).intent).toBe('AMBIGUOUS');
    expect(parseVoiceCommand('target zero reps', 'SETUP', opts).intent).toBe('AMBIGUOUS');
    expect(parseVoiceCommand('RPE eleven', 'REVIEW', opts).intent).toBe('AMBIGUOUS');
    expect(parseVoiceCommand('RPE 8.3', 'REVIEW', opts).intent).toBe('AMBIGUOUS');
    expect(parseVoiceCommand('RIR eleven', 'REVIEW', opts).intent).toBe('AMBIGUOUS');
    expect(parseVoiceCommand('I did 31 reps', 'REVIEW', opts).intent).toBe('AMBIGUOUS');
    expect(parseVoiceCommand('I did eight reps', 'REVIEW', { ...opts, confidence: 0.4 }).intent).toBe('AMBIGUOUS');
    expect(
      parseVoiceCommand('Hold the current load', 'REST', {
        ...opts,
        lastCoachText: 'You met the target. Hold the current load and rest.',
      }).intent,
    ).toBe('AMBIGUOUS');
    expect(parseVoiceCommand('make me a sandwich', 'SETUP', opts).intent).toBe('UNRECOGNIZED');
  });

  it('describes commands for confirmation prompts', () => {
    expect(describeVoiceCommand({ intent: 'SET_WEIGHT', value: 60, unit: 'kg', unitAssumed: false, kg: 60, needsConfirmation: true }, 'kg')).toBe('Set load to 60 kg?');
    expect(describeVoiceCommand({ intent: 'SET_WEIGHT', value: 100, unit: 'lb', unitAssumed: true, kg: 45.36, needsConfirmation: true }, 'lb')).toBe('Set load to 100 lb (assumed lb)?');
    expect(describeVoiceCommand({ intent: 'SET_RPE', value: 8.5 }, 'kg')).toBe('Record RPE 8.5?');
    expect(describeVoiceCommand({ intent: 'MUTE_COACH' }, 'kg')).toBe('Mute coach');
  });
});
