// @aiep ofsl-runtime-authorization-system-development-plan#feature/catalog
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, repoRoot } from '../../lib/ofsl-contract-utils.mjs';
import { loadIdl } from './load-idl.mjs';
import { buildEmitContext } from './emit-context.mjs';
import { assertDatabaseWebValidationBinding, buildPermissionCatalog } from './permission-catalog.mjs';
import { writeArtifacts } from './artifact-checker.mjs';
import { assertSafeArtifactDirectory } from './artifact-directory-safety.mjs';
import { listActiveModuleNames } from '../load-sdk-targets.mjs';
import { resolveOfslOutputLayoutBinding } from '../../lib/ofsl-output-layout.mjs';
import { resolveNativeArtifactTarget } from '../../native/native-artifact-specs.mjs';

export function resolveNativeRuntimeCatalog({ generatedRoot, units, allowRuntimeAggregate = false }) {
  return createCatalogResolver(generatedRoot)(units, allowRuntimeAggregate);
}

export function resolveNativeRuntimeCatalogBatch({ generatedRoot, requests }) {
  if (!Array.isArray(requests) || !requests.length) throw new Error('Runtime目录批次缺真实请求');
  const identities = new Set();
  for (const request of requests) {
    if (!request || typeof request.id !== 'string' || !request.id.length || identities.has(request.id)) {
      throw new Error('Runtime目录批次请求身份无效或重复');
    }
    identities.add(request.id);
    if (!['module', 'runtime'].includes(request.mode)) throw new Error(`Runtime目录批次模式无效：${request.id}`);
    if (!Array.isArray(request.units) || request.units.some((unit) => typeof unit !== 'string')) {
      throw new Error(`Runtime目录批次单元集合无效：${request.id}`);
    }
  }
  const select = createCatalogResolver(generatedRoot);
  return requests.map(({ id, mode, units }) => ({ id, mode, units: [...new Set(units)].sort(),
    path: select(units, mode === 'runtime') }));
}

