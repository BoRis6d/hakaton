import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { api } from './api.mjs';

try {
  const env = await readFile(resolve(fileURLToPath(new URL('.env', import.meta.url))), 'utf8');
  for (const line of env.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
} catch (error) { if (error.code !== 'ENOENT') throw error; }

// Reuses GeoRescate's validated incident, weather and wind services.
const root = resolve(fileURLToPath(new URL('public/', import.meta.url)));
const boundary = JSON.parse(await readFile(resolve(root, 'data/cercado.geojson'), 'utf8'));
const mime = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'application/javascript; charset=utf-8', '.json':'application/json', '.geojson':'application/geo+json', '.svg':'image/svg+xml', '.png':'image/png' };

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      const init = { method: req.method, headers: req.headers };
      if (!['GET', 'HEAD'].includes(req.method)) {
        init.body = Readable.toWeb(req);
        init.duplex = 'half';
      }
      const result = await api(new Request(url, init), boundary);
      res.writeHead(result.status, Object.fromEntries(result.headers));
      res.end(Buffer.from(await result.arrayBuffer()));
      return;
    }
    const name = decodeURIComponent(url.pathname) === '/' ? 'index.html' : decodeURIComponent(url.pathname).slice(1);
    const path = resolve(root, name);
    if (!path.startsWith(root + sep) && path !== root) { res.writeHead(403).end(); return; }
    const file = await readFile(path);
    res.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream', 'X-Content-Type-Options':'nosniff' });
    res.end(file);
  } catch { res.writeHead(404).end('No encontrado'); }
}).listen(Number(process.env.PORT) || 4174, '0.0.0.0', () => console.log(`Hakaton · Alerta Cercado: http://localhost:${Number(process.env.PORT) || 4174}`));
