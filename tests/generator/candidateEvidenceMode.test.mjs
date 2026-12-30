import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  resolveEmitJobs,
  runGenerator,
} from '../../scripts/generator/generate-from-idl.mjs';
import { listActiveModuleNames, listActiveProfileNames, loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { materializeGenerationArtifactIndex } from '../../scripts/generator/lib/generation-observation.mjs';
import { sha256OfCanonicalJson } from '../../scripts/release/lib/release-utils.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const tempRoot = resolve(process.env.OFSL_GENERATOR_TEST_DIRECTORY ?? resolve(repoRoot, 'temp'));
const observationIndexPath = 'reports/migrations/v2/generator-observation.json';
const artifactIndexPath = 'reports/migrations/v2/generator-artifacts.json';

test('candidate-manifest 对非 active 的 all-modules current schema 集合必须在写盘前 fail-fast', () => {
  withTempRoot('candidate-evidence-mixed-', (outputRoot) => {
    const resolutionFailures = [];
    const jobs = resolveEmitJobs({ allModules: true }, resolutionFailures);
    assert.deepEqual(resolutionFailures, []);
    const idlMajors = new Set(jobs.map((job) => idlMajor(job.idlPath)));
    assert.equal(idlMajors.has(1), false, '历史 schema 不得进入 Generator all-modules');
    assert.equal(idlMajors.has(2), true, 'all-modules 必须只包含当前 IDL schema');

    const result = runGenerator({
      allModules: true,
      candidateManifest: true,
      outputRoot,
    });

    assert.match(result.failures.join('\n'), /candidate-manifest.*all-modules/i);
    assert.deepEqual(listFiles(outputRoot).filter((path) => path !== 'README.md'), [], 'fail-fast 前不得写 reports 或生成产物');
  });
});

test('candidate evidence-only 必须复用 active registry、byte-check 既有产物并只刷新 freshness reports', () => {
  withTempRoot('candidate-evidence-only-', (outputRoot) => {
    const layout = resolveOfslOutputLayout({
      sourceRoot: repoRoot,
      outputBaseRoot: outputRoot,
      mode: 'development',
    });
    const activeFailures = [];
    const activeNames = listActiveModuleNames(activeFailures);
    assert.deepEqual(activeFailures, []);
    assert.equal(new Set(activeNames).size, activeNames.length, 'active composition 含重复 unit');

    const generated = runGenerator({
      outputRoot: layout.paths.outputBaseRoot,
      generatedRoot: layout.paths.generated,
      mode: layout.paths.mode,
      candidateId: layout.paths.candidateId,
    });
    assert.deepEqual(generated.failures, []);
    assert.deepEqual(generated.jobs.map((job) => job.moduleName), activeNames);
    assert.ok(generated.artifactPlans.length > 0, '真实 Generator 必须先生成 active artifact inputs');
    const before = snapshotArtifactTree(layout);

    const result = runGenerator({
      candidateManifest: true,
      checkOnly: true,
      reuseGenerated: true,
      outputRoot: layout.paths.outputBaseRoot,
      generatedRoot: layout.paths.generated,
      mode: layout.paths.mode,
      candidateId: layout.paths.candidateId,
    });

    assert.deepEqual(result.failures, []);
    assert.deepEqual(result.jobs.map((job) => job.moduleName), activeNames);
    assert.deepEqual(snapshotArtifactTree(layout), before, 'evidence-only 不得写、删或改布局中的生成 artifact');

    const observation = readJson(outputRoot, observationIndexPath);
    const artifacts = readJson(outputRoot, artifactIndexPath);
    assert.match(observation.generationRunId, /^[a-f0-9]{64}$/);
    assert.equal(artifacts.generationRunId, observation.generationRunId);
    assert.equal(artifacts.sourceObservationIndexDigest, observation.indexDigest);
    assert.deepEqual(observation.modules.map((entry) => entry.module), [...activeNames].sort(compareOrdinal));
    assert.deepEqual(artifacts.modules.map((entry) => entry.module), [...activeNames].sort(compareOrdinal));
    const catalogPlans = result.artifactPlans.filter((plan) => plan.artifactKind === 'permission-catalog');
    const registry = loadModulesRegistry();
    const expectedProfileCatalogNames = listActiveProfileNames().map((name) => {
      const units = registry.sdkCompositions?.[name]?.contractUnits ?? [name];
      return units.length > 1 && Object.hasOwn(registry.modules ?? {}, name) ? `composition-${name}` : name;
    });
    const activeUnitAndProfileNames = [...new Set([...activeNames, ...expectedProfileCatalogNames])].sort(compareOrdinal);
    assert.deepEqual(catalogPlans.map((plan) => plan.moduleName), activeUnitAndProfileNames,
      '候选观察必须精确包含 active unit/profile 全部目录');
    assert.ok(catalogPlans.every((plan) => !Object.hasOwn(plan, 'templatePath')), '目录不得伪装为模板');
    for (const plan of catalogPlans.filter((item) => ['filesystem', 'ofstd'].includes(item.moduleName))) {
      const changed = materializeGenerationArtifactIndex(result.artifactPlans.map((item) => item === plan
        ? { ...item, text: `${item.text} ` } : item), {
        generationObservationIndex: observation, root: outputRoot,
      });
      const units = JSON.parse(plan.text).contractUnits;
      for (const entry of artifacts.modules) {
        const successor = changed.modules.find((item) => item.module === entry.module);
        assert.equal(entry.cabiDigest, successor.cabiDigest);
        assert.equal(entry.wasmDigest, successor.wasmDigest);
        assert.equal(entry.sdkDigest === successor.sdkDigest, !units.includes(entry.module),
          `目录字节必须只绑定所属 unit 的原 SDK 摘要：${plan.relativeOutputPath}:${entry.module}`);
      }
      assert.notEqual(sha256OfCanonicalJson(artifacts.modules), sha256OfCanonicalJson(changed.modules),
        '目录原始字节改变必须改变原候选聚合产物摘要输入');
    }
    assert.ok(catalogPlans.some((plan) => JSON.parse(plan.text).contractUnits.length === 14), '组合目录须绑定全部所属 unit');
    assert.ok(Object.keys(artifacts.templateDigestMap).every((path) => path.startsWith('generator/templates/')));
    assert.equal(observation.generatorDigestMap['scripts/generator/lib/permission-catalog.mjs'],
      sha256(readFileSync(resolve(repoRoot, 'scripts/generator/lib/permission-catalog.mjs'))));
    materializeGenerationArtifactIndex(result.artifactPlans, { generationObservationIndex: observation, root: outputRoot });
    verifyFreshnessClosure(observation);
  });
});

test('候选产物索引拒绝普通产物缺少模板，不能把缺失路径视为 metadata', () => {
  assert.throws(() => materializeGenerationArtifactIndex([{
    moduleName: 'filesystem', relativeOutputPath: 'dist/ts/filesystem/Filesystem.ts', text: 'export {};\n',
  }], {
    generationObservationIndex: { generationRunId: 'run', indexDigest: 'index' },
  }), /templatePath/);
});

test('候选产物索引拒绝未知 kind，即使已有合法模板路径也不能静默跳过', () => {
  assert.throws(() => materializeGenerationArtifactIndex([{
    artifactKind: 'unknown-metadata', moduleName: 'filesystem',
    relativeOutputPath: 'dist/metadata/unknown.json', text: '{}\n',
    templatePath: 'generator/templates/cpp_core/c_api_glue.ejs',
  }], {
    generationObservationIndex: { generationRunId: 'run', indexDigest: 'index' },
  }), /未知 generator artifactKind/);
});

function verifyFreshnessClosure(observation) {
  const expectedGeneratorInputs = [
    ...collectGeneratorImportClosure('scripts/generator/generate-from-idl.mjs'),
    'packages/ofsl-runtime/src/canonicalJson.ts',
  ].filter((path, index, paths) => paths.indexOf(path) === index).sort(compareOrdinal);
  const expectedTemplates = [
    ...listFilesRecursively('generator/templates/cpp_core'),
    ...listFilesRecursively('generator/templates/ts_sdk'),
    ...listFilesRecursively('generator/templates/cpp_sdk'),
  ].sort(compareOrdinal);
  assertDigestMap(observation.generatorDigestMap, expectedGeneratorInputs, 'generatorDigestMap');
  assertDigestMap(observation.templateDigestMap, expectedTemplates, 'templateDigestMap');
}

function assertDigestMap(digestMap, expectedPaths, label) {
  assert.ok(digestMap && typeof digestMap === 'object', `${label} 缺失`);
  for (const path of expectedPaths) {
    assert.equal(digestMap[path], sha256(readFileSync(resolve(repoRoot, path))), `${label} 未绑定当前输入：${path}`);
  }
}

function collectGeneratorImportClosure(entryPath) {
  const generatorRoot = resolve(repoRoot, 'scripts/generator');
  const pending = [entryPath];
  const visited = new Set();
  while (pending.length > 0) {
    const path = pending.pop();
    if (visited.has(path)) continue;
    visited.add(path);
    const absolutePath = resolve(repoRoot, path);
    for (const specifier of localModuleSpecifiers(readFileSync(absolutePath, 'utf8'))) {
      if (!specifier.startsWith('.')) continue;
      const dependency = resolveLocalModule(dirname(absolutePath), specifier);
      if (dependency && isContained(generatorRoot, dependency)) pending.push(toRepoPath(dependency));
    }
  }
  return [...visited].sort(compareOrdinal);
}

function localModuleSpecifiers(source) {
  const specifiers = [];
  const staticImports = /(?:^|\n)\s*(?:import|export)\s+(?:[^;]*?\s+from\s+)?['"]([^'"]+)['"]\s*;?/g;
  const dynamicImports = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of source.matchAll(staticImports)) specifiers.push(match[1]);
  for (const match of source.matchAll(dynamicImports)) specifiers.push(match[1]);
  return specifiers;
}

