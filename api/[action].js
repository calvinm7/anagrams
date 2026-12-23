import path from 'node:path';
import { createApp } from '../src/app.js';
import { loadDictionary } from '../src/dictionary.js';
import { RedisStore } from '../src/store.js';

const url = process.env.REDIS_URL ?? process.env.KV_URL;
const dict = loadDictionary(path.join(process.cwd(), 'data'));

// A lost connection may only be noticed when its stream ends, so end them often; the page reconnects by itself.
export default url
  ? createApp({ store: new RedisStore(url), dict, streamMs: 30000 })
  : (req, res) => res.writeHead(503, { 'Content-Type': 'application/json' }).end('{"error":"The game has no database connected yet."}');
