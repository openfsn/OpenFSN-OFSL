#!/usr/bin/env node
// OFSTD browser full-vector gate：浏览器执行，Node 复用正式向量判定语义。
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep, extname } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { BROWSER_FULL_VECTOR_LEVEL } from '../../scripts/release/lib/wasm-artifacts.mjs';
import { assertManagedPath, assertRegularFilePath, runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';
import { bindCandidateToolOwnerRoot } from '../../scripts/build/build-all.mjs';
import { createPreferredPlaywrightEnvironment } from '../../scripts/examples/playwright-toolchain.mjs';
import { validateDeliveryManifest } from '../../scripts/release/lib/sdk-package-artifacts.mjs';
import { validateOfstdConsumerManifest } from '../../scripts/release/lib/ofstd-artifacts.mjs';
import { loadModulesRegistry, resolveModuleBinaryUnit } from '../../scripts/generator/load-sdk-targets.mjs';
import { resolveOfslOutputLayoutBinding } from '../../scripts/lib/ofsl-output-layout.mjs';
import { OFSTD_UNITS, loadUnitManifest } from '../ofstd/native/conformance-corpus.mjs';
import {
  assertMethodExists,
  loadErrorRegistry,
  loadModuleIdlFromManifest,
  validateExpectError,
} from '../framework/load-idl.mjs';
import { assertExpect, normalizeError } from '../framework/assert-expect.mjs';
import { decodeInput, decodeTypedValue, encodeTypedValue, isTypedArgsInput } from '../framework/decode-input.mjs';
import { foundationVectors } from '../ofstd/foundation-vectors.mjs';

const root = resolve(import.meta.dirname, '..', '..');
const registry = loadModulesRegistry();
const errorRegistry = loadErrorRegistry(root);
const browserUnits = loadBrowserUnits();
const timeoutMs = 120000;
export const MANAGED_PLAYWRIGHT_VERSION = '1.62.1';

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(JSON.stringify({ ok: false, status: 'NO-GO', error: error.message }, null, 2));
    process.exit(1);
  });
}

