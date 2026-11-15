import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  // Vite serves files from inside frontend/ only. One test reads the proxy's
  // settings in the repository's nginx/ folder, and one the deployment guide
  // in docs/, whose sections the Admin Panel links to, so those two folders
  // are allowed too. The roll of an installed game system's sheet finds its
  // dice's placeholders as the server's package reader does, and its test
  // reads the reader's file, so that reader's folder is allowed as well.
  server: {
    fs: {
      allow: [
        import.meta.dirname,
        path.resolve(import.meta.dirname, '../nginx'),
        path.resolve(import.meta.dirname, '../docs'),
        path.resolve(import.meta.dirname, '../backend/src/validators/systemPackage'),
      ],
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // e2e/ holds the Playwright smoke tests, which run in a real browser
    // against a running instance (npm run test:e2e), not here.
    exclude: [...configDefaults.exclude, 'e2e/**'],
    // Vitest hands a test an empty string for any stylesheet it imports,
    // `?raw` included. The bundled font stylesheet is read as text by
    // src/__tests__/fonts.test.ts, which checks every file it names, and
    // index.css by src/__tests__/reducedMotion.test.tsx, which checks its
    // reduce motion rules. No test imports either one as a stylesheet. Every
    // stylesheet, the ones in src/styles too, is read by
    // src/styles/__tests__/rgbChannelVariables.test.ts, and Tailwind's own
    // theme.css by src/constants/__tests__/layout.test.ts, for the lg
    // breakpoint the narrow layout's query must agree with.
    css: {
      include: [/src\/assets\/fonts\/fonts\.css/, /src\/index\.css/, /src\/styles\/[^/]+\.css/, /node_modules\/tailwindcss\/theme\.css/],
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/**/*.spec.{ts,tsx}',
        'src/test/**',
        'src/main.tsx',
        'src/vite-env.d.ts',
      ],
    },
  },
});
