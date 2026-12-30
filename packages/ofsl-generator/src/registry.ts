// SDK 目标注册表与模板契约检查器：纯粹只读注册表展开与闭合性验证，零子进程。
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  IdlcSchemaMap,
  ModulesRegistry,
  SdkTargetDescriptor,
  SdkTargetRegistry,
  TemplateContractCheckResult,
  TemplateContractValidationOptions,
} from './types.js';

export interface ExpandTemplatesOptions {
  moduleName: string;
  rootDir?: string;
  sdkTargetIds?: string[];
  sdkTargets?: SdkTargetRegistry;
  modulesRegistry?: ModulesRegistry;
  schemaMap?: IdlcSchemaMap;
  sdkSurface?: string;
  deliveryProfile?: string;
  failures?: string[];
}

/**
 * 将模块名转换为 PascalCase（如 `deterministic_random` → `DeterministicRandom`）。
 */
export function toPascalCase(value: string): string {
  return String(value ?? '')
    .split(/[^A-Za-z0-9]+/u)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');
}

/**
 * 将 idlc-schema-map 的 output 占位符替换为模块实际路径。
 */
export function resolveOutputPath(outputTemplate: string, moduleName: string, sdkSurface: string): string {
  const modulePascal = toPascalCase(moduleName);
  return outputTemplate
    .replaceAll('<SdkSurface>', sdkSurface)
    .replaceAll('<Module>', modulePascal)
    .replaceAll('<module>', moduleName);
}

/**
 * 为指定模块展开 emit 模板列表（alwaysEmit + 启用的 sdkTargets），返回 `[templatePath, outputPath][]`。
 */
export function expandTemplatesForModule(options: ExpandTemplatesOptions): Array<[string, string]> {
  const { moduleName, failures = [] } = options;
  const rootDir = options.rootDir ? resolve(options.rootDir) : process.cwd();
  const sdkTargets = options.sdkTargets ?? readJsonFile<SdkTargetRegistry>(resolve(rootDir, 'ofsl/registry/sdk-targets.json'));
  const schemaMap = options.schemaMap ?? readJsonFile<IdlcSchemaMap>(resolve(rootDir, 'generator/src/idlc-schema-map.json'));
  const modulesRegistry = options.modulesRegistry ?? readJsonFile<ModulesRegistry>(resolve(rootDir, 'ofsl/registry/modules.json'));

  const isTestFixture = options.deliveryProfile === 'test_fixture';
  const profile = isTestFixture ? null : modulesRegistry.modules?.[moduleName] ?? null;
  const sdkSurface = options.sdkSurface ?? profile?.sdkSurface;
  if (!sdkSurface) {
    failures.push(`modules.${moduleName}.sdkSurface: missing from modules registry`);
    return [];
  }

  const targetIds = options.sdkTargetIds ?? profile?.sdkTargets ?? [];
  const isFoundation = !isTestFixture && profile?.contractKind === 'foundation';
  const groupNames = [
    ...(isFoundation
      ? (sdkTargets.foundationAlwaysEmitTemplateGroups ?? [])
      : (sdkTargets.alwaysEmitTemplateGroups ?? [])),
    ...targetIds
      .map((targetId) => {
        const target = findTargetById(sdkTargets, targetId);
        if (!target) {
          failures.push(`sdk-target ${targetId}: not found in sdk-targets.json`);
          return null;
        }
        return isFoundation ? (target.foundationTemplateGroup ?? target.templateGroup) : target.templateGroup;
      })
      .filter((name): name is string => typeof name === 'string' && name.length > 0),
  ];

  const mapByPath = new Map((schemaMap.templates ?? []).map((entry) => [entry.path, entry]));
  const seen = new Set<string>();
  const templates: Array<[string, string]> = [];

  for (const groupName of groupNames) {
    const paths = sdkTargets.templateGroups?.[groupName];
    if (!paths) {
      failures.push(`templateGroups.${groupName}: missing in sdk-targets.json`);
      continue;
    }
    for (const templatePath of paths) {
      if (seen.has(templatePath)) continue;
      seen.add(templatePath);
      const mapEntry = mapByPath.get(templatePath);
      if (!mapEntry) {
        failures.push(`${templatePath}: missing from idlc-schema-map.json`);
        continue;
      }
      if (options.rootDir && !existsSync(resolve(rootDir, templatePath))) {
        failures.push(`${templatePath}: template file does not exist`);
        continue;
      }
      templates.push([templatePath, resolveOutputPath(mapEntry.output, moduleName, sdkSurface)]);
    }
  }

  return templates;
}

/**
 * 校验 Generator 模板契约与 `sdk-targets.json` templateGroups 闭合性。
 */
export function validateTemplateContracts(
  options: TemplateContractValidationOptions = {},
): TemplateContractCheckResult {
  const rootDir = options.rootDir ? resolve(options.rootDir) : process.cwd();
  const schemaMap = options.schemaMap ?? readJsonFile<IdlcSchemaMap>(resolve(rootDir, 'generator/src/idlc-schema-map.json'));
  const sdkTargets = options.sdkTargets ?? readJsonFile<SdkTargetRegistry>(resolve(rootDir, 'ofsl/registry/sdk-targets.json'));
  const failures: string[] = [];
  const templates = schemaMap.templates ?? [];
  const mapByPath = new Map(templates.map((template) => [template.path, template]));
  const requireFilesExist = options.requireFilesExist ?? Boolean(options.rootDir);

  for (const template of templates) {
    if (!template || typeof template.path !== 'string' || !template.path) {
      failures.push('idlc-schema-map.json: template entry missing path');
      continue;
    }
    if (typeof template.output !== 'string' || !template.output) {
      failures.push(`${template.path}: template entry missing output`);
    }
    if (requireFilesExist && !existsSync(resolve(rootDir, template.path))) {
      failures.push(`${template.path}: template file does not exist`);
    }
  }

  const groupEntries = Object.entries(sdkTargets.templateGroups ?? {});
  for (const [groupName, templatePaths] of groupEntries) {
    for (const templatePath of templatePaths) {
      if (!mapByPath.has(templatePath)) {
        failures.push(`${templatePath}: sdk-targets templateGroups.${groupName} missing from idlc-schema-map.json`);
      }
    }
  }

  for (const target of sdkTargets.targets ?? []) {
    if (!sdkTargets.templateGroups?.[target.templateGroup]) {
      failures.push(`sdk-targets targets.${target.id}: undefined templateGroup ${target.templateGroup}`);
    }
  }

  return {
    valid: failures.length === 0,
    checkedTemplates: templates.length,
    checkedGroups: groupEntries.length,
    failures,
  };
}

function findTargetById(sdkTargets: SdkTargetRegistry, targetId: string): SdkTargetDescriptor | undefined {
  return (sdkTargets.targets ?? []).find((target) => target.id === targetId);
}

function readJsonFile<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}
