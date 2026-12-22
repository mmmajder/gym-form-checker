import { KG_PER_LB, type Unit } from '@asc/contracts';
import { cleanWeight, toKg } from '../units';
import { parseEnglishNumber } from './numbers';

export type VoiceContext = 'SETUP' | 'ARMED' | 'ACTIVE' | 'REVIEW' | 'REST';

export type VoiceCommand =
  | {
      intent: 'SET_WEIGHT';
      value: number;
      unit: Unit;
      unitAssumed: boolean;
      kg: number;
      needsConfirmation: true;
    }
  | { intent: 'SET_TARGET_REPS'; value: number; needsConfirmation: true }
  | { intent: 'START_SET' }
  | { intent: 'END_SET' }
  | { intent: 'SET_RPE'; value: number }
  | { intent: 'SET_RIR'; value: number }
  | { intent: 'SET_ACTUAL_REPS'; value: number }
  | { intent: 'MUTE_COACH' }
  | { intent: 'ASK_COACH'; question: string }
  | { intent: 'UNSUPPORTED_CONTEXT'; reason: string; detectedIntent: string }
  | { intent: 'AMBIGUOUS'; reason: string }
  | { intent: 'UNRECOGNIZED'; reason: string };

export type VoiceParseOptions = {
  displayUnit: Unit;
  /** Recognizer confidence 0..1 when available. */
  confidence?: number;
  /** Last spoken coach text, for echo rejection. */
  lastCoachText?: string;
};