// 缓存只属于本次配置进程；每个真实请求仍检查目录文件和原始字节。
function createCatalogResolver(generatedRoot) {
  const failures = [];
  const registry = readJson('ofsl/registry/modules.json');
  const active = new Set(listActiveModuleNames(failures, { registry }));
  const contexts = new Map();
  const catalogTexts = new Map();
  let configuration;
  function catalogText(selected) {
    const key = JSON.stringify(selected);
    if (catalogTexts.has(key)) return catalogTexts.get(key);
    configuration ??= readJson('openfsn.package.json');
    for (const unit of selected) {
      if (contexts.has(unit)) continue;
      const descriptor = registry.modules[unit];
      const idl = loadIdl(descriptor.idl, failures);
      contexts.set(unit, buildEmitContext({ idl, requestedModuleName: unit, sdkSurface: descriptor.sdkSurface,
        coreBinding: descriptor.coreBinding, sdkTargetIds: [], packageLicense: configuration.license }, failures));
    }
    if (failures.length) throw new Error(failures.join('\n'));
    const text = `${JSON.stringify(buildPermissionCatalog(selected.map((unit) => contexts.get(unit))))}\n`;
    catalogTexts.set(key, text);
    return text;
  }
  return (units, allowRuntimeAggregate) => {
    const selected = [...new Set(units)].sort();
    if (!selected.length || selected.some((unit) => !Object.hasOwn(registry.modules,unit))) throw new Error('Runtime目录选择包含未知单元');
    if (selected.some((unit) => !active.has(unit))) {
      const purpose = process.env.OPENFSN_OFSL_DATABASE_VALIDATION_PURPOSE;
      if (selected.length !== 1 || selected[0] !== 'database') return '-unsupported';
      if (purpose === 'database-web-validation') {
        assertDatabaseWebValidationBinding({ generatedRoot, moduleNames: selected });
      } else {
        if (purpose !== 'database-native-validation') return '-unsupported';
        const layout = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot, environment: process.env });
        if (layout.paths.mode !== 'release' || !layout.paths.candidateId
            || layout.paths.outputTarget !== resolveNativeArtifactTarget().outputTarget
            || resolve(generatedRoot) !== resolve(layout.paths.generated)) throw new Error('database Runtime目录必须绑定 Native 独立候选');
      }
    }
    const text = catalogText(selected);
    const directory = resolve(generatedRoot, 'metadata/permission-catalog');
    if (!assertSafeArtifactDirectory(repoRoot, directory, failures, 'Runtime目录')) throw new Error(failures.join('\n'));
    const candidateEntries = [
      ...selected.map((unit) => [unit, [unit]]),
      ...Object.entries(registry.sdkCompositions ?? {}).map(([compName, comp]) => {
        const compUnits = comp?.contractUnits ?? [];
        const catalogKey = compUnits.length > 1 && Object.hasOwn(registry.modules ?? {}, compName)
          ? `composition-${compName}`
          : compName;
        return [catalogKey, compUnits];
      }),
    ];
    for (const [name, declaredUnits] of candidateEntries) {
      if (JSON.stringify([...declaredUnits].sort()) !== JSON.stringify(selected)) continue;
      const candidate = resolve(directory, `${name}.json`);
      if (!existsSync(candidate)) throw new Error(`物理模块目录缺失，须先执行正式Generator：${candidate}`);
      if (!lstatSync(candidate).isFile() || lstatSync(candidate).isSymbolicLink()) throw new Error(`Runtime目录必须为普通文件：${candidate}`);
      const currentText = readFileSync(candidate, 'utf8');
      const current = JSON.parse(currentText);
      if (JSON.stringify(current.contractUnits) !== JSON.stringify(selected)) throw new Error(`正式Generator目录集合不一致：${candidate}`);
      if (currentText !== text) throw new Error(`正式Generator目录失鲜，须先重新生成：${candidate}`);
      return candidate;
    }
    if (!allowRuntimeAggregate) throw new Error('物理模块目录缺失，须先执行正式Generator');
    const outputPath = resolve(directory, 'native-runtime.json');
    if (existsSync(outputPath) && (!lstatSync(outputPath).isFile() || lstatSync(outputPath).isSymbolicLink())) {
      throw new Error(`Runtime目录必须为普通文件：${outputPath}`);
    }
    if (existsSync(outputPath) && readFileSync(outputPath, 'utf8') !== text) {
      throw new Error(`Native Runtime目录已有不同集合或失鲜字节：${outputPath}`);
    }
    const count = writeArtifacts([{ relativeOutputPath: 'dist/metadata/permission-catalog/native-runtime.json',
      outputPath, text, moduleName: 'native-runtime', isV2: true, deliveryProfile: 'module' }],
    { outputRoot: repoRoot, generatedRoot: resolve(generatedRoot), failures });
    if (count !== 1 || failures.length) throw new Error(failures.join('\n') || 'Runtime目录未完整写入');
    return outputPath;
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv[2] === '--batch') {
      const [, generatedRoot, requestsJson] = process.argv.slice(2);
      if (!generatedRoot || !requestsJson || process.argv.length !== 5) throw new Error('用法：native-runtime-catalog --batch <generatedRoot> <requests-json>');
      process.stdout.write(`${JSON.stringify(resolveNativeRuntimeCatalogBatch({ generatedRoot, requests: JSON.parse(requestsJson) }))}\n`);
    } else {
      const [generatedRoot, csv, mode] = process.argv.slice(2);
      if (!generatedRoot || !csv || !['module', 'runtime'].includes(mode)) throw new Error('用法：native-runtime-catalog <generatedRoot> <unit,...> <module|runtime>');
      process.stdout.write(`${resolveNativeRuntimeCatalog({ generatedRoot, units: csv.split(','), allowRuntimeAggregate: mode === 'runtime' })}\n`);
    }
  } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}
