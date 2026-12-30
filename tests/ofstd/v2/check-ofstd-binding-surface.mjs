import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveRunnerLayout } from '../../framework/ofslRunnerLayout.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot });
const generatedRoot = outputLayout.paths.generated;
const registry = readJson('ofsl/registry/modules.json');
const composition = registry.sdkCompositions.ofstd;
assert.ok(composition, 'modules registry 缺少OFSTD composition');
assert.equal(composition.contractUnits.length, 13, 'OFSTD binding必须覆盖13个contract units');
assert.deepEqual(composition.sdkTargets, ['ts', 'cpp_sdk'], 'OFSTD binding只允许active TS/C++ SDK');

const findings = [];
let publicMethods = 0;
let sharedVectors = 0;
let legalNotSupported = 0;
const wasmSmokeContract = assertActiveDirectWasmSmokes(composition, registry, generatedRoot);
for (const unit of composition.contractUnits) {
  const profile = registry.modules[unit];
  assert.ok(profile, `OFSTD unit缺少registry profile：${unit}`);
  const idl = readJson(profile.idl);
  const functions = Object.entries(idl.services?.[profile.sdkSurface]?.functions ?? {})
    .filter(([, fn]) => fn.action !== 'delete');
  const functionMap = new Map(functions);
  const cppFiles = readTextTree(resolve(generatedRoot, 'cpp_sdk', unit));
  const tsFiles = readTextTree(resolve(generatedRoot, 'ts', unit));
  const tsOwners = functions.length === 0
    ? new Map()
    : readCanonicalTsOwnerClasses(unit, functions.map(([, fn]) => fn.publicOwner), generatedRoot);
  const cppText = [...cppFiles.values()].join('\n');
  const tsText = [...tsFiles.values()].join('\n');

  collectStubFindings(findings, unit, 'cpp_sdk', cppText);
  collectStubFindings(findings, unit, 'ts', tsText);
  const vectorPath = `tests/modules/ofstd/vectors/${profile.matrix.suites[0]}.json`;
  if (existsSync(resolve(repoRoot, vectorPath))) {
    const vectors = readJson(vectorPath);
    sharedVectors += vectors.length;
    for (const vector of vectors) {
      if (vector.expect?.error?.code !== -5) continue;
      const contract = functionMap.get(vector.method);
      if (isLegacyBoundMethodWasmFailClosed(contract, vector)) {
        findings.push(`${unit}.${vector.id}:已绑定active method仍期待OFSN_ERR_NOT_SUPPORTED`);
      } else {
        legalNotSupported += 1;
      }
    }
  }
  assertTypedPublicSignatures(unit, cppFiles, tsFiles);
  assertCppResourceEncapsulation(unit, idl, cppFiles);

  for (const [name, fn] of functions) {
    publicMethods += 1;
    for (const field of ['cSymbol', 'publicOwner', 'publicMethod']) {
      assert.equal(typeof fn[field], 'string', `${unit}.${name}.${field}必须是公开投影字符串`);
    }
    if (!callPattern(fn.cSymbol).test(cppText)) {
      findings.push(`${unit}.${name}:cpp_sdk未调用${fn.cSymbol}`);
    }
    assertTsOwnerMethodCallsSymbol(findings, unit, name, fn, tsOwners);
  }
}

assert.equal(publicMethods, 227, 'OFSTD公开binding方法数必须为227');
assertCollectionsTypedBoundary();
assert.deepEqual(findings, [],
  `OFSTD active SDK binding未闭合：total=${findings.length} first=${findings[0] ?? 'none'}`);
console.log(`OFSTD_BINDING_SURFACE units=${composition.contractUnits.length} methods=${publicMethods} targets=2 vectors=${sharedVectors} legalNotSupported=${legalNotSupported} wasmSmokes=${wasmSmokeContract.smokes} smokeOwners=${wasmSmokeContract.owners} typed=1 rawHandle=0 stubs=0 failures=0`);

