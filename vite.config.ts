import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

/**
 * GitHub Pages serves project sites from `/<repo-name>/`, so the asset base has
 * to match. Locally (and on any root-hosted deploy) we want a plain `/`.
 * CI sets BASE_PATH explicitly; everything else falls back to root.
 */
const base = process.env.BASE_PATH ?? '/';

export default defineConfig({
  base,
  plugins: [tailwindcss()],
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: true,
  },
  server: {
    port: 5173,
    open: true,
  },
});
