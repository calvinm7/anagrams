// Where rooms live. Both stores save only if nobody else saved first, then announce the change.
const TTL_SECONDS = 3 * 60 * 60;

export class MemoryStore {
  #rooms = new Map();
  #listeners = new Map();

  async load(code) { return this.#rooms.get(code)?.saved ?? null; }

  async save(code, version, saved, message) {
    if ((this.#rooms.get(code)?.version ?? 0) !== version) return false;
    this.#rooms.set(code, { version: version + 1, saved, at: Date.now() });
    for (const [key, r] of this.#rooms) if (Date.now() - r.at > TTL_SECONDS * 1000) this.#rooms.delete(key);
    this.#listeners.get(code)?.(message);
    return true;
  }

  async subscribe(code, listener) { this.#listeners.set(code, listener); }
  async unsubscribe(code) { this.#listeners.delete(code); }
}

const SAVE = `
local current = redis.call('GET', KEYS[1])
local version = current and cjson.decode(current).version or 0
if version ~= tonumber(ARGV[1]) then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
redis.call('PUBLISH', KEYS[1], ARGV[4])
return 1`;

export class RedisStore {
  #ready;
  constructor(url) { this.url = url; }

  #connect() {
    return this.#ready ??= (async () => {
      const { createClient } = await import('redis');
      const client = createClient({ url: this.url });
      const subscriber = client.duplicate();
      for (const c of [client, subscriber]) c.on('error', e => console.error('redis:', e.message));
      await Promise.all([client.connect(), subscriber.connect()]);
      return { client, subscriber };
    })().catch(e => { this.#ready = null; throw e; });
  }

  async load(code) { return (await this.#connect()).client.get(`anagrams:${code}`); }

  async save(code, version, saved, message) {
    const { client } = await this.#connect();
    return await client.eval(SAVE, { keys: [`anagrams:${code}`], arguments: [String(version), saved, String(TTL_SECONDS), message] }) === 1;
  }

  async subscribe(code, listener) { await (await this.#connect()).subscriber.subscribe(`anagrams:${code}`, listener); }
  async unsubscribe(code) { await (await this.#connect()).subscriber.unsubscribe(`anagrams:${code}`); }
}
