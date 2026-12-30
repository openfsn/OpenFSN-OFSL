// 浏览器 Network 适配器注册表与操作权限校验辅助函数。

import { createNetworkProviderResolver, type NetworkUnitId } from './network-provider.js';
import { parseStrictJson } from './strictJson.js';

export interface BrowserNetworkAdapter {
  createContext?(permissions: unknown): unknown | Promise<unknown>;
  destroyContext?(handle: unknown): unknown | Promise<unknown>;
  callNoHandle?(functionExportName: string, inputs: unknown[], resultSpec?: unknown): Promise<unknown>;
  callBytesVector?(functionExportName: string, handle: unknown, inputs?: unknown[], extraArgs?: unknown[]): Promise<Uint8Array>;
  destroyHandle?(functionExportName: string, handle: unknown): Promise<void>;
}

const decoder = new TextDecoder('utf-8', { fatal: true });
const browserNetworkAdapters = new WeakMap<object, BrowserNetworkAdapter>();

export function registerBrowserNetworkAdapter<T extends object>(instance: T, adapter: BrowserNetworkAdapter): T {
  if (!instance || typeof instance !== 'object' || !adapter || typeof adapter !== 'object') {
    throw new TypeError('browser Network adapter 注册需要 instance 和 adapter');
  }
  browserNetworkAdapters.set(instance, adapter);
  return instance;
}

export function getBrowserNetworkAdapter(instance: unknown): BrowserNetworkAdapter | undefined {
  if (!instance || (typeof instance !== 'object' && typeof instance !== 'function')) return undefined;
  return browserNetworkAdapters.get(instance as object);
}

export function normalizeNetworkPermissionScopes(
  value: unknown,
  invalidArgError: (message: string) => Error,
): Set<string> {
  let parsed = value;
  if (value instanceof Uint8Array || typeof value === 'string') {
    try {
      parsed = parseStrictJson(value, { label: 'browserNetworkPermissions' });
    } catch {
      throw invalidArgError('权限上下文必须是字符串数组');
    }
  }
  if (!Array.isArray(parsed)) throw invalidArgError('权限上下文必须是字符串数组');
  if (parsed.some((scope) => typeof scope !== 'string' || scope.includes('\0'))) {
    throw invalidArgError('权限 scope 无效');
  }
  return new Set(parsed as string[]);
}

export function assertNetworkOperationPermission(
  scopes: Set<string>,
  unit: NetworkUnitId,
  operation: string,
  permissionError: () => Error,
): void {
  const resolver = createNetworkProviderResolver({ availability: { browser: true } });
  const authorizedOperations = resolver.resolve(unit, 'standard_web', 'browser', {
    permissions: [...scopes],
  }).authorizedOperations;
  if (!authorizedOperations.includes(operation)) throw permissionError();
}