function assertActiveDirectWasmSmokes(activeComposition, moduleRegistry, generatedRoot) {
  let smokes = 0;
  let owners = 0;
  for (const unit of activeComposition.contractUnits) {
    const smokeDirectory = resolve(repoRoot, 'tests', unit, 'wasm');
    if (!existsSync(smokeDirectory)) continue;
    const smokeFiles = readdirSync(smokeDirectory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /Smoke.*\.mjs$/u.test(entry.name))
      .sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of smokeFiles) {
      smokes += 1;
      const path = join(smokeDirectory, entry.name);
      const source = readFileSync(path, 'utf8');
      const profile = moduleRegistry.modules[unit];
      const idl = readJson(profile.idl);
      const canonicalOwners = new Set(Object.values(idl.services ?? {})
        .flatMap((service) => Object.values(service.functions ?? {}))
        .filter((fn) => fn.action !== 'delete')
        .map((fn) => fn.publicOwner?.split('.').at(-1))
        .filter(Boolean));
      const entrySource = readFileSync(resolve(generatedRoot, 'ts', unit, `${profile.sdkSurface}.ts`), 'utf8');
      assert.doesNotMatch(source, new RegExp(`\\b${escapeRegExp(profile.sdkSurface)}\\.create\\s*\\(`, 'u'),
        `${unit}/${entry.name} 不得调用旧 module facade ${profile.sdkSurface}.create`);
      assert.doesNotMatch(source, new RegExp(`dist[/\\\\]ts[/\\\\]${escapeRegExp(unit)}[/\\\\]`, 'u'),
        `${unit}/${entry.name} 必须复用统一 direct-owner delivery，禁止直接消费 checkout dist/ts`);
      const importedOwners = extractDirectSmokeOwners(source);
      assert.ok(importedOwners.length > 0,
        `${unit}/${entry.name} 必须通过 loadDirectOwnerSdk 导入 canonical owner`);
      assert.equal(new Set(importedOwners).size, importedOwners.length,
        `${unit}/${entry.name} canonical owner import 不得重复`);
      for (const owner of importedOwners) {
        assert.ok(canonicalOwners.has(owner), `${unit}/${entry.name} 导入了 IDL 未登记的 owner：${owner}`);
        assert.match(entrySource, new RegExp(`export\\s*\\{[^}]*\\b${escapeRegExp(owner)}\\b[^}]*\\}`, 'u'),
          `${unit}/${entry.name} owner 未从 ${profile.sdkSurface}.ts 导出：${owner}`);
      }
      owners += importedOwners.length;
    }
  }
  assert.ok(smokes > 0, 'active OFSTD direct WASM smoke 扫描结果不得为空');
  return { smokes, owners };
}

