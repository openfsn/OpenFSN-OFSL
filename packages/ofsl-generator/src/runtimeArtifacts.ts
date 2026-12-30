// v2 TypeScript SDK 运行时派生产物计划与校验：兼容平铺与纯净三槽（ts/js/types）布局。
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import type { TsSdkOwnerPartPlan, TsSdkRuntimeArtifactPlan } from './types.js';

const OWNER_RUNTIME_IMPORT_PATTERN = /from ['"](\.\/owners\/([A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*)(?:\.js)?)['"]/g;

/**
 * 验证 v2 barrel 的 owner 相对导入均存在同源派生产物（兼容平铺与三槽布局）。
 */
export function validateV2TsSdkRuntimeArtifacts(
  directory: string,
  failures: string[] = [],
): TsSdkRuntimeArtifactPlan | null {
  const plan = readV2TsSdkRuntimeArtifactPlan(directory, failures);
  if (!plan) return null;
  for (const artifact of plan.entryArtifacts) {
    assertDerivedFile(plan, artifact, failures);
  }
  for (const ownerPart of plan.ownerParts) {
    for (const artifact of ownerPart.artifacts) {
      assertDerivedFile(plan, artifact, failures, ownerPart.importSpecifier);
    }
  }
  return plan;
}

/**
 * 读取并解析 v2 TypeScript SDK 包的运行时派生产物计划。
 */
export function readV2TsSdkRuntimeArtifactPlan(
  directory: string,
  failures: string[] = [],
): TsSdkRuntimeArtifactPlan | null {
  const packagePath = resolve(directory, 'package.json');
  if (!existsSync(packagePath)) return null;
  let packageJson: Record<string, unknown>;
  try {
    packageJson = JSON.parse(readFileSync(packagePath, 'utf8')) as Record<string, unknown>;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failures.push(`${packagePath}: 无法读取 TypeScript SDK package：${message}`);
    return null;
  }
  const openfsn = packageJson.openfsn as Record<string, unknown> | undefined;
  if (openfsn?.sdkLayout !== 'owner-parts') return null;

  const exportsField = packageJson.exports as Record<string, Record<string, unknown>> | undefined;
  const sourceEntry = exportsField?.['.']?.['openfsn-src'];
  if (typeof sourceEntry !== 'string' || !/^\.\/(?:ts\/)?[A-Za-z0-9_]+\.ts$/.test(sourceEntry)) {
    failures.push(`${packagePath}: v2 package 缺少受管 source barrel`);
    return null;
  }
  const sourceRelative = sourceEntry.slice(2);
  const sourcePath = resolve(directory, sourceRelative);
  if (!isInside(directory, sourcePath) || !existsSync(sourcePath)) {
    failures.push(`${packagePath}: v2 source barrel 不存在或越界`);
    return null;
  }
  const isThreeSlot = sourceRelative.startsWith('ts/');
  const sourceBase = basename(sourceRelative, '.ts');
  const slotPrefixes = {
    sourceSlotPrefix: isThreeSlot ? 'ts/' : '',
    jsSlotPrefix: isThreeSlot ? 'js/' : '',
    typesSlotPrefix: isThreeSlot ? 'types/default/' : '',
  };
  const barrel = readFileSync(sourcePath, 'utf8');
  const ownerParts: TsSdkOwnerPartPlan[] = [];
  for (const match of barrel.matchAll(OWNER_RUNTIME_IMPORT_PATTERN)) {
    const [, specifier, stem] = match;
    const sourceRelativePath = `${slotPrefixes.sourceSlotPrefix}owners/${stem}.ts`;
    const artifacts = new Set<string>();
    collectOwnerRuntimeArtifacts(directory, sourceRelativePath, artifacts, new Set(), failures, slotPrefixes);
    ownerParts.push({
      importSpecifier: specifier,
      stem,
      artifacts: [...artifacts].sort(),
    });
  }
  return {
    unit: basename(resolve(directory)),
    directory: resolve(directory),
    packagePath,
    packageJson,
    sourceEntry,
    entryArtifacts: [`${slotPrefixes.jsSlotPrefix}${sourceBase}.js`, `${slotPrefixes.typesSlotPrefix}${sourceBase}.d.ts`],
    ownerParts,
  };
}

function collectOwnerRuntimeArtifacts(
  directory: string,
  sourceRelativePath: string,
  artifacts: Set<string>,
  visited: Set<string>,
  failures: string[],
  slotPrefixes: { sourceSlotPrefix: string; jsSlotPrefix: string; typesSlotPrefix: string },
): void {
  const { sourceSlotPrefix, jsSlotPrefix, typesSlotPrefix } = slotPrefixes;
  const normalizedPath = sourceRelativePath.replaceAll('\\', '/');
  if (visited.has(normalizedPath)) return;
  visited.add(normalizedPath);
  const sourcePath = resolve(directory, normalizedPath);
  const ownersRoot = resolve(directory, `${sourceSlotPrefix}owners`);
  if (!isInside(ownersRoot, sourcePath) || !existsSync(sourcePath)) {
    failures.push(`${directory}: v2 TypeScript SDK owner source missing=${normalizedPath}`);
    return;
  }
  const ownerSourceBase = resolve(directory, sourceSlotPrefix || '.');
  const artifactStem = relative(ownerSourceBase, sourcePath).replaceAll('\\', '/').slice(0, -'.ts'.length);
  artifacts.add(`${sourceSlotPrefix}${artifactStem}.ts`);
  artifacts.add(`${jsSlotPrefix}${artifactStem}.js`);
  artifacts.add(`${typesSlotPrefix}${artifactStem}.d.ts`);
  const source = readFileSync(sourcePath, 'utf8');
  const importPattern = /from\s+['"](\.{1,2}\/[^'"]+)['"]/g;
  for (const match of source.matchAll(importPattern)) {
    const rawSpecifier = match[1];
    if (rawSpecifier.endsWith('.wasm.js') || rawSpecifier.endsWith('.wasm')) continue;
    const normalizedSpecifier = rawSpecifier.endsWith('.js')
      ? rawSpecifier.replace(/\.js$/u, '.ts')
      : rawSpecifier.endsWith('.ts')
        ? rawSpecifier
        : `${rawSpecifier}.ts`;
    const importedTsPath = resolve(dirname(sourcePath), normalizedSpecifier);
    if (!isInside(ownersRoot, importedTsPath)) continue;
    const importedRelativePath = relative(directory, importedTsPath).replaceAll('\\', '/');
    collectOwnerRuntimeArtifacts(directory, importedRelativePath, artifacts, visited, failures, slotPrefixes);
  }
}

function assertDerivedFile(
  plan: TsSdkRuntimeArtifactPlan,
  relativePath: string,
  failures: string[],
  specifier: string | null = null,
): void {
  const path = resolve(plan.directory, relativePath);
  if (!isInside(plan.directory, path) || !existsSync(path)) {
    failures.push(`unit=${plan.unit} import=${specifier ?? plan.sourceEntry} missing=${relativePath}`);
  }
}

function isInside(root: string, path: string): boolean {
  const relation = relative(resolve(root), resolve(path));
  return relation !== '..' && !relation.startsWith('..\\') && !relation.startsWith('../');
}
