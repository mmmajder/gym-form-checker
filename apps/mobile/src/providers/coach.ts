import type { CoachRequest, CoachResponse } from '@asc/contracts';
import { describeApiError, type ApiClient } from '@/services/apiClient';
import { answerLocally, LOCAL_COACH_LIMITATION } from '@/services/localCoach';
import type { CoachProvider } from './types';

export type CoachProviderConfig = {
  kind: 'local' | 'llm';
  apiClient: ApiClient | null;
  aiConsent: boolean;
  syncEnabled: boolean;
};

/**
 * Coach provider: deterministic offline answers by default. When the optional
 * LLM mode is selected, only the minimized, user-confirmed structured context
 * is sent to the local backend; on any failure the app immediately answers
 * offline and prefixes the response with the limitation.
 */
export function createCoachProvider(config: CoachProviderConfig): CoachProvider {
  if (config.kind !== 'llm' || !config.aiConsent || !config.syncEnabled || !config.apiClient) {
    return {
      kind: 'local',
      async ask(request: CoachRequest): Promise<CoachResponse> {
        return answerLocally(request);
      },
    };
  }
  const client = config.apiClient;
  return {
    kind: 'llm',
    async ask(request: CoachRequest): Promise<CoachResponse> {
      try {
        const response = await client.coach(request);
        return response;
      } catch (error) {
        const local = answerLocally(request);
        return {
          ...local,
          limitation: `Remote coach unavailable (${describeApiError(error)}). ${LOCAL_COACH_LIMITATION}`,
        };
      }
    },
  };
}
