import { useMemo } from 'react';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { File } from 'expo-file-system';
import type { ApiClient } from '@/services/apiClient';
import type { SpeechInput, SpeechInputStatus } from './types';
import { getSharedCuePlayer } from './cuePlayer';

export type SpeechInputOptions = {
  externalEnabled: boolean;
  apiClient: ApiClient | null;
};

/**
 * External speech-to-text is optional and separately consented. When enabled
 * it records a short push-to-talk clip with expo-audio, stops/ducks cue
 * playback first (half duplex), sends the clip to the configured backend
 * `/v1/voice/stt`, and returns the transcript. No audio is stored locally
 * beyond the temporary recording file, which is deleted after upload.
 */
export function useSpeechInput(options: SpeechInputOptions): SpeechInput {
  const recorder = useAudioRecorder(RecordingPresets.LOW_QUALITY);
  return useMemo<SpeechInput>(() => {
    const disabledStatus: SpeechInputStatus = {
      available: false,
      mode: 'none',
      reason:
        'Voice input is not enabled. Voice commands work through the device keyboard dictation or typed commands; optional external speech needs the local backend, VOICE_PROVIDER=external and separate audio consent in Settings.',
    };
    if (!options.externalEnabled || !options.apiClient) {
      return {
        async status() {
          return disabledStatus;
        },
        async start() {
          throw new Error('Speech input is not configured.');
        },
        async stopAndTranscribe() {
          throw new Error('Speech input is not configured.');
        },
        async cancel() {},
      };
    }
    const client = options.apiClient;
    let recording = false;
    return {
      async status() {
        try {
          const perm = await requestRecordingPermissionsAsync();
          if (!perm.granted) {
            return { available: false, mode: 'none', reason: 'Microphone permission was not granted.' };
          }
          return { available: true, mode: 'external' };
        } catch {
          return { available: false, mode: 'none', reason: 'Recording is unavailable on this device.' };
        }
      },
      async start() {
        if (recording) return;
        const perm = await requestRecordingPermissionsAsync();
        if (!perm.granted) throw new Error('Microphone permission is required for voice input.');
        // Half-duplex: stop any cue speech before opening the microphone.
        getSharedCuePlayer().stopAll();
        try {
          await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        } catch {
          /* keep going if audio mode is unsupported */
        }
        await recorder.prepareToRecordAsync();
        recorder.record();
        recording = true;
      },
      async stopAndTranscribe() {
        if (!recording) throw new Error('Voice input is not recording.');
        recording = false;
        await recorder.stop();
        const uri = recorder.uri;
        try {
          await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        } catch {
          /* ignore */
        }
        if (!uri) throw new Error('No audio was captured.');
        const file = new File(uri);
        const base64 = await file.base64();
        try {
          const text = await client.stt(base64, 'audio/m4a');
          return { text, source: 'external' as const };
        } finally {
          try {
            if (file.exists) file.delete();
          } catch {
            /* best effort */
          }
        }
      },
      async cancel() {
        if (!recording) return;
        recording = false;
        try {
          await recorder.stop();
        } catch {
          /* ignore */
        }
      },
    };
  }, [options.externalEnabled, options.apiClient, recorder]);
}
