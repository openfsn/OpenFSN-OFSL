// Registry 与 Target/Adapter 闭包校验工具。

import { loadJsonFile } from '../json.js';
import { assertValidJsonBySchema } from '../schema/index.js';

export interface LoadRegistryOptions {
  registryPath: string;
  schemaPath?: string;
}

export interface NamedRegistryItem {
  id: string;
  name?: string;
  targets?: string[];
  sdkTargets?: string[];
  [key: string]: unknown;
}

export interface CheckRegistryClosureOptions {
  registryPath?: string;
  registry?: Record<string, unknown>;
  modulesPath?: string;
  modules?: Record<string, unknown>;
  adaptersPath?: string;
  adapters?: Record<string, unknown> | NamedRegistryItem[];
  targetKey?: string;
  moduleTargetKey?: string;
  adapterKey?: string;
}

export interface CheckRegistryClosureResult {
  ok: boolean;
  failures: string[];
  targetCount: number;
}

export function loadRegistry<T = Record<string, unknown>>(options: LoadRegistryOptions): T {
  const registry = loadJsonFile<T>(options.registryPath);
  if (options.schemaPath) {
    assertValidJsonBySchema({
      schemaPath: options.schemaPath,
      data: registry,
      label: options.registryPath,
    });
  }
  return registry;
}

export function checkRegistryClosure(options: CheckRegistryClosureOptions): CheckRegistryClosureResult {
  const registry = options.registryPath ? loadJsonFile<Record<string, unknown>>(options.registryPath) : options.registry;
  const modules = options.modulesPath ? loadJsonFile<Record<string, unknown>>(options.modulesPath) : options.modules;
  const adapters = options.adaptersPath ? loadJsonFile<Record<string, unknown>>(options.adaptersPath) : options.adapters;
  const targetKey = options.targetKey ?? 'targets';
  const moduleTargetKey = options.moduleTargetKey ?? 'targets';
  const adapterKey = options.adapterKey ?? 'adapters';
  const failures: string[] = [];
  const targetIds = new Set(readNamedItems(registry?.[targetKey]).map((item) => item.id));
  const adapterSource = Array.isArray(adapters)
    ? adapters
    : (adapters && typeof adapters === 'object' ? (adapters as Record<string, unknown>)[adapterKey] ?? adapters : undefined);
  const adapterIds = new Set(readNamedItems(adapterSource).map((item) => item.id));

  for (const targetId of targetIds) {
    if (adapters && !adapterIds.has(targetId)) {
      failures.push(`target ${targetId}: missing adapter`);
    }
  }

  for (const adapterId of adapterIds) {
    if (!targetIds.has(adapterId)) {
      failures.push(`adapter ${adapterId}: missing target`);
    }
  }

  for (const moduleItem of readNamedItems(modules?.modules ?? modules)) {
    const rawTargets = (moduleItem[moduleTargetKey] ?? moduleItem.sdkTargets ?? []) as string[];
    for (const targetId of rawTargets) {
      if (!targetIds.has(targetId)) {
        failures.push(`module ${moduleItem.id ?? moduleItem.name ?? '<unknown>'}: unknown target ${targetId}`);
      }
    }
  }

  return {
    ok: failures.length === 0,
    failures,
    targetCount: targetIds.size,
  };
}

function readNamedItems(value: unknown): NamedRegistryItem[] {
  if (Array.isArray(value)) {
    return value as NamedRegistryItem[];
  }
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).map(([id, item]) => ({
      id,
      ...(item && typeof item === 'object' ? (item as Record<string, unknown>) : {}),
    }));
  }
  return [];
}
