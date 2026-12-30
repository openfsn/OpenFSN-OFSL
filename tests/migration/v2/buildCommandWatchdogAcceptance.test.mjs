import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

import * as acceptance from './localPerformanceAcceptance.mjs';
import { DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS } from '../../../scripts/native/native-build-timeout.mjs';
import { WASM_BUILD_COMMAND_TIMEOUT_MS } from '../../../scripts/wasm/wasm-build-timeout.mjs';

const wasmPath = 'scripts/wasm/build-module-wasm.mjs';
const nativePath = 'scripts/native/native-build-timeout.mjs';
const fixturePath = 'scripts/native/run-with-vcvars.mjs';
const nativeImport = "import { DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS } from './native-build-timeout.mjs';\n";
const fixtureImport = 'import { createNativeVcvarsSessionBinding,';
const probeBefore = "runNativeProcess(compiler, ['--version'], { env, timeout: job.compileTimeout })";
const probeAfter = probeBefore.replace('timeout: job.compileTimeout',
  'timeout: Math.min(job.compileTimeout, DEFAULT_NATIVE_COMMAND_TIMEOUT_MS)');
const msvcDefaultBefore = "  label = 'MSVC compile',\n  env = process.env,\n  timeout = DEFAULT_NATIVE_COMMAND_TIMEOUT_MS,";
const msvcDefaultAfter = msvcDefaultBefore.replace('timeout = DEFAULT_NATIVE_COMMAND_TIMEOUT_MS',
  'timeout = DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS');
const fixtureBefore = `${fixtureImport} other } from './resolve-native-tools.mjs';\n`
  + msvcDefaultBefore + '\n  compileTimeout = DEFAULT_NATIVE_COMMAND_TIMEOUT_MS,\n' + probeBefore + ';\n';
const fixtureAfter = nativeImport + fixtureBefore.replace('compileTimeout = DEFAULT_NATIVE_COMMAND_TIMEOUT_MS',
  'compileTimeout = DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS').replace(probeBefore, probeAfter)
  .replace(msvcDefaultBefore, msvcDefaultAfter);

test('WASM仅准300到400秒单常量原字节替换', () => {
  const before = 'const WASM_BUILD_COMMAND_TIMEOUT_MS = 300_000;\n';
  const after = before.replace('300', '400');
  assertOnlyApprovedBytes(wasmPath, before, after, 'const WASM_BUILD_COMMAND_TIMEOUT_MS');
});

test('Native仅准900到700秒默认预算原字节替换', () => {
  const before = 'export const DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS = 900_000;\n';
  const after = before.replace('900', '700');
  assertOnlyApprovedBytes(nativePath, before, after, 'const DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS');
});

test('Native编译入口仅准共享预算、两个编译默认参数及原探测上限替换', () => {
  assertOnlyApprovedBytes(fixturePath, fixtureBefore, fixtureAfter, fixtureImport);
  for (const after of [fixtureBefore.replace('DEFAULT_NATIVE_COMMAND_TIMEOUT_MS', '700_000'),
    nativeImport + fixtureBefore, fixtureAfter.replace('compileTimeout', 'runTimeout'),
    fixtureAfter.replace('CMAKE_BUILD_TIMEOUT_MS,', 'COMMAND_TIMEOUT_MS,')]) {
    assert.throws(() => check(fixturePath, fixtureBefore, after));
  }
});

test('Native700和WASM400默认值落实于原构建owner', () => {
  assert.equal(DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS, 700_000);
  const wasm = readFileSync(new URL('../../../scripts/wasm/build-module-wasm.mjs', import.meta.url), 'utf8');
  assert.equal(WASM_BUILD_COMMAND_TIMEOUT_MS, 400_000);
  assert.match(wasm, /import \{ WASM_BUILD_COMMAND_TIMEOUT_MS \} from '\.\/wasm-build-timeout\.mjs';/u);
});

