import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const rootPkg = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8')) as {
  version: string;
};
const appVersion = rootPkg.version;
const appShortVersion = appVersion.split('.').slice(0, 2).join('.');

export default defineConfig({
  base: './',
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_SHORT_VERSION__: JSON.stringify(appShortVersion),
  },
  server: {
    port: 5180,
    strictPort: true,
  },
});
