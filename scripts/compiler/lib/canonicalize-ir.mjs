// IRCanonicalize：递归 key 排序（除 functions 下方法顺序），保持数组与语义顺序。
export function canonicalizeIr(value, path = []) {
  if (Array.isArray(value)) {
    return value.map((item, index) => canonicalizeIr(item, [...path, String(index)]));
  }
  if (!value || typeof value !== 'object') {
    return value;
  }

  const out = {};
  const preserveDeclaredOrder = path.at(-1) === 'functions';
  const keys = preserveDeclaredOrder ? Object.keys(value) : Object.keys(value).sort();
  for (const key of keys) {
    out[key] = canonicalizeIr(value[key], [...path, key]);
  }
  return out;
}
