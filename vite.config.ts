import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: at('src/web'),
  plugins: [react(), tailwindcss()],
  build: {
    outDir: at('dist/web'),
    emptyOutDir: true,
    license: { fileName: 'licenses.md' },
    rollupOptions: { input: { laptop: at('src/web/index.html'), phone: at('src/web/m/index.html') } },
  },
});
