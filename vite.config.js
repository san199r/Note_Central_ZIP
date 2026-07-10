import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  base: '/NoteCentral/',
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        admin: resolve(__dirname, 'admin.html')
      }
    }
  }
});