async function main() {
  const options = parseRunnerArgs(process.argv.slice(2));
  const engineName = options.browser;
  const playwright = await loadPlaywright({ browser: engineName });
  const engine = playwright?.engines?.[engineName];
  if (!engine) throw new Error(`未找到 Playwright ${engineName}；OFSTD full-vector browser gate 无法验证`);
  const deliveryRoot = options.deliveryRoot === null ? null : resolveDeliveryRoot(options.deliveryRoot);
  const delivery = assertBrowserAssets(deliveryRoot);
  const server = createServer((request, response) => serve(request, response, { deliveryRoot }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const port = server.address().port;
  const browser = await engine.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const resultPromise = waitForResult(server);
    await page.goto(`http://127.0.0.1:${port}/__ofstd.html`, { waitUntil: 'networkidle' });
    const result = await withTimeout(resultPromise, timeoutMs, 'OFSTD full-vector browser gate 超时');
    if (!result.ok) throw new Error(result.error);
    validateBrowserObservations(result);
    console.log(JSON.stringify({
      ok: true,
      status: 'passed',
      browser: engineName,
      equivalentFor: engineName === 'webkit' ? 'safari' : undefined,
      coverageLevel: result.coverageLevel,
      coverage: result.coverage,
      units: browserUnits.length,
      ...(delivery ? { delivery } : {}),
      playwright: playwright.metadata,
    }, null, 2));
  } finally {
    await browser.close();
    server.closeAllConnections?.();
    server.close();
  }
}

export function loadBrowserUnits() {
  return OFSTD_UNITS.map((unit) => {
    const manifest = loadUnitManifest(unit);
    const idlInfo = loadModuleIdlFromManifest(root, manifest);
    const vectors = unit.mode === 'foundation'
      ? foundationVectors
      : unit.vectors ? JSON.parse(readFileSync(resolve(root, 'tests/modules/ofstd', unit.vectors), 'utf8')) : [];
    const cases = [];
    const skipped = [];
    for (const vector of vectors) {
      if (vector.skipAdapters?.includes('wasm')) {
        skipped.push(vector.id);
        continue;
      }
      if (unit.mode === 'foundation') {
        cases.push({ id: vector.id, operation: vector.operation, size: vector.size, status: vector.status, length: vector.length, capability: vector.capability, expect: vector.expect });
        continue;
      }
      if (Array.isArray(vector.steps)) {
        cases.push({ id: vector.id, steps: serializeBrowserSequence(unit.name, vector, idlInfo) });
        continue;
      }
      assertMethodExists(idlInfo, vector.method);
      if (vector.expect?.error) validateExpectError(unit.name, vector.expect.error, idlInfo, errorRegistry);
      const decoded = decodeInput(vector.input, idlInfo.methods.get(vector.method));
      const args = isTypedArgsInput(decoded) ? decoded.values : [decoded];
      cases.push({ id: vector.id, method: vector.method, scenario: vector.scenario, args: encodeTypedValue(args), expect: vector.expect });
    }
    const sdkSurface = registry.modules?.[unit.name]?.sdkSurface;
    assert.equal(typeof sdkSurface, 'string', `${unit.name} 缺少 active registry sdkSurface`);
    assert.equal(manifest.sdkSurface, sdkSurface, `${unit.name} manifest sdkSurface 与 active registry 不一致`);
    const idl = idlInfo.raw;
    return {
      name: unit.name, mode: unit.mode, sdkSurface, cases, skipped,
      ownerDescriptors: buildOwnerDispatchDescriptors(unit.name, idl),
      resourceTypes: Object.fromEntries(Object.entries(idl.types ?? {}).filter(([, type]) => type.kind === 'resource')),
      ...(unit.mode === 'foundation' ? {
        globalSymbols: Object.fromEntries(idl.contract.globalSymbols.map((symbol) => [symbol.name, symbol.v2.cSymbol ?? symbol.name])),
      } : {}),
    };
  });
}

function serializeBrowserSequence(unitName, vector, idlInfo) {
  assert.ok(Array.isArray(vector.steps) && vector.steps.length > 0,
    `${unitName}/${vector.id}: browser sequence 必须包含非空 steps`);
  const saved = new Map();
  return vector.steps.map((step, index) => {
    const stepId = `${vector.id}/${step.id ?? index}`;
    assert.ok(typeof step.id === 'string' && step.id.length > 0, `${stepId}: step id 必须是非空字符串`);
    assertMethodExists(idlInfo, step.method);
    if (step.expect?.error) validateExpectError(unitName, step.expect.error, idlInfo, errorRegistry);
    const methodInfo = idlInfo.methods.get(step.method);
    const inputArgs = step.input?.args;
    const destroyRefs = [];
    for (let parameterIndex = 0; parameterIndex < (methodInfo.params ?? []).length; parameterIndex += 1) {
      const parameter = methodInfo.params[parameterIndex];
      const typeName = methodInfo.paramTypes?.[parameterIndex]?.type;
      const type = methodInfo.namedTypes?.[typeName];
      if (type?.kind !== 'resource') continue;
      const reference = inputArgs?.[parameter];
      assertBrowserReference(reference, `${stepId}: resource 参数 ${parameter} 必须使用 $ref`);
      const binding = saved.get(reference.$ref);
      assert.ok(binding?.active, `${stepId}: 未知或已失效 browser sequence 引用 ${reference.$ref}`);
      if (type.lifecycle?.destroy === step.method) destroyRefs.push(reference.$ref);
    }

    const decoded = decodeInput(encodeBrowserSequenceReferences(step.input), methodInfo);
    const values = isTypedArgsInput(decoded) ? decoded.values : [decoded];
    if (step.saveAs !== undefined) {
      assert.ok(typeof step.saveAs === 'string' && step.saveAs.length > 0, `${stepId}: saveAs 必须是非空字符串`);
      assert.equal(saved.has(step.saveAs), false, `${stepId}: saveAs 不得覆盖已有引用 ${step.saveAs}`);
      assert.equal(Boolean(step.expect?.error), false, `${stepId}: 错误期望不得保存引用`);
    }
    if (!step.expect?.error) for (const name of destroyRefs) saved.get(name).active = false;
    if (step.saveAs !== undefined) saved.set(step.saveAs, { active: true });
    return {
      id: step.id,
      method: step.method,
      args: encodeTypedValue(values),
      expect: step.expect,
      ...(step.saveAs !== undefined ? { saveAs: step.saveAs } : {}),
      destroyRefs,
    };
  });
}

function encodeBrowserSequenceReferences(value) {
  if (Array.isArray(value)) return value.map(encodeBrowserSequenceReferences);
  if (value == null || typeof value !== 'object') return value;
  if (Object.hasOwn(value, '$ref')) {
    assertBrowserReference(value, 'browser sequence $ref 必须是只含 $ref 的对象');
    return { $ofslResource: value.$ref };
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encodeBrowserSequenceReferences(item)]));
}

