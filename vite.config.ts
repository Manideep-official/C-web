import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    const backendUrl = env.VITE_BACKEND_URL || 'http://localhost:3000';
    return {
      server: {
        port: 5173,
        host: '0.0.0.0',
        proxy: {
          '/api-proxy': {
            target: backendUrl,
            changeOrigin: true,
            secure: false,
            headers: { 'ngrok-skip-browser-warning': 'true' },
            rewrite: (path: string) => path.replace(/^\/api-proxy/, ''),
          },
          '/socket.io': {
            target: backendUrl,
            changeOrigin: true,
            secure: false,
            ws: true,
            headers: { 'ngrok-skip-browser-warning': 'true' },
          },
          '/sync': {
            target: backendUrl,
            changeOrigin: true,
            secure: false,
            headers: { 'ngrok-skip-browser-warning': 'true' },
          },
          '/upload': {
            target: backendUrl,
            changeOrigin: true,
            secure: false,
            headers: { 'ngrok-skip-browser-warning': 'true' },
          },
          '/auth': {
            target: backendUrl,
            changeOrigin: true,
            secure: false,
            headers: { 'ngrok-skip-browser-warning': 'true' },
          },
          '/admin': {
            target: backendUrl,
            changeOrigin: true,
            secure: false,
            headers: { 'ngrok-skip-browser-warning': 'true' },
          },
        },
      },
      plugins: [react()],
      define: {
        'process.env.API_KEY': JSON.stringify(env.GEMINI_API_KEY),
        'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY)
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
