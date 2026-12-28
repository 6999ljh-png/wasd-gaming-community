import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import path from 'node:path';
import { notices } from './runtime/licenses';
import { compilerOptions } from './tsconfig.json';

// The original design export includes imports like "sonner@2.0.3".
// Use the same aliases as TypeScript and let npm resolve the locked package.
const aliases = Object.fromEntries(
  Object.keys(compilerOptions.paths)
    .filter(key => /@\d/.test(key))
    .map(key => [key, key.slice(0, key.lastIndexOf('@'))]),
);

export default defineConfig({
  plugins: [react(), notices(), {
    name: 'wasd-build-revision',
    apply: 'build',
    transformIndexHtml() {
      const revision = process.env.GITHUB_SHA || '0'.repeat(40);
      if (revision && /^[a-f0-9]{40}$/.test(revision)) {
        return [{ tag: 'meta', attrs: { name: 'wasd-revision', content: revision } }];
      }
    },
  }],
  publicDir: 'src/public',
  resolve: { alias: { ...aliases, '@': path.resolve(__dirname, './src') } },
  build: {
    target: 'esnext',
    outDir: 'build',
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
        },
      },
    },
  },
  preview: { open: false },
  server: { port: 3000 },
});
