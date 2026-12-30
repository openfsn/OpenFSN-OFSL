import assert from 'node:assert/strict';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import test from 'node:test';

import { runCommandResult } from '../framework/run-command.mjs';
import { listActiveModuleNames, loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const tempBase = resolve(repoRoot, 'temp');
let ownedTempRoot = null;
let outputIndex = 0;

test.before(() => {
  if (!existsSync(tempBase)) mkdirSync(tempBase, { recursive: true });
  assertPlainDirectory(tempBase);
  assert.equal(realpathSync(tempBase).toLowerCase(), tempBase.toLowerCase());
  ownedTempRoot = mkdtempSync(resolve(tempBase, 'compiler-cli-batch-'));
  assertOwnedTempRoot();
  writeFileSync(
    resolve(ownedTempRoot, 'README.md'),
    '本目录由 compileCli.test.mjs 本轮创建，用于隔离编译输出；测试结束后仅清理此目录。\n',
    'utf8',
  );
});

test.after(() => {
  if (!ownedTempRoot) return;
  assertOwnedTempRoot();
  assertNoReparseTree(ownedTempRoot);
  rmSync(ownedTempRoot, { recursive: true });
});

function makeOutputRoot() {
  const outputRoot = resolve(ownedTempRoot, `output-${outputIndex++}`);
  mkdirSync(outputRoot);
  return outputRoot;
}

function assertPlainDirectory(path) {
  const stat = lstatSync(path);
  assert.equal(stat.isSymbolicLink(), false, `${path} 不得是链接或重解析点`);
  assert.equal(stat.isDirectory(), true, `${path} 必须是目录`);
}

function assertOwnedTempRoot() {
  const resolved = resolve(ownedTempRoot);
  const relativePath = relative(tempBase, resolved);
  assert.equal(isAbsolute(relativePath), false);
  assert.notEqual(relativePath, '..');
  assert.equal(relativePath.startsWith(`..${sep}`), false);
  assertPlainDirectory(tempBase);
  assertPlainDirectory(resolved);
  assert.equal(realpathSync(resolved).toLowerCase(), resolved.toLowerCase());
}

function assertNoReparseTree(path) {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const childPath = resolve(path, entry.name);
    const stat = lstatSync(childPath);
    assert.equal(stat.isSymbolicLink(), false, `${childPath} 不得是链接或重解析点`);
    if (stat.isDirectory()) assertNoReparseTree(childPath);
  }
}

function runCompiler(args) {
  return runCommandResult(process.execPath, ['scripts/compiler/compile-dsl.mjs', ...args], {
    cwd: repoRoot,
    timeout: 30_000,
    windowsHide: true,
    maxBuffer: 512 * 1024,
  });
}

test('compiler CLI 生产调用缺少 profile 时 fail-fast', () => {
  const outputRoot = makeOutputRoot();
  const result = runCompiler(['--all-modules', '--out-dir', outputRoot]);
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /必须显式指定 --profile/u);
  assert.deepEqual(readdirSync(outputRoot), []);
});

test('compiler CLI 禁止以 v1 profile 批量编译 registry 模块', () => {
  const outputRoot = makeOutputRoot();
  const result = runCompiler(['--all-modules', '--profile', 'v1', '--out-dir', outputRoot]);
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /仅允许显式单源 fixture/u);
  assert.deepEqual(readdirSync(outputRoot), []);
});

test('compiler CLI 禁止以 v1 profile 编译 registry 正式 DSL 且不写产物', () => {
  for (const sourceArgs of [[], ['ofsl/dsl/modules/crypto_primitives/crypto_primitives.ofsl.ts']]) {
    const outputRoot = makeOutputRoot();
    const result = runCompiler([
      ...sourceArgs,
      '--profile', 'v1',
      '--out-dir', outputRoot,
    ]);
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;

    assert.notEqual(result.status, 0, output);
    assert.match(output, /registry DSL.*仅允许 --profile v2/u);
    assert.deepEqual(readdirSync(outputRoot), []);
  }
});

