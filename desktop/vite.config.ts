import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// Studio imports the phone's shared maths straight from ../packages/telemetry-core (one source of truth).
const core = fileURLToPath(new URL('../packages/telemetry-core/src', import.meta.url));

let building = false;

export default defineConfig({
  plugins: [react(), {
    // Offline 3D twin: build the RZ34 studio bundle (../shared/showroom/release.mjs, the same one the phone app
    // ships) and mirror it into public/viewer for `vite` and `vite build`,
    // so /viewer/zlink-viewer.html?embed=1 resolves from Studio itself (dev server and tauri.localhost alike).
    name: 'offline-viewer',
    configResolved(config) {
      building = config.command === 'build';
      const out = config.publicDir + '/viewer';
      rmSync(out, { recursive: true, force: true }); // drop files that were removed from the bundle
      execFileSync(process.execPath, [fileURLToPath(new URL('../shared/showroom/release.mjs', import.meta.url))], { stdio: 'inherit' });
      cpSync(fileURLToPath(new URL('../shared/showroom/app', import.meta.url)), out, { recursive: true });
    },
    // a build without the viewer must fail here, not show an empty stage on Jay's PC
    closeBundle() {
      if (!building) return;
      for (const f of ['zlink-viewer.html', 'zlink_nissan_z.glb', 'viewer.js', 'studio.js', 'xray.glb', 'three.module.js']) {
        if (!existsSync(fileURLToPath(new URL(`./dist/viewer/${f}`, import.meta.url)))) throw new Error(`offline viewer missing from dist: viewer/${f}`);
      }
    },
  }],
  resolve: { alias: { '@core': core } },
  clearScreen: false,
  server: { port: 1420, strictPort: true, fs: { allow: ['..'] } },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: { target: 'es2022', outDir: 'dist', chunkSizeWarningLimit: 2000 },
});
