import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import type { NativePoseCameraModule } from './PoseCamera.types';

/**
 * Returns the native module when the app was built as a development build with
 * the local `pose-camera` module linked. Returns null on web, in Expo Go, in
 * Jest, or if a build omitted the module — callers must show an explicit
 * "native module unavailable" state and offer manual logging, never fall back
 * to synthetic data silently.
 */
const nativeModule = Platform.OS === 'web' ? null : requireOptionalNativeModule<NativePoseCameraModule>('PoseCamera');

export default nativeModule;

export function isNativePoseAvailable(): boolean {
  try {
    return nativeModule != null;
  } catch {
    return false;
  }
}
