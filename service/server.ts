// Runs the service on its own, serving the built viewer from dist/ as well: `npm run build && npm start`.
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { createService } from './api.ts';

const root = resolve(import.meta.dirname, '..');
const dist = join(root, 'dist');
const port = Number(process.env.PORT ?? 4321);
const host = process.env.HOST ?? '127.0.0.1';
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon',
};

const service = createService({ root });

async function serveStatic(path: string) {
  let file = normalize(join(dist, decodeURIComponent(path)));
  if (file !== dist && !file.startsWith(dist + sep)) return null;
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    return { body: await readFile(file), type: TYPES[extname(file)] ?? 'application/octet-stream' };
  } catch {
    return null;
  }
}

const server = createServer((req, res) => {
  service.handle(req, res, async () => {
    const found = await serveStatic(new URL(req.url ?? '/', 'http://localhost').pathname);
    if (!found) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      return res.end('Not found. Run npm run build first if dist/ is empty.');
    }
    res.writeHead(200, { 'content-type': found.type });
    res.end(found.body);
  });
});
server.listen(port, host, () => console.log(`Holoplane on http://${host}:${port}`));
const stop = () => { service.close(); server.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
