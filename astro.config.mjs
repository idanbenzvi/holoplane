import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import { createService } from './service/api.ts';

/** In development the service's API runs inside the dev server, under /api/. */
function service() {
  let root = process.cwd();
  return {
    name: 'holoplane-service',
    hooks: {
      'astro:config:done': ({ config }) => { root = fileURLToPath(config.root); },
      'astro:server:setup': ({ server }) => {
        const api = createService({ root });
        server.middlewares.use((req, res, next) => api.handle(req, res, next));
        server.httpServer?.once('close', () => api.close());
      },
    },
  };
}

export default defineConfig({
  integrations: [react(), service()],
  devToolbar: { enabled: false },
});
