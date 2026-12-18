/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // Listen on the LAN too, so the native shell on a phone can load the dev server.
    host: true,
    port: 5173,
    proxy: {
      // Production Caddy sends /hello to the intro app; mirror that in local dev.
      '/hello': 'http://localhost:3100',
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
  },
});
