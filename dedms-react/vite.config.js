import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' plus hash routing: the built `dist/` folder works from any path on any static server.
export default defineConfig({
  plugins: [react()],
  base: './',
});
