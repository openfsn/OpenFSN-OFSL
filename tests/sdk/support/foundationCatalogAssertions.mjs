import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { loadPackageApi } from '@openfsn/package-config/api';
import { runGenerator } from '../../../scripts/generator/generate-from-idl.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { writePackageApiCatalog } from '../../../scripts/sdk/package-api-catalog.mjs';
import { repoRoot } from '../../config/testSupport.mjs';

const taskTempRoot = resolve(repoRoot, 'temp/p42-foundation-catalog-fixture-batch-20261014');
mkdirSync(taskTempRoot, { recursive: true });
assert.equal(lstatSync(taskTempRoot).isSymbolicLink(), false);
try {
  writeFileSync(join(taskTempRoot, 'README.md'), 'Plan0042 catalog 测试独占目录；保留 RED/GREEN 原始日志，仅清理本轮夹具子目录。\n', { flag: 'wx' });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}

function createFixtureRoot(prefix) {
  return mkdtempSync(join(taskTempRoot, prefix));
}

function removeFixtureRoot(fixtureRoot) {
  const resolved = resolve(fixtureRoot);
  assert.ok(resolved.startsWith(`${taskTempRoot}${sep}`));
  const checkLinks = (path) => {
    assert.equal(lstatSync(path).isSymbolicLink(), false, `夹具不得含链接：${path}`);
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      assert.equal(entry.isSymbolicLink(), false, `夹具不得含链接：${entry.name}`);
      if (entry.isDirectory()) checkLinks(join(path, entry.name));
    }
  };
  checkLinks(resolved);
  rmSync(resolved, { recursive: true, force: false });
}

const foundationMethods = [
  ['foundation.SecureRandom', 'fill', 'ofsn_random_fill'],
  ['foundation.Version', 'get', 'ofsn_version_get'],
  ['foundation.Capability', 'query', 'ofsn_capability_query'],
  ['foundation.Status', 'message', 'ofsn_status_message_get'],
  ['foundation.Status', 'name', 'ofsn_status_name_get'],
];

let foundationSeed;
let foundationSeedRoot;
let foundationSeedFailure;

function snapshotFiles(root) {
  assert.equal(lstatSync(root).isSymbolicLink(), false, `夹具不得含链接：${root}`);
  const files = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    assert.equal(lstatSync(path).isSymbolicLink(), false, `夹具不得含链接：${path}`);
    if (entry.isDirectory()) {
      files.push(...snapshotFiles(path).map(([name, bytes]) => [`${entry.name}/${name}`, bytes]));
    } else {
      assert.equal(entry.isFile(), true, `夹具仅允许普通文件：${path}`);
      files.push([entry.name, readFileSync(path)]);
    }
  }
  return files.sort(([left], [right]) => left.localeCompare(right));
}

function generateFoundationFixture(outputRoot) {
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot, mode: 'development' });
  const generated = runGenerator({ moduleNames: ['foundation'], outputRoot, generatedRoot: layout.paths.generated,
    mode: layout.paths.mode, packageLicense: layout.config.license, apiPath: layout.config.api });
  assert.deepEqual(generated.failures, []);
  assert.equal(generated.jobs.length, 1);
  return layout;
}

function prepareFoundationSeed() {
  if (foundationSeed) return foundationSeed;
  if (foundationSeedFailure) throw foundationSeedFailure;
  try {
    foundationSeedRoot = createFixtureRoot('foundation-seed-');
    writeFileSync(join(foundationSeedRoot, 'README.md'), '同一 Node:test worker 私有 Foundation seed；只编译一次，各 case 只复制原字节。\n', { flag: 'wx' });
    const layout = generateFoundationFixture(foundationSeedRoot);
    const inputSnapshot = snapshotFiles(layout.paths.generated);
    const compiled = spawnSync(process.execPath, ['scripts/sdk/build-sdk.mjs', '--module', 'foundation',
      '--output-root', foundationSeedRoot, '--mode', layout.paths.mode], {
      cwd: repoRoot, env: { ...process.env, ...createOfslOutputLayoutEnvironment(layout) },
      shell: false, encoding: 'utf8', windowsHide: true,
    });
    assert.equal(compiled.error, undefined);
    assert.equal(compiled.status, 0, compiled.stderr || compiled.stdout);
    foundationSeed = { layout, inputSnapshot, outputSnapshot: snapshotFiles(layout.paths.generated) };
    console.log(`[Foundation 编译夹具] worker PID=${process.pid} SDK CLI PID=${compiled.pid} exit=${compiled.status}\n${compiled.stdout}`);
    return foundationSeed;
  } catch (error) {
    foundationSeedFailure = error;
    throw error;
  }
}

function assertFoundationSeedUnchanged() {
  if (!foundationSeed) return;
  assert.deepEqual(snapshotFiles(foundationSeed.layout.paths.generated), foundationSeed.outputSnapshot,
    'Foundation seed 原字节不得被 case 修改');
}

