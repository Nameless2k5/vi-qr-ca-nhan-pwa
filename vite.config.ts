import { defineConfig } from 'vite';
import { cloudflare } from '@cloudflare/vite-plugin';

const isVercel = Boolean(process.env.VERCEL || process.env.BUILD_TARGET === 'vercel');

export default defineConfig({
  base: './',
  plugins: isVercel ? [] : [cloudflare()],
  publicDir: 'public',
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsDir: 'assets',
    emptyOutDir: true,
    sourcemap: true,
  },
});