function extractDirectSmokeOwners(source) {
  const match = /const\s*\{([\s\S]*?)\}\s*=\s*await\s+loadDirectOwnerSdk\s*\(/u.exec(source);
  if (!match) return [];
  return match[1].split(',').map((name) => name.trim()).filter(Boolean);
}

function assertCollectionsTypedBoundary() {
  const idl = readJson('ofsl/idl/collections/collections.json');
  const types = idl.types;
  assert.deepEqual(Object.entries(types).filter(([, type]) => type.kind === 'resource').map(([name]) => name), ['Deque'],
    'Collections唯一公开resource必须是Deque');
  for (const owner of ['Value', 'List']) {
    assert.equal(types[owner]?.kind, 'struct', `Collections.${owner}必须是typed value`);
  }
  const functions = Object.values(idl.services.Collections.functions).filter((fn) => fn.action !== 'delete');
  const counts = Object.fromEntries(['Deque', 'Value', 'List'].map((owner) => [owner,
    functions.filter((fn) => fn.publicOwner === `collections.${owner}`).length]));
  assert.deepEqual(counts, { Deque: 8, Value: 7, List: 5 },
    'Collections typed owner公开方法分配漂移');
}

function assertTypedPublicSignatures(unit, cppFiles, tsFiles) {
  for (const [path, source] of cppFiles) {
    if (!/\.(?:h|hpp)$/u.test(path)) continue;
    for (const declaration of extractCppHeaderDeclarations(source)) {
      assert.doesNotMatch(declaration, /\bvoid\s*\*|\bofsn_[a-z0-9_]+_t\b/u,
        `${unit}:${path} C++公开签名不得暴露raw handle/pointer`);
    }
  }
  for (const [path, source] of tsFiles) {
    for (const line of source.split(/\r?\n/u).filter((candidate) => /\b(?:static\s+)?async\s+\w+\s*\(/u.test(candidate))) {
      assert.doesNotMatch(line, /\b(?:any|unknown)\b|\b(?:native|raw)Handle\b/u,
        `${unit}:${path} TS公开签名必须保持typed façade`);
    }
  }
}

function assertCppResourceEncapsulation(unit, idl, cppFiles) {
  const resources = Object.entries(idl.types ?? {})
    .filter(([, type]) => type.kind === 'resource')
    .map(([name]) => name);
  if (resources.length === 0) return;
  const headers = [...cppFiles.entries()]
    .filter(([path]) => /\.(?:h|hpp)$/u.test(path))
    .map(([, source]) => source)
    .join('\n');
  for (const resource of resources) {
    const className = resolveCppResourceOwner(idl, resource);
    const match = new RegExp(`class\\s+${escapeRegExp(className)}\\s+final\\s*\\{([\\s\\S]*?)\\n\\};`, 'u').exec(headers);
    assert.ok(match, `${unit}.${resource} 缺少C++ resource class声明：${className}`);
    const body = match[1];
    const publicStart = body.indexOf('public:');
    const privateStart = body.indexOf('private:');
    assert.ok(publicStart >= 0 && privateStart > publicStart,
      `${unit}.${resource} C++ resource必须分隔public/private区域`);
    const publicRegion = body.slice(publicStart, privateStart);
    assert.doesNotMatch(publicRegion, /\b(?:nativeHandle|ownerToken|isLiveFor|isDestroyedFor)\s*\(/u,
      `${unit}.${resource} C++公开resource API不得暴露raw handle/owner token访问器`);
    assert.match(body, /\bbinding(?:NativeHandle|OwnerToken|IsLiveFor|IsDestroyedFor)\s*\(/u,
      `${unit}.${resource} C++ resource必须保留内部binding访问器`);
  }
}

function resolveCppResourceOwner(idl, resource) {
  for (const service of Object.values(idl.services ?? {})) {
    for (const fn of Object.values(service.functions ?? {})) {
      const touchesResource = fn.returns?.type === resource
        || (fn.params ?? []).some((param) => param.type?.type === resource);
      if (touchesResource && typeof fn.publicOwner === 'string') {
        return fn.publicOwner.split('.').at(-1);
      }
    }
  }
  return resource;
}

function extractCppHeaderDeclarations(source) {
  const declarations = [];
  let pending = [];
  for (const line of source.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || /[{}]/u.test(line)) {
      pending = [];
      continue;
    }
    pending.push(line);
    if (!trimmed.endsWith(';')) continue;
    const declaration = pending.join('\n');
    if (declaration.includes('(')) declarations.push(declaration);
    pending = [];
  }
  return declarations;
}

function collectStubFindings(findings, unit, target, source) {
  const matches = source.match(/requires the Plan0036 Core binding/gu) ?? [];
  if (matches.length > 0) findings.push(`${unit}:${target}仍有${matches.length}个binding stub`);
}

function isLegacyBoundMethodWasmFailClosed(contract, vector) {
  return contract?.action !== 'delete'
    && typeof contract?.generatedCoreAnchor === 'string'
    && contract.generatedCoreAnchor.length > 0
    && typeof contract?.cSymbol === 'string'
    && contract.cSymbol.length > 0
    && typeof contract?.publicOwner === 'string'
    && typeof contract?.publicMethod === 'string'
    && vector.tags?.includes('wasm')
    && vector.tags?.includes('capability')
    && vector.skipAdapters?.includes('cpp');
}

function readCanonicalTsOwnerClasses(unit, publicOwners, generatedRoot) {
  const directory = resolve(generatedRoot, 'ts', unit, 'owners');
  assert.ok(readdirSync(directory, { withFileTypes: true }).length > 0,
    `${unit}: canonical TS owner目录为空`);
  const owners = new Map();
  const ownerNames = new Set(publicOwners.map((publicOwner) => {
    assert.equal(typeof publicOwner, 'string', `${unit}: active method 缺少publicOwner`);
    const [ownerUnit, ownerName] = publicOwner.split('.');
    assert.equal(ownerUnit, unit, `${unit}: publicOwner 必须属于当前unit`);
    assert.match(ownerName ?? '', /^[A-Za-z][A-Za-z0-9]*$/u, `${unit}: publicOwner类名无效`);
    return ownerName;
  }));
  const entries = readdirSync(directory, { withFileTypes: true });
  const files = [...ownerNames].map((ownerName) => {
    const name = `${ownerName}.ts`;
    const entry = entries.find((candidate) => candidate.isFile() && candidate.name === name);
    assert.ok(entry, `${unit}: canonical TS owner文件缺失 ${name}`);
    return entry;
  })
    .sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of files) {
    const path = join(directory, entry.name);
    const source = readFileSync(path, 'utf8');
    const className = /^export class ([A-Za-z][A-Za-z0-9]*)\s*\{/mu.exec(source)?.[1];
    assert.ok(className, `${unit}:${entry.name} 缺少canonical公开owner class`);
    assert.equal(entry.name, `${className}.ts`, `${unit}:${entry.name} 必须与公开owner class同名`);
    const publicOwner = `${unit}.${className}`;
    assert.equal(owners.has(publicOwner), false, `${unit}:${publicOwner}存在重复canonical TS owner`);
    owners.set(publicOwner, { path, source });
  }
  return owners;
}

function assertTsOwnerMethodCallsSymbol(findings, unit, name, fn, owners) {
  const owner = owners.get(fn.publicOwner);
  if (!owner) {
    findings.push(`${unit}.${name}:ts缺少canonical owner ${fn.publicOwner}`);
    return;
  }
  const method = extractTsMethodBody(owner.source, fn.publicMethod);
  if (!method) {
    findings.push(`${unit}.${name}:ts owner ${fn.publicOwner}缺少${fn.publicMethod}`);
    return;
  }
  if (!tsSymbolReferencePattern(fn.cSymbol).test(method)) {
    findings.push(`${unit}.${name}:ts owner ${fn.publicOwner}.${fn.publicMethod}未调用${fn.cSymbol}`);
  }
}

function tsSymbolReferencePattern(symbol) {
  return new RegExp(`['"]${escapeRegExp(symbol)}['"]`, 'u');
}

function extractTsMethodBody(source, methodName) {
  const declaration = new RegExp(
    `(?:^|\\n)\\s*(?:static\\s+)?(?:async\\s+)?${escapeRegExp(methodName)}\\s*\\(`,
    'u',
  ).exec(source);
  if (!declaration || declaration.index === undefined) return null;
  const opening = source.indexOf('{', declaration.index + declaration[0].length);
  if (opening === -1) return null;
  let depth = 0;
  for (let index = opening; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    else if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(opening, index + 1);
    }
  }
  return null;
}

function callPattern(symbol) {
  return new RegExp(`${escapeRegExp(symbol)}\\s*\\(`, 'u');
}

function readTextTree(relativeDirectory) {
  const directory = resolve(repoRoot, relativeDirectory);
  const files = new Map();
  visit(directory);
  assert.ok(files.size > 0, `binding surface目录为空：${relativeDirectory}`);
  return files;

  function visit(current) {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name === 'node_modules') continue;
      const path = join(current, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) files.set(path, readFileSync(path, 'utf8'));
    }
  }
}

function readJson(path) {
  return JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8'));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
