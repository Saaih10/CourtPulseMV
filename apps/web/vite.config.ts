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
  // In real mode (VITE_BACKEND=real) /api goes to the Fastify API; in demo mode nothing leaves the page.
  // Files the test runner and tooling write must not reload the page in the middle of a test.
  server: { port: 3000, watch: { ignored: ['**/test-results/**', '**/playwright-report/**', '**/.impeccable/**', '**/dist/**', '**/e2e/**'] }, proxy: { '/api': { target: process.env.API_URL ?? 'http://127.0.0.1:4000', changeOrigin: false } } },
  preview: { port: 3000, proxy: { '/api': { target: process.env.API_URL ?? 'http://127.0.0.1:4000', changeOrigin: false } } },
  build: { outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 100_000_000, chunkSizeWarningLimit: 5000 },
});
