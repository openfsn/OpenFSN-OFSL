import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import test from 'node:test';
import * as llvm from '../../scripts/release/lib/llvm-toolchain.mjs';
import { sha256OfCanonicalJson } from '../../scripts/release/lib/release-utils.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const windowsOnly = { skip: process.platform !== 'win32' };
const toolEnvironmentKeys = ['CLANG', 'CLANGXX', 'LLVM_COV', 'LLVM_PROFDATA', 'OFSL_LLVM_BIN', 'OFSL_VCVARS'];

function withFixture({ resource = true, legacy = false } = {}, callback) {
  const fixture = mkdtempSync(resolve(repoRoot, 'temp/llvm-toolchain-focused-'));
  const saved = Object.fromEntries(toolEnvironmentKeys.map((key) => [key, process.env[key]]));
  const write = (relativePath, data) => {
    const path = resolve(fixture, relativePath);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data, { flag: 'wx' });
    return path;
  };
  try {
    write('README.md', '本目录仅供 LLVM 定位器 focused 回归使用，工具文件是短夹具，不代表真实 LLVM 安装。\n');
    const paths = {
      clangxx: write('LLVM tools/bin/clang++.exe', Buffer.from([1, 2, 3])),
      llvmCov: write('LLVM tools/bin/llvm-cov.exe', Buffer.from([4, 5, 6])),
      llvmProfdata: write('LLVM tools/bin/llvm-profdata.exe', Buffer.from([7, 8, 9])),
      vcvars: write('VS/VC/Auxiliary/Build/vcvars64.bat', '@exit /b 0\n'),
    };
    const resourceDir = resolve(fixture, 'LLVM tools/lib/clang/22');
    const resourceLib = resolve(resourceDir, 'lib/windows/clang_rt.profile-x86_64.lib');
    if (resource) write('LLVM tools/lib/clang/22/lib/windows/clang_rt.profile-x86_64.lib', Buffer.from([10, 11, 12]));
    const legacyLib = resolve(fixture, 'VS/VC/Tools/MSVC/14.44.0/lib/x64/clang_rt.profile-x86_64.lib');
    if (legacy) write('VS/VC/Tools/MSVC/14.44.0/lib/x64/clang_rt.profile-x86_64.lib', Buffer.from([13, 14, 15]));
    const env = { ...process.env, CLANG: paths.clangxx, LLVM_COV: paths.llvmCov, LLVM_PROFDATA: paths.llvmProfdata, OFSL_VCVARS: paths.vcvars };
    delete env.CLANGXX;
    delete env.OFSL_LLVM_BIN;
    for (const key of toolEnvironmentKeys) {
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
    const probes = [];
    const spawn = (command, args, options) => {
      probes.push({ command, args, options });
      if (command === paths.clangxx && args[0] === '--print-resource-dir') return { status: 0, stdout: `${resourceDir}\n`, stderr: '' };
      if (args[0] === '--version' && Object.values(paths).includes(command)) return { status: 0, stdout: 'LLVM version 22.1.8\n', stderr: '' };
      return { status: 1, stdout: '', stderr: '该探测不属于短夹具' };
    };
    callback({ fixture, paths, env, resourceDir, resourceLib, legacyLib, spawn, probes });
  } finally {
    for (const key of toolEnvironmentKeys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    assert.ok(fixture.startsWith(`${resolve(repoRoot, 'temp')}${sep}`), '仅清理本次本项目 temp 夹具');
    rmSync(fixture, { recursive: true, force: true });
  }
}

test('Windows 必须使用所选 clang 对应 resource 目录中的 profile 库', windowsOnly, () => {
  withFixture({ resource: true, legacy: false }, ({ env, spawn, resourceLib, probes, paths }) => {
    const selected = llvm.resolveLlvmToolchain({ env, spawn });
    assert.equal(selected.coverageAvailable, true);
    assert.equal(selected.profileLib, resourceLib);
    assert.equal(selected.clangxx, paths.clangxx);
    assert.ok(probes.some(({ command, args }) => command === paths.clangxx && args[0] === '--print-resource-dir'));
    assert.ok(probes.every(({ options }) => options.env === env && options.shell === false && options.timeout > 0));
  });
});

test('resource 库与旧布局同时存在时必须绑定所选 clang 的库', windowsOnly, () => {
  withFixture({ resource: true, legacy: true }, ({ env, spawn, resourceLib }) => {
    assert.equal(llvm.resolveLlvmToolchain({ env, spawn }).profileLib, resourceLib);
  });
});

test('原合法 MSVC profile 库布局必须继续可用', windowsOnly, () => {
  withFixture({ resource: false, legacy: true }, ({ env, spawn, legacyLib }) => {
    const selected = llvm.resolveLlvmToolchain({ env, spawn });
    assert.equal(selected.coverageAvailable, true);
    assert.equal(selected.msvcLibDir, dirname(legacyLib));
    assert.equal(selected.profileLib, legacyLib);
  });
});

test('两种布局均缺 profile 库必须 fail-closed', windowsOnly, () => {
  withFixture({ resource: false, legacy: false }, ({ env, spawn }) => {
    const selected = llvm.resolveLlvmToolchain({ env, spawn });
    assert.equal(selected.coverageAvailable, false);
    assert.ok(selected.missing.some((message) => message.includes('clang_rt.profile-x86_64.lib')));
  });
});

test('Native 覆盖工具摘要必须绑定三工具和实际 profile 库', windowsOnly, () => {
  withFixture({}, ({ env, spawn, paths, resourceLib }) => {
    const collected = llvm.collectNativeCoverageToolchain({ env, spawn });
    assert.deepEqual(Object.keys(collected.inputs).sort(), ['clangxx', 'llvmCov', 'llvmProfdata', 'profileLib']);
    assert.equal(collected.digest, sha256OfCanonicalJson(collected.inputs));
    for (const key of ['clangxx', 'llvmCov', 'llvmProfdata']) {
      assert.equal(collected.inputs[key].path, paths[key]);
      assert.equal(collected.inputs[key].version, 'LLVM version 22.1.8');
      assert.match(collected.inputs[key].rawSha256, /^[0-9a-f]{64}$/u);
    }
    assert.equal(collected.inputs.profileLib.path, resourceLib);
  });
});

test('四项实际文件分别变化必须改变 Native 覆盖工具摘要', windowsOnly, () => {
  withFixture({}, ({ env, spawn, paths, resourceLib }) => {
    const baseline = llvm.collectNativeCoverageToolchain({ env, spawn });
    for (const key of ['clangxx', 'llvmCov', 'llvmProfdata', 'profileLib']) {
      const path = key === 'profileLib' ? resourceLib : paths[key];
      const before = readFileSync(path);
      writeFileSync(path, Buffer.concat([before, Buffer.from([99])]));
      const changed = llvm.collectNativeCoverageToolchain({ env, spawn });
      assert.notEqual(changed.digest, baseline.digest, `${key} raw 变化必须进入冻结摘要`);
      assert.notEqual(changed.inputs[key].rawSha256, baseline.inputs[key].rawSha256);
      writeFileSync(path, before);
    }
  });
});

test('缺库与版本探测失败不得产生 Native 覆盖工具摘要', windowsOnly, () => {
  withFixture({ resource: false }, ({ env, spawn }) => {
    assert.throws(() => llvm.collectNativeCoverageToolchain({ env, spawn }), /不可用|缺|profile/u);
  });
  withFixture({}, ({ env, spawn }) => {
    const failingSpawn = (command, args, options) => args[0] === '--version'
      ? { status: 1, stdout: '', stderr: '版本探测失败' }
      : spawn(command, args, options);
    assert.throws(() => llvm.collectNativeCoverageToolchain({ env, spawn: failingSpawn }), /版本|version/u);
  });
});

test('目录伪装成 profile 库不得进入 Native 覆盖工具摘要', windowsOnly, () => {
  withFixture({ resource: false }, ({ env, spawn, resourceLib }) => {
    mkdirSync(resourceLib, { recursive: true });
    assert.ok(existsSync(resourceLib));
    assert.throws(() => llvm.collectNativeCoverageToolchain({ env, spawn }), /不可用|缺|profile|普通文件/u);
  });
});

for (const [platform, target, relativeLib] of [
  ['linux', 'x86_64-unknown-linux-gnu', 'lib/linux/libclang_rt.profile-x86_64.a'],
  ['darwin', 'arm64-apple-darwin', 'lib/darwin/libclang_rt.profile_osx.a'],
]) {
  test(`${platform} 必须采集所选 clang 实际报告的 profile archive`, () => {
    withFixture({ resource: false }, ({ env, spawn, paths, resourceDir }) => {
      const profileLib = resolve(resourceDir, relativeLib);
      mkdirSync(dirname(profileLib), { recursive: true });
      writeFileSync(profileLib, Buffer.from([16, 17, 18]), { flag: 'wx' });
      const runtimeSpawn = (command, args, options) => {
        if (command === paths.clangxx && args[0] === '-dumpmachine') return { status: 0, stdout: `${target}\n` };
        if (command === paths.clangxx && args[0] === `--print-file-name=${relativeLib.split('/').pop()}`) return { status: 0, stdout: `${profileLib}\n` };
        return spawn(command, args, options);
      };
      const selected = llvm.resolveLlvmToolchain({ env, spawn: runtimeSpawn, platform });
      assert.equal(selected.isWindows, false);
      assert.equal(selected.coverageAvailable, true);
      assert.equal(selected.profileLib, profileLib);
      const collected = llvm.collectNativeCoverageToolchain({ env, spawn: runtimeSpawn, platform });
      assert.equal(collected.inputs.profileLib.path, profileLib);
      assert.equal(collected.digest, sha256OfCanonicalJson(collected.inputs));
    });
  });

  test(`${platform} 未报告实际 profile archive 时必须 fail-closed`, () => {
    withFixture({ resource: false }, ({ env, spawn, paths }) => {
      const runtimeSpawn = (command, args, options) => {
        if (command === paths.clangxx && args[0] === '-dumpmachine') return { status: 0, stdout: `${target}\n` };
        if (command === paths.clangxx && args[0]?.startsWith('--print-file-name=')) return { status: 0, stdout: `${args[0].split('=')[1]}\n` };
        return spawn(command, args, options);
      };
      assert.throws(() => llvm.collectNativeCoverageToolchain({ env, spawn: runtimeSpawn, platform }), /不可用|profile|运行时/u);
    });
  });
}

function createFileLink(target, path, t) {
  try {
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(target, path, 'file');
    return true;
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) throw error;
    t.skip('本机无法创建文件 symlink，未提权或修改系统配置');
    return false;
  }
}