function writeActualFoundationFixture(packageRoot, cppDirectory) {
  const current = prepareFoundationSeed();
  const subpath = relative(taskTempRoot, resolve(packageRoot));
  assert.ok(subpath && !isAbsolute(subpath) && subpath !== '..' && !subpath.startsWith(`..${sep}`));
  assert.ok(resolve(packageRoot) !== foundationSeedRoot && !resolve(packageRoot).startsWith(`${foundationSeedRoot}${sep}`));
  snapshotFiles(packageRoot);
  const layout = generateFoundationFixture(join(packageRoot, 'generated-source'));
  assert.deepEqual(snapshotFiles(layout.paths.generated), current.inputSnapshot,
    'Foundation case 编译前全部生成输入必须与本 worker seed 原字节一致');
  assertFoundationSeedUnchanged();
  for (const [source, destination, pattern] of [
    [join(current.layout.paths.generated, 'ts/foundation'), packageRoot, /\.(?:js|d\.ts)$/u],
    [join(current.layout.paths.generated, 'cpp_sdk/foundation'), join(packageRoot, cppDirectory), /\.hpp$/u],
  ]) {
    mkdirSync(destination, { recursive: true });
    for (const file of readdirSync(source, { withFileTypes: true })) {
      if (!file.isFile() || !pattern.test(file.name)) continue;
      cpSync(join(source, file.name), join(destination, file.name));
      assert.deepEqual(readFileSync(join(destination, file.name)), readFileSync(join(source, file.name)),
        `Foundation case 必须复制官方编译原字节：${file.name}`);
    }
  }
  assertFoundationSeedUnchanged();
  console.log(`[Foundation 编译夹具] case 输入/输出原字节一致：${subpath}`);
}

test.after(() => {
  if (!foundationSeedRoot) return;
  assertFoundationSeedUnchanged();
  removeFixtureRoot(foundationSeedRoot);
});

function assertFoundationCatalog(symbols, tsId, jsId, cppId) {
  for (const owner of ['foundation.SecureRandom', 'foundation.Version', 'foundation.Capability', 'foundation.Status']) {
    const classes = symbols.filter((symbol) => symbol.kind === 'class' && symbol.owner === owner);
    assert.equal(classes.length, 1, `${owner} 必须仅登记一次 class`);
    assert.deepEqual(classes[0].bindings.map(({ id, name }) => [id, name]).sort(), [
      [tsId, owner.split('.').at(-1)], [jsId, owner.split('.').at(-1)],
      [cppId, `openfsn::${owner.replaceAll('.', '::')}`],
    ].sort());
  }
  const methods = symbols.filter((symbol) => symbol.kind === 'method' && symbol.id.startsWith('ofsl:foundation:'));
  assert.deepEqual(methods.map(({ owner, name }) => `${owner}.${name}`).sort(),
    foundationMethods.map(([owner, name]) => `${owner}.${name}`).sort());
  for (const [owner, name, cName] of foundationMethods) {
    const symbol = methods.find((item) => item.owner === owner && item.name === name);
    assert.equal(symbol.id, `ofsl:foundation:method:${owner}:${name}:${cName}`);
    const className = owner.split('.').at(-1);
    assert.deepEqual(symbol.bindings.map(({ id, name: bindingName }) => [id, bindingName]).sort(), [
      [tsId, `${className}.${name}`], [jsId, `${className}.${name}`],
      [cppId, `openfsn::foundation::${className}::${name}`],
    ].sort());
  }
  for (const [owner, name] of [['foundation.Version', 'GetResult'], ['foundation.Capability', 'QueryResult']]) {
    const results = symbols.filter((symbol) => symbol.id === `ofsl:foundation:type:${owner}:${name}`);
    assert.equal(results.length, 1);
    assert.equal(results[0].kind, 'type');
    assert.equal(results[0].owner, owner);
    assert.equal(results[0].name, name);
    assert.deepEqual(results[0].bindings.map(({ id, name: bindingName }) => [id, bindingName]).sort(), [
      [tsId, name], [cppId, `openfsn::foundation::${name}`],
    ].sort());
  }
}