test('compiler CLI 显式 v1 可编译临时生成的 synthetic fixture', () => {
  const outputRoot = makeOutputRoot();
  const moduleName = `compiler_cli_fixture_${process.pid}`;
  const serviceName = moduleName.split('_')
    .map((part) => `${part[0].toUpperCase()}${part.slice(1)}`)
    .join('');
  const sourcePath = resolve(outputRoot, `${moduleName}.ofsl.ts`);
  writeFileSync(sourcePath, `/**
 * @ofsl.file.module ofsl.${moduleName}
 * @ofsl.file.idlModule ${moduleName}
 * @ofsl.file.version 1.0.0
 */
export default abstract class ${serviceName} {
  /**
   * @ofsl.requires ${moduleName}.hash
   */
  abstract hash(payload: Uint8Array): Uint8Array;
}
`, 'utf8');

  const result = runCompiler([
    sourcePath,
    '--profile', 'v1',
    '--out-dir', outputRoot,
  ]);
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;

  assert.equal(result.status, 0, output);
  assert.equal(existsSync(resolve(outputRoot, `ofsl/ir/${moduleName}/${moduleName}.ir.json`)), true);
  assert.equal(existsSync(resolve(outputRoot, `ofsl/idl/${moduleName}/${moduleName}.json`)), true);
});

test('compiler CLI 显式 v2 仍可编译 registry 正式单源', () => {
  const outputRoot = makeOutputRoot();
  const result = runCompiler([
    'ofsl/dsl/modules/crypto_primitives/crypto_primitives.ofsl.ts',
    '--profile', 'v2',
    '--out-dir', outputRoot,
  ]);
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;

  assert.equal(result.status, 0, output);
  assert.equal(existsSync(resolve(outputRoot, 'ofsl/ir/crypto_primitives/crypto_primitives.ir.json')), true);
  assert.equal(existsSync(resolve(outputRoot, 'ofsl/idl/crypto_primitives/crypto_primitives.json')), true);
});

test('compiler CLI 同 UTF-8 字节再次编译 IR/IDL 保持原字节与 mtime', () => {
  const outputRoot = makeOutputRoot();
  const args = ['--module', 'crypto_primitives', '--profile', 'v2', '--out-dir', outputRoot];
  const first = runCompiler(args);
  assert.equal(first.status, 0, `${first.stdout ?? ''}${first.stderr ?? ''}`);
  const paths = ['ofsl/ir/crypto_primitives/crypto_primitives.ir.json', 'ofsl/idl/crypto_primitives/crypto_primitives.json'];
  const before = paths.map((path) => {
    const absolutePath = resolve(outputRoot, path);
    utimesSync(absolutePath, new Date('2000-01-01T00:00:00Z'), new Date('2000-01-01T00:00:00Z'));
    return { bytes: readFileSync(absolutePath), mtimeNs: statSync(absolutePath, { bigint: true }).mtimeNs };
  });

  const second = runCompiler(args);
  assert.equal(second.status, 0, `${second.stdout ?? ''}${second.stderr ?? ''}`);
  for (const [index, path] of paths.entries()) {
    const absolutePath = resolve(outputRoot, path);
    assert.deepEqual(readFileSync(absolutePath), before[index].bytes, path);
    assert.equal(statSync(absolutePath, { bigint: true }).mtimeNs, before[index].mtimeNs, path);
  }
});

test('compiler CLI 旧 IR/IDL 的 BOM 或 CRLF 原字节必须重写', () => {
  const outputRoot = makeOutputRoot();
  const args = ['--module', 'crypto_primitives', '--profile', 'v2', '--out-dir', outputRoot];
  const first = runCompiler(args);
  assert.equal(first.status, 0, `${first.stdout ?? ''}${first.stderr ?? ''}`);
  const paths = ['ofsl/ir/crypto_primitives/crypto_primitives.ir.json', 'ofsl/idl/crypto_primitives/crypto_primitives.json'];
  const before = paths.map((path) => readFileSync(resolve(outputRoot, path)));
  for (const previousBytes of ['BOM', 'CRLF']) {
    for (const [index, path] of paths.entries()) {
      const text = before[index].toString('utf8');
      writeFileSync(resolve(outputRoot, path), previousBytes === 'BOM' ? `\uFEFF${text}` : text.replaceAll('\n', '\r\n'), 'utf8');
    }
    const result = runCompiler(args);
    assert.equal(result.status, 0, `${result.stdout ?? ''}${result.stderr ?? ''}`);
    for (const [index, path] of paths.entries()) {
      assert.deepEqual(readFileSync(resolve(outputRoot, path)), before[index], `${previousBytes}: ${path}`);
    }
  }
});

