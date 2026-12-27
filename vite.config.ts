import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

const WORKER_BUILD_BACKEND_KEYS = [
  'EXPRESS_BACKEND_URL',
  'VITE_EXPRESS_BACKEND_URL',
  'API_BACKEND_URL',
  'BACKEND_API_URL',
  'BACKEND_URL',
  'CALENDAR_BACKEND_URL',
  'EXPRESS_API_URL',
] as const;

function sanitizeBuildEnvUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/^['"]+|['"]+$/g, '').trim();
  if (!cleaned || /^MY_[A-Z0-9_]+$/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export default defineConfig(({mode}) => {
  const fileEnv = loadEnv(mode, process.cwd(), '');
  const mergedEnv: Record<string, string | undefined> = {
    ...fileEnv,
    ...process.env,
  };

  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }

          // Persist Cloudflare Build variables (e.g. EXPRESS_BACKEND_URL) for Worker runtime fallback
          // when variables were configured under Settings -> Builds -> Build variables.
          // Never include secrets or APP_URL here; src/worker.ts blocks external requests to this file.
          if (fs.existsSync(distDir)) {
            const workerEnvPayload: Record<string, string> = {};
            for (const key of WORKER_BUILD_BACKEND_KEYS) {
              const cleaned = sanitizeBuildEnvUrl(mergedEnv[key]);
              if (cleaned) {
                workerEnvPayload[key] = cleaned;
              }
            }
            if (Object.keys(workerEnvPayload).length > 0) {
              fs.writeFileSync(
                path.join(distDir, '__ta360_worker_env.json'),
                JSON.stringify(workerEnvPayload),
                'utf8'
              );
            }
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