function assertBrowserReference(value, message) {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === 1 && typeof value.$ref === 'string' && value.$ref.length > 0, message);
}

export function buildOwnerDispatchDescriptors(moduleName, idl) {
  const resourceTypes = new Map(Object.entries(idl?.types ?? {}).filter(([, type]) => type?.kind === 'resource'));
  const descriptors = [];
  for (const service of Object.values(idl?.services ?? {})) {
    for (const [functionName, fn] of Object.entries(service?.functions ?? {})) {
      if (fn?.action === 'delete') continue;
      const ownerPath = fn?.publicOwner;
      const publicMethod = fn?.publicMethod;
      if (typeof ownerPath !== 'string' || typeof publicMethod !== 'string') {
        throw new Error(`browser ${moduleName} public function ${functionName} 缺少 canonical owner`);
      }
      const inputParams = (fn.params ?? []).filter((param) => param.direction !== 'out');
      const ownerResourceTypes = [...resourceTypes.entries()]
        .filter(([, type]) => type.publicOwner === ownerPath)
        .map(([name]) => name);
      if (ownerResourceTypes.length > 1) {
        throw new Error(`browser ${moduleName} owner ${ownerPath} 对应多个 resource type`);
      }
      const selfType = ownerResourceTypes[0] ?? null;
      const selfIndexes = selfType === null
        ? []
        : inputParams.map((param, index) => param.type?.type === selfType ? index : -1).filter((index) => index >= 0);
      const isCreate = [...resourceTypes.values()].some((type) => type.publicOwner === ownerPath
        && type.lifecycle?.create === functionName);
      if (!isCreate && selfIndexes.length > 0 && (selfIndexes.length !== 1 || selfIndexes[0] !== 0)) {
        throw new Error(`browser ${moduleName}/${functionName} self resource 必须唯一且位于首参数`);
      }
      const resultType = fn.returns?.type === 'optional' ? fn.returns.item?.type : fn.returns?.type;
      descriptors.push({
        functionName,
        ownerName: ownerPath.split('.').at(-1),
        publicMethod,
        mode: !isCreate && selfType !== null && selfIndexes.length > 0 ? 'instance' : 'static',
        selfIndex: !isCreate && selfType !== null && selfIndexes.length > 0 ? selfIndexes[0] : null,
        paramNames: inputParams.map((param) => param.name),
        returnsVoid: fn.returns?.type === 'void',
        resultResourceType: resourceTypes.has(resultType) ? resultType : null,
        destroyResourceType: selfType && resourceTypes.get(selfType).lifecycle?.destroy === functionName ? selfType : null,
      });
    }
  }
  return descriptors;
}

function coveragePlan() {
  const foundation = browserUnits.find((unit) => unit.mode === 'foundation');
  const vectorUnits = browserUnits.filter((unit) => unit.mode === 'vectors');
  const skippedVectorCorpus = browserUnits.reduce((sum, unit) => sum + unit.skipped.length, 0);
  return {
    foundation: foundation?.cases.length ?? 0,
    vectorCorpus: vectorUnits.reduce((sum, unit) => sum + unit.cases.length, 0),
    skipped: { vectorCorpus: skippedVectorCorpus, total: skippedVectorCorpus },
  };
}

