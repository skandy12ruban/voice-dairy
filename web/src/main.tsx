import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { useAppLocked } from './lib/appLock';
import { useAppState } from './lib/store';
import { startSync } from './lib/sync';
import { PrivacyChoice } from './screens/PrivacyChoice';
import '@fontsource/plus-jakarta-sans/latin-400.css';
import '@fontsource/plus-jakarta-sans/latin-500.css';
import '@fontsource/plus-jakarta-sans/latin-600.css';
import '@fontsource/plus-jakarta-sans/latin-700.css';
import '@fontsource/plus-jakarta-sans/latin-800.css';
import '@fontsource/noto-sans-tamil/tamil-400.css';
import '@fontsource/noto-sans-tamil/tamil-500.css';
import '@fontsource/noto-sans-tamil/tamil-600.css';
import '@fontsource/noto-sans-tamil/tamil-700.css';
import '@fontsource/kalam/latin-400.css';
import './index.css';

// The native apps ship their files inside the app; a service worker there would only serve stale copies after an update.
if (!Capacitor.isNativePlatform()) registerSW({ immediate: true });
// Android back button: back through the app's screens (hash routes), and leave the app from the first one.
if (Capacitor.isNativePlatform()) void NativeApp.addListener('backButton', ({ canGoBack }) => (canGoBack ? history.back() : void NativeApp.exitApp()));

startSync();

function FirstChoice() {
  const { privacy, onboarded } = useAppState().settings;
  return useAppLocked() || privacy || !onboarded ? <App /> : <PrivacyChoice />; // new people choose it during onboarding
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <FirstChoice />
  </StrictMode>,
);
