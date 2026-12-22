import {
  isExternalVoiceAllowed,
  selectCoachKind,
  selectPoseProvider,
} from '@/providers/selection';

describe('provider selection', () => {
  it('uses real on-device pose only when native module is available', () => {
    expect(selectPoseProvider({ requested: undefined, isDev: true, nativeAvailable: true }).kind).toBe('real');
    const unavailable = selectPoseProvider({ requested: undefined, isDev: false, nativeAvailable: false });
    expect(unavailable.kind).toBe('unavailable');
    expect(unavailable.reason).toMatch(/development build|not in this build/i);
  });

  it('allows the synthetic fixture provider only in explicit development mode', () => {
    const dev = selectPoseProvider({ requested: 'fixture', isDev: true, nativeAvailable: false });
    expect(dev.kind).toBe('fixture');
    expect(dev.reason).toMatch(/synthetic test sequences, not real pose estimation/i);
    const release = selectPoseProvider({ requested: 'fixture', isDev: false, nativeAvailable: true });
    expect(release.kind).toBe('unavailable');
    expect(release.reason).toMatch(/ignored in release builds/i);
  });

  it('defaults the coach to local and treats unrecognized values as local', () => {
    expect(selectCoachKind(undefined, true)).toBe('local');
    expect(selectCoachKind('', true)).toBe('local');
    expect(selectCoachKind('LLM', false)).toBe('llm');
    expect(selectCoachKind('bogus', true)).toBe('local');
  });

  it('gates optional external voice on explicit provider, consent, sync and backend URL', () => {
    const ok = { requested: 'external', externalVoiceConsent: true, syncEnabled: true, hasBaseUrl: true };
    expect(isExternalVoiceAllowed(ok)).toBe(true);
    expect(isExternalVoiceAllowed({ ...ok, requested: 'device' })).toBe(false);
    expect(isExternalVoiceAllowed({ ...ok, externalVoiceConsent: false })).toBe(false);
    expect(isExternalVoiceAllowed({ ...ok, syncEnabled: false })).toBe(false);
    expect(isExternalVoiceAllowed({ ...ok, hasBaseUrl: false })).toBe(false);
  });
});
