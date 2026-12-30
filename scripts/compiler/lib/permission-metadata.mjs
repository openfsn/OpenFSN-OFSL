// @aiep ofsl-runtime-authorization-system-development-plan#feature/catalog
// 权限标签只负责显式投影，合法性统一交给 VerifyIRPass。
import { parseTags } from './common.mjs';
export const PERMISSION_PROOF_KIND = 'runtime.filesystem.grant_current.v1';
export const byteOrder = (left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right));

export function parsePermissionJson(text) {
  const value = JSON.parse(text);
  const tokens = text.match(/"(?:[^"\\]|\\.)*"|[{}\[\]:,]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/g) ?? [];
  let index = 0;
  function scan() {
    const token = tokens[index++];
    if (token === '{') {
      const keys = new Set();
      while (tokens[index] !== '}') {
        const key = JSON.parse(tokens[index++]);
        if (keys.has(key)) throw new Error(`重复 JSON key：${key}`);
        keys.add(key);
        index++;
        scan();
        if (tokens[index] === ',') index++;
      }
      index++;
    } else if (token === '[') {
      while (tokens[index] !== ']') {
        scan();
        if (tokens[index] === ',') index++;
      }
      index++;
    }
  }
  scan();
  assertPermissionUnicode(value);
  return value;
}

export function assertPermissionUnicode(value) {
  if (typeof value === 'string') {
    for (const character of value) {
      const point = character.codePointAt(0);
      if (point >= 0xd800 && point <= 0xdfff) throw new Error('权限元数据包含孤立 surrogate');
    }
  } else if (Array.isArray(value)) value.forEach(assertPermissionUnicode);
  else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      assertPermissionUnicode(key);
      assertPermissionUnicode(child);
    }
  }
}

export function readPermissionDefinitions(parsedSource, sourcePath, failures) {
  const headerEnd = parsedSource.sourceFile.statements[0]?.getStart(parsedSource.sourceFile) ?? parsedSource.sourceText.length;
  const headers = parsedSource.sourceText.slice(0, headerEnd).match(/\/\*\*[\s\S]*?\*\//g) ?? [];
  const header = headers.find((comment) => comment.includes('@ofsl.file.module')) ?? '';
  const definitions = parseTags(header).get('ofsl.permission_definition') ?? [];
  if (definitions.length !== (parsedSource.tags.get('ofsl.permission_definition') ?? []).length) failures.push(`${sourcePath}: permission_definition 只能位于文件头`);
  return definitions.flatMap((text) => {
    try { return [parsePermissionJson(text)]; }
    catch (error) { failures.push(`${sourcePath}: permission_definition ${error.message}`); return []; }
  });
}

export function readAuthorizationMetadata(tags, sourcePath, method, failures) {
  const routes = tags.get('ofsl.authorization_route') ?? [];
  const selectors = tags.get('ofsl.requires_when') ?? [];
  const result = {};
  if (routes.length > 1) failures.push(`${sourcePath}: ${method} authorization_route 只能声明一次`);
  if (routes.length) result.authorizationRoute = routes[0];
  if (selectors.length > 1) failures.push(`${sourcePath}: ${method} requires_when 只能声明一次`);
  if (selectors.length) {
    try { result.select = parsePermissionJson(selectors[0]); }
    catch (error) { failures.push(`${sourcePath}: ${method} requires_when ${error.message}`); }
  }
  return result;
}

export function permissionRequirements(attributes, formatVersion) {
  if (formatVersion === '2.1' || formatVersion === '2.1.0') return attributes?.requires?.all;
  if (['1.0', '1.0.0', '2.0', '2.0.0'].includes(formatVersion)) return attributes?.requires;
  throw new Error(`未知权限格式版本：${formatVersion}`);
}
