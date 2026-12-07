import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the browser talks only to the Vite server; API calls are forwarded to the backend,
// so cookies stay same-origin and no CORS setup is needed.
const API = process.env.VITE_DEV_API || 'http://localhost:3000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': API,
      '^/img/': API,
      '^/e/': API // share links: the backend serves the link preview, then sends people to /event/<id>
    }
  },
  build: { outDir: 'dist', sourcemap: false }
});