function materializedRuntimeImport(deliveryRoot = null) {
  if (deliveryRoot !== null) {
    const unit = browserUnits[0];
    return `/dist/sdk/modules/${unit.name}/ts/runtime/dist/index.js`;
  }
  for (const unit of browserUnits) {
    const candidate = resolve(root, 'dist', 'sdk', 'modules', unit.name, 'ts', 'runtime', 'dist', 'index.js');
    if (existsSync(candidate)) return `/${relative(root, candidate).replaceAll('\\', '/')}`;
  }
  throw new Error('缺少 materialized dist/sdk/**/runtime/dist/index.js；禁止回退 packages 源 runtime');
}

function assertBrowserAssets(deliveryRoot = null) {
  if (deliveryRoot !== null) return validateBrowserDelivery(deliveryRoot);
  for (const unit of browserUnits) {
    const binaryUnit = resolveModuleBinaryUnit(unit.name, { registry });
    for (const suffix of [`${binaryUnit}.js`, `${binaryUnit}.wasm`, 'exports.cmake']) {
      assert.ok(existsSync(resolve(root, 'dist', 'wasm', unit.name, suffix)), `缺少 OFSTD browser 资产：${unit.name}/${suffix}`);
    }
    if (unit.mode !== 'foundation') {
      assert.ok(existsSync(resolve(root, 'dist', 'sdk', 'modules', unit.name, 'ts', 'dist', `${unit.sdkSurface}.js`)), `缺少生成 TS SDK：${unit.name}/${unit.sdkSurface}.js`);
    }
  }
  return null;
}

export function validateBrowserDelivery(deliveryRoot, { rootDir = root, environment = process.env } = {}) {
  const layout = resolveOfslOutputLayoutBinding({ sourceRoot: rootDir, environment });
  const sourceRegistry = loadModulesRegistry({ rootDir });
  const composition = sourceRegistry.sdkCompositions?.ofstd;
  assert.ok(composition, '唯一 source registry 缺少 sdkCompositions.ofstd');
  assert.ok(sourceRegistry.activeProfiles?.includes('ofstd'), 'OFSTD profile 未处于当前 active registry');
  const expectedUnits = [...composition.contractUnits];
  const expectedManifestUnits = [...expectedUnits].sort();
  const manifest = readDeliveryJson(deliveryRoot, 'manifest.json');
  assert.equal(manifest.module, 'ofstd', 'delivery manifest 必须属于 OFSTD');
  assert.ok(Array.isArray(manifest.modules), 'delivery manifest modules 必须为数组');
  assert.deepEqual([...manifest.modules].sort(), expectedManifestUnits, 'delivery manifest units 必须与唯一 source registry 精确一致');
  assert.deepEqual(manifest.selection, { modules: expectedUnits, profile: 'ofstd' }, 'delivery selection 必须与唯一 source registry 精确一致');
  assert.equal(typeof manifest.releaseVersion, 'string', 'delivery manifest 必须声明 releaseVersion');

  const configuration = {
    module: 'ofstd',
    contractUnits: [...manifest.modules],
    activeTargets: [...composition.sdkTargets],
    frozenTargets: [],
  };
  for (const file of manifest.files ?? []) {
    assert.equal(typeof file?.path, 'string', 'delivery manifest files 项必须包含 path');
    assertRegularFilePath(file.path, { rootDir: deliveryRoot });
  }
  const manifestFailures = validateDeliveryManifest({ deliveryRoot, configuration, rootDir, layout });
  assert.deepEqual(manifestFailures, [], `delivery manifest / SDK / WASM readback 不通过：${manifestFailures.join('；')}`);

  const consumerManifest = readDeliveryJson(deliveryRoot, 'consumer/consumer-manifest.json');
  assert.equal(consumerManifest.schemaVersion, 'ofsl-consumer-manifest@1', 'consumer manifest schema 必须受支持');
  const consumerFailures = validateOfstdConsumerManifest(consumerManifest, { rootDir });
  assert.deepEqual(consumerFailures, [], `consumer active profile 不通过：${consumerFailures.join('；')}`);
  assertSameDeliveryVersion(deliveryRoot, manifest, consumerManifest, expectedUnits);

  return {
    root: deliveryRoot,
    profile: 'ofstd',
    releaseVersion: manifest.releaseVersion,
    units: expectedUnits.length,
    activeTargets: configuration.activeTargets,
  };
}

