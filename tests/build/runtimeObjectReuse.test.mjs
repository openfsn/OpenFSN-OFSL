import assert from 'node:assert/strict';
import { runCommandResult } from '../framework/run-command.mjs';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import test from 'node:test';
import { resolveCmakeTools, resolveEmscriptenToolchain } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment } from '../../scripts/native/run-with-vcvars.mjs';
import { loadNativeLibraryFacts } from '../../scripts/native/native-library-plan.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';

const root = resolve(import.meta.dirname, '../..');
const parent = resolve(root, 'temp/p49-development-20261023/resumed-policy-objects-r52');
const path = (value) => value.replaceAll('\\', '/');
const tools = resolveCmakeTools({ absolutePaths: true });
const registry = JSON.parse(readFileSync(resolve(root, 'ofsl/registry/modules.json'), 'utf8'));
const units = registry.sdkCompositions.ofstd.contractUnits;

function run(executable, args, cwd, env = process.env) {
  const result = runCommandResult(executable, args, { cwd, env, encoding: 'utf8', shell: false,
    windowsHide: true, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });
  assert.equal(result.status, 0, `${executable} ${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

function fixture(prefix) {
  mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(resolve(parent, prefix));
  writeFileSync(resolve(directory, 'README.md'), '本轮 Runtime 对象复用测试独占夹具及构建图；不作为正式候选证据，主控审核后清理。\n');
  return directory;
}

test('OFSTD 实际 Native/WASM 图复用公共 Runtime，同时保留逐 unit 目录与 Math 编译语义', () => {
  const directory = fixture('graphs-');
  const output = resolve(directory, 'O');
  for (const lane of ['native', 'wasm']) {
    const build = resolve(directory, lane);
    const wasm = lane === 'wasm' ? resolveEmscriptenToolchain() : null;
    const layout = resolveOfslOutputLayout({
      sourceRoot: root,
      outputBaseRoot: output,
      mode: 'development',
      ...(wasm ? { outputTarget: 'web' } : {}),
    });
    const generated = layout.paths.generated;
    run(process.execPath, ['scripts/generator/generate-from-idl.mjs', '--modules', units.join(','),
      '--out-dir', output, '--mode', 'development', '--output-target', layout.paths.outputTarget], root);
    const env = wasm?.env ?? (process.platform === 'win32'
      ? captureVcvarsEnvironment({ vcvars: resolveNativeTools().vcvars, cwd: root, temporaryDirectory: directory })
      : process.env);
    run(tools.cmake, ['-S', root, '-B', build, '-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${tools.ninja}`,
      '-DCMAKE_BUILD_TYPE=Release', '-DCMAKE_EXPORT_COMPILE_COMMANDS=ON',
      '--log-level=VERBOSE',
      `-DOFSL_OUTPUT_BASE_ROOT=${output}`, '-DOFSL_OUTPUT_MODE=development',
      `-DOFSL_OUTPUT_TARGET=${layout.paths.outputTarget}`,
      `-DOFSL_MODULES=${units.join(';')}`, '-DOFSL_TARGET_WASM=' + (wasm ? 'ON' : 'OFF'),
      `-DOFSL_SDK_SURFACES=${units.map((unit) => registry.modules[unit].sdkSurface).join(';')}`,
      ...(wasm ? [`-DCMAKE_TOOLCHAIN_FILE=${wasm.toolchainFile}`,
        `-DCMAKE_C_COMPILER=${wasm.emcc}`, `-DCMAKE_CXX_COMPILER=${wasm.emxx}`] : [])], root, env);
    const commands = JSON.parse(readFileSync(resolve(build, 'compile_commands.json'), 'utf8'));
    const ninja = readFileSync(resolve(build, 'build.ninja'), 'utf8');
    const owner = (item) => {
      const object = path(relative(build, item.output));
      const rule = ninja.split('\n').find((line) => path(line).startsWith(`build ${object}:`));
      assert.ok(rule, `编译数据库对象必须对应实际 Ninja 规则：${object}`);
      return rule.match(/: CXX_COMPILER__(.+?)_(?:unscanned_)?Release /u)?.[1];
    };
    const moduleCommands = commands.filter((item) => owner(item) !== 'ofsl_runtime');
    const shared = moduleCommands.filter((item) => path(item.file) === `${path(root)}/cpp/runtime/ofsn_authority.cpp`);
    assert.equal(shared.length, 2, `${lane}：普通及 Math 配置各编译一次公共 TU`);
    const strict = shared.find((item) => owner(item) === 'ofsl_runtime_math_objects');
    assert.ok(strict, `${lane}：Math 必须独立编译`);
    assert.match(strict.command, lane === 'native' && process.platform === 'win32' ? /\/fp:strict/u : /-frounding-math[\s\S]*-ffp-contract=off/u);
    assert.ok(shared.every((item) => !item.command.includes('OFSN_COMPILED_POLICY_CATALOG_INCLUDE')));
    if (wasm) for (const item of shared) {
      assert.match(item.command, /-fPIE/u);
      assert.match(item.command, /-fexceptions/u);
      assert.match(item.command, /-ffile-prefix-map=/u);
    }
    const policies = moduleCommands.filter((item) => path(item.file) === `${path(root)}/cpp/runtime/ofsn_policy.cpp`);
    assert.equal(policies.length, 2, `${lane}：重权限实现按普通及 Math 配置各编译一次`);
    assert.ok(policies.every((item) => !item.command.includes('OFSN_COMPILED_POLICY_CATALOG_INCLUDE')));
    assert.ok(policies.every((item) => item.command.includes('OFSN_POLICY_CATALOG_SEPARATE=1')));
    const catalogs = moduleCommands.filter((item) => path(item.file) === `${path(root)}/cpp/runtime/ofsn_policy_catalog.cpp`);
    assert.equal(catalogs.length, units.length - 1, `${lane}：轻量目录仍由各物理 owner 独占`);
    for (const unit of units.filter((item) => item !== 'foundation')) {
      const policy = catalogs.find((item) => item.command.includes(`ofsl_${unit}_`));
      assert.ok(policy, `${lane}/${unit} 目录 TU 不能丢失`);
      const include = policy.command.match(/((?:[A-Za-z]:|\/)[^"\s]*_policy_catalog\.inc)/u)?.[1];
      assert.ok(include, `${lane}/${unit} 必须继续绑定实际目录头`);
      const bytes = [...readFileSync(include, 'utf8').matchAll(/static_cast<char>\(0x([a-f0-9]{2})\)/gu)]
        .map((match) => Number.parseInt(match[1], 16));
      const catalog = resolve(generated, 'metadata/permission-catalog', `${unit}.json`);
      assert.deepEqual(Buffer.from(bytes), readFileSync(catalog), `${lane}/${unit} 必须逐字节嵌入原生成目录`);
      const link = ninja.split('\n').find((line) => line.startsWith('build ')
        && line.includes(wasm ? `: CXX_EXECUTABLE_LINKER__ofsl_${unit}_wasm_` : `: CXX_SHARED_LIBRARY_LINKER__ofsl_${unit}_shared_`));
      assert.ok(link, `${lane}/${unit} 必须有实际链接规则`);
      const object = shared.find((item) => owner(item) === `ofsl_runtime_${unit === 'math' ? 'math' : 'common'}_objects`);
      const relativeObject = path(relative(build, object.output)).replaceAll('/./', '/');
      assert.ok(path(link).replaceAll('/./', '/').includes(relativeObject), `${lane}/${unit} 链接规则必须包含公共 Runtime 对象`);
      const policyObject = policies.find((item) => owner(item) === `ofsl_runtime_${unit === 'math' ? 'math' : 'common'}_objects`);
      assert.ok(path(link).replaceAll('/./', '/').includes(path(relative(build, policyObject.output)).replaceAll('/./', '/')),
        `${lane}/${unit} 必须链接同配置的重权限实现`);
    }
    const runtimeCommands = moduleCommands.filter((item) => path(item.file).startsWith(`${path(root)}/cpp/runtime/`)
      || /\/cpp\/pal\/filesystem\/filesystem_provider[^/]*\.cpp$/u.test(path(item.file)));
    assert.equal(runtimeCommands.length, 46, `${lane}：普通及 Math 各 17 个重 TU（含 ofsn_debug.cpp 与 ofsn_async_executor.cpp）、11 个轻目录及原 Foundation`);
    const staticPolicy = commands.filter((item) => owner(item) === 'ofsl_runtime'
      && /\/ofsn_policy(?:_catalog)?\.cpp$/u.test(path(item.file)));
    assert.equal(staticPolicy.length, 2, `${lane}：原静态 Runtime 继续包含实现及自己的目录`);
    run(tools.ninja, ['-C', build, '-j', '2', ...[...policies, catalogs[0], ...staticPolicy]
      .map((item) => path(relative(build, item.output)))], root, env);
  }
});