function resolveLocalModule(parent, specifier) {
  const candidate = resolve(parent, specifier);
  const candidates = extname(candidate)
    ? [candidate]
    : [candidate, `${candidate}.mjs`, `${candidate}.js`, `${candidate}.json`];
  return candidates.find((path) => existsSync(path) && statSync(path).isFile()) ?? null;
}

function listFilesRecursively(directory) {
  const absoluteDirectory = resolve(repoRoot, directory);
  return readdirSync(absoluteDirectory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(absoluteDirectory, entry.name);
    if (entry.isDirectory()) return listFilesRecursively(toRepoPath(path));
    return entry.isFile() ? [toRepoPath(path)] : [];
  });
}

function snapshotArtifactTree(layout) {
  const root = layout.paths.outputBaseRoot;
  assert.ok(isContained(root, layout.paths.generated), 'Generator 生成根必须来自且位于当前输出布局');
  const evidenceRoot = relative(root, resolve(root, 'reports/migrations/v2')).split(sep).join('/');
  return Object.fromEntries(listFilesFromRoot(root, root)
    .filter((path) => path !== evidenceRoot && !path.startsWith(`${evidenceRoot}/`))
    .map((path) => [path, sha256(readFileSync(resolve(root, path)))])
    .sort(([left], [right]) => compareOrdinal(left, right)));
}