test('Native fixture编译默认700秒，运行30秒及显式stress90秒保持', () => {
  const owner = nativeOwner();
  const sharedImport = owner.statements.find((node) => ts.isImportDeclaration(node)
    && node.moduleSpecifier.text === './native-build-timeout.mjs');
  assert.ok(sharedImport?.importClause?.namedBindings?.elements.some((element) =>
    element.name.text === 'DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS' && !element.propertyName));
  const msvc = ownerFunction(owner, 'runMsvcCompile');
  const fixture = ownerFunction(owner, 'runNativeFixture');
  assert.equal(variableInitializer(fixture, 'job'), namedCalls(fixture, 'normalizeNativeFixtureJob')[0]);
  assert.equal(parameterDefault(msvc, 'timeout').getText(owner), 'DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS');
  assert.equal(parameterDefault(fixture, 'compileTimeout').getText(owner), 'DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS');
  assert.equal(parameterDefault(fixture, 'runTimeout').getText(owner), 'DEFAULT_NATIVE_FIXTURE_RUN_TIMEOUT_MS');
  assert.equal(defaultBudget(owner, msvc, 'timeout'), 700_000);
  assert.equal(defaultBudget(owner, msvc, 'timeout', { timeout: 90_000 }), 90_000);
  assert.equal(defaultBudget(owner, fixture, 'compileTimeout'), 700_000);
  assert.equal(defaultBudget(owner, fixture, 'runTimeout'), 30_000);
  for (const name of ['compileTimeout', 'runTimeout']) {
    assert.equal(defaultBudget(owner, fixture, name, { [name]: 90_000 }), 90_000);
    assert.equal(objectValue(namedCalls(fixture, 'normalizeNativeFixtureJob')[0].arguments[0], name).getText(owner), name);
    const normalizer = ownerFunction(owner, 'normalizeNativeFixtureJob');
    const normalized = objectValue(normalizer.body.statements.find(ts.isReturnStatement).expression, name);
    assert.equal(normalized.expression.getText(owner), 'validateTimeout');
    assert.deepEqual(normalized.arguments.map((argument) => argument.getText(owner)), [`'${name}'`, name]);
  }
  for (const compiler of ['compileMsvcFixture', 'compilePosixFixture']) {
    assert.deepEqual(namedCalls(fixture, compiler)[0].arguments.map((argument) => argument.getText(owner)), ['job', 'env']);
  }
  assert.equal(callTimeout(ownerFunction(owner, 'compileMsvcFixture'), 'runMsvcCompile', 0).getText(owner), 'job.compileTimeout');
  assert.equal(callTimeout(msvc, 'runWithVcvars', 0).getText(owner), 'timeout');
  assert.equal(callTimeout(fixture, 'runNativeProcess', 2).getText(owner), 'job.runTimeout');
  assert.equal(msvc.body.statements.find(ts.isReturnStatement).expression, namedCalls(msvc, 'runWithVcvars')[0]);
  assert.equal(objectValue(fixture.body.statements.at(-1).expression, 'run'), namedCalls(fixture, 'runNativeProcess')[0]);
  for (const name of ['runWithVcvars', 'runNativeProcess']) {
    const runner = ownerFunction(owner, name);
    assert.equal(defaultBudget(owner, runner, 'timeout'), 60_000);
  }
  const syntaxProbe = namedCalls(ownerFunction(owner, 'runNativeSyntaxCheck'), 'runNativeProcess')[0];
  assert.equal(objectValue(syntaxProbe.arguments[2], 'timeout').getText(owner), 'Math.min(normalizedTimeout, 10_000)');
});

test('Native fixture版本探测保留60秒及更短显式预算', () => {
  const owner = nativeOwner();
  const calls = namedCalls(ownerFunction(owner, 'compilePosixFixture'), 'runNativeProcess');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].arguments[1].getText(owner), "['--version']");
  const probe = objectValue(calls[0].arguments[2], 'timeout');
  const compile = objectValue(calls[1].arguments[2], 'timeout');
  assert.equal(probe.getText(owner), 'Math.min(job.compileTimeout, DEFAULT_NATIVE_COMMAND_TIMEOUT_MS)');
  assert.equal(compile.getText(owner), 'job.compileTimeout');
  for (const [compileTimeout, expectedProbe] of [[700_000, 60_000], [5_000, 5_000]]) {
    assert.equal(budgetValue(owner, probe, { compileTimeout }), expectedProbe);
    assert.equal(budgetValue(owner, compile, { compileTimeout }), compileTimeout);
  }
});

