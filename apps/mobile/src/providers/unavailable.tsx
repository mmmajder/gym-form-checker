import React from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors } from '@/theme/tokens';
import type { PoseProvider } from './types';

export function createUnavailablePoseProvider(reason: string): PoseProvider {
  const CameraView = (props: { style?: StyleProp<ViewStyle> }) => (
    <View style={[{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 }, props.style]}>
      <Text style={{ color: colors.warning, textAlign: 'center' }}>{reason}</Text>
    </View>
  );
  return {
    kind: 'real',
    label: 'Pose unavailable',
    CameraView: CameraView as never,
    async requestCameraPermission() {
      return 'unavailable';
    },
    async analyzeVideo() {
      throw new Error(reason);
    },
  };
}
