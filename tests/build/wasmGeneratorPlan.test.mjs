import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import test from 'node:test';

import * as wasmBuilder from '../../scripts/wasm/build-module-wasm.mjs';
import {
  createOfslOutputLayoutEnvironment, resolveOfslOutputLayout,
} from '../../scripts/lib/ofsl-output-layout.mjs';

const root = resolve(import.meta.dirname, '../..');

for (const kind of ['junction', 'file']) {
  test(`WASM 在读取 CMake cache 前拒绝实际构建目录的 ${kind}`, (t) => {
    const sandbox = mkdtempSync(resolve(root, 'temp', 'wasm-build-guard-'));
    const build = resolve(sandbox, 'build');
    const target = resolve(build, 'web');
    const protectedDir = resolve(sandbox, 'protected');
    mkdirSync(build);
    mkdirSync(protectedDir);
    writeFileSync(resolve(sandbox, 'README.md'), '本目录仅验证 WASM 构建路径边界。\n');
    writeFileSync(resolve(protectedDir, 'original.txt'), '原始字节');
    if (kind === 'junction') symlinkSync(protectedDir, target, process.platform === 'win32' ? 'junction' : 'dir');
    else writeFileSync(target, '普通文件');
    t.after(() => {
      if (kind === 'junction' && lstatSync(target).isSymbolicLink()) unlinkSync(target);
      rmSync(sandbox, { recursive: true, force: true });
    });
    let reachedCheck = false;
    const timing = { run(phase, operation) {
      if (phase === 'tools') return { cmakeTools: {}, emsdk: {}, generator: 'Ninja', nativeTools: null };
      if (phase === 'check') { reachedCheck = true; throw new Error('未在读取前拒绝'); }
      return operation();
    } };
    const code = kind === 'junction' ? 'CONFIG_OUTPUT_LINK_ESCAPE' : 'CONFIG_PATH_NOT_DIRECTORY';
    assert.throws(() => wasmBuilder.main({ args: ['--module', 'foundation', '--output-root', sandbox,
      '--mode', 'development', '--output-target', 'web'], timing, environment: {} }),
    (error) => error.diagnostics?.some((item) => item.code === code && item.path === 'directories.build.generated'));
    assert.equal(reachedCheck, false);
    assert.equal(readFileSync(resolve(protectedDir, 'original.txt'), 'utf8'), '原始字节');
  });
}

for (const kind of ['materialized', 'final']) {
  test(`release WASM 在工具探测前拒绝 ${kind} 候选写入`, (t) => {
    const sandbox = mkdtempSync(resolve(root, 'temp', 'wasm-candidate-guard-'));
    t.after(() => rmSync(sandbox, { recursive: true, force: true }));
    writeFileSync(resolve(sandbox, 'README.md'), '本目录验证冻结候选写保护。\n');
    const layout = resolveOfslOutputLayout({ sourceRoot: root, outputBaseRoot: sandbox,
      mode: 'release', candidateId: 'fixture-a', outputTarget: 'web' });
    const marker = kind === 'materialized' ? resolve(layout.paths.sdk, 'modules/crypto/manifest.json')
      : resolve(sandbox, 'reports/migrations/v2/final-receipt.json');
    mkdirSync(resolve(marker, '..'), { recursive: true });
    writeFileSync(marker, JSON.stringify({ candidateId: 'fixture-a', status: 'final-green',
      outputTarget: 'web', sourceRoot: root, outputBaseRoot: sandbox }));
    let reachedTools = false;
    const timing = { run() { reachedTools = true; throw new Error('未拒绝冻结候选'); } };
    assert.throws(() => wasmBuilder.main({ args: ['--module', 'foundation', '--output-root', sandbox,
      '--mode', 'release', '--candidate-id', 'fixture-a', '--output-target', 'web'], timing, environment: {} }), /冻结|已物化/u);
    assert.equal(reachedTools, false);
  });
}

