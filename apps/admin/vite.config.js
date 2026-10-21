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
      output: {
        // Heavy libraries get their own cacheable files so the app code stays small
        // and a code change does not make people re-download charts or React.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\/](recharts|d3-[^\/]+|victory-vendor|internmap|decimal.js-light|recharts-scale)[\/]/.test(id)) return 'charts';
          if (/[\/](react|react-dom|scheduler)[\/]/.test(id)) return 'react';
          if (/[\/]lucide-react[\/]/.test(id)) return 'icons';
          return undefined;
        },
      },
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
