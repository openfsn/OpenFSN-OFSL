import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runWithVcvars } from '../../scripts/native/run-with-vcvars.mjs';
import { materializeNativeCmakeArtifacts, readNativeCmakeArtifacts } from '../../scripts/native/build-module-native.mjs';

const root = resolve(import.meta.dirname, '../..');
const parent = resolve(root, 'temp/p42-resume-network-shared-auth-20261017');

test('Network 授权 canonical 物化只携带真实依赖闭包中的 DLL', () => {
  mkdirSync(parent, { recursive: true });
  const source = mkdtempSync(resolve(parent, 'metadata-'));
  try {
    writeFileSync(resolve(source, 'README.md'), '授权目标 File API 闭包投影夹具，仅清理本测试创建目录。\n');
    const build = resolve(source, 'binary');
    const output = resolve(source, 'native');
    const canonical = resolve(source, 'canonical');
    const reply = resolve(build, '.cmake/api/v1/reply');
    mkdirSync(reply, { recursive: true });
    const json = (name, value) => writeFileSync(resolve(reply, name), JSON.stringify(value));
    const targets = [
      { id: 'auth', name: 'network_authorization_c_api', type: 'EXECUTABLE', file: 'network_authorization/network_authorization_c_api.exe', dependencies: [{ id: 'http' }, { id: 'server' }] },
      { id: 'http', name: 'selected_http_shared', type: 'SHARED_LIBRARY', file: 'http/http.dll', dependencies: [{ id: 'runtime' }] },
      { id: 'server', name: 'selected_server_shared', type: 'SHARED_LIBRARY', file: 'server/server.dll', dependencies: [{ id: 'runtime' }] },
      { id: 'runtime', name: 'ofsl_network_native_runtime', type: 'SHARED_LIBRARY', file: 'runtime/runtime.dll' },
      { id: 'unrelated', name: 'unrelated_shared', type: 'SHARED_LIBRARY', file: 'other/unrelated.dll' },
    ];
    json('index-current.json', { reply: { 'codemodel-v2': { kind: 'codemodel', version: { major: 2 }, jsonFile: 'codemodel.json' } } });
    json('codemodel.json', { paths: { source, build }, configurations: [{ name: 'Release', targets: targets.map(({ id, name }) => ({ id, name, jsonFile: `${id}.json` })) }] });
    for (const target of targets) {
      const path = resolve(output, target.file);
      mkdirSync(resolve(path, '..'), { recursive: true });
      writeFileSync(path, target.id);
      json(`${target.id}.json`, { ...target, nameOnDisk: target.file.split('/').at(-1), artifacts: [{ path }] });
      if (target.type === 'SHARED_LIBRARY') {
        writeFileSync(resolve(output, 'network_authorization', target.file.split('/').at(-1)), target.id);
      }
    }
    const artifacts = readNativeCmakeArtifacts({ nativeBuildDir: build, nativeOutputRoot: output,
      sourceRoot: source, requestedTargets: ['network_authorization_c_api'] });
    const dlls = artifacts.filter((item) => item.type === 'RUNTIME_DEPENDENCY').map((item) => item.path).sort();
    assert.deepEqual(dlls, ['http.dll', 'runtime.dll', 'server.dll'].map((name) => resolve(output, 'network_authorization', name)).sort());
    materializeNativeCmakeArtifacts({ artifacts, nativeOutputRoots: { build: output, canonical } });
    for (const id of ['http', 'server', 'runtime']) {
      assert.equal(readFileSync(resolve(canonical, 'network_authorization', `${id}.dll`), 'utf8'), id);
    }
    assert.equal(existsSync(resolve(canonical, 'network_authorization/unrelated.dll')), false);
    assert.equal(existsSync(resolve(canonical, 'other/unrelated.dll')), false);
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test('Network 授权夹具沿 unit target 映射构建并携带 shared DLL 闭包', () => {
  mkdirSync(parent, { recursive: true });
  writeFileSync(resolve(parent, 'README.md'), '本轮 Network shared 授权目标与 DLL 闭包回归；各测试仅清理自己创建的目录，日志保留交主代理复核。\n');
  const source = mkdtempSync(resolve(parent, 'cmake-'));
  try {
    writeFileSync(resolve(source, 'README.md'), '真实 CMake 最小链接工程，复用生产授权目标建立函数；不替代真实 Network 授权验收。\n');
    const build = resolve(source, 'binary');
    const output = resolve(source, 'native');
    const canonical = resolve(source, 'canonical');
    mkdirSync(resolve(source, 'tests/network_authorization/native'), { recursive: true });
    writeFileSync(resolve(source, 'tests/network_authorization/native/cpp_main.cpp'),
      'extern "C" int http_probe();\nextern "C" int server_probe();\nint main() { return http_probe() == 11 && server_probe() == 12 ? 0 : 1; }\n');
    writeFileSync(resolve(source, 'runtime.cpp'), 'extern "C" int runtime_probe() { return 10; }\n');
    for (const [unit, value] of [['http', 1], ['server', 2]]) {
      writeFileSync(resolve(source, `${unit}.cpp`), `extern "C" int runtime_probe();\nextern "C" int ${unit}_probe() { return runtime_probe() + ${value}; }\n`);
    }
    const cmakePath = (path) => path.replaceAll('\\', '/');
    writeFileSync(resolve(source, 'CMakeLists.txt'), [
      'cmake_minimum_required(VERSION 3.24)', 'project(NetworkAuthorizationPlan LANGUAGES CXX)',
      'set(CMAKE_BUILD_TYPE Release)', 'set(CMAKE_WINDOWS_EXPORT_ALL_SYMBOLS ON)',
      `set(OFSL_ROOT "${cmakePath(root)}")`,
      'include("${OFSL_ROOT}/cmake/ofsl-module.cmake")',
      'include("${OFSL_ROOT}/cmake/ofsl-native-module.cmake")',
      `set(OFSL_ROOT "${cmakePath(source)}")`,
      `set(OFSL_NATIVE_OUTPUT_ROOT "${cmakePath(output)}")`,
      'set(OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION ON)',
      'add_library(ofsl_network_native_runtime SHARED runtime.cpp)',
      'ofsl_set_output_dirs(ofsl_network_native_runtime "${OFSL_NATIVE_OUTPUT_ROOT}/runtime")',
      ...['http', 'server'].flatMap((unit) => [
        `add_library(selected_${unit}_shared SHARED ${unit}.cpp)`,
        `target_link_libraries(selected_${unit}_shared PUBLIC ofsl_network_native_runtime)`,
        `ofsl_set_output_dirs(selected_${unit}_shared "\${OFSL_NATIVE_OUTPUT_ROOT}/${unit}")`,
        `set(OFSL_NATIVE_UNIT_network_${unit}_TARGET selected_${unit}_shared)`,
      ]),
      'ofsl_add_network_authorization_native_test()',
      'if(NOT TARGET network_authorization_c_api)',
      '  message(FATAL_ERROR "shared-only 必须建立原授权 target")', 'endif()', '',
    ].join('\n'));
    const query = resolve(build, '.cmake/api/v1/query');
    mkdirSync(query, { recursive: true });
    writeFileSync(resolve(query, 'codemodel-v2'), '');
    const tools = resolveCmakeTools({ absolutePaths: true });
    const args = ['-S', source, '-B', build];
    if (tools.ninja) args.push('-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${tools.ninja}`);
    const runCmake = (command) => {
      const result = process.platform === 'win32'
        ? runWithVcvars({ cwd: source, vcvars: resolveNativeTools().vcvars,
          temporaryDirectory: source, timeout: 60_000, label: 'Network 授权 shared 最小工程',
          commands: [`"${tools.cmake}" ${command.map((arg) => `"${arg}"`).join(' ')}`] })
        : spawnSync(tools.cmake, command, { cwd: source, encoding: 'utf8', timeout: 60_000 });
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    };
    runCmake(args);
    runCmake(['--build', build, '--target', 'network_authorization_c_api', '--config', 'Release']);
    const artifacts = readNativeCmakeArtifacts({ nativeBuildDir: build, nativeOutputRoot: output,
      sourceRoot: source, requestedTargets: ['network_authorization_c_api'] });
    const executable = artifacts.find((item) => item.target === 'network_authorization_c_api' && item.type === 'EXECUTABLE');
    assert.ok(executable, '原授权可执行文件必须可读回');
    if (process.platform === 'win32') {
      for (const name of ['selected_http_shared.dll', 'selected_server_shared.dll', 'ofsl_network_native_runtime.dll']) {
        const path = resolve(output, 'network_authorization', name);
        assert.equal(existsSync(path), true, `授权可执行文件旁缺少 ${name}`);
        assert.ok(artifacts.some((item) => item.type === 'RUNTIME_DEPENDENCY' && item.path === path), `未物化授权依赖 ${name}`);
      }
    }
    materializeNativeCmakeArtifacts({ artifacts, nativeOutputRoots: { build: output, canonical } });
    const canonicalExecutable = resolve(canonical, 'network_authorization', process.platform === 'win32' ? 'network_authorization_c_api.exe' : 'network_authorization_c_api');
    const result = spawnSync(canonicalExecutable, [], { cwd: canonical, encoding: 'utf8', timeout: 10_000 });
    assert.equal(result.status, 0, `${result.error ?? ''}\n${result.stdout}\n${result.stderr}`);
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});
