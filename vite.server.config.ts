import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Everything the CLI needs goes into a few files. Loading hundreds of small
// ones from node_modules made each start take seconds on Windows.
export default defineConfig({
  publicDir: false,
  ssr: {
    noExternal: true,
    // Uses octal escapes, which are not allowed in a bundled ES module.
    external: ['qrcode-terminal'],
    target: 'node',
  },
  build: {
    ssr: at('src/server/cli.ts'),
    outDir: at('dist/server'),
    emptyOutDir: true,
    target: 'node20',
    minify: false,
    license: { fileName: 'licenses.md' },
  },
});
