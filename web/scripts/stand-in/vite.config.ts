import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { answer } from './server.mjs';

const here = (file: string) => fileURLToPath(new URL(file, import.meta.url));

export default defineConfig({
  root: here('../..'),
  cacheDir: here('../../node_modules/.vite-stand-in'),
  plugins: [
    react(),
    tailwindcss(),
    VitePWA(),
    {
      name: 'diary-stand-in',
      enforce: 'pre',
      resolveId: (id, from) => (/\/sync$/.test(id) && !from?.includes('stand-in') ? here('sync.ts') : null),
      configureServer: (server) => { server.middlewares.use(answer); },
      configurePreviewServer: (server) => { server.middlewares.use(answer); },
    },
  ],
  build: { outDir: here('../../node_modules/.stand-in-dist'), emptyOutDir: true },
  server: { port: 3014, strictPort: true },
  preview: { port: 3014, strictPort: true },
});
