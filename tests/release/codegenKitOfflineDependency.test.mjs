import assert from 'node:assert/strict';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { packCodegenKit } from '../../scripts/tooling/pack-codegen-kit.mjs';
import { resolveNodeBundledNpmCli } from '../../scripts/lib/node-bundled-npm.mjs';
import { runCommandResult } from '../framework/run-command.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { stripBuilderToolchainEnvironment } from '../ofstd/release/fresh-offline-consumers-io.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('codegen-kit tarball 必须能在空缓存的离线消费者中解析 Restricted TS', () => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'release'], 'codegen-kit-offline-consumer');
  try {
    writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录由 codegen-kit 离线依赖回归测试本轮创建，只存放本次 tarball 与隔离消费者夹具。\n', 'utf8');
    const artifactRoot = resolve(fixtureRoot, 'artifacts');
    const consumerRoot = resolve(fixtureRoot, 'consumer');
    const npmCacheRoot = resolve(fixtureRoot, 'npm-cache');
    mkdirSync(consumerRoot);
    mkdirSync(npmCacheRoot);
    writeFileSync(resolve(consumerRoot, 'package.json'), `${JSON.stringify({
      name: 'openfsn-codegen-kit-offline-consumer',
      private: true,
      type: 'module',
    }, null, 2)}\n`, 'utf8');

    const packEnvironment = { ...process.env };
    for (const name of Object.keys(packEnvironment)) {
      if (name.toUpperCase() === 'OPENFSN_OFSL_OUTPUT_LAYOUT') delete packEnvironment[name];
    }
    const archivePath = packCodegenKit({
      args: ['--output-root', fixtureRoot],
      artifactDir: artifactRoot,
      environment: packEnvironment,
    });
    const sourcePackage = JSON.parse(readFileSync(resolve(repoRoot, 'packages/codegen-kit/package.json'), 'utf8'));
    assert.equal(existsSync(archivePath), true, '必须由当前 main 的正式 packCodegenKit 生成 tarball');
    assert.equal(archivePath, resolve(artifactRoot, `openfsn-codegen-kit-${sourcePackage.version}.tgz`));
    assert.deepEqual(readdirSync(npmCacheRoot), [], '离线消费者 npm cache 必须在安装前为空');

    const npmCliPath = resolveNodeBundledNpmCli();
    assert.equal(existsSync(npmCliPath), true, `当前 Node 安装必须提供 npm CLI：${npmCliPath}`);
    const consumerEnvironment = stripBuilderToolchainEnvironment(process.env);
    for (const name of Object.keys(consumerEnvironment)) {
      const normalized = name.toUpperCase();
      if (
        normalized === 'NODE_OPTIONS'
        || normalized === 'NODE_PATH'
        || normalized === 'NPM_CONFIG_CACHE'
        || normalized === 'OFSL_LLVM_BIN'
        || normalized.startsWith('OPENFSN_OFSL_')
        || normalized.startsWith('OPENFSN_TYPESCRIPT_')
        || normalized === 'OPENFSN_SOURCE_REPO_ROOT'
        || normalized === 'OPENFSN_MANAGED_TOOLS_ROOT'
        || normalized.startsWith('OPENFSN_CANDIDATE_')
        || normalized.startsWith('OFSL_CANDIDATE_')
        || normalized.startsWith('OFSL_SOURCE_')
        || normalized.startsWith('OFSL_OUTPUT_')
        || normalized.startsWith('OFSL_BUILD_')
        || normalized === 'EMSDK'
        || normalized.startsWith('EMSDK_')
        || normalized === 'EM_CONFIG'
        || normalized.startsWith('CMAKE_')
        || normalized === 'VCINSTALLDIR'
        || normalized === 'VCToolsInstallDir'.toUpperCase()
        || normalized === 'VSINSTALLDIR'
        || normalized.startsWith('VSCMD_')
      ) delete consumerEnvironment[name];
    }
    consumerEnvironment.NPM_CONFIG_CACHE = npmCacheRoot;

    const npmArgs = [
      npmCliPath,
      'install',
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--cache',
      npmCacheRoot,
      '--prefix',
      consumerRoot,
      '--workspaces=false',
      archivePath,
    ];
    const installStartedUtc = new Date().toISOString();
    const install = runCommandResult(process.execPath, npmArgs, {
      cwd: consumerRoot,
      env: { ...consumerEnvironment },
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    const installFinishedUtc = new Date().toISOString();
    const installEvidence = JSON.stringify({
      argv: [process.execPath, ...npmArgs],
      cwd: consumerRoot,
      pid: install.pid,
      startedUtc: installStartedUtc,
      finishedUtc: installFinishedUtc,
      exitCode: install.status,
      signal: install.signal,
      error: install.error?.message ?? null,
      stdout: install.stdout,
      stderr: install.stderr,
    }, null, 2);
    assert.equal(install.error, undefined, `真实 npm install 未能启动：${installEvidence}`);
    assert.ok(Number.isInteger(install.pid) && install.pid > 0, `必须记录真实 npm install PID：${installEvidence}`);
    assert.equal(install.signal, null, `npm install 不得被信号终止：${installEvidence}`);
    assert.equal(install.status, 0, `仅从本轮真实 tarball 的空缓存离线安装必须成功：${installEvidence}`);

    const smokeSource = `
      import assert from 'node:assert/strict';
      import { createRequire } from 'node:module';
      import { lstatSync, realpathSync } from 'node:fs';
      import { isAbsolute, relative, resolve, sep } from 'node:path';
      import { fileURLToPath } from 'node:url';
      import {
        createRestrictedTsCanonicalAstProjection,
        parseRestrictedTsSource,
        restrictedTsCanonicalAstSchemaVersion,
        serializeRestrictedTsCanonicalAstProjection,
      } from '@openfsn/codegen-kit/restricted-ts';

      const inside = (path, root) => {
        const child = relative(root, path);
        return child === '' || (!isAbsolute(child) && child !== '..' && !child.startsWith('..' + sep));
      };
      const packageUrl = import.meta.resolve('@openfsn/codegen-kit/restricted-ts');
      const packagePath = realpathSync(fileURLToPath(packageUrl));
      const packageRequire = createRequire(packageUrl);
      const typescriptPath = realpathSync(packageRequire.resolve('typescript'));
      const consumerNodeModules = realpathSync(resolve(process.cwd(), 'node_modules'));
      const installedPackageRoot = resolve(process.cwd(), 'node_modules/@openfsn/codegen-kit');
      assert.equal(lstatSync(installedPackageRoot).isSymbolicLink(), false);
      assert.equal(inside(packagePath, consumerNodeModules), true, 'codegen-kit 必须从 fresh consumer node_modules 加载');
      assert.equal(inside(typescriptPath, consumerNodeModules), true, 'TypeScript 必须解析到 fresh consumer node_modules');

      const sourceText = 'export interface Payload { name: string; count?: int32; }\\nexport type MaybeName = string | null;';
      const parsed = parseRestrictedTsSource({ fileName: 'consumer.rts.ts', sourceText });
      assert.equal(parsed.ok, true, parsed.diagnostics.join('\\n'));
      const projected = createRestrictedTsCanonicalAstProjection({ fileName: 'consumer.rts.ts', sourceText });
      assert.equal(projected.ok, true, projected.diagnostics.join('\\n'));
      assert.equal(projected.projection.schemaVersion, restrictedTsCanonicalAstSchemaVersion);
      assert.deepEqual(projected.projection.declarations.map(({ name }) => name), ['Payload', 'MaybeName']);
      const serialized = serializeRestrictedTsCanonicalAstProjection(projected.projection);
      assert.equal(serialized.endsWith('\\n'), true);
      assert.deepEqual(JSON.parse(serialized), projected.projection);
    `;
    const smoke = runCommandResult(process.execPath, ['--input-type=module', '--eval', smokeSource], {
      cwd: consumerRoot,
      env: { ...consumerEnvironment },
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    assert.equal(smoke.status, 0, `fresh consumer Restricted TS API smoke 失败：${smoke.stderr ?? smoke.error?.message ?? ''}`);
  } finally {
    const canonicalRepoTemp = realpathSync(resolve(repoRoot, 'temp'));
    const canonicalFixtureRoot = realpathSync(fixtureRoot);
    const relativeFixture = relative(canonicalRepoTemp, canonicalFixtureRoot);
    assert.equal(lstatSync(fixtureRoot).isSymbolicLink(), false, '只允许清理本测试创建的普通 fixture');
    assert.notEqual(relativeFixture, '');
    assert.notEqual(relativeFixture, '..');
    assert.equal(relativeFixture.startsWith(`..${sep}`), false);
    cleanupRepoTempDir(repoRoot, fixtureRoot);
  }
});