const MIN_REPS_TARGET = 1;
const MAX_REPS_TARGET = 30;
const MIN_REPS_ACTUAL = 0;
const MAX_REPS_ACTUAL = 30;
const MAX_LOAD_KG = 500;

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[?!]/g, ' ')
    .replace(/[,;:]+/g, ' ')
    .replace(/(?<!\d)\.(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripWakePhrase(text: string): string {
  return text.replace(/^(hey |ok |okay )?(coach|trainer)[, ]+/, '').trim();
}

function isQuestion(text: string): boolean {
  return (
    /\?/.test(text) ||
    /^(what|why|how|when|should|can|could|do|did|is|are|would)\b/.test(text)
  );
}

function isEcho(text: string, lastCoachText?: string): boolean {
  if (!lastCoachText) return false;
  const a = normalize(text).replace(/[^a-z0-9 ]/g, '').trim();
  const b = normalize(lastCoachText).replace(/[^a-z0-9 ]/g, '').trim();
  if (a.length < 8) return false;
  return b.includes(a) || a.includes(b);
}

function parseWeightAmount(phrase: string): { value: number; unit: Unit | null } | null {
  // Extract unit if explicitly spoken at the end.
  let unit: Unit | null = null;
  let numberPhrase = phrase;
  const suffix = /(?:^|\s)(kilograms?|kilos?|kgs?|pounds?|lbs?)\s*$/.exec(phrase);
  if (suffix) {
    unit = (suffix[1] ?? '').startsWith('k') ? 'kg' : 'lb';
    numberPhrase = phrase.slice(0, suffix.index).trim();
  } else {
    const prefix = /^(kilograms?|kilos?|kgs?|pounds?|lbs?)\s+/.exec(phrase);
    if (prefix) {
      unit = (prefix[1] ?? '').startsWith('k') ? 'kg' : 'lb';
      numberPhrase = phrase.slice(prefix[0].length).trim();
    }
  }
  const value = parseEnglishNumber(numberPhrase);
  if (value === null) return null;
  return { value, unit };
}

export function parseVoiceCommand(
  rawText: string,
  context: VoiceContext,
  options: VoiceParseOptions,
): VoiceCommand {
  const original = rawText.trim();
  if (original.length === 0) {
    return { intent: 'UNRECOGNIZED', reason: 'No speech was recognized.' };
  }
  if (options.confidence !== undefined && options.confidence < 0.6) {
    return { intent: 'AMBIGUOUS', reason: 'Recognition confidence was too low; please repeat or use touch.' };
  }
  if (isEcho(original, options.lastCoachText)) {
    return { intent: 'AMBIGUOUS', reason: 'That sounded like the coach audio; ignored.' };
  }
  const text = stripWakePhrase(normalize(original));
  const rawLower = original.toLowerCase();
  if (/\bminus\b|\bnegative\b/.test(text)) {
    return { intent: 'AMBIGUOUS', reason: 'Negative values are not valid.' };
  }
  if (/\bor\b/.test(text) && /\d|one|two|three|four|five|six|seven|eight|nine|ten/.test(text)) {
    return { intent: 'AMBIGUOUS', reason: 'More than one value was heard; please repeat with one value.' };
  }

  // Mute is valid everywhere and never modifies the workout.
  if (/^(mute|mute coach|silence|quiet)$/.test(text) || /\bmute (the )?coach\b/.test(text)) {
    return { intent: 'MUTE_COACH' };
  }

  if (/^(start|start set|begin set|start the set)$/.test(text)) {
    if (context === 'ARMED') return { intent: 'START_SET' };
    return {
      intent: 'UNSUPPORTED_CONTEXT',
      reason: 'A set can only be started by voice while armed and ready.',
      detectedIntent: 'START_SET',
    };
  }

  if (/^(end set|stop set|finish set|end the set|stop the set)$/.test(text)) {
    if (context === 'ACTIVE') return { intent: 'END_SET' };
    return {
      intent: 'UNSUPPORTED_CONTEXT',
      reason: 'A set can only be ended by voice while it is active and you are at rest.',
      detectedIntent: 'END_SET',
    };
  }

  // Weight: "set weight to sixty kilograms", "weight one hundred and thirty-five pounds", "bar weight 100 kg"
  const weightMatch = /^(?:set (?:the )?weight to|weight(?: is)?|set (?:the )?load to|load(?: is)?)\s+(.+)$/.exec(text);
  if (weightMatch) {
    if (context !== 'SETUP' && context !== 'REVIEW') {
      return {
        intent: 'UNSUPPORTED_CONTEXT',
        reason: 'Weight can only be changed during setup or review.',
        detectedIntent: 'SET_WEIGHT',
      };
    }
    const parsed = parseWeightAmount((weightMatch[1] ?? '').trim());
    if (!parsed) return { intent: 'AMBIGUOUS', reason: 'Could not read a single load value.' };
    const unit = parsed.unit ?? options.displayUnit;
    const unitAssumed = parsed.unit === null;
    const kg = cleanWeight(toKg(parsed.value, unit), 4);
    if (parsed.value < 0 || kg > MAX_LOAD_KG) {
      return { intent: 'AMBIGUOUS', reason: 'Load must be between 0 and 500 kg.' };
    }
    return {
      intent: 'SET_WEIGHT',
      value: parsed.value,
      unit,
      unitAssumed,
      kg,
      needsConfirmation: true,
    };
  }

  // Target reps: "target six reps", "set target to 6 reps"
  const targetMatch = /^(?:set )?target(?: reps)?(?: to| at)?\s+(.+?)\s*reps?$/.exec(text);
  if (targetMatch) {
    if (context !== 'SETUP' && context !== 'REVIEW') {
      return {
        intent: 'UNSUPPORTED_CONTEXT',
        reason: 'Target reps can only be changed during setup or review.',
        detectedIntent: 'SET_TARGET_REPS',
      };
    }
    const value = parseEnglishNumber(targetMatch[1] ?? '');
    if (value === null || !Number.isInteger(value) || value < MIN_REPS_TARGET || value > MAX_REPS_TARGET) {
      return { intent: 'AMBIGUOUS', reason: 'Target reps must be a whole number from 1 to 30.' };
    }
    return { intent: 'SET_TARGET_REPS', value, needsConfirmation: true };
  }

  // RIR: "two reps in reserve", "RIR two", "two in reserve", "reps in reserve two"
  const rirPatterns = [
    /^(?:i had |had )?(.+?)\s+reps? in reserve$/,
    /^(?:i had |had )?reps? in reserve\s+(.+)$/,
    /^(?:rir|r i r)\s+(.+)$/,
    /^(.+?)\s+rir$/,
  ];
  for (const pattern of rirPatterns) {
    const m = pattern.exec(text);
    if (m) {
      if (context !== 'REVIEW' && context !== 'REST') {
        return {
          intent: 'UNSUPPORTED_CONTEXT',
          reason: 'Effort can only be recorded during review or rest.',
          detectedIntent: 'SET_RIR',
        };
      }
      const value = parseEnglishNumber(m[1] ?? '');
      if (value === null || !Number.isInteger(value) || value < 0 || value > 10) {
        return { intent: 'AMBIGUOUS', reason: 'RIR must be a whole number from 0 to 10.' };
      }
      return { intent: 'SET_RIR', value };
    }
  }

  // RPE: "RPE eight", "my rpe was 8.5", "rate of perceived exertion eight"
  const rpePatterns = [
    /^(?:my )?(?:rpe|r p e|rate of perceived exertion)(?: was| is)?\s+(.+)$/,
    /^(.+?)\s+rpe$/,
    /^(?:i rate(?:d)? (?:it|that) )(.+)$/,
  ];
  for (const pattern of rpePatterns) {
    const m = pattern.exec(text);
    if (m) {
      if (context !== 'REVIEW' && context !== 'REST') {
        return {
          intent: 'UNSUPPORTED_CONTEXT',
          reason: 'Effort can only be recorded during review or rest.',
          detectedIntent: 'SET_RPE',
        };
      }
      const value = parseEnglishNumber(m[1] ?? '');
      if (
        value === null ||
        value < 1 ||
        value > 10 ||
        Math.abs(value * 2 - Math.round(value * 2)) > 1e-9
      ) {
        return { intent: 'AMBIGUOUS', reason: 'RPE must be between 1 and 10 in 0.5 steps.' };
      }
      return { intent: 'SET_RPE', value };
    }
  }

  // Actual reps: "I did five reps", "actual reps five", "five reps"
  const actualPatterns = [
    /^(?:i did|i completed|i got|actual reps(?: were| was)?|i actually did)\s+(.+?)\s*(?:reps?)?$/,
    /^(.+?)\s+reps?$/,
  ];
  for (const pattern of actualPatterns) {
    const m = pattern.exec(text);
    if (m) {
      if (context !== 'REVIEW' && context !== 'REST') {
        return {
          intent: 'UNSUPPORTED_CONTEXT',
          reason: 'Rep corrections can only be recorded during review or rest.',
          detectedIntent: 'SET_ACTUAL_REPS',
        };
      }
      const value = parseEnglishNumber(m[1] ?? '');
      if (value === null || !Number.isInteger(value) || value < MIN_REPS_ACTUAL || value > MAX_REPS_ACTUAL) {
        return { intent: 'AMBIGUOUS', reason: 'Actual reps must be a whole number from 0 to 30.' };
      }
      return { intent: 'SET_ACTUAL_REPS', value };
    }
  }

  if (isQuestion(rawLower)) {
    if (context === 'REST') return { intent: 'ASK_COACH', question: original };
    return {
      intent: 'UNSUPPORTED_CONTEXT',
      reason: 'Coach questions are only answered during rest.',
      detectedIntent: 'ASK_COACH',
    };
  }

  return { intent: 'UNRECOGNIZED', reason: 'That phrase is not in the supported voice commands.' };
}

export function describeVoiceCommand(cmd: VoiceCommand, displayUnit: Unit): string {
  switch (cmd.intent) {
    case 'SET_WEIGHT':
      return `Set load to ${cmd.value} ${cmd.unit}${cmd.unitAssumed ? ` (assumed ${displayUnit})` : ''}?`;
    case 'SET_TARGET_REPS':
      return `Set target to ${cmd.value} reps?`;
    case 'START_SET':
      return 'Start set';
    case 'END_SET':
      return 'End set';
    case 'SET_RPE':
      return `Record RPE ${cmd.value}?`;
    case 'SET_RIR':
      return `Record RIR ${cmd.value}?`;
    case 'SET_ACTUAL_REPS':
      return `Record ${cmd.value} actual reps?`;
    case 'MUTE_COACH':
      return 'Mute coach';
    case 'ASK_COACH':
      return cmd.question;
    default:
      return cmd.reason;
  }
}

export const LB_PER_KG = 1 / KG_PER_LB;
