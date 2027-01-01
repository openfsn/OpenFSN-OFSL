// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
// 聚焦单测：
// 1. Network 单组件 Native 打包闭包（ofsl_network_native_runtime 共享运行库资产、跨平台与 linkage 过滤）；
// 2. 真实 CMake 配置执行：兄弟子目录同版本同摘要共存、版本冲突拒绝、动态库/导入库篡改拒绝；
// 3. 分片继承类（如 database.Repository -> Part001 -> Part000）的 JS/TS API 目录成员解析、可见性遮蔽、防循环与防包根越界。
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';

import { nativeBinaryArtifactSpecs, networkRuntimeArtifactSpecs, requiresSharedNetworkRuntime } from '../../scripts/native/native-artifact-specs.mjs';
import { materializeNetworkRuntimeCmakeConfig, materializeUnitCmakeConfig } from '../../scripts/sdk/materialize-cmake-config.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { assertWebComponentManifestName } from '../../scripts/sdk/component-package-web.mjs';
import { hasPackageScriptClassMember, loadPackageScriptBindings } from '../../scripts/sdk/package-api-script-exports.mjs';
import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { mkRepoTempDir } from '../framework/temp-root.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const cmakeTools = resolveCmakeTools();

test('nativeBinaryArtifactSpecs 与 networkRuntimeArtifactSpecs 精确覆盖 7 个 Network 运行库单元及 ABI 主版本产物名', () => {
  for (const unit of ['network_dns', 'network_tcp', 'network_udp', 'network_http', 'network_websocket', 'network_server', 'network_quic']) {
    assert.equal(requiresSharedNetworkRuntime(unit), true);

    const winSpecs = nativeBinaryArtifactSpecs({ unit, platform: 'win32', arch: 'x64', family: 'network', includeNetworkRuntime: true });
    assert.ok(winSpecs.some((item) => item.role === 'runtime-shared-library' && item.path.endsWith('network-providers/ofsl_network_native_runtime_v1.dll')));
    assert.ok(winSpecs.some((item) => item.role === 'runtime-import-library' && item.path.endsWith('network-providers/ofsl_network_native_runtime_v1.lib')));

    const linuxSpecs = nativeBinaryArtifactSpecs({ unit, platform: 'linux', arch: 'x64', family: 'network', includeNetworkRuntime: true });
    assert.ok(linuxSpecs.some((item) => item.role === 'runtime-shared-library' && item.path.endsWith('network-providers/libofsl_network_native_runtime_v1.so.1') && item.soname === 'libofsl_network_native_runtime_v1.so.1'));

    const macSpecs = nativeBinaryArtifactSpecs({ unit, platform: 'darwin', arch: 'arm64', family: 'network', includeNetworkRuntime: true });
    assert.ok(macSpecs.some((item) => item.role === 'runtime-shared-library' && item.path.endsWith('network-providers/libofsl_network_native_runtime_v1.dylib')));

    // 显式 static linkage 或未开启 includeNetworkRuntime 时均不得混入共享运行库。
    const staticSpecs = nativeBinaryArtifactSpecs({ unit, platform: 'win32', arch: 'x64', family: 'network', linkage: 'static', includeNetworkRuntime: true });
    assert.equal(staticSpecs.some((item) => item.role === 'runtime-shared-library'), false);
    const legacySpecs = nativeBinaryArtifactSpecs({ unit, platform: 'win32', arch: 'x64', family: 'network' });
    assert.equal(legacySpecs.some((item) => item.role === 'runtime-shared-library'), false);
  }

  const runtimeOnlyWin = networkRuntimeArtifactSpecs({ platform: 'win32', arch: 'x64' });
  assert.deepEqual(runtimeOnlyWin.map((item) => item.role), ['runtime-shared-library', 'runtime-import-library']);

  for (const unit of ['network_capability', 'filesystem', 'crypto']) {
    assert.equal(requiresSharedNetworkRuntime(unit), false);
    const specs = nativeBinaryArtifactSpecs({ unit, platform: 'win32', arch: 'x64', includeNetworkRuntime: true });
    assert.equal(specs.some((item) => item.role === 'runtime-shared-library'), false);
  }
});