function assertSameDeliveryVersion(deliveryRoot, manifest, consumerManifest, expectedUnits) {
  const version = manifest.releaseVersion;
  const packages = consumerManifest.packages ?? [];
  assert.ok(packages.length > 0, 'consumer manifest packages 不得为空');
  for (const pkg of packages) {
    assert.equal(pkg.version, version, `consumer package 版本必须与 delivery 一致：${pkg.name}`);
  }
  const modulePackages = packages.filter((pkg) => pkg.module && pkg.target === 'ts');
  assert.deepEqual(modulePackages.map((pkg) => pkg.module), expectedUnits, 'consumer TS package 必须覆盖全部 OFSTD units');
  const packageByUnit = new Map(modulePackages.map((pkg) => [pkg.module, pkg]));
  const runtimePackage = packages.find((pkg) => pkg.source === 'runtimePackage');
  assert.ok(runtimePackage, 'consumer manifest 必须包含 runtime package');
  for (const unit of browserUnits) {
    const unitPackage = readDeliveryJson(deliveryRoot, `modules/${unit.name}/ts/package.json`);
    const runtime = readDeliveryJson(deliveryRoot, `modules/${unit.name}/ts/runtime/package.json`);
    assert.equal(unitPackage.version, version, `${unit.name} TS package 版本必须与 delivery 一致`);
    assert.equal(unitPackage.name, packageByUnit.get(unit.name)?.name, `${unit.name} TS package 名称必须与 consumer manifest 一致`);
    assert.equal(runtime.version, version, `${unit.name} runtime 版本必须与 delivery 一致`);
    assert.equal(runtime.name, runtimePackage.name, `${unit.name} runtime 名称必须与 consumer manifest 一致`);
    assertRegularFilePath(`modules/${unit.name}/ts/dist/${unit.sdkSurface}.js`, { rootDir: deliveryRoot });
    const binaryUnit = resolveModuleBinaryUnit(unit.name, { registry });
    for (const suffix of [`${binaryUnit}.js`, `${binaryUnit}.wasm`, 'exports.cmake']) {
      assertRegularFilePath(`modules/${unit.name}/wasm/${suffix}`, { rootDir: deliveryRoot });
    }
    assertRegularFilePath(`modules/${unit.name}/ts/runtime/dist/index.js`, { rootDir: deliveryRoot });
  }
}

function readDeliveryJson(deliveryRoot, relativePath) {
  assertRegularFilePath(relativePath, { rootDir: deliveryRoot });
  return JSON.parse(readFileSync(resolve(deliveryRoot, relativePath), 'utf8'));
}

export function parseRunnerArgs(args) {
  let deliveryRoot = null;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--delivery-root') {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) throw new Error('缺少 delivery root 路径');
      if (deliveryRoot !== null) throw new Error('--delivery-root 不得重复');
      deliveryRoot = value;
      index += 1;
    } else if (arg.startsWith('--delivery-root=')) {
      const value = arg.slice('--delivery-root='.length);
      if (!value) throw new Error('缺少 delivery root 路径');
      if (deliveryRoot !== null) throw new Error('--delivery-root 不得重复');
      deliveryRoot = value;
    }
  }
  return { browser: parseEngine(args), deliveryRoot };
}

export function resolveDeliveryRoot(candidate, { repositoryRoot = root, lstatFn = lstatSync } = {}) {
  if (typeof candidate !== 'string' || candidate.trim().length === 0) {
    throw new Error('delivery root 必须是非空路径');
  }
  const base = resolve(repositoryRoot);
  const absolute = resolve(base, candidate);
  const tempRoot = resolve(base, 'temp');
  const tempRelation = relative(tempRoot, absolute);
  if (absolute === tempRoot || tempRelation === '..' || tempRelation.startsWith(`..${sep}`)
      || isAbsolute(tempRelation)) {
    throw new Error(`delivery root 必须位于仓内 temp/**：${absolute}`);
  }
  const repoRelation = relative(base, absolute);
  assertManagedPath(repoRelation, { rootDir: base, kind: 'directory', lstatFn });
  assertRegularFilePath('manifest.json', { rootDir: absolute, lstatFn });
  return absolute;
}

