/**
 * Pure provider selection rules. Kept free of native imports so tests can
 * assert that synthetic fixture poses are only usable in explicit development
 * mode and that an absent native module never silently falls back to fixtures.
 */

export type PoseSelectionInput = {
  requested: string | undefined;
  isDev: boolean;
  nativeAvailable: boolean;
};

export type PoseSelection = {
  kind: 'real' | 'fixture' | 'unavailable';
  label: string;
  reason: string;
};

export function selectPoseProvider(input: PoseSelectionInput): PoseSelection {
  const requested = (input.requested ?? '').trim().toLowerCase();
  if (requested === 'fixture') {
    if (!input.isDev) {
      return {
        kind: 'unavailable',
        label: 'Pose unavailable',
        reason: 'POSE_PROVIDER=fixture is ignored in release builds. Build a development client with the native pose module.',
      };
    }
    return {
      kind: 'fixture',
      label: 'Development fixture poses',
      reason: 'POSE_PROVIDER=fixture: synthetic test sequences, not real pose estimation. Never use for training decisions.',
    };
  }
  if (!input.nativeAvailable) {
    return {
      kind: 'unavailable',
      label: 'Native pose unavailable',
      reason:
        'The on-device MediaPipe pose module is not in this build. Use a development build of the app, or log sets manually.',
    };
  }
  return {
    kind: 'real',
    label: 'On-device MediaPipe pose',
    reason: 'Pose landmarks are estimated on this device. No video is uploaded for analysis.',
  };
}

export function selectCoachKind(requested: string | undefined, consentGiven: boolean): 'local' | 'llm' {
  const normalized = (requested ?? '').trim().toLowerCase();
  if (normalized === 'llm') return 'llm';
  // Consent only matters for the optional remote AI provider; default stays local.
  void consentGiven;
  return 'local';
}

export function isExternalVoiceAllowed(input: {
  requested: string | undefined;
  externalVoiceConsent: boolean;
  syncEnabled: boolean;
  hasBaseUrl: boolean;
}): boolean {
  return (
    (input.requested ?? '').trim().toLowerCase() === 'external' &&
    input.externalVoiceConsent &&
    input.syncEnabled &&
    input.hasBaseUrl
  );
}
