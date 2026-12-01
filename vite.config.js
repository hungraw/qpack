import { defineConfig } from 'vite';

// The chain's REST API sends no CORS headers; in dev /lcd goes straight to it, in production through the relay.
export default defineConfig({
  server: { port: 5173, proxy: { '/lcd': { target: 'https://api-testnet.qore.host', changeOrigin: true, rewrite: (p) => p.replace(/^\/lcd/, '') } } },
});
