import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: { input: ['index.html', 'login-confirm.html'] },
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
  },
});
