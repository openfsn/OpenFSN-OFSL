// 编译器共享小工具：保留当前脚本已有行为的语义小函数，避免在分层模块间重复逻辑。
export function parseTags(text) {
  const tags = new Map();
  for (const match of text.matchAll(/@([A-Za-z0-9_.]+)\s+([^\r\n*]+)/g)) {
    const key = match[1];
    const value = match[2].trim();
    const values = tags.get(key) ?? [];
    values.push(value);
    tags.set(key, values);
  }
  return tags;
}

export function toPascalCase(value) {
  return value
    .split('_')
    .map((part) => `${part[0].toUpperCase()}${part.slice(1)}`)
    .join('');
}

export function isSortedUnique(values) {
  return values.every((value, index) => index === 0 || values[index - 1] < value);
}
