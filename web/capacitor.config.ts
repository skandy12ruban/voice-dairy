import type { CapacitorConfig } from '@capacitor/cli';

// The Android and iOS apps wrap this same web build (dist/). Their API server is set with VITE_API_URL at build time.
const config: CapacitorConfig = {
  appId: 'com.company.voicediary', // permanent once published to a store
  appName: 'Voice Diary',
  webDir: 'dist',
  backgroundColor: '#F7F4FF', // matches the page, so there is no white flash before it paints
  plugins: {
    SystemBars: { initialViewportFitValueHint: 'cover' }, // index.html uses viewport-fit=cover; avoids a layout jump on start
  },
};

export default config;
