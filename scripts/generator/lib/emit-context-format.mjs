// Generator emit 上下文命名工具：PascalCase / snake_case 转换，供 emit-context 与 node-addon 子模块共用。
export function toPascalCase(value) {
  return value
    .split('_')
    .map((part) => `${part[0]?.toUpperCase() ?? ''}${part.slice(1)}`)
    .join('');
}

export function toSnakeCase(value) {
  if (!value) {
    return '';
  }
  return value
    .replace(/([A-Z]{2,})([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[A-Z]/g, (char) => char.toLowerCase());
}
