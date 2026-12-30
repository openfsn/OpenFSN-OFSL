// 目标矩阵解析与证据行校验：支持 host/browser 规范化、向量目标匹配及 required evidence 闭环验证。
import assert from 'node:assert/strict';
import type {
  EvidenceRow,
  EvidenceStatus,
  ExecutionBrowser,
  ExecutionHost,
  ExecutionTarget,
  TargetMatrixSpec,
} from './types.js';

const KNOWN_HOSTS = new Set<string>(['windows', 'linux', 'macos', 'android', 'ios', 'web']);
const KNOWN_BROWSERS = new Set<string>(['chromium', 'firefox', 'webkit']);
const EVIDENCE_STATUSES = new Set<string>(['pass', 'blocked', 'fail']);

/**
 * 规范化矩阵执行目标（`host` 与可选 `browser`），仅允许 `web` 宿主声明 `browser`。
 */
export function normalizeExecutionTarget(target: { host?: string; browser?: string | null }): ExecutionTarget {
  const host = String(target?.host ?? '').trim().toLowerCase();
  const browserValue = target?.browser;
  const browser = browserValue === undefined || browserValue === null || browserValue === ''
    ? null
    : String(browserValue).trim().toLowerCase();
  if (!KNOWN_HOSTS.has(host)) {
    throw new Error(`execution target 包含未知 host：${host || '<empty>'}`);
  }
  if (browser !== null && !KNOWN_BROWSERS.has(browser)) {
    throw new Error(`execution target 包含未知 browser：${browser}`);
  }
  if (browser !== null && host !== 'web') {
    throw new Error(`execution target 只有 web host 可以声明 browser：host=${host} browser=${browser}`);
  }
  return Object.freeze({
    host: host as ExecutionHost,
    ...(browser ? { browser: browser as ExecutionBrowser } : {}),
  });
}

/**
 * 将当前 Node 运行时平台映射为标准矩阵宿主目标。
 */
export function executionTargetForPlatform(platform: string = process.platform): ExecutionTarget {
  const mapping: Record<string, ExecutionHost> = {
    win32: 'windows',
    linux: 'linux',
    darwin: 'macos',
  };
  const host = mapping[platform];
  if (!host) throw new Error(`当前 Node platform 无法映射到已知 matrix host：${platform}`);
  return normalizeExecutionTarget({ host });
}

/**
 * 判断单个矩阵向量选择器是否匹配指定的执行目标。
 */
export function vectorMatchesExecutionTarget(
  selector: TargetMatrixSpec | undefined,
  executionTarget: ExecutionTarget | { host?: string; browser?: string | null },
): boolean {
  const target = normalizeExecutionTarget(executionTarget);
  const hosts = normalizeSelectorValues(selector?.hosts, KNOWN_HOSTS, 'host');
  const browsers = normalizeSelectorValues(selector?.browsers, KNOWN_BROWSERS, 'browser');
  if (browsers.length > 0 && (hosts.length === 0 || hosts.some((host) => host !== 'web'))) {
    throw new Error('matrix vector 声明 browsers 时 hosts 必须且只能包含 web');
  }
  if (hosts.length > 0 && !hosts.includes(target.host)) return false;
  if (browsers.length > 0 && !browsers.includes(target.browser ?? '')) return false;
  return true;
}

/**
 * 校验观测到的证据行集合是否完整覆盖 requiredRows，禁止 skip 与重复项。
 */
export function assertRequiredEvidenceRows(
  requiredRows: readonly EvidenceRow[],
  evidenceRows: readonly EvidenceRow[],
): void {
  assert.ok(Array.isArray(requiredRows), 'required evidence rows 必须是数组');
  assert.ok(Array.isArray(evidenceRows), 'evidence rows 必须是数组');

  const required = new Map<string, EvidenceRow>();
  for (const row of requiredRows) {
    const key = evidenceKey(row);
    if (required.has(key)) throw new Error(`required evidence row 重复：${key}`);
    required.set(key, row);
  }

  const observed = new Map<string, { status: EvidenceStatus; row: EvidenceRow }>();
  for (const row of evidenceRows) {
    if (!EVIDENCE_STATUSES.has(row?.status)) {
      throw new Error(`evidence row status 无效，禁止 skip：${String(row?.status)}`);
    }
    const key = evidenceKey(row);
    if (observed.has(key)) throw new Error(`evidence row 重复：${key}`);
    observed.set(key, { status: row.status, row });
  }

  for (const [key] of required) {
    const hit = observed.get(key);
    assert.ok(hit, `缺少必需 matrix evidence row：${key}`);
    assert.equal(hit.status, 'pass', `必需 matrix evidence row 未通过：${key} (${hit.status})`);
  }
}

function normalizeSelectorValues(
  values: readonly string[] | undefined,
  allowed: Set<string>,
  label: string,
): string[] {
  if (values === undefined || values === null) return [];
  if (!Array.isArray(values)) throw new TypeError(`matrix selector ${label}s 必须是数组`);
  return values.map((item) => {
    const normalized = String(item).trim().toLowerCase();
    if (!allowed.has(normalized)) {
      throw new Error(`matrix selector 包含未知 ${label}：${item}`);
    }
    return normalized;
  });
}

function evidenceKey(row: EvidenceRow): string {
  return `${row.id}::${row.adapter}::${row.host ?? '*'}::${row.browser ?? '*'}`;
}