test('WASM 在一个严格 check 中精确覆盖依赖与请求 unit，并保留候选布局', () => {
  assert.equal(typeof wasmBuilder.planWasmGeneratorCheck, 'function');
  const args = wasmBuilder.planWasmGeneratorCheck({
    moduleNames: ['unit_alpha', 'unit_beta'],
    sdkDependencyModules: ['unit_shared', 'unit_alpha', 'unit_shared'],
    layout: { paths: { outputBaseRoot: '/candidate-output', mode: 'release', candidateId: 'candidate-a', outputTarget: 'windows-x64' } },
  });
  assert.deepEqual(args, [
    'scripts/generator/generate-from-idl.mjs', '--check', '--modules', 'unit_shared,unit_alpha,unit_beta',
    '--out-dir', '/candidate-output', '--mode', 'release', '--candidate-id', 'candidate-a', '--output-target', 'windows-x64',
  ]);
});

test('单模块 WASM 保持原严格 check 参数', () => {
  assert.equal(typeof wasmBuilder.planWasmGeneratorCheck, 'function');
  assert.deepEqual(wasmBuilder.planWasmGeneratorCheck({
    moduleNames: ['unit_alpha'],
    layout: { paths: { outputBaseRoot: '/development-output', mode: 'development', candidateId: null, outputTarget: 'web' } },
  }), [
    'scripts/generator/generate-from-idl.mjs', '--check', '--module', 'unit_alpha',
    '--out-dir', '/development-output', '--mode', 'development', '--output-target', 'web',
  ]);
});

test('WASM CLI 缺失生成输入时真实拒绝且不会进入 CMake 配置', (t) => {
  const tempRoot = resolve(root, 'temp');
  const tempMetadata = lstatSync(tempRoot);
  assert.equal(tempMetadata.isSymbolicLink(), false, '测试临时父目录不得是链接');
  assert.equal(tempMetadata.isDirectory(), true);
  const realTempRoot = realpathSync(tempRoot);
  const parentRelation = relative(realpathSync(root), realTempRoot);
  assert.ok(parentRelation !== '' && !isAbsolute(parentRelation)
    && parentRelation !== '..' && !parentRelation.startsWith(`..${sep}`), '测试临时父目录必须位于本仓');
  const sandbox = mkdtempSync(resolve(realTempRoot, 'ofsl-wasm-generator-plan-'));
  writeFileSync(resolve(sandbox, 'README.md'), '本夹具验证原 WASM CLI 在缺失生成输入时停止，测试结束仅删除本目录。\n', 'utf8');
  t.after(() => {
    assert.equal(lstatSync(sandbox).isSymbolicLink(), false);
    const relation = relative(realTempRoot, realpathSync(sandbox));
    assert.ok(relation !== '' && !isAbsolute(relation)
      && relation !== '..' && !relation.startsWith(`..${sep}`), '只允许删除本仓 temp 中的自有普通目录');
    rmSync(sandbox, { recursive: true, force: true });
  });
  const layout = resolveOfslOutputLayout({ sourceRoot: root, outputBaseRoot: sandbox, mode: 'development' });
  const environment = createOfslOutputLayoutEnvironment(layout);
  const result = spawnSync(process.execPath, [
    'scripts/wasm/build-module-wasm.mjs', '--modules', 'foundation,numeric',
    '--output-root', sandbox, '--mode', 'development',
  ], {
    // 并发负载下 CLI 引导与 WASM 输入校验可能超过 30s，放宽超时避免误杀。
    cwd: root, encoding: 'utf8', windowsHide: true, shell: false, timeout: 120000,
    maxBuffer: 2097152, env: {
      ...process.env,
      OPENFSN_OFSL_OUTPUT_LAYOUT: environment.OPENFSN_OFSL_OUTPUT_LAYOUT,
    },
  });
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.error, undefined, output);
  assert.notEqual(result.status, 0, output);
  assert.match(output, /verify generated WASM inputs failed/u, output);
  assert.equal(existsSync(layout.paths.build), false, '严格 check 失败后不能生成 CMake 构建目录');
});
