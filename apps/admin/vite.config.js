import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  optimizeDeps: {
    // This private workspace package stays at version 0.0.0, so edits to its
    // CommonJS entry do not change Vite's lockfile/config cache key.
    force: true,
    include: ['@wecooked/contracts'],
  },
  build: {
    rollupOptions: {
      input: {
        admin: resolve(import.meta.dirname, 'index.html'),
        staffShellPrototype: resolve(import.meta.dirname, 'staff-shell-prototype.html'),
      },
    },
    commonjsOptions: {
      include: [
        /node_modules/,
        /packages[\\/]contracts[\\/]/,
      ],
    },
  },
});
