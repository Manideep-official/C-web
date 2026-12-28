import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    const backendUrl = env.VITE_BACKEND_URL || 'http://localhost:3000';
    const proxyPaths = [
      '/auth',
      '/bootstrap',
      '/users',
      '/students',
      '/certificates',
      '/uploads',
      '/upload',
      '/b2',
      '/admin',
      '/verify',
      '/health',
    ];
    const proxyConfig: Record<string, any> = {
      '/api-proxy': {
        target: backendUrl,
        changeOrigin: true,
        secure: false,
        rewrite: (p: string) => p.replace(/^\/api-proxy/, ''),
      },
      '/socket.io': {
        target: backendUrl,
        changeOrigin: true,
        secure: false,
        ws: true,
      },
    };
    for (const p of proxyPaths) {
      proxyConfig[p] = {
        target: backendUrl,
        changeOrigin: true,
        secure: false,
      };
    }

    return {
      server: {
        port: 5173,
        host: '0.0.0.0',
        proxy: proxyConfig,
      },
      plugins: [react()],
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
