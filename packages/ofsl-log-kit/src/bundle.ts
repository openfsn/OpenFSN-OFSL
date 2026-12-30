// DiagnosticBundle v1 构建、敏感字段脱敏、预算裁剪（<= 10 KB）与校验模块。

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const DIAGNOSTIC_BUNDLE_SCHEMA_VERSION = 'ofsl-diagnostic-bundle@1' as const;
export const DIAGNOSTIC_BUNDLE_MAX_BYTES = 10240; // 10 KB 硬容量预算
export const DIAGNOSTIC_SUMMARY_MAX_BYTES = 8192; // 8 KB CI 摘要硬容量预算

export type DiagnosticLevel = 'debug' | 'info' | 'warn' | 'error' | 'fatal';
export type DiagnosticTarget = 'native' | 'wasm' | 'node' | 'browser' | 'ci';

export interface DiagnosticInstanceInfo {
  instanceId: string;
  module: string;
  target?: DiagnosticTarget;
  version?: string;
}

export interface DiagnosticEvent {
  timestamp: string;
  level: DiagnosticLevel;
  module: string;
  message: string;
  code?: number;
  traceId?: string;
  spanId?: string;
  context?: Record<string, string>;
}

export interface DiagnosticFaultEntry {
  seq: number;
  timestamp: string;
  module: string;
  code: number;
  sourceLocation?: string;
  message: string;
}

export interface DiagnosticSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string | null;
  name: string;
  module: string;
  startMs: number;
  durationMs: number;
  status: 'ok' | 'error';
  errorCode?: number;
}

export interface DiagnosticBundle {
  schemaVersion: typeof DIAGNOSTIC_BUNDLE_SCHEMA_VERSION;
  bundleId: string;
  generatedAt: string;
  instance: DiagnosticInstanceInfo;
  truncated: boolean;
  events: DiagnosticEvent[];
  faults: DiagnosticFaultEntry[];
  spans: DiagnosticSpan[];
  metadata?: Record<string, string | number | boolean | null>;
}

export interface CreateDiagnosticBundleInput {
  bundleId?: string;
  generatedAt?: string;
  instance?: Partial<DiagnosticInstanceInfo>;
  truncated?: boolean;
  events?: readonly Partial<DiagnosticEvent>[];
  faults?: readonly Partial<DiagnosticFaultEntry>[];
  spans?: readonly Partial<DiagnosticSpan>[];
  metadata?: Record<string, string | number | boolean | null>;
}

export interface CreateDiagnosticBundleOptions {
  maxBytes?: number;
}

export interface ValidateDiagnosticBundleOptions {
  maxBytes?: number;
}

export interface ValidateDiagnosticBundleResult {
  ok: boolean;
  errors: string[];
  byteLength: number;
}

const VALID_LEVELS = new Set<DiagnosticLevel>(['debug', 'info', 'warn', 'error', 'fatal']);
const VALID_TARGETS = new Set<DiagnosticTarget>(['native', 'wasm', 'node', 'browser', 'ci']);
const SENSITIVE_KEY_PATTERN = /(secret|token|password|authorization|api[_-]?key)/i;
const REDACTED_VALUE = '[REDACTED]';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 脱敏事件上下文中的敏感键值，防止凭据泄漏到诊断包与 CI 摘要。
 */
export function redactDiagnosticContext(
  context: Record<string, unknown> | undefined,
): Record<string, string> | undefined {
  if (!context || !isPlainObject(context)) return undefined;
  const result: Record<string, string> = {};
  for (const key of Object.keys(context).sort()) {
    const rawValue = context[key];
    const textValue = typeof rawValue === 'string' ? rawValue : String(rawValue);
    result[key] = SENSITIVE_KEY_PATTERN.test(key) ? REDACTED_VALUE : textValue;
  }
  return result;
}

