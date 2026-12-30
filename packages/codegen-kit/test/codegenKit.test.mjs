import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkGeneratedArtifacts,
  checkRegistryClosure,
  checkTemplateContracts,
  createOfflineSmokeFixture,
  ensurePathInsideRoot,
  renderTemplates,
  runCiProfile,
  runSubprocessJson,
  renderTemplateSource,
  validateJsonBySchema,
} from '../dist/index.js';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(packageRoot, '..', '..');
const cliPath = join(packageRoot, 'bin', 'openfsn-codegen.js');
let tempCounter = 0;

test('Windows 风格越界路径会被拒绝', () => {
  const root = makeTempDir('path');
  assert.throws(() => ensurePathInsideRoot(root, '..\\escape.txt', 'artifact output'), /escapes root/);
});

test('schema 校验返回字段级错误', () => {
  const result = validateJsonBySchema({
    schema: {
      type: 'object',
      required: ['name'],
      properties: { name: { type: 'string' } },
      additionalProperties: false,
    },
    data: { extra: true },
  });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /required property missing/);
  assert.match(result.errors.join('\n'), /additional property/);
});

test('registry closure 捕获缺失 target 和 adapter 漂移', () => {
  const result = checkRegistryClosure({
    registry: { targets: [{ id: 'web' }] },
    modules: { modules: [{ id: 'demo', targets: ['native'] }] },
    adapters: { adapters: [{ id: 'extra' }] },
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.failures.sort(), [
    'adapter extra: missing target',
    'module demo: unknown target native',
    'target web: missing adapter',
  ]);
});

test('模板字段漂移会失败', async () => {
  const root = makeTempDir('template-drift');
  const templates = join(root, 'templates');
  mkdirSync(templates, { recursive: true });
  writeFileSync(join(templates, 'hello.ejs'), `<%#
CODEGEN-FILE: hello.ejs
TEMPLATE_VERSION: 1.0.0
OUTPUT_PATH: hello.txt
READS_FIELDS:
- user.name
%>
Hello <%= user.name %>
`, 'utf8');
  const result = await checkTemplateContracts({
    templateRoot: templates,
    schemaMap: {
      requiredPaths: ['user.*'],
      templates: [{ path: 'hello.ejs', output: 'hello.txt', readsFields: ['user.id'] }],
    },
  });
  assert.equal(result.ok, false);
  assert.match(result.failures.join('\n'), /READS_FIELDS drifted/);
});

test('render 拒绝越界 artifact 输出路径', async () => {
  const root = makeTempDir('render-escape');
  const templates = join(root, 'templates');
  const outDir = join(root, 'out');
  mkdirSync(templates, { recursive: true });
  writeFileSync(join(templates, 'bad.ejs'), `<%#
CODEGEN-FILE: bad.ejs
TEMPLATE_VERSION: 1.0.0
OUTPUT_PATH: ../bad.txt
READS_FIELDS:
- value
%>
<%= value %>
`, 'utf8');
  await assert.rejects(
    () => renderTemplates({
      templateRoot: templates,
      schemaMap: { templates: [{ path: 'bad.ejs', output: '../bad.txt', readsFields: ['value'] }] },
      context: { value: 'x' },
      outDir,
    }),
    /escapes root/,
  );
});

test('artifact check 捕获缺失产物', () => {
  const root = makeTempDir('artifact-missing');
  const plan = [{ outputPath: join(root, 'missing.txt'), relativeOutputPath: 'missing.txt', text: 'x' }];
  const result = checkGeneratedArtifacts({ plan, mode: 'check' });
  assert.equal(result.ok, false);
  assert.match(result.failures.join('\n'), /missing generated artifact/);
});

test('artifact 同 UTF-8 字节再次生成不写盘、不造暂存文件且 mtime 不变', () => {
  const root = makeTempDir('artifact-unchanged');
  const outputPath = join(root, 'generated.h');
  const text = '生成内容\n';
  const plan = [{ outputPath, relativeOutputPath: 'generated.h', text }];
  const operations = [];
  try {
    assert.equal(checkGeneratedArtifacts({ plan, mode: 'write' }).ok, true);
    utimesSync(outputPath, new Date('2000-01-01T00:00:00Z'), new Date('2000-01-01T00:00:00Z'));
    const before = statSync(outputPath, { bigint: true }).mtimeNs;
    const result = checkGeneratedArtifacts({
      plan,
      mode: 'write',
      fileOperations: {
        writeFile(...args) { operations.push('write'); writeFileSync(...args); },
        rename(...args) { operations.push('rename'); renameSync(...args); },
        unlink(...args) { operations.push('unlink'); unlinkSync(...args); },
      },
    });
    assert.equal(result.ok, true, result.failures.join('\n'));
    assert.equal(result.verified, 1);
    assert.deepEqual(operations, [], '同字节不得调用写入、替换或暂存清理');
    assert.deepEqual(readFileSync(outputPath), Buffer.from(text, 'utf8'));
    assert.equal(statSync(outputPath, { bigint: true }).mtimeNs, before);
    assert.deepEqual(readdirSync(root), ['generated.h']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('artifact 旧 BOM 或 CRLF 原字节不同必须重写为最终 UTF-8 字节', () => {
  const root = makeTempDir('artifact-raw-bytes');
  const outputPath = join(root, 'generated.h');
  const text = '生成内容\n';
  try {
    for (const previous of [`\uFEFF${text}`, text.replaceAll('\n', '\r\n')]) {
      writeFileSync(outputPath, previous, 'utf8');
      const result = checkGeneratedArtifacts({
        plan: [{ outputPath, relativeOutputPath: 'generated.h', text }],
        mode: 'write',
      });
      assert.equal(result.ok, true, result.failures.join('\n'));
      assert.deepEqual(readFileSync(outputPath), Buffer.from(text, 'utf8'));
      assert.deepEqual(readdirSync(root), ['generated.h']);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('artifact 原子写入会有界重试 Windows 瞬态锁并保留精确内容', () => {
  const root = makeTempDir('artifact-transient-write');
  const outputPath = join(root, 'generated.h');
  const delays = [];
  const codes = ['EPERM', 'EBUSY', 'UNKNOWN'];
  let attempts = 0;
  try {
    const result = checkGeneratedArtifacts({
      plan: [{ outputPath, relativeOutputPath: 'generated.h', text: 'new bytes\n' }],
      mode: 'write',
      fileOperations: {
        writeFile(path, text, encoding) {
          const code = codes[attempts++];
          if (code) throw writeLockFailure(code);
          writeFileSync(path, text, encoding);
        },
        sleep(milliseconds) {
          delays.push(milliseconds);
        },
      },
    });
    assert.equal(result.ok, true);
    assert.equal(result.verified, 1);
    assert.deepEqual(delays, [20, 50, 100]);
    assert.equal(readFileSync(outputPath, 'utf8'), 'new bytes\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('artifact 原子写入在重试耗尽时不改变原文件字节', () => {
  const root = makeTempDir('artifact-atomic-preserve');
  const outputPath = join(root, 'generated-status.inc');
  const original = 'previous bytes\n';
  const delays = [];
  writeFileSync(outputPath, original, 'utf8');
  try {
    const result = checkGeneratedArtifacts({
      plan: [{ outputPath, relativeOutputPath: 'generated-status.inc', text: 'replacement bytes\n' }],
      mode: 'write',
      fileOperations: {
        rename() {
          throw writeLockFailure('UNKNOWN');
        },
        sleep(milliseconds) {
          delays.push(milliseconds);
        },
      },
    });
    assert.equal(result.ok, false);
    assert.equal(result.verified, 0);
    assert.deepEqual(delays, [20, 50, 100]);
    assert.match(result.failures[0], /code=UNKNOWN/u);
    assert.equal(readFileSync(outputPath, 'utf8'), original);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('artifact 原子写入会清理受瞬态锁阻塞的暂存文件', () => {
  const root = makeTempDir('artifact-transient-cleanup');
  const outputPath = join(root, 'generated-status.inc');
  const delays = [];
  let renameAttempts = 0;
  let cleanupLocks = 1;
  try {
    const result = checkGeneratedArtifacts({
      plan: [{ outputPath, relativeOutputPath: 'generated-status.inc', text: 'replacement bytes\n' }],
      mode: 'write',
      fileOperations: {
        rename(temporaryPath, destinationPath) {
          if (renameAttempts++ === 0) throw writeLockFailure('UNKNOWN');
          renameSync(temporaryPath, destinationPath);
        },
        unlink(temporaryPath) {
          if (existsSync(temporaryPath) && cleanupLocks-- > 0) throw writeLockFailure('EPERM');
          unlinkSync(temporaryPath);
        },
        sleep(milliseconds) {
          delays.push(milliseconds);
        },
      },
    });
    assert.equal(result.ok, true);
    assert.equal(result.verified, 1);
    assert.deepEqual(delays, [20, 20]);
    assert.equal(readFileSync(outputPath, 'utf8'), 'replacement bytes\n');
    assert.deepEqual(readdirSync(root).filter((name) => name.includes('.ofsl-write-')), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('subprocess JSON 默认 shell:false 并解析末行 JSON', () => {
  const script = `console.log('noise'); console.log(JSON.stringify({ ok: true, value: 42 }));`;
  const result = runSubprocessJson({
    command: process.execPath,
    args: ['-e', script],
    input: { ping: true },
  });
  assert.equal(result.shell, false);
  assert.deepEqual(result.payload, { ok: true, value: 42 });
});

function writeLockFailure(code) {
  const error = new Error(`fixture ${code} lock`);
  error.code = code;
  error.syscall = 'rename';
  return error;
}

test('CI profile 支持 stdio inherit 且不传 pipe-only 参数', () => {
  const result = runCiProfile({
    profile: 'smoke',
    stages: [{ name: 'node-ok', command: process.execPath, args: ['-e', 'process.exit(0)'] }],
    stdio: 'inherit',
  });
  assert.equal(result.ok, true);
  assert.equal(result.results[0].status, 0);
});

test('通用离线 smoke 只编排命令并写 fixture package', () => {
  const root = makeTempDir('smoke');
  const descriptor = createOfflineSmokeFixture({
    fixtureDir: root,
    packages: [{ name: '@openfsn/codegen-kit', spec: 'file:../openfsn-codegen-kit.tgz' }],
    commands: [{ name: 'node-version', command: process.execPath, args: ['--version'] }],
    dryRun: true,
  });
  assert.equal(existsSync(join(root, 'package.json')), true);
  assert.equal(descriptor.result.ok, true);
  assert.equal(descriptor.commands[0].command, process.execPath);
  assert.match(readFileSync(join(root, 'package.json'), 'utf8'), /@openfsn\/codegen-kit/);
});

test('codegen-kit package exports 只公开领域中立 restricted-ts tooling', () => {
  // @aiep ofsl-tooling-reusable-ts-native-tooling-plan#feature/reusable-native-package-delivery
  const packageJson = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'));
  assert.deepEqual(packageJson.exports['./restricted-ts'], {
    types: './dist/restricted-ts/index.d.ts',
    import: './dist/restricted-ts/index.js',
  });
  assert.equal(packageJson.exports['./native'], undefined);
  assert.equal(packageJson.exports['./ofsc'], undefined);
  assert.equal(packageJson.exports['./business-ir'], undefined);
});

test('CLI validate-schema 最小命令可用', () => {
  const root = makeTempDir('cli');
  const schemaPath = join(root, 'schema.json');
  const dataPath = join(root, 'data.json');
  writeFileSync(schemaPath, JSON.stringify({ type: 'object', required: ['name'], properties: { name: { type: 'string' } } }), 'utf8');
  writeFileSync(dataPath, JSON.stringify({ name: 'demo' }), 'utf8');
  const result = spawnSync(process.execPath, [
    cliPath,
    'validate-schema',
    '--schema',
    schemaPath,
    '--data',
    dataPath,
  ], { cwd: repoRoot, encoding: 'utf8', shell: false });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /validate-schema checked/);
});

test('CLI 顶层 help 可用', () => {
  const result = spawnSync(process.execPath, [
    cliPath,
    '--help',
  ], { cwd: repoRoot, encoding: 'utf8', shell: false });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /openfsn-codegen commands/);
});

test('CLI render 和 check-artifacts 最小链路可用', () => {
  const root = makeTempDir('cli-render');
  const templates = join(root, 'templates');
  const outDir = join(root, 'out');
  const schemaMapPath = join(root, 'schema-map.json');
  const contextPath = join(root, 'context.json');
  mkdirSync(templates, { recursive: true });
  writeFileSync(join(templates, 'hello.ejs'), `<%#
CODEGEN-FILE: hello.ejs
TEMPLATE_VERSION: 1.0.0
OUTPUT_PATH: hello.txt
READS_FIELDS:
- user.name
%>
Hello <%= user.name %>
`, 'utf8');
  writeFileSync(schemaMapPath, JSON.stringify({
    requiredPaths: ['user.*'],
    templates: [{ path: 'hello.ejs', output: 'hello.txt', readsFields: ['user.name'] }],
  }), 'utf8');
  writeFileSync(contextPath, JSON.stringify({ user: { name: 'OpenFSN' } }), 'utf8');
  const render = spawnSync(process.execPath, [
    cliPath,
    'render',
    '--templates',
    templates,
    '--schema-map',
    schemaMapPath,
    '--context',
    contextPath,
    '--out-dir',
    outDir,
  ], { cwd: repoRoot, encoding: 'utf8', shell: false });
  assert.equal(render.status, 0, render.stderr);
  assert.equal(existsSync(join(outDir, 'hello.txt')), true);

  const check = spawnSync(process.execPath, [
    cliPath,
    'check-artifacts',
    '--plan',
    join(outDir, 'artifact-plan.json'),
  ], { cwd: repoRoot, encoding: 'utf8', shell: false });
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /check-artifacts verified/);
});

test('受控 render 支持 for-open 后同 token 局部 const 绑定', () => {
  const source = `<%#
CODEGEN-FILE: sdk.ejs
TEMPLATE_VERSION: 1.0.0
OUTPUT_PATH: sdk.ts
READS_FIELDS:
- functions
%>
<% for (const fn of functions) { const sdk = fn.cAbi.sdk; %>
export const <%= sdk.name %> = "<%= sdk.symbol %>";
<% } %>`;
  const text = renderTemplateSource(source, {
    functions: [
      { cAbi: { sdk: { name: 'hash', symbol: 'openfsn_hash' } } },
      { cAbi: { sdk: { name: 'encrypt', symbol: 'openfsn_encrypt' } } },
    ],
  });
  assert.match(text, /export const hash = "openfsn_hash";/);
  assert.match(text, /export const encrypt = "openfsn_encrypt";/);
});

test('受控 render 支持独立 const 绑定并继续禁止动态表达式', () => {
  const source = `<% const sdk = fn.cAbi.sdk; %>
export const <%= sdk.name %> = "<%= sdk.symbol %>";`;
  const text = renderTemplateSource(source, {
    fn: { cAbi: { sdk: { name: 'hash', symbol: 'openfsn_hash' } } },
  });
  assert.match(text, /export const hash = "openfsn_hash";/);

  assert.throws(
    () => renderTemplateSource('<%= functions.map %>', { functions: [] }),
    /unknown template binding|unsupported template expression/,
  );
  assert.throws(
    () => renderTemplateSource('<%= functions.join(",") %>', { functions: [] }),
    /unsupported template expression/,
  );
});

function makeTempDir(name) {
  tempCounter += 1;
  const dir = join(tmpdir(), `openfsn-codegen-kit-${name}-${process.pid}-${Date.now()}-${tempCounter}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}
