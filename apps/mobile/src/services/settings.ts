import * as SecureStore from 'expo-secure-store';
import { ApiClient, normalizeBaseUrl, type FetchLike } from './apiClient';
import type { AppProfile } from '@/db/repository';

const TOKEN_KEY = 'asc_pairing_token';

/**
 * The pairing token is kept in the OS keychain/keystore only (never SQLite,
 * never logs, never source). The base URL is non-secret and lives in profile.
 */
export async function getPairingToken(): Promise<string> {
  try {
    return (await SecureStore.getItemAsync(TOKEN_KEY)) ?? '';
  } catch {
    return '';
  }
}

export async function setPairingToken(token: string): Promise<void> {
  const trimmed = token.trim();
  try {
    if (trimmed.length === 0) await SecureStore.deleteItemAsync(TOKEN_KEY);
    else await SecureStore.setItemAsync(TOKEN_KEY, trimmed);
  } catch {
    /* secure store unavailable: backend features stay unconfigured */
  }
}

export async function clearPairingToken(): Promise<void> {
  await setPairingToken('');
}

export function createApiClientFromProfile(
  profile: Pick<AppProfile, 'apiBaseUrl'>,
  token: string,
  options: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): ApiClient {
  const normalized = normalizeBaseUrl(profile.apiBaseUrl);
  const baseUrl = normalized.ok ? normalized.url : profile.apiBaseUrl.trim().replace(/\/+$/, '');
  return new ApiClient({
    baseUrl,
    token,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });
}
