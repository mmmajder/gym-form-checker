import React, { useState } from 'react';
import { View } from 'react-native';
import { Stack, router } from 'expo-router';
import { AppText, Button } from '@/components/ui';
import { useApp } from '@/providers/AppProviders';
import { colors, spacing } from '@/theme/tokens';

export default function CameraTest() {
  const { pose } = useApp();
  const [active, setActive] = useState(false);
  const [message, setMessage] = useState(
    'Allow camera access to see your pose. Video stays on this device.',
  );
  const Camera = pose.CameraView;
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, padding: spacing.lg, gap: spacing.md }}>
      <Stack.Screen options={{ title: 'Camera test' }} />
      <AppText>{message}</AppText>
      {active && (
        <Camera
          active
          style={{ flex: 1, backgroundColor: 'black' }}
          exercise="BACK_SQUAT"
          side="LEFT"
          onStatus={() => setMessage('Camera ready. Step into view.')}
          onRawFrame={({ landmarks }) =>
            setMessage(landmarks.length ? 'Pose detected' : 'Camera ready. Step into view.')
          }
          onError={(error) => {
            setActive(false);
            setMessage(error);
          }}
        />
      )}
      <Button
        title={active ? 'Stop camera' : 'Start camera'}
        onPress={() => {
          setMessage(active ? 'Camera stopped' : 'Opening camera and loading MediaPipe…');
          setActive(!active);
        }}
      />
      <Button title="Back to app" variant="secondary" onPress={() => router.replace('/')} />
    </View>
  );
}
