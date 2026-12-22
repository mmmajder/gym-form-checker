import { requireNativeViewManager } from 'expo-modules-core';
import { Platform } from 'react-native';
import type { ComponentType } from 'react';
import type { NativePoseCameraViewProps } from './PoseCamera.types';

/**
 * Native view manager adapter. The native view class is `PoseCameraView` on
 * both iOS (Swift) and Android (Kotlin) and is registered by the local
 * `pose-camera` Expo module.
 *
 * Kept in its own file so non-native tests can import the JS module contract
 * without loading the native view registry.
 */
let cachedView: ComponentType<NativePoseCameraViewProps> | null = null;
let resolutionAttempted = false;

export function getNativePoseCameraView(): ComponentType<NativePoseCameraViewProps> | null {
  if (Platform.OS === 'web') return null;
  if (resolutionAttempted) return cachedView;
  resolutionAttempted = true;
  try {
    cachedView = requireNativeViewManager<NativePoseCameraViewProps>('PoseCamera', 'PoseCameraView');
  } catch {
    cachedView = null;
  }
  return cachedView;
}
