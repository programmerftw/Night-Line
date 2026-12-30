import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: { target: 'esnext', chunkSizeWarningLimit: 4000 }, // jolt is one big lazy chunk
  optimizeDeps: { include: ['jolt-physics'] },
});
