import { jsx as _jsx } from "react/jsx-runtime";
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './index.css';
// The native apps ship their files inside the app; a service worker there would only serve stale copies after an update.
if (!Capacitor.isNativePlatform())
    registerSW({ immediate: true });
// Android back button: back through the app's screens (hash routes), and leave the app from the first one.
if (Capacitor.isNativePlatform())
    void NativeApp.addListener('backButton', ({ canGoBack }) => (canGoBack ? history.back() : void NativeApp.exitApp()));
createRoot(document.getElementById('root')).render(_jsx(StrictMode, { children: _jsx(App, {}) }));