test('已装工具与 profile 的文件 link 必须绑定真实普通目标', windowsOnly, (t) => {
  withFixture({ resource: false }, ({ fixture, env, spawn, paths, resourceLib }) => {
    const executableLink = resolve(dirname(paths.clangxx), 'clang-alias.exe');
    const profileTarget = resolve(fixture, 'profile-target.lib');
    writeFileSync(profileTarget, Buffer.from([19, 20, 21]), { flag: 'wx' });
    if (!createFileLink(paths.clangxx, executableLink, t) || !createFileLink(profileTarget, resourceLib, t)) return;
    const linkedSpawn = (command, args, options) => spawn(command === executableLink ? paths.clangxx : command, args, options);
    const collected = llvm.collectNativeCoverageToolchain({ env: { ...env, CLANG: executableLink }, spawn: linkedSpawn });
    assert.equal(collected.inputs.clangxx.path, realpathSync(paths.clangxx));
    assert.equal(collected.inputs.profileLib.path, realpathSync(profileTarget));
    assert.equal(collected.digest, sha256OfCanonicalJson(collected.inputs));
  });
});

test('悬空、目录与循环 profile link 必须 fail-closed', windowsOnly, (t) => {
  let unavailable = false;
  for (const kind of ['dangling', 'directory', 'cycle']) {
    withFixture({ resource: false }, ({ fixture, env, spawn, resourceLib }) => {
      const target = resolve(fixture, `profile-${kind}`);
      if (kind === 'directory') mkdirSync(target);
      if (!createFileLink(target, resourceLib, t)) { unavailable = true; return; }
      if (kind === 'cycle' && !createFileLink(resourceLib, target, t)) { unavailable = true; return; }
      assert.throws(() => llvm.collectNativeCoverageToolchain({ env, spawn }), /不可用|profile|运行时/u);
    });
    if (unavailable) return;
  }
});
