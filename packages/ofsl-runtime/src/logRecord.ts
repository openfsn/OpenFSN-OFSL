// Runtime 内部日志记录标准化与敏感字段脱敏桥接。

import { encodeOfslCanonicalJson, type OfslStructType } from './canonicalJson.js';

export interface RuntimeLogRecordInput {
  level: number;
  message: string;
  context?: Map<string, string> | Record<string, string> | null;
}

export interface PreparedRuntimeLogRecord {
  readonly json: string;
  readonly level: number;
  readonly utf8: Uint8Array;
}

const REDACTED = '[REDACTED]';
const SENSITIVE_CONTEXT_KEY = /(secret|token|password|authorization|api[_-]?key)/i;
const LOG_RECORD_TYPE: OfslStructType = {
  kind: 'struct',
  fields: [
    { name: 'context', type: { type: 'optional', item: { type: 'map', key: { type: 'string' }, value: { type: 'string' } } } },
    { name: 'level', type: { type: 'int32' } },
    { name: 'message', type: { type: 'string' } },
  ],
};

// Runtime 内部 bridge 在生成的 Logger.write 接线前共用此处，避免各宿主私自序列化或遗漏脱敏字段。
export function prepareRuntimeLogRecord(record: RuntimeLogRecordInput): PreparedRuntimeLogRecord {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new TypeError('LogRecord must be an object');
  }
  if (!Number.isInteger(record.level) || record.level < 0 || record.level > 3) {
    throw new RangeError('LogRecord.level must be an integer in 0..3');
  }
  if (typeof record.message !== 'string') {
    throw new TypeError('LogRecord.message must be a string');
  }

  const normalized = {
    context: normalizeContext(record.context),
    level: record.level,
    message: record.message,
  };
  const json = encodeOfslCanonicalJson(LOG_RECORD_TYPE, normalized);
  return Object.freeze({
    json,
    level: normalized.level,
    utf8: new TextEncoder().encode(json),
  });
}

function normalizeContext(context: unknown): Record<string, string> | null {
  if (context === undefined || context === null) return null;
  const entries = context instanceof Map
    ? [...context.entries()]
    : Object.entries(expectPlainObject(context));
  const result = Object.create(null) as Record<string, string>;
  for (const [key, value] of entries) {
    if (typeof key !== 'string' || typeof value !== 'string') {
      throw new TypeError('LogRecord.context must be map<string,string>');
    }
    result[key] = SENSITIVE_CONTEXT_KEY.test(key) ? REDACTED : value;
  }
  return result;
}

function expectPlainObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ArrayBuffer.isView(value)) {
    throw new TypeError('LogRecord.context must be map<string,string>');
  }
  return value as Record<string, unknown>;
}
