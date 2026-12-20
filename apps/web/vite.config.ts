import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// CourtPulse MV demo: one self-contained index.html with the sample-data backend built in.
// It runs from any static host, a file share, or a sandboxed frame.
export default defineConfig({
  base: './',
  plugins: [react(), viteSingleFile()],
  resolve: { alias: [{ find: /^@\//, replacement: path.join(__dirname, '/') }] },
  server: { port: 3000 },
  preview: { port: 3000 },
  build: { outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 100_000_000, chunkSizeWarningLimit: 5000 },
});