test('公共 Runtime 对象名由原 Native facts 保留，避免物理库与消费者抢占', () => {
  const facts = loadNativeLibraryFacts({ rootDir: root, moduleNames: ['numeric'],
    config: JSON.parse(readFileSync(resolve(root, 'openfsn.package.json'), 'utf8')),
    modulesRegistry: JSON.parse(readFileSync(resolve(root, 'ofsl/registry/modules.json'), 'utf8')) });
  for (const target of ['ofsl_runtime_common_objects', 'ofsl_runtime_math_objects']) {
    assert.ok(facts.reservedTargets.some((item) => item.target === target), `${target} 必须参与原预检`);
  }
});

test('公共对象进入独立 DLL 与私有 harness，目录和静态状态保持各实例独立，额外宏不误合', () => {
  const directory = fixture('isolation-');
  const write = (name, contents) => {
    mkdirSync(resolve(directory, name, '..'), { recursive: true });
    writeFileSync(resolve(directory, name), contents);
  };
  write('cpp/runtime/ofsn_policy_catalog.hpp', readFileSync(resolve(root, 'cpp/runtime/ofsn_policy_catalog.hpp')));
  write('cpp/runtime/ofsn_policy_catalog.cpp', readFileSync(resolve(root, 'cpp/runtime/ofsn_policy_catalog.cpp')));
  write('cpp/runtime/common.cpp', '#if defined(OFSN_COMPILED_POLICY_CATALOG_INCLUDE) && !defined(RUNTIME_VARIANT)\n#error 公共对象不得捕获某个单元目录\n#endif\n#if defined(__GNUC__) && !defined(_WIN32)\n__attribute__((visibility("hidden")))\n#endif\nint runtime_next() { static int value = 0; return ++value; }\n');
  write('cpp/runtime/ofsn_policy.cpp', '#include "ofsn_policy_catalog.hpp"\n#ifdef _WIN32\n#define EXPORT __declspec(dllexport)\n#else\n#define EXPORT __attribute__((visibility("default")))\n#endif\n#if defined(__GNUC__) && !defined(_WIN32)\n__attribute__((visibility("hidden")))\n#endif\nint runtime_next();\nextern "C" EXPORT int next_value() { return runtime_next(); }\nextern "C" EXPORT int catalog_value() { return ofsl::runtime::policy::compiledPolicyCatalog().front(); }\n');
  write('a.inc', 'constexpr char kOfsnCompiledPolicyCatalog[] = {11,0};\n');
  write('b.inc', 'constexpr char kOfsnCompiledPolicyCatalog[] = {22,0};\n');
  write('main.cpp', '#ifdef _WIN32\n#include <windows.h>\n#define OPEN(name) LoadLibraryA(name ".dll")\n#define SYMBOL GetProcAddress\n#else\n#include <dlfcn.h>\n#define OPEN(name) dlopen("./lib" name ".so", RTLD_NOW | RTLD_GLOBAL)\n#define SYMBOL dlsym\n#endif\nint main() {\nusing Read = int (*)();\nauto a = OPEN("a"); auto b = OPEN("b");\nif (!a || !b) return 1;\nauto an = reinterpret_cast<Read>(SYMBOL(a,"next_value")); auto bn = reinterpret_cast<Read>(SYMBOL(b,"next_value"));\nauto ac = reinterpret_cast<Read>(SYMBOL(a,"catalog_value")); auto bc = reinterpret_cast<Read>(SYMBOL(b,"catalog_value"));\nif (!an || !bn || !ac || !bc) return 2;\nreturn an() == 1 && an() == 2 && bn() == 1 && ac() == 11 && bc() == 22 ? 0 : 3;\n}\n');
  write('harness.cpp', 'int runtime_next();\nextern "C" int catalog_value();\nint main() { return runtime_next() == 1 && runtime_next() == 2 && catalog_value() == 11 ? 0 : 1; }\n');
  write('legacy.cpp', '#include "cpp/runtime/ofsn_policy_catalog.hpp"\nint main() { return ofsl::runtime::policy::compiledPolicyCatalog().front() == 11 ? 0 : 1; }\n');
  write('CMakeLists.txt', `cmake_minimum_required(VERSION 3.24)
project(RuntimeObjectsIsolation LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 20)
if(MSVC)
  add_compile_options(/utf-8)
endif()
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(OFSL_ROOT "${path(directory)}")
include("${path(root)}/cmake/ofsl-runtime-objects.cmake")
function(ofsl_resolve_module_family unit out)
  set(\${out} ofstd PARENT_SCOPE)
endfunction()
set(runtime "\${OFSL_ROOT}/cpp/runtime/common.cpp;\${OFSL_ROOT}/cpp/runtime/ofsn_policy.cpp;\${OFSL_ROOT}/cpp/runtime/ofsn_policy_catalog.cpp")
add_library(a_objects OBJECT \${runtime})
target_compile_definitions(a_objects PRIVATE OFSN_POLICY_CATALOG_SEPARATE=1 "OFSN_COMPILED_POLICY_CATALOG_INCLUDE=\\\"\${OFSL_ROOT}/a.inc\\\"")
ofsl_reuse_module_runtime_objects(a_objects "\${runtime}" numeric)
add_library(a SHARED)
target_link_libraries(a PRIVATE a_objects)
add_library(b SHARED \${runtime})
target_compile_definitions(b PRIVATE OFSN_POLICY_CATALOG_SEPARATE=1 "OFSN_COMPILED_POLICY_CATALOG_INCLUDE=\\\"\${OFSL_ROOT}/b.inc\\\"")
ofsl_reuse_module_runtime_objects(b "\${runtime}" binary)
add_library(variant SHARED \${runtime})
target_compile_definitions(variant PRIVATE OFSN_POLICY_CATALOG_SEPARATE=1 RUNTIME_VARIANT=1 "OFSN_COMPILED_POLICY_CATALOG_INCLUDE=\\\"\${OFSL_ROOT}/b.inc\\\"")
ofsl_reuse_module_runtime_objects(variant "\${runtime}" binary)
add_executable(consumer main.cpp)
target_link_libraries(consumer PRIVATE \${CMAKE_DL_LIBS})
add_dependencies(consumer a b)
add_executable(harness harness.cpp)
target_link_libraries(harness PRIVATE a_objects)
add_executable(legacy legacy.cpp)
target_compile_definitions(legacy PRIVATE "OFSN_COMPILED_POLICY_CATALOG_INCLUDE=\\\"\${OFSL_ROOT}/a.inc\\\"")
`);
  const build = resolve(directory, 'build');
  const env = process.platform === 'win32'
    ? captureVcvarsEnvironment({ vcvars: resolveNativeTools().vcvars, cwd: root, temporaryDirectory: directory }) : process.env;
  run(tools.cmake, ['-S', directory, '-B', build, '-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${tools.ninja}`, '-DCMAKE_BUILD_TYPE=Release'], root, env);
  const commands = JSON.parse(readFileSync(resolve(build, 'compile_commands.json'), 'utf8'));
  const common = commands.filter((item) => item.file.endsWith('/common.cpp'));
  assert.equal(common.length, 2, '普通配置复用一次；额外宏配置必须保留独立编译');
  const heavy = commands.filter((item) => item.file.endsWith('/ofsn_policy.cpp'));
  assert.equal(heavy.length, 2, '重权限实现复用一次；额外宏配置仍独立');
  assert.ok(heavy.every((item) => !item.command.includes('OFSN_COMPILED_POLICY_CATALOG_INCLUDE') || item.command.includes('RUNTIME_VARIANT')));
  assert.equal(commands.filter((item) => item.file.endsWith('/ofsn_policy_catalog.cpp')).length, 3);
  assert.equal(common.filter((item) => item.command.includes('RUNTIME_VARIANT')).length, 1);
  run(tools.cmake, ['--build', build, '--target', 'consumer', 'harness', 'variant', 'legacy', '--parallel', '2'], root, env);
  const suffix = process.platform === 'win32' ? '.exe' : '';
  run(resolve(build, `consumer${suffix}`), [], build, env);
  run(resolve(build, `harness${suffix}`), [], build, env);
  run(resolve(build, `legacy${suffix}`), [], build, env);
  if (process.platform === 'win32') {
    const exports = run('dumpbin.exe', ['/EXPORTS', resolve(build, 'a.dll')], build, env);
    assert.doesNotMatch(exports, /compiledPolicyCatalog/u, '内部目录访问器不得成为 DLL 公开 ABI');
  }
});
