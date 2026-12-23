import { defineConfig } from 'vitest/config';

// Logic that can run without a browser: storage, sync, geometry, formatting. No components.
export default defineConfig({
  define: { __BUILD_MARK__: '""' },
  test: { include: ['src/**/*.test.ts'], setupFiles: ['src/test/setup.ts'], restoreMocks: true, css: { include: [/\?raw$/] } },
});