function resolveDeliveryRequestPath(requestUrl) {
  const pathname = decodeURIComponent(new URL(requestUrl, 'http://127.0.0.1').pathname);
  const units = new Set(browserUnits.map((unit) => unit.name));
  let match = /^\/dist\/sdk\/modules\/([^/]+)\/ts\/(.+)$/u.exec(pathname);
  if (match && units.has(match[1])) return `modules/${match[1]}/ts/${match[2]}`;
  match = /^\/dist\/wasm\/([^/]+)\/(.+)$/u.exec(pathname);
  if (match && units.has(match[1])) return `modules/${match[1]}/wasm/${match[2]}`;
  return null;
}

export function serve(request, response, { rootDir = root, lstatFn, deliveryRoot = null } = {}) {
  if (request.method === 'POST' && request.url === '/__result') return;
  if (request.url === '/__ofstd.html') {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(harness(deliveryRoot));
    return;
  }
  const browserSource = /^\/__browser\/(ofstdBrowserHarness|ofstdBrowserOwnerDispatch)\.mjs$/u.exec(request.url ?? '');
  if (browserSource) {
    const path = `tests/browser/${browserSource[1]}.mjs`;
    assertRegularFilePath(path, { rootDir });
    response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    response.end(readFileSync(resolve(rootDir, path)));
    return;
  }
  const assetRoot = deliveryRoot ?? rootDir;
  const relativePath = deliveryRoot === null
    ? decodeURIComponent((request.url ?? '/').replace(/^\//, ''))
    : resolveDeliveryRequestPath(request.url ?? '/');
  if (relativePath === null) {
    response.writeHead(404); response.end('not found'); return;
  }
  const file = resolve(assetRoot, relativePath);
  const resolvedPath = relative(assetRoot, file);
  if (resolvedPath === '..' || resolvedPath.startsWith(`..${sep}`) || isAbsolute(resolvedPath)) {
    response.writeHead(404); response.end('not found'); return;
  }
  const safeRelativePath = resolvedPath.replaceAll(sep, '/');
  try {
    assertRegularFilePath(safeRelativePath, { rootDir: assetRoot, ...(lstatFn ? { lstatFn } : {}) });
  } catch {
    response.writeHead(404); response.end('not found'); return;
  }
  response.writeHead(200, { 'Content-Type': contentType(file) });
  response.end(readFileSync(file));
}

function harness(deliveryRoot = null) {
  const importMap = JSON.stringify({ imports: { "@openfsn/ofsl-runtime": materializedRuntimeImport(deliveryRoot) } });
  return `<!doctype html><meta charset="utf-8"><script type="importmap">
${importMap}
</script><script type="module">
import { executeBrowserGate } from "/__browser/ofstdBrowserHarness.mjs";
const post = (value) => fetch("/__result", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
try {
  await post(await executeBrowserGate(${JSON.stringify(browserUnits)}, ${JSON.stringify(coveragePlan())}, ${JSON.stringify(materializedRuntimeImport(deliveryRoot))}));
} catch (error) { await post({ ok: false, error: error?.stack || String(error) }); }
</script>`;
}

function validateBrowserObservations(result) {
  assert.equal(result.coverageLevel, BROWSER_FULL_VECTOR_LEVEL);
  const expected = browserUnits.reduce((sum, unit) => sum + unit.cases.length, 0);
  const observations = result.observations ?? [];
  assert.equal(observations.length, expected, 'browser observation 数量必须等于实际执行 cases');
  const keys = new Set(observations.map((item) => item.key));
  assert.equal(keys.size, observations.length, 'browser observation key 不得重复');
  const byKey = new Map(observations.map((item) => [item.key, item]));
  for (const unit of browserUnits) {
    for (const vector of unit.cases) {
      const observation = byKey.get(`${unit.name}/${vector.id}`);
      assert.ok(observation, `browser 缺少 observation：${unit.name}/${vector.id}`);
      if (unit.mode === 'foundation') assertFoundationObservation(observation, vector);
      else if (Array.isArray(vector.steps)) assertSequenceObservation(observation, unit, vector);
      else assertVectorObservation(observation, unit, vector);
    }
  }
  assert.equal(result.coverage.foundation, browserUnits.find((unit) => unit.mode === 'foundation').cases.length);
  assert.equal(result.coverage.vectorCorpus, browserUnits.filter((unit) => unit.mode === 'vectors').reduce((sum, unit) => sum + unit.cases.length, 0));
  assert.equal(result.coverage.total, result.coverage.foundation + result.coverage.vectorCorpus + result.coverage.collections + result.coverage.execution);
  assert.deepEqual(result.coverage.skipped, coveragePlan().skipped);
  assert.ok(result.suites?.collections?.source && result.suites?.execution?.source, 'Collections/Execution 必须记录 formal source owner');
}

function assertFoundationObservation(observation, vector) {
  const expectsError = vector.operation === 'capabilityVersion' && vector.expect?.status < 0;
  if (expectsError) {
    assert.equal(observation.kind, 'error');
    const actual = { ...observation.error, status: observation.error.code };
    for (const key of ['status', 'name', 'message', 'module']) if (key in vector.expect) assert.equal(actual[key], vector.expect[key], `foundation/${vector.id} ${key}`);
    return;
  }
  assert.equal(observation.kind, 'value', `foundation/${vector.id} 应成功`);
  const actual = decodeTypedValue(observation.value);
  for (const [key, expected] of Object.entries(vector.expect ?? {})) {
    const observed = key === 'version' && typeof expected === 'string' && expected.startsWith('0x')
      ? `0x${actual[key].toString(16).padStart(16, '0')}`
      : actual[key];
    assert.deepEqual(observed, expected, `foundation/${vector.id} ${key}`);
  }
}

function assertVectorObservation(observation, unit, vector) {
  let actual;
  if (observation.kind === 'error') {
    if (observation.error?.nativeErrorType === 'RangeError') actual = normalizeError(new RangeError(observation.error.message), unit.name);
    else if (observation.error?.nativeErrorType === 'TypeError') actual = normalizeError(new TypeError(observation.error.message), unit.name);
    else actual = normalizeError(observation.error, unit.name);
  } else actual = decodeTypedValue(observation.value);
  assertExpect(actual, vector.expect, { vectorId: vector.id, adapter: 'wasm', method: vector.method });
}

function assertSequenceObservation(observation, unit, vector) {
  assert.equal(observation.kind, 'value', `${unit.name}/${vector.id} sequence 必须返回逐步观察值`);
  const actualSteps = decodeTypedValue(observation.value)?.steps;
  assert.ok(Array.isArray(actualSteps), `${unit.name}/${vector.id} 缺少 steps 观察值`);
  assert.equal(actualSteps.length, vector.steps.length, `${unit.name}/${vector.id} sequence step 数量漂移`);
  for (const [index, step] of vector.steps.entries()) {
    const actual = actualSteps[index];
    assert.equal(actual?.id, step.id, `${unit.name}/${vector.id} step[${index}] 身份漂移`);
    let value;
    if (actual.kind === 'error') {
      if (actual.error?.nativeErrorType === 'RangeError') value = normalizeError(new RangeError(actual.error.message), unit.name);
      else if (actual.error?.nativeErrorType === 'TypeError') value = normalizeError(new TypeError(actual.error.message), unit.name);
      else value = normalizeError(actual.error, unit.name);
    } else {
      assert.equal(actual.kind, 'value', `${unit.name}/${vector.id}/${step.id} observation kind 无效`);
      value = decodeTypedValue(actual.value);
    }
    assertExpect(value, step.expect, { vectorId: `${vector.id}/${step.id}`, adapter: 'wasm', method: step.method });
  }
}

function waitForResult(server) { return new Promise((resolveResult, reject) => { server.on('request', (request, response) => { if (request.method !== 'POST' || request.url !== '/__result') return; const chunks=[]; request.on('data',(chunk)=>chunks.push(chunk)); request.on('end',()=>{try{response.writeHead(204);response.end();resolveResult(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch(error){reject(error);}}); }); }); }
function withTimeout(promise, limit, message) { let timer; const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(message)),limit);}); return Promise.race([promise,timeout]).finally(()=>clearTimeout(timer)); }
function parseEngine(args) { const value=args.find((arg)=>arg.startsWith('--browser='))?.slice('--browser='.length)??'chromium'; if(!['chromium','firefox','webkit'].includes(value))throw new Error(`不支持 browser engine：${value}`); return value; }
export function resolveManagedPlaywrightRoots(rootDir = root, version = MANAGED_PLAYWRIGHT_VERSION,
  browsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH, { env = process.env, browser = 'chromium' } = {}) {
  const ownerRoot = resolvePlaywrightToolOwner(resolve(rootDir), env);
  assert.equal(version, MANAGED_PLAYWRIGHT_VERSION, 'Playwright 版本必须符合现行门禁');
  const binding = createPreferredPlaywrightEnvironment({
    sourceRepoRoot: ownerRoot,
    environment: { ...env, PLAYWRIGHT_BROWSERS_PATH: browsersPath ?? env.PLAYWRIGHT_BROWSERS_PATH },
    browser,
    requireBoundBrowser: true,
  });
  return { packageRoot: binding.packageRoot, browsersRoot: binding.cacheRoot, binding };
}

