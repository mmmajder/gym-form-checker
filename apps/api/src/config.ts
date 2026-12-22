export type CoachProvider = 'local' | 'llm';
export type VoiceProvider = 'device' | 'external';

export type ApiConfig = {
  host: string;
  port: number;
  dbPath: string;
  mediaDir: string;
  /** Random development pairing token required in Authorization: Bearer <token>. */
  pairingToken: string;
  coachProvider: CoachProvider;
  /** When COACH_PROVIDER=llm: OpenAI-compatible endpoint, model and key. */
  llmBaseUrl: string;
  llmModel: string;
  llmApiKey: string | null;
  voiceProvider: VoiceProvider;
  voiceBaseUrl: string;
  voiceModelTts: string;
  voiceModelStt: string;
  voiceApiKey: string | null;
  syncEnabled: boolean;
  ttsEnabled: boolean;
  sttEnabled: boolean;
  rateLimitMax: number;
  coachRateLimitMax: number;
  coachTimeoutMs: number;
};

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

function int(value: string | undefined, fallback: number): number {
  const n = value === undefined ? NaN : Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const coachProvider: CoachProvider = env.COACH_PROVIDER === 'llm' ? 'llm' : 'local';
  const voiceProvider: VoiceProvider = env.VOICE_PROVIDER === 'external' ? 'external' : 'device';
  const llmApiKey = env.LLM_API_KEY?.trim() ? env.LLM_API_KEY.trim() : null;
  const voiceApiKey = env.VOICE_API_KEY?.trim() ? env.VOICE_API_KEY.trim() : null;
  const externalVoice = voiceProvider === 'external' && voiceApiKey !== null;
  return {
    host: env.HOST?.trim() || '127.0.0.1',
    port: int(env.PORT, 4000),
    dbPath: env.DB_PATH?.trim() || 'apps/api/data/api.sqlite',
    mediaDir: env.MEDIA_DIR?.trim() || 'apps/api/data/media',
    pairingToken: env.API_TOKEN?.trim() || '',
    coachProvider,
    llmBaseUrl: (env.LLM_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    llmModel: env.LLM_MODEL?.trim() || 'gpt-4.1-mini',
    llmApiKey,
    voiceProvider,
    voiceBaseUrl: (env.VOICE_BASE_URL?.trim() || env.LLM_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    voiceModelTts: env.VOICE_MODEL_TTS?.trim() || 'gpt-4o-mini-tts',
    voiceModelStt: env.VOICE_MODEL_STT?.trim() || 'gpt-4o-mini-transcribe',
    voiceApiKey,
    syncEnabled: bool(env.SYNC_ENABLED, false),
    ttsEnabled: externalVoice,
    sttEnabled: externalVoice,
    rateLimitMax: int(env.RATE_LIMIT_MAX, 300),
    coachRateLimitMax: int(env.COACH_RATE_LIMIT_MAX, 30),
    coachTimeoutMs: int(env.COACH_TIMEOUT_MS, 12_000),
  };
}
