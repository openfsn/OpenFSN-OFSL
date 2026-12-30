// OFSL canonical JSON 底层编解码辅助：UTF-8/Base64/Base64URL 与重复键/预算扫描。

export interface CanonicalJsonLimits {
  maxTotalBytes: number;
  maxStringBytes: number;
  maxDepth: number;
  maxNodes: number;
}

export const DEFAULT_CANONICAL_JSON_LIMITS: CanonicalJsonLimits = Object.freeze({
  maxTotalBytes: Number.MAX_SAFE_INTEGER,
  maxStringBytes: Number.MAX_SAFE_INTEGER,
  maxDepth: 64,
  maxNodes: 65536,
});

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
// 使用 sticky 正则配合 lastIndex 原地扫描 JSON 数值，避免 text.slice(index) 引发 O(N^2) 退化。
const JSON_NUMBER_STICKY_RE = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;

export function hasUnpairedSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
      if (index + 1 >= value.length) return true;
      const nextCodeUnit = value.charCodeAt(index + 1);
      if (nextCodeUnit < 0xdc00 || nextCodeUnit > 0xdfff) return true;
      index += 1;
    } else if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

export function assertCanonicalText(value: string, path: string, label: string): void {
  if (value.includes('\u0000')) {
    throw new TypeError(`${path}: ${label} must not contain NUL`);
  }
  if (hasUnpairedSurrogate(value)) {
    throw new TypeError(`${path}: ${label} must be well-formed UTF-16`);
  }
}

export function assertCanonicalJsonByteLimit(
  valueOrLength: string | number,
  limits: CanonicalJsonLimits,
  path: string,
): void {
  const length = typeof valueOrLength === 'number'
    ? valueOrLength
    : new TextEncoder().encode(valueOrLength).byteLength;
  if (length > limits.maxTotalBytes) {
    throw new RangeError(`${path}: canonical JSON total byte limit exceeded`);
  }
}

export function assertCanonicalJsonString(
  value: string,
  path: string,
  limits: CanonicalJsonLimits,
  label: string,
): void {
  assertCanonicalText(value, path, label);
  if (new TextEncoder().encode(value).byteLength > limits.maxStringBytes) {
    throw new RangeError(`${path}: canonical JSON string byte limit exceeded`);
  }
}

export function compareUtf8(left: string, right: string): number {
  const leftBytes = new TextEncoder().encode(left);
  const rightBytes = new TextEncoder().encode(right);
  const length = Math.min(leftBytes.byteLength, rightBytes.byteLength);
  for (let index = 0; index < length; index += 1) {
    if (leftBytes[index] !== rightBytes[index]) {
      return leftBytes[index] - rightBytes[index];
    }
  }
  return leftBytes.byteLength - rightBytes.byteLength;
}

