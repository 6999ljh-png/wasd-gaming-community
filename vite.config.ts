import { defineConfig, type UserConfig } from 'vite';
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

// Fast Refresh needs the SWC native library only during development.
// Production uses Vite's built-in JSX transform on both build providers.
export default defineConfig(async ({ command }): Promise<UserConfig> => ({
  esbuild: command === 'build' ? {
    jsx: 'automatic',
    jsxImportSource: 'react',
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: true } },
  } : undefined,
  plugins: [command === 'serve' ? (await import('@vitejs/plugin-react-swc')).default() : null, notices(), {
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
          react: ['react', 'react-dom', '@radix-ui/react-dialog'],
          games: ['./src/utils/catalog.json', './src/utils/fields.json', './src/utils/ranks.json'],
        },
      },
    },
  },
  preview: { open: false },
  server: { port: 3000 },
}));
