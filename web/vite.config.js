import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
export default defineConfig({
    plugins: [
        react(),
        tailwindcss(),
        VitePWA({
            registerType: 'autoUpdate',
            includeAssets: ['icon.svg'],
            manifest: {
                name: 'Voice Diary',
                short_name: 'Voice Diary',
                description: 'Preserve your special moments simply by speaking.',
                theme_color: '#5B2EE5',
                background_color: '#F7F4FF',
                display: 'standalone',
                start_url: '/',
                icons: [
                    { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
                    { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
                    { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
                ],
            },
            workbox: { navigateFallbackDenylist: [/^\/api/] },
        }),
    ],
    server: { proxy: { '/api': 'http://localhost:8000' } },
});