function nativeOwner() {
  const source = readFileSync(new URL('../../../scripts/native/run-with-vcvars.mjs', import.meta.url), 'utf8');
  const owner = ts.createSourceFile(fixturePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  assert.equal(owner.parseDiagnostics.length, 0);
  return owner;
}

function ownerFunction(owner, name) {
  const matches = owner.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.equal(matches.length, 1, `${name} 必须有唯一函数 owner`);
  return matches[0];
}

function namedCalls(node, name) {
  const calls = [];
  function visit(child) {
    if (ts.isCallExpression(child) && ts.isIdentifier(child.expression) && child.expression.text === name) calls.push(child);
    ts.forEachChild(child, visit);
  }
  visit(node);
  assert.ok(calls.length > 0, `${name} 调用必须存在`);
  return calls;
}

function variableInitializer(fn, name) {
  const declarations = fn.body.statements.filter(ts.isVariableStatement)
    .flatMap((statement) => [...statement.declarationList.declarations])
    .filter((entry) => entry.name.getText() === name);
  assert.equal(declarations.length, 1, `${name} 必须有唯一本地绑定`);
  return declarations[0].initializer;
}

function objectValue(object, name) {
  assert.ok(ts.isObjectLiteralExpression(object));
  const properties = object.properties.filter((property) => property.name?.getText() === name);
  assert.equal(properties.length, 1, `${name} 必须有唯一属性`);
  return properties[0].initializer ?? properties[0].name;
}

function callTimeout(fn, callee, argument) {
  const calls = namedCalls(fn, callee);
  assert.equal(calls.length, 1);
  return objectValue(calls[0].arguments[argument], 'timeout');
}

function parameterDefault(fn, name) {
  const bindings = fn.parameters.flatMap((parameter) =>
    ts.isObjectBindingPattern(parameter.name) ? [...parameter.name.elements] : []);
  const binding = bindings.find((element) => element.name.getText() === name);
  assert.ok(binding?.initializer, `${name} 默认参数必须存在`);
  return binding.initializer;
}

function defaultBudget(owner, fn, name, supplied = {}) {
  const initializer = parameterDefault(fn, name);
  return supplied[name] === undefined ? budgetValue(owner, initializer) : supplied[name];
}

// 只读取预算表达式的数字、常量、job 属性与固定 Math.min；不运行源码。
function budgetValue(owner, node, job = {}) {
  if (ts.isNumericLiteral(node)) return Number(node.text.replaceAll('_', ''));
  if (ts.isIdentifier(node)) {
    if (node.text === 'DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS') return DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS;
    const declaration = owner.statements.filter(ts.isVariableStatement)
      .flatMap((statement) => [...statement.declarationList.declarations])
      .find((entry) => entry.name.getText(owner) === node.text);
    assert.ok(declaration && ts.isNumericLiteral(declaration.initializer), '预算常量必须是直接数字声明');
    return budgetValue(owner, declaration.initializer);
  }
  if (ts.isPropertyAccessExpression(node) && node.expression.getText(owner) === 'job') {
    assert.equal(node.name.text, 'compileTimeout');
    return job.compileTimeout;
  }
  assert.ok(ts.isCallExpression(node) && node.expression.getText(owner) === 'Math.min');
  assert.equal(node.arguments.length, 2);
  return Math.min(...node.arguments.map((argument) => budgetValue(owner, argument, job)));
}

function check(path, before, after) {
  return acceptance.validateBuildCommandWatchdogChange(path, Buffer.from(before), Buffer.from(after));
}

function assertOnlyApprovedBytes(path, before, after, marker) {
  assert.doesNotThrow(() => check(path, before, after));
  for (const changed of [before, after + after, after + 'flag', '\ufeff' + after,
    after.replaceAll('\n', '\r\n'), after.replace(/(?:400|700)_000|DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS(?=,)/u, '600_000')]) {
    assert.throws(() => check(path, before, changed));
  }
  assert.throws(() => check(path, before + marker, after + marker));
  assert.throws(() => check('scripts/native/other.mjs', before, after));
}
