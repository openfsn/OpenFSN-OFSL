// Spec0002 的归属表只保存引用。Web 能力和版本从本次生成或消费的契约读取。
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadJsonFile, validateJsonBySchema } from '@openfsn/codegen-kit';
import { loadPackageApi } from '@openfsn/package-config/api';
import { readRepositoryVersion, repoRoot } from '../lib/ofsl-contract-utils.mjs';
import { resolveMethodTargetSupport } from '../sdk/package-api-target-support.mjs';
import { RELEASE_ELIGIBLE_MODULES } from '../release/lib/release-eligible-modules.mjs';

const read = path => loadJsonFile(resolve(repoRoot, path));

function isProfileActiveAndUnstaged(registry, profileName) {
  const activeProfiles = Array.isArray(registry?.activeProfiles) ? registry.activeProfiles : [];
  if (!activeProfiles.includes(profileName)) return false;
  const entry = registry?.sdkCompositions?.[profileName] ?? registry?.modules?.[profileName];
  return Boolean(entry) && entry.staged !== true && entry.stage !== 'staged';
}

export function verifyModuleGovernanceSsot({
  registry = read('ofsl/registry/modules.json'),
  manifestSchema = read('ofsl/schema/artifact-manifest.v1.schema.json'),
  releaseEligibleModules = RELEASE_ELIGIBLE_MODULES,
} = {}) {
  const activeProfiles = Array.isArray(registry?.activeProfiles) ? registry.activeProfiles : [];
  const ofstdActive = isProfileActiveAndUnstaged(registry, 'ofstd') && Boolean(registry?.sdkCompositions?.ofstd);
  const expectedModules = [...new Set([...(ofstdActive ? ['foundation'] : []), ...activeProfiles])];
  const expectedSet = new Set(expectedModules);
  const manifestEnum = manifestSchema?.properties?.module?.enum;
  if (!Array.isArray(manifestEnum)) {
    throw new Error('artifact-manifest.v1.schema.json 缺少 properties.module.enum');
  }
  if (new Set(manifestEnum).size !== manifestEnum.length) {
    throw new Error('artifact-manifest.v1.schema.json properties.module.enum 存在重复项');
  }
  const manifestSet = new Set(manifestEnum);
  const missing = expectedModules.filter((name) => !manifestSet.has(name));
  const extra = manifestEnum.filter((name) => !expectedSet.has(name));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(`artifact-manifest.v1.schema.json module enum 与 modules.json activeProfiles 不一致：missing=[${missing.join(', ')}] extra=[${extra.join(', ')}]`);
  }
  for (const mod of releaseEligibleModules) {
    const profileName = mod === 'foundation' ? 'ofstd' : mod;
    if (!expectedSet.has(mod) || !isProfileActiveAndUnstaged(registry, profileName)) {
      throw new Error(`release-eligible 模块未对齐 modules.json 活跃且非 staged activeProfiles：${mod}`);
    }
  }
  return { expectedModules, manifestEnum: [...manifestEnum], releaseEligibleModules: [...releaseEligibleModules] };
}
export function resolveApiMatrix(data = read('ofsl/registry/js-ts-node-api-matrix.json')) {
  const schema = read('ofsl/schema/js-ts-node-api-matrix.schema.json');
  const result = validateJsonBySchema({ data, schema, label: 'API 归属表' });
  if (result.errors.length) throw new Error(result.errors.join('\n'));
  const registry = read('ofsl/registry/modules.json');
  const version = readRepositoryVersion({ sourceRoot: repoRoot });
  const units = new Map();
  const names = new Set();
  return data.entries.map(row => {
    if (names.has(row.api)) throw new Error('重复 API 归属：' + row.api);
    names.add(row.api);
    if (!row.symbol) return row;
    const [unit, name] = row.symbol.split('.');
    if (!Object.hasOwn(registry.modules, unit)) throw new Error('未注册单元：' + unit);
    const owner = registry.sdkCompositions.ofstd.contractUnits.includes(unit) ? 'ofstd' : 'ofsl_module';
    if (row.ownership !== owner) throw new Error('归属与单元不匹配：' + row.api);
    if (!units.has(unit)) units.set(unit, read(registry.modules[unit].idl));
    const idl = units.get(unit);
    const matches = Object.entries(idl.services).filter(([, service]) => Object.hasOwn(service.functions, name));
    if (matches.length !== 1) throw new Error('无法唯一定位符号：' + row.symbol);
    const [serviceName, service] = matches[0];
    const fn = service.functions[name];
    if (fn.action === 'delete' || fn.exposure !== 'portable_api' || !fn.publicMethod || !fn.cSymbol) {
      throw new Error('引用已删除或非公开方法：' + row.symbol);
    }
    const support = resolveMethodTargetSupport({ idl, serviceName }, { name });
    if (!support) throw new Error('缺少 Web 支持声明：' + row.symbol);
    return { ...row, targetModule: unit, targetVersion: version, webSupport: support.web,
      catalogId: `ofsl:${unit}:method:${fn.publicOwner}:${fn.publicMethod}:${fn.cSymbol}` };
  });
}

// 仅核验当前组件的单元。分批构建时不读取其他版本或其他候选的残留 catalog。
export function verifyMatrixCatalog(rows, loaded, units) {
  const { catalog } = loaded;
  const symbols = new Map(loaded.symbols.map(symbol => [symbol.id, symbol]));
  let checked = 0;
  for (const row of rows) {
    if (!row.targetModule || !units.includes(row.targetModule)) continue;
    const entry = symbols.get(row.catalogId);
    if (catalog.package.version !== row.targetVersion || entry?.kind !== 'method'
        || entry.targetSupport?.web !== row.webSupport) {
      throw new Error(`API 目录缺失或版本、Web 支持不一致：${row.symbol}，${catalog.package.name}`);
    }
    checked++;
  }
  return checked;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ssot = verifyModuleGovernanceSsot();
  const rows = resolveApiMatrix();
  const args = process.argv.slice(2);
  if (args[0] === '--json' && args.length === 1) console.log(JSON.stringify(rows, null, 2));
  else {
    console.log(`API 归属 ${rows.length} 项，IDL 引用 ${rows.filter(row => row.symbol).length} 项；SSOT 模块 ${ssot.manifestEnum.length} 项 / release 资格 ${ssot.releaseEligibleModules.length} 项`);
    for (const path of args) {
      const packageRoot = resolve(path);
      const { name, version } = loadJsonFile(resolve(packageRoot, 'openfsn.package.json'));
      const loaded = loadPackageApi({ packageRoot, packageMetadata: { name, version } });
      const units = [...new Set(loaded.symbols.map(symbol => symbol.id.split(':')[1]))];
      const count = verifyMatrixCatalog(rows, loaded, units);
      if (!count) throw new Error('目录没有可核验的归属项：' + path);
      console.log(`${loaded.catalog.package.name} 已核对 ${count} 项`);
    }
  }
}