test('真实 CMake 配置：独立 OFSLNetworkRuntime 经 find_dependency 兄弟路径解析共存，且拒绝版本与 DLL/LIB 篡改', (t) => {
  const workDir = mkRepoTempDir(repoRoot, ['sdk-net-runtime-cmake'], 'case');
  t.after(() => rmSync(workDir, { recursive: true, force: true }));
  writeFileSync(resolve(workDir, 'README.md'), 'Network 共享运行库真实 CMake 配置回归临时目录，测试结束自动清理。\n', 'utf8');

  const isWin = process.platform === 'win32';
  const baseConfig = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
  const makePlan = (version) => {
    const cloned = structuredClone(baseConfig);
    cloned.version = version;
    return loadOfslPackagePlan({ rootDir: repoRoot, config: cloned });
  };
  const planV1 = makePlan('2.10.0');
  const planV2 = makePlan('2.11.0');
  const directories = { include: 'include', lib: 'lib', bin: 'bin' };
  const sharedName = isWin ? 'ofsl_network_native_runtime_v1.dll'
    : `libofsl_network_native_runtime_v1.${process.platform === 'darwin' ? 'dylib' : 'so.1'}`;

  const seedRuntimePkg = (parentDir, plan, { dllBytes = 'same-runtime-dll\n', libBytes = 'same-runtime-lib\n' } = {}) => {
    const rtDir = resolve(parentDir, 'ofsl-network-runtime');
    const writeRel = (rel, content) => {
      const target = resolve(rtDir, rel);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, 'utf8');
    };
    writeRel(`bin/${sharedName}`, dllBytes);
    if (isWin) writeRel('lib/ofsl_network_native_runtime_v1.lib', libBytes);
    materializeNetworkRuntimeCmakeConfig({
      scopeRoot: rtDir,
      packagePlan: plan,
      platform: process.platform,
      arch: process.arch,
      directories,
    });
    return rtDir;
  };

  const seedUnitPkg = (parentDir, unit, configName, plan) => {
    const pkgDir = resolve(parentDir, `ofsl-${unit}`);
    const writeRel = (rel, content) => {
      const target = resolve(pkgDir, rel);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, 'utf8');
    };
    if (isWin) {
      writeRel(`bin/ofsl_${unit}.dll`, `unit-${unit}-dll\n`);
      writeRel(`lib/ofsl_${unit}.lib`, `unit-${unit}-lib\n`);
    } else {
      const ext = process.platform === 'darwin' ? '.dylib' : '.so';
      writeRel(`bin/libofsl_${unit}${ext}`, `unit-${unit}-so\n`);
    }
    materializeUnitCmakeConfig({
      scopeRoot: pkgDir,
      unit,
      packagePlan: plan,
      platform: process.platform,
      arch: process.arch,
      family: 'network',
      sourceRoot: repoRoot,
      component: { name: configName, directories, closure: null },
    });
    return pkgDir;
  };

  const runCmake = (caseName, httpPrefix, tcpPrefix, tcpVersion = '2.10.0') => {
    const consumer = resolve(workDir, caseName);
    mkdirSync(resolve(consumer, 'sub_http'), { recursive: true });
    mkdirSync(resolve(consumer, 'sub_tcp'), { recursive: true });
    writeFileSync(resolve(consumer, 'sub_http/CMakeLists.txt'),
      'find_package(OFSLHTTP 2.10.0 EXACT CONFIG REQUIRED COMPONENTS network_http)\n', 'utf8');
    writeFileSync(resolve(consumer, 'sub_tcp/CMakeLists.txt'),
      `find_package(OFSLTCP ${tcpVersion} EXACT CONFIG REQUIRED COMPONENTS network_tcp)\n`, 'utf8');
    writeFileSync(resolve(consumer, 'CMakeLists.txt'), [
      'cmake_minimum_required(VERSION 3.21)',
      'project(NetCoexist NONE)',
      'add_subdirectory(sub_http)',
      'add_subdirectory(sub_tcp)',
      'if(NOT TARGET OFSL::network_runtime)',
      '  message(FATAL_ERROR "缺少别名 target OFSL::network_runtime")',
      'endif()',
      '',
    ].join('\n'), 'utf8');
    return runTestProcess(cmakeTools.cmake, [
      '-S', consumer,
      '-B', resolve(consumer, 'build'),
      ...(cmakeTools.ninja ? ['-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${cmakeTools.ninja}`] : []),
      `-DCMAKE_PREFIX_PATH=${httpPrefix};${tcpPrefix}`,
      '-DOFSL_LINKAGE=shared',
    ], { cwd: consumer, encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024 });
  };

  // 1) 同版本、同摘要跨兄弟子目录 via 兄弟 ofsl-network-runtime 与 ofsl-network_capability 共存必须成功（无需把依赖放进 CMAKE_PREFIX_PATH）
  const groupV1Ok = resolve(workDir, 'install-v1-ok');
  seedRuntimePkg(groupV1Ok, planV1);
  seedUnitPkg(groupV1Ok, 'network_capability', 'OFSLNetwork', planV1);
  const httpV1 = seedUnitPkg(groupV1Ok, 'network_http', 'OFSLHTTP', planV1);
  const tcpV1Ok = seedUnitPkg(groupV1Ok, 'network_tcp', 'OFSLTCP', planV1);
  const okRes = runCmake('case-coexist-ok', httpV1, tcpV1Ok);
  assert.equal(okRes.status, 0, `同摘要共存失败：\n${okRes.stdout}\n${okRes.stderr}`);

  // 2) 跨兄弟子目录不同版本必须被拦截
  const groupV2 = resolve(workDir, 'install-v2');
  seedRuntimePkg(groupV2, planV2);
  seedUnitPkg(groupV2, 'network_capability', 'OFSLNetwork', planV2);
  const tcpV2 = seedUnitPkg(groupV2, 'network_tcp', 'OFSLTCP', planV2);
  const verRes = runCmake('case-version-conflict', httpV1, tcpV2, '2.11.0');
  assert.notEqual(verRes.status, 0, '跨版本共存必须失败');
  assert.match(`${verRes.stdout}\n${verRes.stderr}`, /OFSL\s+Network\s+共享运行库版本冲突/u);

  // 3) 同版本但不同安装前缀下的动态库内容被篡改必须拒绝
  const groupBadDll = resolve(workDir, 'install-v1-bad-dll');
  seedRuntimePkg(groupBadDll, planV1, { dllBytes: 'tampered-dll\n' });
  seedUnitPkg(groupBadDll, 'network_capability', 'OFSLNetwork', planV1);
  const tcpBadDll = seedUnitPkg(groupBadDll, 'network_tcp', 'OFSLTCP', planV1);
  const dllRes = runCmake('case-dll-mismatch', httpV1, tcpBadDll);
  assert.notEqual(dllRes.status, 0, '动态库内容不一致必须失败');
  assert.match(`${dllRes.stdout}\n${dllRes.stderr}`, /OFSL\s+Network\s+共享运行库内容不一致/u);

  // 4) Windows 同版本动态库相同但导入库 .lib 内容被篡改必须拒绝
  if (isWin) {
    const groupBadLib = resolve(workDir, 'install-v1-bad-lib');
    seedRuntimePkg(groupBadLib, planV1, { libBytes: 'tampered-lib\n' });
    seedUnitPkg(groupBadLib, 'network_capability', 'OFSLNetwork', planV1);
    const tcpBadLib = seedUnitPkg(groupBadLib, 'network_tcp', 'OFSLTCP', planV1);
    const libRes = runCmake('case-lib-mismatch', httpV1, tcpBadLib);
    assert.notEqual(libRes.status, 0, '导入库内容不一致必须失败');
    assert.match(`${libRes.stdout}\n${libRes.stderr}`, /OFSL\s+Network\s+共享运行库导入库内容不一致/u);
  }
});