function resolvePlaywrightToolOwner(rootDir, env) {
  if (!env.OPENFSN_MANAGED_TOOLS_ROOT) {
    if (env.OPENFSN_SOURCE_REPO_ROOT && resolve(env.OPENFSN_SOURCE_REPO_ROOT) !== rootDir) {
      throw new Error('共享 Playwright ToolOwner 必须由原 managed tool env 绑定');
    }
    return rootDir;
  }
  const binding = bindCandidateToolOwnerRoot({ ...env });
  const ownerRoot = binding.sourceRepoRoot;
  assert.ok(isAbsolute(env.OPENFSN_SOURCE_REPO_ROOT ?? ''), 'ToolOwner 声明必须为绝对路径');
  assert.equal(resolve(env.OPENFSN_SOURCE_REPO_ROOT), ownerRoot, 'ToolOwner 声明与 managed tools 不一致');
  for (const directory of [rootDir, ownerRoot]) assertManagedPath('.', { rootDir: directory, kind: 'directory' });
  if (ownerRoot !== rootDir) {
    // temp/tools 的目录形状不能证明所有权，隔离 Source 必须与 owner 共享同一 Git authority。
    const common = [rootDir, ownerRoot].map((cwd) => {
      const result = runReleaseProcess('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, timeout: 10000 });
      assert.ok(!result.error && result.status === 0, `无法核验 ToolOwner Git common-dir：${result.error?.message ?? result.stderr}`);
      const path = result.stdout.trim();
      assert.ok(isAbsolute(path) && !/[\r\n]/u.test(path), 'ToolOwner Git common-dir 必须为单个绝对路径');
      assertManagedPath('.', { rootDir: path, kind: 'directory' });
      return realpathSync(path);
    });
    assert.equal(common[0], common[1], 'Source 与 ToolOwner 必须属于同一 Git common-dir');
  }
  return ownerRoot;
}

export async function loadPlaywright({ rootDir = root, env = process.env, browser = 'chromium' } = {}) {
  const managed = resolveManagedPlaywrightRoots(rootDir, MANAGED_PLAYWRIGHT_VERSION, env.PLAYWRIGHT_BROWSERS_PATH, { env, browser });
  const browserRoot = managed.browsersRoot;
  assertManagedPath('.', { rootDir: browserRoot, kind: 'directory' });
  env.PLAYWRIGHT_BROWSERS_PATH = browserRoot;
  for (const name of ['playwright', 'playwright-core']) {
    assertRegularFilePath(`${name}/package.json`, { rootDir: dirname(managed.packageRoot) });
  }
  const req = createRequire(resolve(managed.packageRoot, 'package.json'));
  const mod = req(managed.packageRoot);
  return {
    engines: { chromium: mod.chromium, firefox: mod.firefox, webkit: mod.webkit },
    metadata: { ...managed.binding, env: undefined, packageVersion: managed.binding.version, browsersPath: browserRoot },
  };
}
function contentType(file) { return{'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json','.wasm':'application/wasm'}[extname(file)]??'application/octet-stream'; }
