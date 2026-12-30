import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import test from 'node:test';

import * as buildSdk from '../../scripts/sdk/build-sdk.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const taskRoot = resolve(repoRoot, 'temp/p46retry25/typescript-compilation-efficiency-development');
const { toolchain } = buildSdk.createPreferredTypeScriptEnvironment({ root: repoRoot, environment: process.env });
const typescript = buildSdk.loadManagedTypeScript(toolchain.typescriptRoot);

function createFixture() {
  mkdirSync(taskRoot, { recursive: true });
  const root = mkdtempSync(resolve(taskRoot, 'regression-'));
  writeFileSync(resolve(root, 'README.md'), '本夹具仅用于本轮 SDK 编译批次、真实诊断与产物字节回归，测试结束后删除。\n', { flag: 'wx' });
  return root;
}

function writeProject(root, name, source, overrides = {}) {
  const directory = resolve(root, name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(resolve(directory, 'Entry.ts'), source, 'utf8');
  const tsconfigPath = resolve(directory, 'tsconfig.json');
  writeFileSync(tsconfigPath, `${JSON.stringify({ compilerOptions: {
    target: 'es2022', module: 'esnext', moduleResolution: 'node', declaration: true,
    strict: true, types: [], ...overrides,
  }, files: ['Entry.ts'] })}\n`, 'utf8');
  return tsconfigPath;
}

function instrumentCompiler() {
  const programs = [];
  let diagnostics = 0;
  let emits = 0;
  const api = { ...typescript,
    createProgram(input) {
      const program = typescript.createProgram(input);
      programs.push(program);
      const emit = program.emit;
      program.emit = (...args) => { emits += 1; return emit(...args); };
      return program;
    },
    getPreEmitDiagnostics(program) { diagnostics += 1; return typescript.getPreEmitDiagnostics(program); },
  };
  return { api, programs, counts: () => ({ diagnostics, emits }) };
}

function removeFixture(root) {
  assert.ok(!relative(taskRoot, root).startsWith('..'));
  rmSync(root, { recursive: true, force: true });
}

test('TypeScript单SDK截止通过取消令牌阻止继续emit，不能借批次扩大预算', () => {
  const root = createFixture();
  try {
    const config = writeProject(root,'deadline','export const value: number = 1;\n');
    let clock = 0, emits = 0, token;
    const api = { ...typescript,
      createProgram(options) {
        const program = typescript.createProgram(options), emit = program.emit;
        program.emit = (...args) => { emits++; return emit(...args); };
        return program;
      },
      getPreEmitDiagnostics(program, sourceFile, cancellationToken) {
        token = cancellationToken; clock = 101;
        return typescript.getPreEmitDiagnostics(program,sourceFile,cancellationToken);
      },
    };
    assert.throws(() => buildSdk.compileTypeScriptProject({ tsconfigPath: config, typescriptApi: api,
      timeoutMs: 100, now: () => clock }), /单个SDK.*100ms/u);
    assert.equal(typeof token?.isCancellationRequested,'function','必须传递原Compiler API取消令牌');
    assert.equal(emits,0,'语义阶段到期不能继续emit');
    assert.equal(existsSync(resolve(dirname(config),'Entry.js')),false,'到期不发布JS');
  } finally { removeFixture(root); }
});

test('同批多个SDK各自计时，累计超过单SDK预算仍逐包成功', () => {
  const root = createFixture();
  try {
    const configs = ['first-budget','second-budget'].map(name=>writeProject(root,name,'export const value = 1;\n'));
    let clock = 0;
    const api = { ...typescript, createProgram(options) { clock += 90; return typescript.createProgram(options); } };
    const compilationBatch = buildSdk.createTypeScriptCompilationBatch({ typescriptApi: api });
    for (const tsconfigPath of configs) {
      buildSdk.compileTypeScriptProject({ tsconfigPath, typescriptApi: api, compilationBatch, timeoutMs: 100, now: () => clock });
      assert.ok(existsSync(resolve(dirname(tsconfigPath),'Entry.js')),'各SDK按自身预算发布真实JS');
    }
    assert.equal(clock,180,'累计耗时大于100ms不构成聚合失败');
  } finally { removeFixture(root); }
});

test('同批 SDK 编译复用当前标准库 AST，逐项目保留真实诊断和原始产物字节', () => {
  const root = createFixture();
  try {
    const configs = [writeProject(root, 'first', 'export const value: number = 1;\n'),
      writeProject(root, 'second', 'export const value: string = "two";\n')];
    const expected = configs.map((tsconfigPath) => {
      buildSdk.compileTypeScriptProject({ tsconfigPath, typescriptApi: typescript });
      return ['Entry.js', 'Entry.d.ts'].map((name) => readFileSync(resolve(dirname(tsconfigPath), name)));
    });
    const { api, programs, counts } = instrumentCompiler();
    const compilationBatch = buildSdk.createTypeScriptCompilationBatch?.({ typescriptApi: api });
    configs.forEach((tsconfigPath, index) => {
      buildSdk.compileTypeScriptProject({ tsconfigPath, typescriptApi: api, compilationBatch });
      ['Entry.js', 'Entry.d.ts'].forEach((name, output) => {
        assert.deepEqual(readFileSync(resolve(dirname(tsconfigPath), name)), expected[index][output]);
      });
    });
    assert.deepEqual(counts(), { diagnostics: 2, emits: 2 });
    const firstLibraries = programs[0].getSourceFiles().filter((file) => programs[0].isSourceFileDefaultLibrary(file));
    assert.ok(firstLibraries.length > 0);
    for (const file of firstLibraries) {
      assert.ok(programs[1].getSourceFile(file.fileName) === file, `标准库必须在同参数批次中复用：${file.fileName}`);
    }
    const host = compilationBatch.createCompilerHost(api, programs[1].getCompilerOptions());
    const firstLibrary = firstLibraries[0].fileName;
    assert.ok(host.getSourceFile(firstLibrary, typescript.ScriptTarget.ES2022, undefined, true)
      !== host.getSourceFile(firstLibrary, typescript.ScriptTarget.ES2022, undefined, true));
    const firstSource = programs[1].getSourceFile(configs[1].replace('tsconfig.json', 'Entry.ts'));
    writeFileSync(resolve(dirname(configs[1]), 'Entry.ts'), 'export const value: number = "invalid";\n');
    assert.throws(() => buildSdk.compileTypeScriptProject({ tsconfigPath: configs[1], typescriptApi: api, compilationBatch }), /2322|number|语义/u);
    assert.ok(programs[2].getSourceFile(firstSource.fileName) !== firstSource);
    assert.deepEqual(counts(), { diagnostics: 3, emits: 2 });
    writeFileSync(configs[1], '{ invalid configuration');
    assert.throws(() => buildSdk.compileTypeScriptProject({ tsconfigPath: configs[1], typescriptApi: api, compilationBatch }), /配置|diagnostics/u);
    assert.equal(programs.length, 3);
  } finally { removeFixture(root); }
});

test('不同编译参数和独立批次隔离标准库 AST，库文本变化触发完整新鲜诊断', () => {
  const root = createFixture();
  try {
    const config = writeProject(root, 'project', 'export const value: LocalValue = { property: 1 };\n', { target: 'es5' });
    const libraryRoot = resolve(root, 'library');
    mkdirSync(libraryRoot);
    const defaultLibraryRoot = dirname(typescript.getDefaultLibFilePath({ target: typescript.ScriptTarget.ES5 }));
    for (const name of ['lib.es5.d.ts', 'lib.decorators.d.ts', 'lib.decorators.legacy.d.ts']) {
      writeFileSync(resolve(libraryRoot, name), readFileSync(resolve(defaultLibraryRoot, name)));
    }
    const library = resolve(libraryRoot, 'lib.es5.d.ts');
    const originalLibrary = readFileSync(library, 'utf8');
    writeFileSync(library, `${originalLibrary}\ninterface LocalValue { property: number; }\n`);
    const instrumented = instrumentCompiler();
    const api = { ...instrumented.api, createCompilerHost(options) {
      const host = typescript.createCompilerHost(options);
      host.getDefaultLibLocation = () => libraryRoot;
      host.getDefaultLibFileName = () => library;
      return host;
    } };
    const compilationBatch = buildSdk.createTypeScriptCompilationBatch?.({ typescriptApi: api });
    if (!compilationBatch) return assert.fail('编译入口必须支持显式同批标准库复用');
    const compile = (batch = compilationBatch) => buildSdk.compileTypeScriptProject({ tsconfigPath: config, typescriptApi: api, compilationBatch: batch });
    compile();
    compile(buildSdk.createTypeScriptCompilationBatch({ typescriptApi: api }));
    assert.ok(instrumented.programs[0].getSourceFile(library) !== instrumented.programs[1].getSourceFile(library));
    writeProject(root, 'project', 'export const value: LocalValue = { property: 1 };\n', { target: 'es5', strict: false });
    compile();
    assert.ok(instrumented.programs[0].getSourceFile(library) !== instrumented.programs[2].getSourceFile(library));
    writeProject(root, 'project', 'export const value: LocalValue = { property: 1 };\n', { target: 'es5' });
    writeFileSync(library, `${originalLibrary}\ninterface LocalValue { property: string; }\n`);
    assert.throws(() => compile(), /2322|number|语义/u);
    assert.ok(instrumented.programs[0].getSourceFile(library) !== instrumented.programs[3].getSourceFile(library));
    assert.deepEqual(instrumented.counts(), { diagnostics: 4, emits: 3 });
    assert.throws(() => buildSdk.compileTypeScriptProject({ tsconfigPath: config, typescriptApi: typescript, compilationBatch }), /TypeScript API|批次/u);
  } finally { removeFixture(root); }
});