function normalizeEvent(raw: Partial<DiagnosticEvent>): DiagnosticEvent {
  const level = VALID_LEVELS.has(raw.level as DiagnosticLevel) ? (raw.level as DiagnosticLevel) : 'info';
  const entry: DiagnosticEvent = {
    timestamp: typeof raw.timestamp === 'string' && raw.timestamp ? raw.timestamp : new Date(0).toISOString(),
    level,
    module: typeof raw.module === 'string' && raw.module ? raw.module : 'unknown',
    message: typeof raw.message === 'string' ? raw.message : String(raw.message ?? ''),
  };
  if (typeof raw.code === 'number' && Number.isInteger(raw.code)) entry.code = raw.code;
  if (typeof raw.traceId === 'string' && raw.traceId) entry.traceId = raw.traceId;
  if (typeof raw.spanId === 'string' && raw.spanId) entry.spanId = raw.spanId;
  const context = redactDiagnosticContext(raw.context);
  if (context && Object.keys(context).length > 0) entry.context = context;
  return entry;
}

function normalizeFault(raw: Partial<DiagnosticFaultEntry>, index: number): DiagnosticFaultEntry {
  const entry: DiagnosticFaultEntry = {
    seq: typeof raw.seq === 'number' && Number.isInteger(raw.seq) && raw.seq >= 0 ? raw.seq : index,
    timestamp: typeof raw.timestamp === 'string' && raw.timestamp ? raw.timestamp : new Date(0).toISOString(),
    module: typeof raw.module === 'string' && raw.module ? raw.module : 'unknown',
    code: typeof raw.code === 'number' && Number.isInteger(raw.code) ? raw.code : -1,
    message: typeof raw.message === 'string' ? raw.message : String(raw.message ?? ''),
  };
  if (typeof raw.sourceLocation === 'string' && raw.sourceLocation) entry.sourceLocation = raw.sourceLocation;
  return entry;
}

function normalizeSpan(raw: Partial<DiagnosticSpan>, index: number): DiagnosticSpan {
  const entry: DiagnosticSpan = {
    traceId: typeof raw.traceId === 'string' && raw.traceId ? raw.traceId : `trace-${index}`,
    spanId: typeof raw.spanId === 'string' && raw.spanId ? raw.spanId : `span-${index}`,
    name: typeof raw.name === 'string' && raw.name ? raw.name : 'operation',
    module: typeof raw.module === 'string' && raw.module ? raw.module : 'unknown',
    startMs: typeof raw.startMs === 'number' && Number.isFinite(raw.startMs) && raw.startMs >= 0 ? raw.startMs : 0,
    durationMs: typeof raw.durationMs === 'number' && Number.isFinite(raw.durationMs) && raw.durationMs >= 0 ? raw.durationMs : 0,
    status: raw.status === 'error' ? 'error' : 'ok',
  };
  if (raw.parentSpanId !== undefined) entry.parentSpanId = raw.parentSpanId ?? null;
  if (typeof raw.errorCode === 'number' && Number.isInteger(raw.errorCode)) entry.errorCode = raw.errorCode;
  return entry;
}

/**
 * 构建符合 DiagnosticBundle v1 契约且严格满足字节预算上限（默认 10 KB）的诊断包。
 */