test('hasPackageScriptClassMember 沿多级 extends 解析公开成员，拒绝 private/protected 遮蔽、环继承与包根越界', (t) => {
  const outerRoot = mkRepoTempDir(repoRoot, ['sdk-inherited-members'], 'outer');
  t.after(() => rmSync(outerRoot, { recursive: true, force: true }));
  writeFileSync(resolve(outerRoot, 'README.md'), 'TS/JS 分片继承链 API 成员解析单测临时目录，测试结束自动清理。\n', 'utf8');
  writeFileSync(resolve(outerRoot, 'outside.js'), 'export class OutsideBase { leaked() {} }\n', 'utf8');
  writeFileSync(resolve(outerRoot, 'outside.d.ts'), 'export declare class OutsideBase { leaked(): void; }\n', 'utf8');

  const pkgRoot = resolve(outerRoot, 'pkg');
  const writeRel = (rel, text) => {
    const full = resolve(pkgRoot, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text, 'utf8');
  };

  writeRel('js/Database.js', "export { Repository } from './owners/Repository.js';\nexport { CycleA } from './owners/CycleA.js';\nexport { EscapeChild } from './owners/EscapeChild.js';\n");
  writeRel('ts/Database.d.ts', "export { Repository } from './owners/Repository.js';\nexport { CycleA } from './owners/CycleA.js';\nexport { EscapeChild } from './owners/EscapeChild.js';\n");

  writeRel('js/owners/Repository.js', "import { RepositoryPart001 } from './Repository/001-RepositoryPart.js';\nexport class Repository extends RepositoryPart001 { find() {} shadowed() {} }\n");
  writeRel('ts/owners/Repository.d.ts', "import { RepositoryPart001 } from './Repository/001-RepositoryPart.js';\nexport declare class Repository extends RepositoryPart001 { find(): Promise<void>; private shadowed(): void; }\n");

  writeRel('js/owners/Repository/001-RepositoryPart.js', "import { RepositoryPart000 } from './000-RepositoryPart.js';\nexport class RepositoryPart001 extends RepositoryPart000 { insert() {} }\n");
  writeRel('ts/owners/Repository/001-RepositoryPart.d.ts', "import { RepositoryPart000 } from './000-RepositoryPart.js';\nexport declare class RepositoryPart001 extends RepositoryPart000 { insert(): Promise<void>; protected helper(): void; }\n");

  writeRel('js/owners/Repository/000-RepositoryPart.js', "export class RepositoryPart000 { async count() {} shadowed() {} }\n");
  writeRel('ts/owners/Repository/000-RepositoryPart.d.ts', "export declare class RepositoryPart000 { count(): Promise<bigint>; shadowed(): void; private secret(): void; }\n");

  writeRel('js/owners/CycleA.js', "import { CycleB } from './CycleB.js';\nexport class CycleA extends CycleB {}\n");
  writeRel('ts/owners/CycleA.d.ts', "import { CycleB } from './CycleB.js';\nexport declare class CycleA extends CycleB {}\n");
  writeRel('js/owners/CycleB.js', "import { CycleA } from './CycleA.js';\nexport class CycleB extends CycleA {}\n");
  writeRel('ts/owners/CycleB.d.ts', "import { CycleA } from './CycleA.js';\nexport declare class CycleB extends CycleA {}\n");

  writeRel('js/owners/EscapeChild.js', "import { OutsideBase } from '../../../outside.js';\nexport class EscapeChild extends OutsideBase {}\n");
  writeRel('ts/owners/EscapeChild.d.ts', "import { OutsideBase } from '../../../outside.js';\nexport declare class EscapeChild extends OutsideBase {}\n");

  const bindings = loadPackageScriptBindings(pkgRoot, [
    { id: 'js:sdk:database', language: 'javascript', entry: 'js/Database.js', declaration: 'ts/Database.d.ts' },
  ]);
  const surface = bindings.get('js:sdk:database');

  assert.equal(hasPackageScriptClassMember(surface, 'Repository', 'find'), true);
  assert.equal(hasPackageScriptClassMember(surface, 'Repository', 'insert'), true);
  assert.equal(hasPackageScriptClassMember(surface, 'Repository', 'count'), true);
  assert.equal(hasPackageScriptClassMember(surface, 'Repository', 'secret'), false);
  assert.equal(hasPackageScriptClassMember(surface, 'Repository', 'helper'), false);
  assert.equal(hasPackageScriptClassMember(surface, 'Repository', 'shadowed'), false);
  assert.equal(hasPackageScriptClassMember(surface, 'Repository', 'missingMethod'), false);
  assert.equal(hasPackageScriptClassMember(surface, 'CycleA', 'nonexistent'), false);
  assert.throws(() => hasPackageScriptClassMember(surface, 'EscapeChild', 'leaked'), /越出包根/u);
});

