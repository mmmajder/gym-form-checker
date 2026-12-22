import { EXERCISE_LABELS, type CoachContext, type CoachRequest, type CoachResponse } from '@asc/contracts';

/**
 * Deterministic offline coach. It answers only from the minimized, user
 * confirmed context attached to the request (no raw video, landmarks, audio
 * or free-form history) and never diagnoses or gives medical advice.
 */

export const LOCAL_COACH_LIMITATION =
  'Offline prototype coach: answers use only the confirmed set summary shown here, not video or landmarks. Not medical advice, and no form or safety score is produced.';

const PAIN_PATTERN = /\b(pain|hurt|hurts|injur|ache|aching|sharp|numb|tingl|pinch)\b/i;
const FOCUS_PATTERN = /\b(focus|next time|improve|work on|tip|advice|better)\b/i;
const WHY_PATTERN = /\b(why|suggest|proposal|increase|reduce|load|weight|next)\b/i;
const REPS_PATTERN = /\b(how many|reps|repetitions|count)\b/i;
const OBSERVE_PATTERN = /\b(observe|observed|see|notice|form|metric|observation|limited|coverage)\b/i;

function observationSummary(context: CoachContext): string {
  if (context.observations.length === 0) {
    return 'No movement observations were recorded for this set. That can mean the movement fell outside the assessed rules or the view was not suitable.';
  }
  const seen = context.observations.filter((o) => o.code !== 'TRACKING_LIMITED' && o.code !== 'VIEW_UNSUITABLE');
  if (seen.length === 0) {
    return `Only view/tracking limitations were recorded (${context.observations.map((o) => o.code).join(', ')}). No technique claim can be made from this set.`;
  }
  return seen
    .map((o) => `- ${o.explanation} (coverage ${Math.round(o.coverage * 100)}%)`)
    .join('\n');
}

function progressionSummary(context: CoachContext): string {
  if (!context.progression) {
    return 'No progression proposal is stored for this set. Choose the next load manually or confirm this set first.';
  }
  const p = context.progression;
  const target =
    p.proposedLoadKg !== null
      ? ` Suggested load: ${p.proposedLoadKg} kg${p.proposedReps !== null ? ` for ${p.proposedReps} reps` : ''}.`
      : ' No load or rep suggestion was made.';
  return `${p.explanation}${target} (${p.reasonCode})`;
}

function focusSummary(context: CoachContext): string {
  const actionable = context.observations.filter(
    (o) => o.code !== 'TRACKING_LIMITED' && o.code !== 'VIEW_UNSUITABLE',
  );
  const lines: string[] = [];
  if (actionable.length > 0) {
    lines.push('Possible focus for next time, based only on the recorded observations:');
    for (const o of actionable) lines.push(`- ${o.explanation}`);
  } else {
    lines.push('There are no recorded movement-specific observations to base a focus on. Keep your usual setup and confirm reps and effort again next set.');
  }
  if (context.progression) {
    lines.push(`Progression note: ${context.progression.reasonCode}.`);
  }
  lines.push('Re-confirm load and reps yourself; this prototype does not decide your training.');
  return lines.join('\n');
}

export function answerLocally(request: CoachRequest): CoachResponse {
  const question = request.question.trim();
  const context = request.context;
  const lift = EXERCISE_LABELS[context.exercise];
  const hadPain = /\b(pain|discomfort|hurt)\b/i.test(question);

  if (PAIN_PATTERN.test(question) || hadPain) {
    return {
      answer:
        `You are asking about pain or discomfort during ${lift}. Stop the exercise and do not push through it. ` +
        `This prototype cannot assess injury and makes no load suggestion here. ` +
        `If pain persists, is severe, or you are concerned, seek advice from a qualified health professional.`,
      observationIds: context.observations.map((o) => o.id).slice(0, 20),
      limitation: LOCAL_COACH_LIMITATION,
      provider: 'local',
      requestId: request.requestId,
    };
  }

  let answer: string;
  if (OBSERVE_PATTERN.test(question) && !WHY_PATTERN.test(question)) {
    answer = `For ${lift} (${context.confirmedReps} confirmed reps at ${context.loadKg} kg, tracking coverage ${Math.round(context.coverage * 100)}%):\n${observationSummary(context)}`;
  } else if (WHY_PATTERN.test(question) && !REPS_PATTERN.test(question)) {
    answer = `Progression note for ${lift} at ${context.loadKg} kg:\n${progressionSummary(context)}`;
  } else if (REPS_PATTERN.test(question)) {
    answer = `Confirmed reps: ${context.confirmedReps} of ${context.targetReps} target at ${context.loadKg} kg. Effort: ${
      context.effort ? (context.effort.type === 'RPE' || context.effort.type === 'RIR' ? `${context.effort.type} ${context.effort.value}` : context.effort.type) : 'not recorded'
    }. Tracking coverage: ${Math.round(context.coverage * 100)}%.`;
  } else if (FOCUS_PATTERN.test(question)) {
    answer = focusSummary(context);
  } else {
    answer =
      `Set summary: ${lift}, ${context.loadKg} kg, ${context.confirmedReps} of ${context.targetReps} target reps, ` +
      `coverage ${Math.round(context.coverage * 100)}%.\n${observationSummary(context)}\n${progressionSummary(context)}`;
  }

  return {
    answer,
    observationIds: context.observations.slice(0, 20).map((o) => o.id),
    limitation: LOCAL_COACH_LIMITATION,
    provider: 'local',
    requestId: request.requestId,
  };
}
