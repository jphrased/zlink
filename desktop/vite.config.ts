import { cpSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// Studio imports the phone's shared maths straight from ../packages/telemetry-core (one source of truth).
const core = fileURLToPath(new URL('../packages/telemetry-core/src', import.meta.url));

export default defineConfig({
  plugins: [react(), {
    name: 'offline-viewer',
    configResolved(config) {
      cpSync(fileURLToPath(new URL('../shared/viewer', import.meta.url)), config.publicDir + '/viewer', { recursive: true });
    },
  }],
  resolve: { alias: { '@core': core } },
  clearScreen: false,
  server: { port: 1420, strictPort: true, fs: { allow: ['..'] } },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: { target: 'es2022', outDir: 'dist', chunkSizeWarningLimit: 2000 },
});
