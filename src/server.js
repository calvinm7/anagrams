import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { loadDictionary } from './dictionary.js';
import { MemoryStore, RedisStore } from './store.js';

// Runs the whole game on this computer. The hosted version uses api/[action].js instead.
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '127.0.0.1';
const FILES = { '/app.js': 'text/javascript', '/layout.js': 'text/javascript', '/speech.js': 'text/javascript', '/style.css': 'text/css' };

const dict = loadDictionary(path.join(ROOT, 'data'));
const lan = Object.values(os.networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal)?.address;
const shareOrigin = HOST === '0.0.0.0' && lan ? `http://${lan}:${PORT}` : null;
const store = process.env.REDIS_URL ? new RedisStore(process.env.REDIS_URL) : new MemoryStore();
const handle = createApp({ store, dict, shareOrigin });

http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (pathname.startsWith('/api/')) return handle(req, res);
  const isPage = pathname === '/' || /^\/r\/[A-Za-z]{4}$/.test(pathname);
  const type = isPage ? 'text/html' : FILES[pathname];
  if (!type) return res.writeHead(404).end('Not found.');
  res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache' });
  fs.createReadStream(path.join(ROOT, 'public', isPage ? 'index.html' : pathname)).pipe(res);
}).listen(PORT, HOST, () => {
  console.log(`Anagrams: http://localhost:${PORT}${shareOrigin ? `  (friends on your Wi-Fi: ${shareOrigin})` : ''}`);
  console.log(`${dict.size.toLocaleString()} words loaded`);
});
