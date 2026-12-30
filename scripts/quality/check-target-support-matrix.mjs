#!/usr/bin/env node
// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1a-target-support-diagnostics
// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2e-six-dim-declarations
// 6 维目标支持度矩阵质量门禁：校验 modules.json 活跃与已登记单元 IDL/API 中的 6 维 targetSupport 合法性与覆盖率。
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  TARGET_SUPPORT_PLATFORMS,
  resolveEffectiveTargetSupport,
  validateTargetSupportObject,
} from '@openfsn/ofsl-dsl-compiler';
import { validatePackageApi } from '@openfsn/package-config/api';
import { assertNoFailures, readJson, repoRoot } from '../lib/ofsl-contract-utils.mjs';
import { resolveOfslOutputLayout } from '../lib/ofsl-output-layout.mjs';

// 推导指定合约单元对应的已生成或已物化 package-api 文档候选路径（基于当前版本输出布局）。
function resolveUnitPackageApiCandidates(unitName, registry, webLayout) {
  const candidates = new Set();
  if (!webLayout) return [];
  candidates.add(resolve(webLayout.paths.generated, 'ts', unitName, 'docs/api/base.api.json'));
  candidates.add(resolve(webLayout.paths.sdk, 'modules', unitName, 'ts/docs/api/base.api.json'));

  const compositions = registry?.sdkCompositions ?? {};
  let matchedComposition = null;
  for (const [compName, comp] of Object.entries(compositions)) {
    if (Array.isArray(comp?.contractUnits) && comp.contractUnits.includes(unitName)) {
      matchedComposition = { compName, comp };
      break;
    }
  }
  const packageName = matchedComposition?.comp?.identity?.packageName
    ?? matchedComposition?.comp?.packageName
    ?? (matchedComposition?.compName === 'ofstd' ? '@openfsn/ofstd' : `@openfsn/ofsl-${unitName}`);
  const folderName = packageName.startsWith('@openfsn/') ? packageName.slice('@openfsn/'.length) : packageName;
  candidates.add(resolve(webLayout.paths.modules, 'openfsn', folderName, 'docs/api/base.api.json'));
  return [...candidates];
}

export function checkTargetSupportMatrix({
  rootDir = repoRoot,
  strict6d = false,
  modulesRegistry = null,
} = {}) {
  const registry = modulesRegistry ?? readJson('ofsl/registry/modules.json');
  const modules = registry?.modules ?? {};
  const failures = [];
  const coverage = Object.fromEntries(TARGET_SUPPORT_PLATFORMS.map((p) => [p, { explicit: 0, total: 0 }]));
  let webLayout = null;
  try {
    webLayout = resolveOfslOutputLayout({ sourceRoot: rootDir, outputTarget: 'web' });
  } catch {
    webLayout = null;
  }
  let checkedUnits = 0;
  let checkedFunctions = 0;
  let checkedApiDocs = 0;
  const validatedApiPaths = new Set();

  for (const [unitName, entry] of Object.entries(modules).sort(([a], [b]) => a.localeCompare(b))) {
    const idlRel = entry?.idl ?? `ofsl/idl/${unitName}/${unitName}.json`;
    const idlAbs = resolve(rootDir, idlRel);
    if (!existsSync(idlAbs)) {
      failures.push(`${unitName}: missing IDL ${idlRel}`);
      continue;
    }
    const idl = JSON.parse(readFileSync(idlAbs, 'utf8'));
    if (idl?.idlVersion !== '2.1.0') {
      continue;
    }
    checkedUnits += 1;
    for (const [serviceName, service] of Object.entries(idl.services ?? {})) {
      const serviceSupport = service?.attributes?.targetSupport;
      validateTargetSupportObject(
        serviceSupport,
        `${unitName}.services.${serviceName}.attributes.targetSupport`,
        failures,
      );
      if (strict6d && serviceSupport && typeof serviceSupport === 'object') {
        for (const platform of TARGET_SUPPORT_PLATFORMS) {
          if (!Object.hasOwn(serviceSupport, platform)) {
            failures.push(`[STRICT-6D] ${unitName}.services.${serviceName}.attributes.targetSupport missing ${platform}`);
          }
        }
      }
      for (const [fnName, fn] of Object.entries(service?.functions ?? {})) {
        checkedFunctions += 1;
        const fnSupport = fn?.attributes?.targetSupport;
        const fnPath = `${unitName}.services.${serviceName}.functions.${fnName}.attributes.targetSupport`;
        validateTargetSupportObject(fnSupport, fnPath, failures);
        resolveEffectiveTargetSupport(fnSupport);
        for (const platform of TARGET_SUPPORT_PLATFORMS) {
          coverage[platform].total += 1;
          if (fnSupport && typeof fnSupport === 'object' && Object.hasOwn(fnSupport, platform)) {
            coverage[platform].explicit += 1;
          } else if (strict6d) {
            failures.push(`[STRICT-6D] ${fnPath} missing ${platform}`);
          }
        }
      }
    }

    const activeApiCandidates = resolveUnitPackageApiCandidates(unitName, registry, webLayout);
    for (const apiAbs of activeApiCandidates) {
      if (!existsSync(apiAbs) || validatedApiPaths.has(apiAbs)) continue;
      validatedApiPaths.add(apiAbs);
      checkedApiDocs += 1;
      try {
        const apiDoc = JSON.parse(readFileSync(apiAbs, 'utf8'));
        const fragments = {};
        if (Array.isArray(apiDoc?.includes)) {
          const apiDir = dirname(apiAbs);
          for (const include of apiDoc.includes) {
            if (!include || typeof include.file !== 'string') continue;
            if (include.file.includes('..') || include.file.includes('\\') || include.file.startsWith('/')) continue;
            const fragAbs = resolve(apiDir, include.file);
            if (!existsSync(fragAbs)) continue;
            fragments[include.file] = JSON.parse(readFileSync(fragAbs, 'utf8'));
          }
        }
        const apiResult = validatePackageApi(
          apiDoc,
          Object.keys(fragments).length > 0 ? { fragments } : undefined,
        );
        if (!apiResult.valid) {
          for (const err of apiResult.errors) {
            failures.push(`${unitName} package-api ${err.path}: ${err.message}`);
          }
        }
      } catch (error) {
        failures.push(`${unitName}: invalid package-api JSON (${error instanceof Error ? error.message : String(error)})`);
      }
    }
  }

  return {
    checkedUnits,
    checkedFunctions,
    checkedApiDocs,
    coverage,
    strict6d,
    failures,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const strict6d = args.includes('--strict-6d');
  const unknown = args.filter((arg) => arg !== '--strict-6d');
  if (unknown.length > 0) {
    console.error(`未知参数：${unknown.join(', ')}`);
    process.exit(1);
  }
  const result = checkTargetSupportMatrix({ strict6d });
  const coverageText = TARGET_SUPPORT_PLATFORMS
    .map((p) => `${p}=${result.coverage[p].explicit}/${result.coverage[p].total}`)
    .join(' ');
  const apiNote = result.checkedApiDocs > 0
    ? `；已校验 ${result.checkedApiDocs} 份物化 package-api 文档`
    : '；当前版本 Web SDK 尚未物化，仅校验 IDL 真源';
  assertNoFailures(
    result.failures,
    `6 维 targetSupport 矩阵校验通过：${result.checkedUnits} 单元 / ${result.checkedFunctions} 方法（显式覆盖：${coverageText}${apiNote}）`,
  );
}
