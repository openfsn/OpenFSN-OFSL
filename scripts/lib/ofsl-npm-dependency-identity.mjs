export function isOfslDependencyName(name) {
  return name === '@openfsn/ofstd' || name.startsWith('@openfsn/ofsl-');
}

// npm: 协议大小写不敏感；只提取 registry 别名的目标包名，不解析或改写版本。
export function classifyOfslNpmAlias(spec) {
  if (!/^npm:/iu.test(spec)) return 'none';
  const target = /^(@[A-Za-z0-9._~!'()*-]+\/[A-Za-z0-9._~!'()*-]+|[A-Za-z0-9._~!'()*-]+)(?:@[^@/:\\\r\n]*)?$/u.exec(spec.slice(4));
  if (!target || /^[._]/u.test(target[1])) return 'invalid';
  return isOfslDependencyName(target[1].toLowerCase()) ? 'ofsl' : 'external';
}
