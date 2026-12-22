import React from 'react';
import { Redirect } from 'expo-router';
import { useApp } from '@/providers/AppProviders';
import { FullScreenLoading } from './_layout';

export default function Index() {
  const app = useApp();
  if (!app.ready) return <FullScreenLoading />;
  if (app.fatalError) {
    return (
      <Redirect
        href={{ pathname: '/onboarding', params: { storageError: app.fatalError } }}
      />
    );
  }
  if (!app.profile?.consentVersion) return <Redirect href="/onboarding" />;
  return <Redirect href="/(tabs)/train" />;
}
