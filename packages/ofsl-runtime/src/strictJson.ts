// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// 严格作用域 JSON 解析：复用 canonicalJsonInternals 与 OFSL_SECURITY_LIMITS 阻断超限、重复键、原型污染与孤立代理项。

import {
  assertCanonicalJsonByteLimit,
  assertNoDuplicateObjectKeys,
  hasUnpairedSurrogate,
  type CanonicalJsonLimits,
} from './canonicalJsonInternals.js';
import { OFSL_SECURITY_LIMITS } from './securityLimits.js';

export interface StrictJsonOptions {
  readonly maxBytes?: number;
  readonly maxDepth?: number;
  readonly maxNodes?: number;
  readonly label?: string;
}

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

/**
 * 严格作用域 JSON 解析：拒绝超字节/超深/超节点、重复键、原型污染键与孤立 UTF-16 代理项。
 */
export function parseStrictJson(input: string | Uint8Array, options: StrictJsonOptions = {}): unknown {
  const label = options.label ?? 'strictJson';
  const maxBytes = options.maxBytes ?? OFSL_SECURITY_LIMITS.structuredMaxBytes.default.json;
  const maxDepth = options.maxDepth ?? OFSL_SECURITY_LIMITS.structuredMaxDepth.default.json;
  const maxNodes = options.maxNodes ?? OFSL_SECURITY_LIMITS.structuredMaxNodes.default.json;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0
      || !Number.isSafeInteger(maxDepth) || maxDepth <= 0
      || !Number.isSafeInteger(maxNodes) || maxNodes <= 0) {
    throw new RangeError(`${label}: invalid strict JSON limits`);
  }
  const limits: CanonicalJsonLimits = {
    maxTotalBytes: maxBytes,
    maxStringBytes: maxBytes,
    maxDepth,
    maxNodes,
  };

  let text: string;
  if (typeof input === 'string') {
    if (hasUnpairedSurrogate(input)) {
      throw new TypeError(`${label}: input must be well-formed UTF-16`);
    }
    assertCanonicalJsonByteLimit(input, limits, label);
    text = input;
  } else if (input instanceof Uint8Array) {
    assertCanonicalJsonByteLimit(input.byteLength, limits, label);
    try {
      text = utf8Decoder.decode(input);
    } catch (error) {
      throw new SyntaxError(
        `${label}: invalid UTF-8 JSON input (${error instanceof Error ? error.message : String(error)})`,
      );
    }
  } else {
    throw new TypeError(`${label}: JSON input must be a string or Uint8Array`);
  }

  assertNoDuplicateObjectKeys(text, limits);
  return JSON.parse(text, (key, value: unknown) => {
    if (FORBIDDEN_JSON_KEYS.has(key)) {
      throw new SyntaxError(`${label}: forbidden prototype pollution key ${key}`);
    }
    return value;
  });
}
