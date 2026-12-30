import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const scripts = Object.entries(packageJson.scripts ?? {});
const entriesByValue = new Map();

for (const [key, value] of scripts) {
  const keys = entriesByValue.get(value) ?? [];
  keys.push(key);
  entriesByValue.set(value, keys);
}

const duplicates = [...entriesByValue.entries()]
  .filter(([, keys]) => keys.length > 1)
  .map(([value, keys]) => ({ keys, value }));

if (duplicates.length > 0) {
  console.error('发现 package.json 中完全重复的 npm script：');
  for (const duplicate of duplicates) {
    console.error(`键: ${duplicate.keys.join(', ')}; 值: ${duplicate.value}`);
  }
}

assert.equal(
  duplicates.length,
  0,
  'package.json 的 npm script 值必须唯一；详细重复键和值见上方输出。',
);
