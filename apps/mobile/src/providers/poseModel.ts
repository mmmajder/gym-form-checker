import { Asset } from 'expo-asset';

let cachedModelPath: string | null = null;

/**
 * Resolves the Metro-bundled `pose_landmarker_lite.task` asset to a readable
 * local file path (decoded, without `file://`) for the native module.
 */
export async function resolvePoseModelPath(): Promise<string> {
  if (cachedModelPath) return cachedModelPath;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const moduleId = require('../../assets/models/pose_landmarker_lite.task') as number;
  const asset = Asset.fromModule(moduleId);
  if (!asset.downloaded || !asset.localUri) {
    await asset.downloadAsync();
  }
  const raw = asset.localUri ?? asset.uri;
  const path = decodeURIComponent(raw.replace(/^file:\/\//, ''));
  cachedModelPath = path;
  return path;
}

export function resetPoseModelPathCacheForTests(): void {
  cachedModelPath = null;
}
