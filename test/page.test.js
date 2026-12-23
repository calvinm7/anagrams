import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';

test('the page scripts have no syntax errors', () => {
  const dir = new URL('../public/', import.meta.url);
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) new vm.Script(fs.readFileSync(new URL(f, dir), 'utf8'), { filename: f });
});
