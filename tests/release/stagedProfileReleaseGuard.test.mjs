import assert from 'node:assert/strict';
import test from 'node:test';

import { parseArgs, buildModuleStagePlan } from '../../scripts/build/build-all.mjs';
import { parseCli as parseGeneratorCli } from '../../scripts/generator/generate-from-idl.mjs';
import {
  commandGatesForModule,
  moduleCommandGates,
  requiredReleaseGateNames,
} from '../../scripts/release/build-audit-report.mjs';
import {
  assertSupportedReleaseModule,
  parseReleaseModule,
} from '../../scripts/release/module-profiles.mjs';
import { resolveReleaseGateRequest } from '../../scripts/release/release-gate.mjs';

const STAGED_PROFILES = [];
const ACTIVE_WITHOUT_RELEASE_GATE = [
  'id', 'network', 'network_http', 'network_websocket', 'network_server', 'network_quic',
  'platform', 'secret_store', 'app_shell', 'hardware',
  'compression', 'compression_xz_bzip2',
  'collections_concurrent', 'json', 'execution_channel', 'execution_timer',
  'uri', 'config', 'regexp', 'process', 'storage',
  'crypto_gm', 'crypto_pqc', 'crypto_x509', 'filesystem_acl',
];
const ACTIVE_PROFILES = ['crypto', 'database', 'filesystem', 'logger', 'ofstd'];

test('staged profile 不能进入任何正式 release 路由', () => {
  for (const moduleName of STAGED_PROFILES) {
    const expected = new RegExp(`release module ${moduleName} is not active`);
    assert.throws(() => assertSupportedReleaseModule(moduleName), expected);
    assert.throws(() => parseReleaseModule([`--module=${moduleName}`]), expected);
    assert.throws(() => resolveReleaseGateRequest([
      '2.0.0', '--against=none', `--module=${moduleName}`,
    ]), expected);
    assert.throws(() => parseArgs([
      '--version', '2.0.0', '--module', moduleName,
    ]), expected);
    assert.throws(() => buildModuleStagePlan({
      version: '2.0.0', module: moduleName,
    }), expected);
  }
});

test('已晋升但尚未配置 release gate 的 active profile 仍显式受控拒绝', () => {
  for (const moduleName of ACTIVE_WITHOUT_RELEASE_GATE) {
    const expected = new RegExp(`unsupported release module: ${moduleName}`);
    assert.throws(() => assertSupportedReleaseModule(moduleName), expected);
    assert.throws(() => commandGatesForModule(moduleName), expected);
    assert.throws(() => moduleCommandGates(moduleName, '2.0.0'), expected);
    assert.throws(() => requiredReleaseGateNames(moduleName, '2.0.0'), expected);
  }
});

test('staged profile 不能回落到 filesystem audit gates', () => {
  for (const moduleName of STAGED_PROFILES) {
    const expected = new RegExp(`release module ${moduleName} is not active`);
    assert.throws(() => commandGatesForModule(moduleName), expected);
    assert.throws(() => moduleCommandGates(moduleName, '2.0.0'), expected);
    assert.throws(() => requiredReleaseGateNames(moduleName, '2.0.0'), expected);
  }
});

test('active profile 与 ofstd alias 仍保留既有 release 身份', () => {
  for (const moduleName of ACTIVE_PROFILES) {
    const canonical = moduleName === 'ofstd' ? 'foundation' : moduleName;
    assert.equal(assertSupportedReleaseModule(moduleName), canonical);
    assert.equal(parseReleaseModule([`--module=${moduleName}`]), canonical);
  }
});

test('未知 profile 继续与 staged profile 分开拒绝', () => {
  assert.throws(
    () => assertSupportedReleaseModule('archive'),
    /unsupported release module: archive/,
  );
});

test('显式单模块 Generator 开发入口不受 release guard 影响', () => {
  const parsed = parseGeneratorCli(['--check', '--module', 'network_capability']);
  assert.equal(parsed.check, true);
  assert.equal(parsed.moduleName, 'network_capability');
});