test('compiler CLI重复module selector只编译所选active单元到独立输出目录', () => {
  const failures = [];
  const registry = loadModulesRegistry();
  const activeUnits = listActiveModuleNames(failures);
  assert.deepEqual(failures, []);
  const selectedUnits = ['foundation', activeUnits.find((unit) => unit !== 'foundation')];
  assert.equal(selectedUnits.every((unit) => typeof unit === 'string'), true);
  const outputRoot = makeOutputRoot();
  const result = runCompiler([
    ...selectedUnits.flatMap((unit) => ['--module', unit]),
    '--profile', 'v2',
    '--out-dir', outputRoot,
  ]);
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;

  assert.equal(result.status, 0, output);
  assert.deepEqual(readdirSync(resolve(outputRoot, 'ofsl', 'ir')).sort(), [...selectedUnits].sort());
  assert.deepEqual(readdirSync(resolve(outputRoot, 'ofsl', 'idl')).sort(), [...selectedUnits].sort());
  const stagedUnits = [...new Set(Object.values(registry.sdkCompositions)
    .filter((profile) => profile?.staged === true)
    .flatMap((profile) => profile.contractUnits ?? []))];
  for (const stagedUnit of stagedUnits) {
    assert.equal(existsSync(resolve(outputRoot, 'ofsl', 'ir', stagedUnit)), false);
    assert.equal(existsSync(resolve(outputRoot, 'ofsl', 'idl', stagedUnit)), false);
  }
});

test('compiler CLI对module selector无效值、重复值及互斥组合fail-closed', () => {
  const activeUnit = listActiveModuleNames()[0];
  const cases = [
    { name: '缺少名称', args: ['--module', '--profile', 'v2'], error: /module.*需要/u },
    { name: '空名称', args: ['--module', '', '--profile', 'v2'], error: /module.*不能为空/u },
    {
      name: '重复名称',
      args: ['--module', activeUnit, '--module', activeUnit, '--profile', 'v2'],
      error: /module.*重复/u,
    },
    { name: '未知名称', args: ['--module', '__unknown_module__', '--profile', 'v2'], error: /未知.*module/u },
    { name: '继承属性名称', args: ['--module', 'constructor', '--profile', 'v2'], error: /未知.*module/u },
    {
      name: '与all-modules互斥',
      args: ['--module', activeUnit, '--all-modules', '--profile', 'v2'],
      error: /不能同时|互斥/u,
    },
    {
      name: '与sourceArg互斥',
      args: ['ofsl/dsl/modules/crypto/crypto.ofsl.ts', '--module', activeUnit, '--profile', 'v2'],
      error: /不能同时|互斥/u,
    },
    { name: 'v1不接受module列表', args: ['--module', activeUnit, '--profile', 'v1'], error: /v1.*module/u },
  ];

  for (const item of cases) {
    const outputRoot = makeOutputRoot();
    const result = runCompiler([...item.args, '--out-dir', outputRoot]);
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    assert.notEqual(result.status, 0, `${item.name}: ${output}`);
    assert.match(output, item.error, item.name);
    assert.deepEqual(readdirSync(outputRoot), [], `${item.name} 不得写入输出目录`);
  }
});

test('compiler CLI 对未知长选项 fail-fast 且不写入输出目录', () => {
  for (const unknownArgs of [['--definitely-unknown']]) {
    const outputRoot = makeOutputRoot();
    const result = runCompiler([
      'ofsl/dsl/modules/platform/platform.ofsl.ts',
      '--profile', 'v2',
      '--out-dir', outputRoot,
      ...unknownArgs,
    ]);
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;

    assert.notEqual(result.status, 0, output);
    assert.match(output, /未知选项/u);
    assert.deepEqual(readdirSync(outputRoot), []);
  }
});

test('compiler CLI --help 只打印真实用法且不编译', () => {
  const outputRoot = makeOutputRoot();
  const result = runCompiler(['--help', '--out-dir', outputRoot]);
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;

  assert.equal(result.status, 0, output);
  assert.match(output, /用法/u);
  assert.match(output, /--profile <v1\|v2>/u);
  assert.match(output, /--module <name>/u);
  assert.match(output, /--all-modules/u);
  assert.match(output, /--out-dir <目录>/u);
  assert.deepEqual(readdirSync(outputRoot), []);
  assert.equal(existsSync(resolve(outputRoot, 'ofsl')), false);
});

test('compiler CLI 位置参数最多一个', () => {
  const outputRoot = makeOutputRoot();
  const result = runCompiler([
    'ofsl/dsl/modules/platform/platform.ofsl.ts',
    'ofsl/dsl/modules/crypto/crypto.ofsl.ts',
    '--profile', 'v2',
    '--out-dir', outputRoot,
  ]);
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;

  assert.notEqual(result.status, 0, output);
  assert.match(output, /位置参数最多一个/u);
  assert.deepEqual(readdirSync(outputRoot), []);
});