test('assertWebComponentManifestName 仅接受公开包名或该根单元原始生成名，并拒绝错配模块', () => {
  // 4 个自定义公开包名的模块与 network 组合根单元：接受其原始生成名与公开包名
  assert.doesNotThrow(() => assertWebComponentManifestName('@openfsn/ofsl-id_snowflake', { rootUnit: 'id_snowflake', identityName: '@openfsn/ofsl-id' }));
  assert.doesNotThrow(() => assertWebComponentManifestName('@openfsn/ofsl-id', { rootUnit: 'id_snowflake', identityName: '@openfsn/ofsl-id' }));
  assert.doesNotThrow(() => assertWebComponentManifestName('@openfsn/ofsl-network_capability', { rootUnit: 'network_capability', identityName: '@openfsn/ofsl-network' }));
  assert.doesNotThrow(() => assertWebComponentManifestName('@openfsn/ofsl-network_http', { rootUnit: 'network_http', identityName: '@openfsn/ofsl-network-http' }));
  assert.doesNotThrow(() => assertWebComponentManifestName('@openfsn/ofsl-network_websocket', { rootUnit: 'network_websocket', identityName: '@openfsn/ofsl-network-websocket' }));
  assert.doesNotThrow(() => assertWebComponentManifestName('@openfsn/ofsl-network_server', { rootUnit: 'network_server', identityName: '@openfsn/ofsl-network-server' }));
  // ofstd 组合（根单元 foundation）与普通单元
  assert.doesNotThrow(() => assertWebComponentManifestName('@openfsn/ofstd', { rootUnit: 'foundation', identityName: '@openfsn/ofstd' }));
  assert.doesNotThrow(() => assertWebComponentManifestName('@openfsn/ofsl-database', { rootUnit: 'database', identityName: '@openfsn/ofsl-database' }));
  // 拒绝错配其他单元、伪造包名以及空/非字符串参数
  assert.throws(() => assertWebComponentManifestName('@openfsn/ofsl-network_tcp', { rootUnit: 'network_http', identityName: '@openfsn/ofsl-network-http' }), /Web 组件身份不一致/u);
  assert.throws(() => assertWebComponentManifestName('@openfsn/ofsl-evil', { rootUnit: 'id_snowflake', identityName: '@openfsn/ofsl-id' }), /Web 组件身份不一致/u);
  assert.throws(() => assertWebComponentManifestName('', { rootUnit: 'crypto', identityName: '@openfsn/ofsl-crypto' }), /Web 组件身份无效/u);
  assert.throws(() => assertWebComponentManifestName(undefined, { rootUnit: 'crypto', identityName: undefined }), /Web 组件身份无效/u);
  assert.throws(() => assertWebComponentManifestName('', { rootUnit: 'crypto', identityName: '' }), /Web 组件身份无效/u);
});