export function encodeBase64(bytes: Uint8Array, profile: 'v1' | 'v2'): string {
  const alphabet = profile === 'v2' ? BASE64URL_ALPHABET : BASE64_ALPHABET;
  let output = '';
  for (let index = 0; index < bytes.byteLength; index += 3) {
    const b0 = bytes[index];
    const b1 = index + 1 < bytes.byteLength ? bytes[index + 1] : 0;
    const b2 = index + 2 < bytes.byteLength ? bytes[index + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    output += alphabet[(triple >> 18) & 0x3f];
    output += alphabet[(triple >> 12) & 0x3f];
    if (index + 1 < bytes.byteLength) output += alphabet[(triple >> 6) & 0x3f];
    if (index + 2 < bytes.byteLength) output += alphabet[triple & 0x3f];
    if (profile !== 'v2') {
      if (index + 1 >= bytes.byteLength) output += '=';
      if (index + 2 >= bytes.byteLength) output += '=';
    }
  }
  return output;
}

export function decodeBase64(text: string, path: string, profile: 'v1' | 'v2'): Uint8Array {
  if (text === '') return new Uint8Array();
  if (profile === 'v2') {
    if (text.length % 4 === 1 || /[\s+/=]/.test(text)) {
      throw new SyntaxError(`${path}: canonical Base64URL string expected`);
    }
    return decodeBase64WithAlphabet(text, path, BASE64URL_ALPHABET, true, profile);
  }
  if (text.length % 4 !== 0 || /[\s\-_]/.test(text)) {
    throw new SyntaxError(`${path}: canonical Base64 string expected`);
  }
  return decodeBase64WithAlphabet(text, path, BASE64_ALPHABET, false, profile);
}

function decodeBase64WithAlphabet(
  text: string,
  path: string,
  alphabet: string,
  unpadded: boolean,
  profile: 'v1' | 'v2',
): Uint8Array {
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  if (unpadded && padding !== 0) {
    throw new SyntaxError(`${path}: canonical Base64URL string expected`);
  }
  if ((!unpadded && text.slice(0, text.length - padding).includes('=')) || (unpadded && text.includes('='))) {
    throw new SyntaxError(`${path}: canonical Base64 string expected`);
  }
  const paddedLength = unpadded ? text.length + ((4 - (text.length % 4)) % 4) : text.length;
  const paddedText = unpadded ? `${text}${'='.repeat(paddedLength - text.length)}` : text;
  const paddedBytes = (paddedLength / 4) * 3 - (paddedText.endsWith('==') ? 2 : paddedText.endsWith('=') ? 1 : 0);
  const output = new Uint8Array(paddedBytes);
  let outIndex = 0;
  for (let index = 0; index < paddedText.length; index += 4) {
    const c0 = decodeBase64Char(paddedText[index], path, alphabet);
    const c1 = decodeBase64Char(paddedText[index + 1], path, alphabet);
    const c2 = paddedText[index + 2] === '=' ? 0 : decodeBase64Char(paddedText[index + 2], path, alphabet);
    const c3 = paddedText[index + 3] === '=' ? 0 : decodeBase64Char(paddedText[index + 3], path, alphabet);
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (outIndex < output.byteLength) output[outIndex++] = (triple >> 16) & 0xff;
    if (outIndex < output.byteLength) output[outIndex++] = (triple >> 8) & 0xff;
    if (outIndex < output.byteLength) output[outIndex++] = triple & 0xff;
  }
  if (encodeBase64(output, profile) !== text) {
    throw new SyntaxError(`${path}: canonical ${profile === 'v2' ? 'Base64URL' : 'Base64'} string expected`);
  }
  return output;
}

function decodeBase64Char(char: string, path: string, alphabet: string): number {
  const value = alphabet.indexOf(char);
  if (value < 0) {
    throw new SyntaxError(`${path}: canonical Base64 string expected`);
  }
  return value;
}

export function assertNoDuplicateObjectKeys(text: string, limits: CanonicalJsonLimits = DEFAULT_CANONICAL_JSON_LIMITS): void {
  let index = 0;
  let nodes = 0;

  function consumeNode(depth: number): void {
    if (depth > limits.maxDepth) throw new RangeError('canonical JSON depth limit exceeded');
    nodes += 1;
    if (nodes > limits.maxNodes) throw new RangeError('canonical JSON node limit exceeded');
  }

  function skipWhitespace(): void {
    while (/\s/.test(text[index] ?? '')) index += 1;
  }

  function parseValue(depth = 0): void {
    consumeNode(depth);
    skipWhitespace();
    const char = text[index];
    if (char === '{') { parseObject(depth); return; }
    if (char === '[') { parseArray(depth); return; }
    if (char === '"') {
      const value = parseString();
      assertCanonicalJsonString(value, 'JSON string', limits, 'JSON string value');
      return;
    }
    if (char === 't') { parseLiteral('true'); return; }
    if (char === 'f') { parseLiteral('false'); return; }
    if (char === 'n') { parseLiteral('null'); return; }
    parseNumber();
  }

  function parseObject(depth: number): void {
    index += 1;
    skipWhitespace();
    const keys = new Set<string>();
    if (text[index] === '}') {
      index += 1;
      return;
    }
    while (index < text.length) {
      skipWhitespace();
      if (text[index] !== '"') throw new SyntaxError('object key string expected');
      const key = parseString();
      assertCanonicalJsonString(key, 'object key', limits, 'JSON object key');
      if (keys.has(key)) {
        throw new SyntaxError(`duplicate object key ${key}`);
      }
      keys.add(key);
      skipWhitespace();
      if (text[index] !== ':') throw new SyntaxError('object colon expected');
      index += 1;
      parseValue(depth + 1);
      skipWhitespace();
      if (text[index] === ',') {
        index += 1;
        continue;
      }
      if (text[index] === '}') {
        index += 1;
        return;
      }
      throw new SyntaxError('object comma or close brace expected');
    }
    throw new SyntaxError('unterminated object');
  }

  function parseArray(depth: number): void {
    index += 1;
    skipWhitespace();
    if (text[index] === ']') {
      index += 1;
      return;
    }
    while (index < text.length) {
      parseValue(depth + 1);
      skipWhitespace();
      if (text[index] === ',') {
        index += 1;
        continue;
      }
      if (text[index] === ']') {
        index += 1;
        return;
      }
      throw new SyntaxError('array comma or close bracket expected');
    }
    throw new SyntaxError('unterminated array');
  }

  function parseString(): string {
    let result = '';
    index += 1;
    while (index < text.length) {
      const char = text[index];
      if (char === '"') {
        index += 1;
        return result;
      }
      if (char === '\\') {
        index += 1;
        const escaped = text[index];
        if (escaped === 'u') {
          const hex = text.slice(index + 1, index + 5);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
            throw new SyntaxError('invalid unicode escape');
          }
          result += String.fromCharCode(parseInt(hex, 16));
          index += 5;
          continue;
        }
        const decoded: Record<string, string> = {
          '"': '"',
          '\\': '\\',
          '/': '/',
          b: '\b',
          f: '\f',
          n: '\n',
          r: '\r',
          t: '\t',
        };
        if (decoded[escaped] === undefined) throw new SyntaxError('invalid string escape');
        result += decoded[escaped];
        index += 1;
        continue;
      }
      if (char.charCodeAt(0) < 0x20) {
        throw new SyntaxError('invalid control character in string');
      }
      result += char;
      index += 1;
    }
    throw new SyntaxError('unterminated string');
  }

  function parseLiteral(literal: string): void {
    if (text.slice(index, index + literal.length) !== literal) {
      throw new SyntaxError(`invalid JSON literal ${literal}`);
    }
    index += literal.length;
  }

  function parseNumber(): void {
    JSON_NUMBER_STICKY_RE.lastIndex = index;
    const match = JSON_NUMBER_STICKY_RE.exec(text);
    if (!match) throw new SyntaxError('invalid JSON number');
    index = JSON_NUMBER_STICKY_RE.lastIndex;
  }

  parseValue(0);
  skipWhitespace();
  if (index !== text.length) {
    throw new SyntaxError('trailing JSON input');
  }
}
