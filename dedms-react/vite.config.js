import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' plus hash routing: the built `dist/` folder works from any path on any static server.
export default defineConfig({
  plugins: [react()],
  base: './',
  // The backend (../dedms-server). One address for both, so its sign-in cookie works.
  server: { proxy: { '/api': 'http://127.0.0.1:8080' } },
});
