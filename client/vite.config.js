import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the browser talks to Vite (port 5173), which forwards API calls to Express.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:4000',
      '/health': 'http://localhost:4000',
    },
  },
  // Tests cover plain logic (API client, formatting), so no browser environment is needed.
  test: {
    environment: 'node',
    include: ['src/**/*.test.js'],
  },
});