export function assertFoundationFailureCases({ packageRoot, packageIdentity, makeContext, bindings, exists }) {
  writeActualFoundationFixture(packageRoot, 'include');
  const baseSnapshot = snapshotFiles(packageRoot);
  const bindingList = bindings({ moduleName: 'foundation', sdkSurface: 'Foundation' })
    .filter((binding) => binding.projection !== 'types');
  let caseCount = 0;
  const withCase = (action) => {
    const caseRoot = createFixtureRoot('foundation-rejection-');
    try {
      cpSync(packageRoot, caseRoot, { recursive: true });
      assert.deepEqual(snapshotFiles(caseRoot), baseSnapshot, '每个反例必须从相同基础夹具独立复制原字节');
      const emitContext = makeContext('foundation');
      action(caseRoot, emitContext);
      caseCount += 1;
    } finally {
      assert.deepEqual(snapshotFiles(packageRoot), baseSnapshot, '反例 mutation 不得污染基础夹具');
      assertFoundationSeedUnchanged();
      removeFixtureRoot(caseRoot);
    }
  };
  const cases = [
    ['Status.js', /static\s+async\s+message\(/u, 'static async missingMessage(', /缺少公开成员：Status\.message/u],
    ['Status.js', /static\s+async\s+name\(/u, 'static async missingName(', /缺少公开成员：Status\.name/u],
    ['Capability.js', /static\s+async\s+query\(/u, 'static async undeclaredQuery(', /缺少公开成员：Capability\.query/u],
    ['Version.d.ts', /interface\s+GetResult\b/u, 'interface MissingGetResult', /缺少公开类型：GetResult/u],
    ['Capability.d.ts', /interface\s+QueryResult\b/u, 'interface MissingQueryResult', /缺少公开类型：QueryResult/u],
  ];
  for (const [file, pattern, replacement, expectedError] of cases) {
    withCase((caseRoot, emitContext) => {
      const path = join(caseRoot, file);
      const original = readFileSync(path, 'utf8');
      assert.match(original, pattern, `反例必须命中真实编译产物：${file}`);
      writeFileSync(path, original.replace(pattern, replacement), 'utf8');
      assert.throws(() => writePackageApiCatalog({ packageRoot: caseRoot, surfaceKind: 'package', packageIdentity,
        emitContext, bindings: bindingList }), expectedError);
      assert.equal(exists(join(caseRoot, 'docs/api/base.api.json')), false);
    });
  }
  const queryFrom = (emitContext) => {
    const query = emitContext.foundationSymbols.find((symbol) => symbol.v2?.publicMethod === 'query');
    assert.ok(query);
    return query;
  };
  withCase((caseRoot, emitContext) => {
    emitContext.foundationSymbols.push(queryFrom(emitContext));
    assert.throws(() => writePackageApiCatalog({ packageRoot: caseRoot, surfaceKind: 'package', packageIdentity,
      emitContext, bindings: bindingList }), /公开符号 id 重复：ofsl:foundation:method:foundation\.Capability:query:/u);
  });
  const failures = [];
  const requireRejected = (mutate, expected) => {
    withCase((caseRoot, emitContext) => {
      mutate(queryFrom(emitContext));
      try {
        assert.throws(() => writePackageApiCatalog({ packageRoot: caseRoot, surfaceKind: 'package', packageIdentity,
          emitContext, bindings: bindingList }), expected);
      } catch (error) {
        failures.push(`${expected}: ${error.message}`);
      }
    });
  };
  requireRejected((query) => { delete query.v2.cSymbol; }, /Foundation 公开符号缺少 canonical v2\.cSymbol/u);
  requireRejected((query) => { query.cName = 'ofsn_undeclared_capability_query'; },
    /Foundation 机械 cName 与 canonical v2\.cSymbol 不一致/u);
  requireRejected((query) => { delete query.v2.publicMethod; }, /Foundation 公开符号缺少 publicMethod/u);
  assert.deepEqual(failures, [], '所有严格 Foundation descriptor 反例必须独立拒绝');
  assert.equal(caseCount, cases.length + 4);
  console.log(`[Foundation 编译夹具] 独立 mutation case=${caseCount}，基础夹具和 seed 原字节未变`);
}

export function assertDuplicateOwnerFailure({ packageRoot, packageIdentity, emitContext, bindings, exists }) {
  const owner = emitContext.publicOwnerModels.find((item) => item.className === 'SHA256');
  assert.ok(owner);
  emitContext.publicOwnerModels.push(owner);
  assert.throws(() => writePackageApiCatalog({ packageRoot, surfaceKind: 'package', packageIdentity,
    emitContext, bindings: bindings() }), /公开符号 id 重复：ofsl:crypto_primitives:/u);
  assert.equal(exists(join(packageRoot, 'docs/api/base.api.json')), false);
}

export function assertMaterializedFoundation({ tsApi, jsApi, deliveryRoot, tsPackageRoot, jsPackageRoot, apiPath }) {
  for (const api of [tsApi, jsApi]) {
    const methods = api.symbols.filter((symbol) => symbol.kind === 'method' && symbol.id.startsWith('ofsl:foundation:'));
    assert.deepEqual(methods.map(({ owner, name }) => `${owner}.${name}`).sort(),
      foundationMethods.map(([owner, name]) => `${owner}.${name}`).sort());
    for (const owner of ['foundation.SecureRandom', 'foundation.Version', 'foundation.Capability', 'foundation.Status']) {
      assert.equal(api.symbols.filter((symbol) => symbol.kind === 'class' && symbol.owner === owner).length, 1);
    }
  }
  for (const [owner, name] of [['foundation.Version', 'GetResult'], ['foundation.Capability', 'QueryResult']]) {
    const tsResults = tsApi.symbols.filter((symbol) => symbol.id === `ofsl:foundation:type:${owner}:${name}`);
    assert.equal(tsResults.length, 1);
    assert.deepEqual(tsResults[0].bindings.map(({ id, name: bindingName }) => [id, bindingName]), [['ts:foundation', name]]);
    assert.equal(jsApi.symbols.filter((symbol) => symbol.id === `ofsl:foundation:type:${owner}:${name}`).length, 0);
  }
  const foundationDeliveryRoot = resolve(deliveryRoot, 'modules/foundation');
  const packageMetadata = JSON.parse(readFileSync(resolve(tsPackageRoot, 'package.json'), 'utf8'));
  const deliveryApi = loadPackageApi({ packageRoot: foundationDeliveryRoot, apiPath, packageMetadata });
  for (const [owner, name] of [['foundation.Version', 'GetResult'], ['foundation.Capability', 'QueryResult']]) {
    const result = deliveryApi.symbols.find((symbol) => symbol.id === `ofsl:foundation:type:${owner}:${name}`);
    assert.deepEqual(result?.bindings.map(({ id, name: bindingName }) => [id, bindingName]).sort(), [
      ['delivery:ts:foundation', name], ['cpp:foundation:Foundation.hpp', `openfsn::foundation::${name}`],
    ].sort());
  }
  assert.match(readFileSync(resolve(tsPackageRoot, 'Version.d.ts'), 'utf8'),
    /export interface GetResult\s*\{\s*readonly outVersion: bigint;\s*\}/u);
  assert.match(readFileSync(resolve(tsPackageRoot, 'Capability.d.ts'), 'utf8'),
    /export interface QueryResult\s*\{\s*readonly outVersion: bigint;\s*readonly outSupported: number;\s*\}/u);
  const tsAggregation = readFileSync(resolve(tsPackageRoot, 'Foundation.d.ts'), 'utf8');
  assert.match(tsAggregation, /export type \{ GetResult \} from ['"]\.\/Version(?:\.js)?['"]/u);
  assert.match(tsAggregation, /export type \{ QueryResult \} from ['"]\.\/Capability(?:\.js)?['"]/u);
  for (const decl of ['Version.d.ts', 'Capability.d.ts', 'Foundation.d.ts']) {
    assert.equal(existsSync(resolve(jsPackageRoot, decl)), false, `js/ 槽位不得保留声明文件：${decl}`);
  }
  const cppRoot = resolve(foundationDeliveryRoot, 'cpp/include');
  assert.match(readFileSync(resolve(cppRoot, 'Version.hpp'), 'utf8'),
    /struct GetResult(?:\s+final)?\s*\{\s*uint64_t outVersion(?:\s*=\s*0)?;\s*\}/u);
  assert.match(readFileSync(resolve(cppRoot, 'Capability.hpp'), 'utf8'),
    /struct QueryResult(?:\s+final)?\s*\{\s*uint64_t outVersion(?:\s*=\s*0)?;\s*int32_t outSupported(?:\s*=\s*0)?;\s*\}/u);
  const aggregation = readFileSync(resolve(cppRoot, 'Foundation.hpp'), 'utf8');
  for (const name of ['SecureRandom', 'Version', 'Capability', 'Status']) {
    assert.ok(aggregation.includes(`#include "${name}.hpp"`));
  }
  const manifest = JSON.parse(readFileSync(resolve(deliveryRoot, 'manifest.json'), 'utf8'));
  const deliveredPaths = new Set(manifest.files.map(({ path }) => path));
  for (const name of ['Foundation', 'SecureRandom', 'Version', 'Capability', 'Status', 'ofsn_cpp_sdk_base', 'ofsn_cpp_json']) {
    const path = `modules/foundation/cpp/include/${name}.hpp`;
    assert.ok(lstatSync(resolve(deliveryRoot, path)).isFile(), `C++ 交付缺少公开头闭包：${path}`);
    assert.ok(deliveredPaths.has(path), `manifest 未登记 Foundation C++ 头闭包：${path}`);
  }
  assert.equal(existsSync(resolve(cppRoot, 'OFSLError.hpp')), false, 'v3 零异常 C++ SDK 不得交付已废弃的 OFSLError.hpp');
  assert.equal(deliveredPaths.has('modules/foundation/cpp/include/OFSLError.hpp'), false);
}

export { taskTempRoot, createFixtureRoot, removeFixtureRoot, foundationMethods, writeActualFoundationFixture, assertFoundationCatalog };