export function createDiagnosticBundle(
  input: CreateDiagnosticBundleInput = {},
  options: CreateDiagnosticBundleOptions = {},
): DiagnosticBundle {
  const maxBytes = options.maxBytes ?? DIAGNOSTIC_BUNDLE_MAX_BYTES;
  const instance: DiagnosticInstanceInfo = {
    instanceId: input.instance?.instanceId?.trim() || 'instance-0',
    module: input.instance?.module?.trim() || 'unknown',
  };
  if (input.instance?.target && VALID_TARGETS.has(input.instance.target)) {
    instance.target = input.instance.target;
  }
  if (input.instance?.version?.trim()) {
    instance.version = input.instance.version.trim();
  }

  const bundle: DiagnosticBundle = {
    schemaVersion: DIAGNOSTIC_BUNDLE_SCHEMA_VERSION,
    bundleId: input.bundleId?.trim() || 'bundle-1',
    generatedAt: input.generatedAt?.trim() || new Date().toISOString(),
    instance,
    truncated: Boolean(input.truncated),
    events: (input.events ?? []).map(normalizeEvent),
    faults: (input.faults ?? []).map(normalizeFault),
    spans: (input.spans ?? []).map(normalizeSpan),
  };
  if (input.metadata && isPlainObject(input.metadata)) {
    const cleanMeta: Record<string, string | number | boolean | null> = {};
    for (const key of Object.keys(input.metadata).sort()) {
      const value = input.metadata[key];
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        cleanMeta[key] = REDACTED_VALUE;
      } else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null) {
        cleanMeta[key] = value;
      }
    }
    if (Object.keys(cleanMeta).length > 0) bundle.metadata = cleanMeta;
  }

  // 按“保留高价值故障环，优先裁剪一般事件与旧 span”的策略收敛至 <= maxBytes。
  while (Buffer.byteLength(JSON.stringify(bundle), 'utf8') > maxBytes) {
    bundle.truncated = true;
    if (bundle.events.length > 0) {
      // 优先丢弃最早的非 error/fatal 事件；若全为错误事件则从头部淘汰最旧项。
      const dropIndex = bundle.events.findIndex((item) => item.level !== 'error' && item.level !== 'fatal');
      bundle.events.splice(dropIndex >= 0 ? dropIndex : 0, 1);
      continue;
    }
    if (bundle.spans.length > 0) {
      const dropIndex = bundle.spans.findIndex((item) => item.status !== 'error');
      bundle.spans.splice(dropIndex >= 0 ? dropIndex : 0, 1);
      continue;
    }
    if (bundle.faults.length > 0) {
      bundle.faults.shift();
      continue;
    }
    if (bundle.metadata) {
      delete bundle.metadata;
      continue;
    }
    break;
  }

  return bundle;
}

/**
 * 校验 DiagnosticBundle v1 合法性与字节容量预算。
 */
export function validateDiagnosticBundle(
  bundle: unknown,
  options: ValidateDiagnosticBundleOptions = {},
): ValidateDiagnosticBundleResult {
  const maxBytes = options.maxBytes ?? DIAGNOSTIC_BUNDLE_MAX_BYTES;
  const errors: string[] = [];
  if (!isPlainObject(bundle)) {
    return { ok: false, errors: ['bundle 必须是 JSON 对象'], byteLength: 0 };
  }

  const serialized = JSON.stringify(bundle);
  const byteLength = Buffer.byteLength(serialized, 'utf8');
  if (byteLength > maxBytes) {
    errors.push(`DiagnosticBundle 超出容量预算: ${byteLength} > ${maxBytes} 字节`);
  }

  if (bundle.schemaVersion !== DIAGNOSTIC_BUNDLE_SCHEMA_VERSION) {
    errors.push(`schemaVersion 必须为 ${DIAGNOSTIC_BUNDLE_SCHEMA_VERSION}`);
  }
  if (typeof bundle.bundleId !== 'string' || bundle.bundleId.length === 0) {
    errors.push('bundleId 必须是非空字符串');
  }
  if (typeof bundle.generatedAt !== 'string' || bundle.generatedAt.length === 0) {
    errors.push('generatedAt 必须是非空字符串');
  }
  if (typeof bundle.truncated !== 'boolean') {
    errors.push('truncated 必须是布尔值');
  }

  if (!isPlainObject(bundle.instance)) {
    errors.push('instance 必须是对象');
  } else {
    if (typeof bundle.instance.instanceId !== 'string' || bundle.instance.instanceId.length === 0) {
      errors.push('instance.instanceId 必须是非空字符串');
    }
    if (typeof bundle.instance.module !== 'string' || bundle.instance.module.length === 0) {
      errors.push('instance.module 必须是非空字符串');
    }
    if (bundle.instance.target !== undefined && !VALID_TARGETS.has(bundle.instance.target as DiagnosticTarget)) {
      errors.push('instance.target 无效');
    }
  }

  if (!Array.isArray(bundle.events)) errors.push('events 必须是数组');
  else {
    bundle.events.forEach((item, index) => {
      if (!isPlainObject(item)) {
        errors.push(`events[${index}] 必须是对象`);
        return;
      }
      if (!VALID_LEVELS.has(item.level as DiagnosticLevel)) errors.push(`events[${index}].level 无效`);
      if (typeof item.module !== 'string' || item.module.length === 0) errors.push(`events[${index}].module 无效`);
      if (typeof item.message !== 'string') errors.push(`events[${index}].message 必须是字符串`);
    });
  }

  if (!Array.isArray(bundle.faults)) errors.push('faults 必须是数组');
  else {
    bundle.faults.forEach((item, index) => {
      if (!isPlainObject(item)) {
        errors.push(`faults[${index}] 必须是对象`);
        return;
      }
      if (typeof item.seq !== 'number' || !Number.isInteger(item.seq) || item.seq < 0) errors.push(`faults[${index}].seq 无效`);
      if (typeof item.code !== 'number' || !Number.isInteger(item.code)) errors.push(`faults[${index}].code 无效`);
      if (typeof item.module !== 'string' || item.module.length === 0) errors.push(`faults[${index}].module 无效`);
    });
  }

  if (!Array.isArray(bundle.spans)) errors.push('spans 必须是数组');
  else {
    bundle.spans.forEach((item, index) => {
      if (!isPlainObject(item)) {
        errors.push(`spans[${index}] 必须是对象`);
        return;
      }
      if (typeof item.traceId !== 'string' || item.traceId.length === 0) errors.push(`spans[${index}].traceId 无效`);
      if (typeof item.spanId !== 'string' || item.spanId.length === 0) errors.push(`spans[${index}].spanId 无效`);
      if (item.status !== 'ok' && item.status !== 'error') errors.push(`spans[${index}].status 无效`);
    });
  }

  return { ok: errors.length === 0, errors, byteLength };
}

