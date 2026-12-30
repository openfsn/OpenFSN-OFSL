import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  locateFormalArtifacts,
  parseArguments,
  stringifyJsonProjection,
} from '../../scripts/examples/run-source-free-ts-wasm-module.mjs';
import { assertOwnedPath } from '../../scripts/fs/assert-owned-path.mjs';

const root = resolve(import.meta.dirname, '../..');
const runnerPath = resolve(root, 'scripts/examples/run-source-free-ts-wasm-module.mjs');
const dedicatedRunnerPath = resolve(root, 'scripts/examples/platform-v2/run-typescript.mjs');
const casePath = resolve(root, 'examples/platform-v2/typescript/src/case.ts');
const tsconfigPath = resolve(root, 'examples/platform-v2/typescript/tsconfig.json');
const packagePath = resolve(root, 'examples/platform-v2/typescript/package.json');

test('platform P001/P002/P006 TS/WASM 示例与通用 runner 必须存在于受控目录', () => {
  for (const path of [runnerPath, casePath, tsconfigPath, packagePath]) {
    assert.equal(existsSync(path), true, `缺少 platform 示例文件：${path}`);
  }
  assert.equal(existsSync(dedicatedRunnerPath), false, 'platform 不得保留专用 TS/WASM runner');
});

test('通用 TS/WASM runner 不含 platform 业务编排，只从参数接收模块', () => {
  const runner = readFileSync(runnerPath, 'utf8');
  assert.doesNotMatch(runner, /@openfsn\/ofsl-platform|P002|Runtime\.info|examples[\\/]platform-v2/iu);
  assert.match(runner, /--module/u);
  assert.match(runner, /--package/u);
  assert.match(runner, /--example-dir/u);
  assert.match(runner, /caseExport|case-entry/u);
});

test('通用 TS/WASM 消费者只安装正式 tgz 到 temp 隔离根', () => {
  const runner = readFileSync(runnerPath, 'utf8');
  assert.match(runner, /@openfsn\/ofsl-runtime/u);
  assert.match(runner, /--offline/u);
  assert.match(runner, /--ignore-scripts/u);
  assert.match(runner, /temp[\\/]examples[\\/]ts-wasm/u);
  assert.match(runner, /wasmFile|\.wasm/u);
  assert.match(runner, /createRequire|node_modules/u);
  assert.match(runner, /runShell as runCheckedCommand/u);
  assert.doesNotMatch(runner, /generate-from-idl|build-module-wasm|pack:sdk|materialize:sdk/u);
  assert.doesNotMatch(runner, /dist[\\/]ts/u);
});

test('platform P001/P002/P025 TS/WASM 示例必须从公开包调用真实公开方法', () => {
  const source = readFileSync(casePath, 'utf8');
  assert.match(source, /from ['"]@openfsn\/ofsl-platform['"]/u);
  assert.match(source, /from ['"]@openfsn\/ofsl-runtime['"]/u);
  assert.match(source, /System\.info/u);
  assert.match(source, /Runtime\.info/u);
  assert.match(source, /Capability\.list/u);
  assert.match(source, /platform\.system\.read/u);
  assert.match(source, /platform\.runtime\.read/u);
  assert.match(source, /platform\.capability\.read/u);
  assert.match(source, /family/u);
  assert.match(source, /buildNumber/u);
  assert.match(source, /kernelName/u);
  assert.match(source, /kernelVersion/u);
  assert.match(source, /bigint/u);
  assert.match(source, /UNSUPPORTED/u);
  assert.match(source, /WARNING/u);
  assert.match(source, /WEB/u);
  assert.match(source, /WASM/u);
  assert.match(source, /WASM32/u);
  assert.match(source, /pointerBits/u);
  assert.match(source, /LITTLE/u);
  assert.match(source, /ageMs/u);
  assert.match(source, /observedAtUtc/u);
  assert.match(source, /-9/u);
  assert.doesNotMatch(source, /dist[\\/]ts|dist[\\/]wasm/u);
});

test('通用 runner 要求模块、包、示例和单一显式 semver，并在正式 tgz 缺失时 fail-closed', (t) => {
  const parsed = parseArguments([
    '--module', 'platform',
    '--package', '@openfsn/ofsl-platform',
    '--release-version', '2.1.0',
    '--example-dir', 'examples/platform-v2/typescript',
  ]);
  assert.equal(parsed.module, 'platform');
  assert.equal(parsed.packageName, '@openfsn/ofsl-platform');
  assert.equal(parsed.releaseVersion, '2.1.0');
  assert.equal(parsed.exampleDir, resolve(root, 'examples/platform-v2/typescript'));
  assert.throws(() => parseArguments([]), /必须提供 --module/u);
  assert.throws(() => parseArguments(['--module', 'platform']), /--package/u);
  const tempRoot = resolve(root, 'temp');
  assertOwnedPath({ baseRoot: root, target: tempRoot, label: 'platform 测试临时目录' });
  mkdirSync(tempRoot, { recursive: true });
  const fixtureRoot = mkdtempSync(resolve(tempRoot, 'platform-source-free-'));
  let fixturePassed = false;
  t.after(() => {
    if (fixturePassed) {
      assertOwnedPath({ baseRoot: root, target: fixtureRoot, label: 'platform 测试夹具清理' });
      rmSync(fixtureRoot, { recursive: true, force: true });
    }
  });
  const config = JSON.parse(readFileSync(resolve(root, 'openfsn.package.json'), 'utf8'));
  const suiteVersion = config.version;
  const packageVersions = config.extensions['openfsn.ofsl'].options.packages ?? {};
  const platformVersion = packageVersions['unit:platform']?.version ?? suiteVersion;
  const runtimeVersion = packageVersions['support:runtime']?.version
    ?? JSON.parse(readFileSync(resolve(root, 'packages/ofsl-runtime/package.json'), 'utf8')).version;
  const artifactDir = resolve(fixtureRoot, 'empty-artifacts');
  mkdirSync(artifactDir);
  const artifactOptions = {
    module: 'platform',
    packageName: '@openfsn/ofsl-platform',
  };
  assert.throws(() => locateFormalArtifacts({ ...artifactOptions, releaseVersion: suiteVersion, artifactDir }), {
    message: `缺少正式 tgz，请先打包模块与 runtime：module: ${resolve(artifactDir, `openfsn-ofsl-platform-${platformVersion}.tgz`)}；runtime: ${resolve(artifactDir, `openfsn-ofsl-runtime-${runtimeVersion}.tgz`)}`,
  });
  assert.throws(() => locateFormalArtifacts({
    ...artifactOptions,
    releaseVersion: suiteVersion === '9.9.9' ? '9.9.8' : '9.9.9',
    artifactDir: resolve(fixtureRoot, 'missing-delivery', 'packages'),
  }), { message: '固定交付 packages 路径无效' });
  fixturePassed = true;
});

test('通用 runner 的用户可见/receipt JSON 投影递归保留 bigint 精度并输出十进制字符串', () => {
  const value = {
    totalCount: 18446744073709551615n,
    nested: [-1n, { value: 9007199254740993n }, null],
  };
  const projected = JSON.parse(stringifyJsonProjection(value));

  assert.deepEqual(projected, {
    totalCount: '18446744073709551615',
    nested: ['-1', { value: '9007199254740993' }, null],
  });
  assert.equal(value.totalCount, 18446744073709551615n);
  assert.equal(value.nested[1].value, 9007199254740993n);
});
