// 定向核验当前声明计数与 Source 关联，固定向量数量不代表新增 API 行为覆盖。
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';

import { isV2CAbiProjectionFunction } from '../../../scripts/generator/lib/emit-context-v2-projection.mjs';
import { buildSourceTargetExpectation } from './sourceTargetExpectation.mjs';
import { MODULES_PROFILE_EXPECTATIONS, validateModulesCaseResult } from './modulesReceiptModel.mjs';
import { buildModulesProfileExpectations } from './modulesProfileExpectations.mjs';
import { repoRoot } from './inventoryModel.mjs';
import { runTestProcess } from '../../framework/run-test-process.mjs';

test('普通 receipt 与 release audit 导入不读取 DSL，首次访问期望后只计算一次并保持冻结', () => {
  const script = `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    import { resolve, sep } from 'node:path';
    import { fileURLToPath } from 'node:url';
    const dslRoot = resolve('ofsl/dsl/modules') + sep;
    const originalRead = fs.readFileSync;
    let dslReads = 0;
    fs.readFileSync = function (path, ...args) {
      const input = path instanceof URL ? fileURLToPath(path) : path;
      if (typeof input === 'string' && resolve(input).startsWith(dslRoot) && input.endsWith('.ofsl.ts')) dslReads += 1;
      return originalRead.call(this, path, ...args);
    };
    syncBuiltinESMExports();
    const { MODULES_PROFILE_EXPECTATIONS } = await import('./tests/migration/v2/modulesReceiptModel.mjs');
    assert.equal(dslReads, 0, '普通 receipt 导入不得提前编译当前 Source');
    await import('./scripts/release/build-audit-report.mjs');
    assert.equal(dslReads, 0, '普通 release audit 导入不得提前编译当前 Source');
    assert.deepEqual(Object.keys(MODULES_PROFILE_EXPECTATIONS), ['crypto', 'filesystem', 'logger']);
    assert.equal(Object.isFrozen(MODULES_PROFILE_EXPECTATIONS), true);
    assert.equal(dslReads, 0, '枚举 profile 身份不得触发 Source 投影');
    assert.equal(MODULES_PROFILE_EXPECTATIONS.filesystem.activeMethodCount, 60);
    assert.ok(dslReads > 0, '首次读取必须经真实 DSL 构建当前 Source 投影');
    const firstReadCount = dslReads;
    const firstFilesystem = MODULES_PROFILE_EXPECTATIONS.filesystem;
    assert.deepEqual(Object.fromEntries(Object.entries(MODULES_PROFILE_EXPECTATIONS)
      .map(([profile, value]) => [profile, value.activeMethodCount])), { crypto: 121, filesystem: 60, logger: 10 });
    assert.equal(MODULES_PROFILE_EXPECTATIONS.filesystem, firstFilesystem, 'profile 读取必须复用同一冻结对象');
    assert.equal(Object.values(MODULES_PROFILE_EXPECTATIONS).every(Object.isFrozen), true);
    assert.throws(() => { firstFilesystem.activeMethodCount = 11; }, TypeError);
    const { buildModulesProfileExpectations } = await import('./tests/migration/v2/modulesProfileExpectations.mjs');
    assert.deepEqual(buildModulesProfileExpectations(), Object.fromEntries(Object.entries(MODULES_PROFILE_EXPECTATIONS)));
    assert.equal(dslReads, firstReadCount, '后续 profile 读取不得重复编译 Source');
  `;
  const result = runTestProcess(process.execPath, ['--input-type=module', '-e', script], {
    // v2.20 拆包后全量 DSL 编译构建期望约需 120s+，放宽超时避免并发负载下误杀。
    cwd: repoRoot, encoding: 'utf8', timeout: 240_000,
  });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, `${result.stdout ?? ''}\n${result.stderr ?? ''}`);
});

test('MODULES_GREEN active C ABI 合同投影计数必须等于当前 Source 正式投影', () => {
  const expectation = buildSourceTargetExpectation();
  const actual = Object.fromEntries(['crypto', 'filesystem', 'logger'].map((profile) => {
    const methods = expectation.rows.filter((row) => row.profile === profile && row.kind === 'method');
    const active = methods.filter(isV2CAbiProjectionFunction);
    assert.ok(active.every((row) => typeof row.cSymbol === 'string' && row.cSymbol.length > 0));
    assert.equal(new Set(active.map((row) => row.cSymbol)).size, active.length);
    if (profile === 'crypto') {
      assert.equal(methods.length - active.length, 0, 'v2.20 split 后 crypto 历史删除占位已移除');
      assert.equal(active.filter((row) => row.exposure === 'native_runtime_abi').length, 1);
    }
    return [profile, active.length];
  }));
  assert.deepEqual(actual, { crypto: 121, filesystem: 60, logger: 10 });
  assert.deepEqual(Object.fromEntries(Object.entries(MODULES_PROFILE_EXPECTATIONS)
    .map(([profile, value]) => [profile, value.activeMethodCount])), actual);
  assert.equal(Object.isFrozen(MODULES_PROFILE_EXPECTATIONS), true);
  assert.equal(Object.values(MODULES_PROFILE_EXPECTATIONS).every(Object.isFrozen), true);
  assert.throws(() => { MODULES_PROFILE_EXPECTATIONS.filesystem.activeMethodCount = 11; }, TypeError);
  assert.doesNotThrow(() => validateModulesCaseResult('modules-filesystem', {
    profile: 'filesystem', activeMethodCount: actual.filesystem,
    nativeVectorCount: 49, wasmVectorCount: 33, skippedVectorCount: 0,
  }));
});

test('modules 当前作用域不能接受旧 filesystem ABI 计数或缺失 Source 关联', () => {
  assert.throws(() => validateModulesCaseResult('modules-filesystem', {
    profile: 'filesystem', activeMethodCount: 11,
    nativeVectorCount: 49, wasmVectorCount: 33, skippedVectorCount: 0,
  }), /activeMethodCount/u);
  for (const sourceRoot of [null, '']) {
    assert.throws(() => buildModulesProfileExpectations({ sourceRoot }), /Source root 声明缺失/u);
  }
  assert.throws(() => buildModulesProfileExpectations({ sourceRoot: resolve(repoRoot, 'temp') }), /历史 Source/u);
  assert.throws(() => buildModulesProfileExpectations({ sourceRoot: resolve(repoRoot, 'temp'), allowHistoricalEvidence: true }),
    /必须先绑定/u);
  assert.throws(() => buildModulesProfileExpectations({ candidate: {} }), /未绑定 Source target 行数/u);
});