/**
 * 解析 JSON 格式 DiagnosticBundle 或 NDJSON 原始事件流为统一 DiagnosticBundle。
 */
export function parseDiagnosticInput(
  rawText: string,
  options: CreateDiagnosticBundleOptions = {},
): DiagnosticBundle {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return createDiagnosticBundle({}, options);
  }
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (isPlainObject(parsed) && parsed.schemaVersion === DIAGNOSTIC_BUNDLE_SCHEMA_VERSION) {
        return createDiagnosticBundle(parsed as unknown as CreateDiagnosticBundleInput, options);
      }
      if (isPlainObject(parsed)) {
        return createDiagnosticBundle({ events: [parsed as Partial<DiagnosticEvent>] }, options);
      }
    } catch {
      // 回退到按行 NDJSON 解析
    }
  }

  const events: Partial<DiagnosticEvent>[] = [];
  const faults: Partial<DiagnosticFaultEntry>[] = [];
  const spans: Partial<DiagnosticSpan>[] = [];

  for (const line of trimmed.split(/\r?\n/u)) {
    const clean = line.trim();
    if (!clean) continue;
    const record = JSON.parse(clean) as Record<string, unknown>;
    if (record.kind === 'fault' || (typeof record.seq === 'number' && typeof record.code === 'number')) {
      faults.push(record as Partial<DiagnosticFaultEntry>);
    } else if (record.kind === 'span' || (typeof record.spanId === 'string' && typeof record.durationMs === 'number')) {
      spans.push(record as Partial<DiagnosticSpan>);
    } else {
      events.push(record as Partial<DiagnosticEvent>);
    }
  }

  return createDiagnosticBundle({ events, faults, spans }, options);
}

/**
 * 从文件路径加载 DiagnosticBundle（支持 JSON 与 NDJSON）。
 */
export function loadDiagnosticBundle(
  filePath: string,
  options: CreateDiagnosticBundleOptions = {},
): DiagnosticBundle {
  const absolutePath = resolve(filePath);
  const content = readFileSync(absolutePath, 'utf8');
  return parseDiagnosticInput(content, options);
}
