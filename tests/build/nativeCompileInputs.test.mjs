import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { readNativeCompileInputs } from '../../scripts/native/native-compile-inputs.mjs';
import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runWithVcvars } from '../../scripts/native/run-with-vcvars.mjs';

test('真实CMake/Ninja编译器include闭包按translation unit取值，旧输入或缺deps拒完整', () => {
  const parent = resolve('temp/p42-resume-native-fact-tool-20261017');
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(resolve(parent, 'native-includes-'));
  writeFileSync(resolve(root, 'README.md'), '本目录是本轮独占CMake编译依赖探针，测试完成只清理本目录。\n');
  try {
    writeFileSync(resolve(root, 'CMakeLists.txt'), 'cmake_minimum_required(VERSION 3.20)\nproject(Inputs LANGUAGES CXX)\nadd_library(probe STATIC one.cpp two.cpp)\nadd_executable(controlled_ninja controlled.cpp)\n');
    writeFileSync(resolve(root, 'one.cpp'), '#include "one.hpp"\nint one() { return value; }\n');
    writeFileSync(resolve(root, 'one.hpp'), 'constexpr int value = 3;\n');
    writeFileSync(resolve(root, 'two.cpp'), 'int two() { return 2; }\n');
    const marker = resolve(root, 'cache-program-executed.txt');
    writeFileSync(resolve(root, 'controlled.cpp'), `#include <fstream>\nint main() { std::ofstream(${JSON.stringify(marker.replaceAll('\\', '/'))}) << 1; }\n`);
    const tools = resolveCmakeTools({ absolutePaths: true });
    assert.ok(tools.ninja, '本探针需要真实Ninja');
    const buildDir = resolve(root, 'build');
    const args = ['-S', root, '-B', buildDir, '-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${tools.ninja}`];
    if (process.platform === 'win32') {
      const result = runWithVcvars({ cwd: root, vcvars: resolveNativeTools().vcvars,
        commands: [`"${tools.cmake}" ${args.map((arg) => `"${arg}"`).join(' ')}`, `"${tools.cmake}" --build "${buildDir}"`],
        label: '真实include闭包小项目', timeout: 60_000 });
      assert.equal(result.status, 0, result.stderr);
    } else {
      for (const command of [args, ['--build', buildDir]]) {
        const result = spawnSync(tools.cmake, command, { cwd: root, encoding: 'utf8', timeout: 60_000 });
        assert.equal(result.status, 0, result.stderr);
      }
    }
    const read = (sources = ['one.cpp']) => readNativeCompileInputs({ sourceRoot: root, buildDir, ninja: tools.ninja, expectedSources: sources });
    const current = read();
    assert.equal(current.complete, true, current.reasons.join('\n'));
    assert.equal(current.compilations.length, 1);
    assert.ok(current.inputs.includes(resolve(root, 'one.hpp')));
    assert.equal(read(['two.cpp']).inputs.includes(resolve(root, 'one.hpp')), false);
    assert.equal(read(['missing.cpp']).complete, false);
    const cachePath = resolve(buildDir, 'CMakeCache.txt');
    const cache = readFileSync(cachePath, 'utf8');
    const replaceNinja = (path) => writeFileSync(cachePath, cache.replace(/^CMAKE_MAKE_PROGRAM:[^=]*=.*$/mu, `CMAKE_MAKE_PROGRAM:FILEPATH=${path}`));
    replaceNinja(resolve(buildDir, process.platform === 'win32' ? 'controlled_ninja.exe' : 'controlled_ninja'));
    const untrusted = readNativeCompileInputs({ sourceRoot: root, buildDir, expectedSources: ['one.cpp'] });
    assert.equal(untrusted.complete, false);
    assert.match(untrusted.reasons.join('\n'), /缓存Ninja与可信工具来源不一致/u);
    assert.equal(existsSync(marker), false, '缓存来源程序不能在只读事实采集时被执行');
    assert.equal(read().complete, false, '显式可信Ninja仍须核对缓存工具身份');
    replaceNinja(resolve(root, 'missing-ninja'));
    assert.equal(read().complete, false, '缓存中的缺失工具不能忽略');
    replaceNinja('ninja');
    assert.equal(read().complete, false, '缓存中的相对工具不能冒充已绑定工具');
    const linked = resolve(root, 'linked-build');
    symlinkSync(buildDir, linked, process.platform === 'win32' ? 'junction' : 'dir');
    const linkedTool = resolve(linked, process.platform === 'win32' ? 'controlled_ninja.exe' : 'controlled_ninja');
    replaceNinja(linkedTool);
    const linkedResult = readNativeCompileInputs({ sourceRoot: root, buildDir, ninja: linkedTool });
    assert.equal(linkedResult.complete, false, '父级链接不能成为可信工具');
    assert.match(linkedResult.reasons.join('\n'), /可信Ninja工具缺失或不是普通文件/u);
    assert.equal(existsSync(marker), false, '拒绝链接来源时不能执行受控程序');
    const savedNinja = process.env.OFSL_NINJA;
    try {
      for (const override of ['controlled_ninja', linkedTool]) {
        process.env.OFSL_NINJA = override;
        assert.throws(() => resolveCmakeTools({ absolutePaths: true }), /OFSL_NINJA 必须指定普通文件/u);
        assert.equal(existsSync(marker), false, '原resolver不得先probe相对或链接override');
      }
    } finally {
      if (savedNinja === undefined) delete process.env.OFSL_NINJA;
      else process.env.OFSL_NINJA = savedNinja;
    }
    rmSync(linked);
    writeFileSync(cachePath, cache);
    for (const ninja of [null, 'ninja', buildDir, resolve(root, 'missing-ninja')]) {
      const invalid = readNativeCompileInputs({ sourceRoot: root, buildDir, ninja });
      assert.equal(invalid.complete, false, `无效显式工具应保守拒绝：${ninja}`);
      assert.match(invalid.reasons.join('\n'), /可信Ninja工具缺失或不是普通文件/u);
    }
    if (process.platform === 'win32') {
      replaceNinja(tools.ninja.replaceAll('\\', '/').toUpperCase());
      assert.equal(read().complete, true, 'Windows大小写和分隔符差异不是工具来源变化');
      writeFileSync(cachePath, cache);
    }
    const defaults = readNativeCompileInputs({ sourceRoot: root, buildDir, expectedSources: ['one.cpp'] });
    assert.equal(defaults.complete, true, defaults.reasons.join('\n'));
    const objectTime = new Date(Date.now() + 2_000);
    utimesSync(resolve(root, 'one.hpp'), objectTime, objectTime);
    assert.equal(read().complete, false, '编译后include变化不能冒充当前闭包');
    renameSync(resolve(buildDir, '.ninja_deps'), resolve(buildDir, '.ninja_deps.saved'));
    assert.equal(read().complete, false, '旧无deps产物不能事后补完整');
    assert.match(readFileSync(resolve(root, 'one.cpp'), 'utf8'), /one.hpp/u);
  } finally { assert.ok(root.startsWith(`${parent}\\`) || root.startsWith(`${parent}/`)); rmSync(root, { recursive: true }); }
});