function listFilesFromRoot(root, directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    assert.equal(entry.isSymbolicLink(), false, `测试输出不得包含链接：${path}`);
    if (entry.isDirectory()) return listFilesFromRoot(root, path);
    if (entry.isFile()) return [relative(root, path).split(sep).join('/')];
    assert.fail(`测试输出包含非普通文件：${path}`);
  });
}

function listFiles(root) {
  if (!existsSync(root)) return [];
  return listFilesFromRoot(root, root).sort(compareOrdinal);
}

function idlMajor(path) {
  const idl = JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8'));
  return Number.parseInt(idl.idlVersion, 10);
}

function readJson(root, path) {
  return JSON.parse(readFileSync(resolve(root, path), 'utf8'));
}

function withTempRoot(prefix, action) {
  if (!existsSync(tempRoot)) mkdirSync(tempRoot);
  assertOrdinaryDirectory(tempRoot);
  const realTempRoot = realpathSync(tempRoot);
  const root = mkdtempSync(resolve(realTempRoot, prefix));
  try {
    assertOwnedTempRoot(root, prefix, realTempRoot);
    writeFileSync(resolve(root, 'README.md'), [
      '# Generator 候选 evidence 测试临时目录',
      '',
      '归属：OFSL Generator 候选 evidence 回归测试。',
      '用途：保存本用例通过真实 Generator 在隔离输出布局中生成的 active artifacts 与 evidence reports。',
      '限制：不复制主 checkout 或其他候选的生成物；测试结束后仅删除本用例目录。',
      '',
    ].join('\n'), { encoding: 'utf8', flag: 'wx' });
    action(realpathSync(root));
  } finally {
    removeOwnedTempRoot(root, prefix, realTempRoot);
  }
}

function assertOrdinaryDirectory(path) {
  const metadata = lstatSync(path);
  assert.equal(metadata.isSymbolicLink(), false, `测试临时父目录不得是链接：${path}`);
  assert.equal(metadata.isDirectory(), true, `测试临时父路径必须是普通目录：${path}`);
  const realPath = realpathSync(path);
  assert.ok(isContained(realpathSync(repoRoot), realPath), `测试临时父目录必须位于本仓：${realPath}`);
  return realPath;
}

function assertOwnedTempRoot(root, prefix, parentRoot) {
  const metadata = lstatSync(root);
  assert.equal(metadata.isSymbolicLink(), false, `测试临时目录不得是链接：${root}`);
  assert.equal(metadata.isDirectory(), true, `测试临时路径必须是普通目录：${root}`);
  const realParent = realpathSync(parentRoot);
  const realRoot = realpathSync(root);
  const relation = relative(realParent, realRoot);
  assert.ok(relation !== '' && !isAbsolute(relation) && !relation.startsWith(`..${sep}`)
    && relation !== '..' && !relation.includes(sep), `只允许使用本测试直接创建的临时目录：${realRoot}`);
  assert.ok(basename(realRoot).startsWith(prefix), `临时目录名称必须匹配本测试前缀：${realRoot}`);
  return realRoot;
}

function removeOwnedTempRoot(root, prefix, parentRoot) {
  const realRoot = assertOwnedTempRoot(root, prefix, parentRoot);
  rmSync(realRoot, { recursive: true });
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function isContained(root, path) {
  const relation = relative(root, path);
  return relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`));
}

function toRepoPath(path) {
  return relative(repoRoot, path).split(sep).join('/');
}

function compareOrdinal(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
