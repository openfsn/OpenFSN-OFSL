import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  resolveEmscriptenLayout,
  resolveEmscriptenToolchain,
  resolveVisualStudioCmakePath,
} from '../../scripts/cmake/resolve-cmake-tools.mjs';

test('VS vcvars 路径可机械推导同一安装的 bundled CMake', () => {
  const vcvars = resolve('C:/VS/2022/Professional/VC/Auxiliary/Build/vcvars64.bat');
  assert.equal(
    resolveVisualStudioCmakePath(vcvars),
    resolve('C:/VS/2022/Professional/Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe'),
  );
  assert.equal(resolveVisualStudioCmakePath(null), null);
});

test('外部 EMSDK/EMCC/EMXX 可提供 Emscripten CMake toolchain，不依赖 checkout build/emsdk', () => {
  const repoRoot = resolve('D:/repo/ofsl');
  const externalEmsdk = resolve('D:/tools/emsdk-6.0.1');
  const externalEmscripten = resolve(externalEmsdk, 'upstream', 'emscripten');
  const toolchainFile = resolve(externalEmscripten, 'cmake', 'Modules', 'Platform', 'Emscripten.cmake');
  const existing = new Set([
    externalEmsdk,
    externalEmscripten,
    toolchainFile,
    resolve(externalEmscripten, 'emcc.exe'),
    resolve(externalEmscripten, 'em++.exe'),
  ]);

  const layout = resolveEmscriptenLayout({
    repoRoot,
    platform: 'win32',
    env: {
      EMSDK: externalEmsdk,
      EMCC: resolve(externalEmscripten, 'emcc.exe'),
      EMXX: resolve(externalEmscripten, 'em++.exe'),
    },
    exists: (path) => existing.has(resolve(path)),
  });

  assert.equal(layout.emsdk, externalEmsdk);
  assert.equal(layout.emscripten, externalEmscripten);
  assert.equal(layout.toolchainFile, toolchainFile);
});

test('本地 emsdk 目录残缺时，toolchain 与 EMSDK 根目录必须同源选择外部安装', () => {
  const repoRoot = resolve('D:/repo/ofsl');
  const localEmsdk = resolve(repoRoot, 'build', 'emsdk');
  const externalEmsdk = resolve('D:/tools/emsdk-6.0.1');
  const externalEmscripten = resolve(externalEmsdk, 'upstream', 'emscripten');
  const toolchainFile = resolve(externalEmscripten, 'cmake', 'Modules', 'Platform', 'Emscripten.cmake');
  const existing = new Set([
    localEmsdk,
    externalEmsdk,
    externalEmscripten,
    toolchainFile,
  ]);

  const layout = resolveEmscriptenLayout({
    repoRoot,
    platform: 'win32',
    env: { EMSDK: externalEmsdk },
    exists: (path) => existing.has(resolve(path)),
  });

  assert.equal(layout.emsdk, externalEmsdk);
  assert.equal(layout.emscripten, externalEmscripten);
  assert.equal(layout.toolchainFile, toolchainFile);
});

test('显式外部 EMSDK/EMCC/EMXX 必须整体覆盖完整本地 toolchain', () => {
  const repoRoot = resolve('D:/repo/ofsl');
  const localEmsdk = resolve(repoRoot, 'build', 'emsdk');
  const localEmscripten = resolve(localEmsdk, 'upstream', 'emscripten');
  const externalEmsdk = resolve('D:/tools/emsdk-6.0.1');
  const externalEmscripten = resolve(externalEmsdk, 'upstream', 'emscripten');
  const externalToolchainFile = resolve(externalEmscripten, 'cmake', 'Modules', 'Platform', 'Emscripten.cmake');
  const existing = new Set([
    localEmsdk,
    localEmscripten,
    resolve(localEmscripten, 'cmake', 'Modules', 'Platform', 'Emscripten.cmake'),
    externalEmsdk,
    externalEmscripten,
    externalToolchainFile,
    resolve(externalEmscripten, 'emcc.exe'),
    resolve(externalEmscripten, 'em++.exe'),
  ]);

  const layout = resolveEmscriptenLayout({
    repoRoot,
    platform: 'win32',
    env: {
      EMSDK: externalEmsdk,
      EMCC: resolve(externalEmscripten, 'emcc.exe'),
      EMXX: resolve(externalEmscripten, 'em++.exe'),
    },
    exists: (path) => existing.has(resolve(path)),
  });

  assert.equal(layout.emsdk, externalEmsdk);
  assert.equal(layout.emscripten, externalEmscripten);
  assert.equal(layout.toolchainFile, externalToolchainFile);
});

test('EMCC/EMXX 根目录 wrapper 优先于默认编译器并保持同一受管 root', () => {
  const repoRoot = resolve('D:/repo/ofsl');
  const externalEmsdk = resolve('D:/tools/emsdk-6.0.1');
  const externalEmscripten = resolve(externalEmsdk, 'upstream', 'emscripten');
  const toolchainFile = resolve(externalEmscripten, 'cmake', 'Modules', 'Platform', 'Emscripten.cmake');
  const emccWrapper = resolve(externalEmsdk, 'emcc-relocated.cmd');
  const emxxWrapper = resolve(externalEmsdk, 'emxx-relocated.cmd');
  const existing = new Set([
    externalEmsdk,
    externalEmscripten,
    toolchainFile,
    emccWrapper,
    emxxWrapper,
  ]);
  const probes = [];

  const toolchain = resolveEmscriptenToolchain({
    repoRoot,
    platform: 'win32',
    env: { EMSDK: externalEmsdk, EMCC: emccWrapper, EMXX: emxxWrapper },
    exists: (path) => existing.has(resolve(path)),
    probeExecutable: (command, args, env) => {
      probes.push({ command, args, env });
      return command === emccWrapper || command === emxxWrapper;
    },
  });

  assert.equal(toolchain.emsdk, externalEmsdk);
  assert.equal(toolchain.emcc, emccWrapper);
  assert.equal(toolchain.emxx, emxxWrapper);
  assert.deepEqual(probes.map(({ command }) => command), [emccWrapper, emxxWrapper]);
});

test('显式编译器只能位于 EMSDK 根或 upstream/emscripten，其他路径必须 fail-closed', () => {
  const repoRoot = resolve('D:/repo/ofsl');
  const externalEmsdk = resolve('D:/tools/emsdk-6.0.1');
  const externalEmscripten = resolve(externalEmsdk, 'upstream', 'emscripten');
  const misplacedEmcc = resolve(externalEmsdk, 'wrappers', 'emcc.cmd');
  const emxxWrapper = resolve(externalEmsdk, 'emxx-relocated.cmd');
  const existing = new Set([
    externalEmsdk,
    externalEmscripten,
    resolve(externalEmscripten, 'cmake', 'Modules', 'Platform', 'Emscripten.cmake'),
    misplacedEmcc,
    emxxWrapper,
  ]);

  assert.throws(
    () => resolveEmscriptenLayout({
      repoRoot,
      platform: 'win32',
      env: { EMSDK: externalEmsdk, EMCC: misplacedEmcc, EMXX: emxxWrapper },
      exists: (path) => existing.has(resolve(path)),
    }),
    /EMCC|EMSDK|upstream|root/i,
  );
});

test('显式 EMSDK 与 EMCC/EMXX 不同源必须 fail-closed', () => {
  const repoRoot = resolve('D:/repo/ofsl');
  const externalEmsdk = resolve('D:/tools/emsdk-6.0.1');
  const externalEmscripten = resolve(externalEmsdk, 'upstream', 'emscripten');
  const otherEmscripten = resolve('D:/tools/emsdk-other/upstream/emscripten');
  const existing = new Set([
    externalEmsdk,
    externalEmscripten,
    resolve(externalEmscripten, 'cmake', 'Modules', 'Platform', 'Emscripten.cmake'),
    otherEmscripten,
    resolve(otherEmscripten, 'emcc.exe'),
    resolve(otherEmscripten, 'em++.exe'),
  ]);

  assert.throws(
    () => resolveEmscriptenLayout({
      repoRoot,
      platform: 'win32',
      env: {
        EMSDK: externalEmsdk,
        EMCC: resolve(otherEmscripten, 'emcc.exe'),
        EMXX: resolve(otherEmscripten, 'em++.exe'),
      },
      exists: (path) => existing.has(resolve(path)),
    }),
    /EMCC|EMXX|same|同源|EMSDK/,
  );
});

test('显式 EMSDK 缺少自身 Emscripten.cmake 时不得回退 checkout toolchain', () => {
  const repoRoot = resolve('D:/repo/ofsl');
  const localEmsdk = resolve(repoRoot, 'build', 'emsdk');
  const localEmscripten = resolve(localEmsdk, 'upstream', 'emscripten');
  const externalEmsdk = resolve('D:/tools/emsdk-6.0.1');
  const externalEmscripten = resolve(externalEmsdk, 'upstream', 'emscripten');
  const existing = new Set([
    localEmsdk,
    localEmscripten,
    resolve(localEmscripten, 'cmake', 'Modules', 'Platform', 'Emscripten.cmake'),
    externalEmsdk,
    externalEmscripten,
    resolve(externalEmscripten, 'emcc.exe'),
    resolve(externalEmscripten, 'em++.exe'),
  ]);

  assert.throws(
    () => resolveEmscriptenLayout({
      repoRoot,
      platform: 'win32',
      env: {
        EMSDK: externalEmsdk,
        EMCC: resolve(externalEmscripten, 'emcc.exe'),
        EMXX: resolve(externalEmscripten, 'em++.exe'),
      },
      exists: (path) => existing.has(resolve(path)),
    }),
    /Emscripten\.cmake/i,
  );
});

test('checkout local build/emsdk 完整时仍可作为本地 toolchain', () => {
  const repoRoot = resolve('D:/repo/ofsl');
  const localEmsdk = resolve(repoRoot, 'build', 'emsdk');
  const localEmscripten = resolve(localEmsdk, 'upstream', 'emscripten');
  const toolchainFile = resolve(localEmscripten, 'cmake', 'Modules', 'Platform', 'Emscripten.cmake');
  const existing = new Set([
    localEmsdk,
    localEmscripten,
    toolchainFile,
  ]);

  const layout = resolveEmscriptenLayout({
    repoRoot,
    platform: 'win32',
    env: {},
    exists: (path) => existing.has(resolve(path)),
  });

  assert.equal(layout.emsdk, localEmsdk);
  assert.equal(layout.emscripten, localEmscripten);
  assert.equal(layout.toolchainFile, toolchainFile);
});

test('resolveEmscriptenToolchain 使用注入环境探测 Windows .exe', () => {
  const repoRoot = resolve('D:/repo/ofsl');
  const externalEmsdk = resolve('D:/tools/emsdk-6.0.1');
  const externalEmscripten = resolve(externalEmsdk, 'upstream', 'emscripten');
  const externalNode = resolve(externalEmsdk, 'node', '22.16.0_64bit', 'bin', 'node.exe');
  const externalPython = resolve(externalEmsdk, 'python', '3.13.3_64bit', 'python.exe');
  const toolchainFile = resolve(externalEmscripten, 'cmake', 'Modules', 'Platform', 'Emscripten.cmake');
  const emcc = resolve(externalEmscripten, 'emcc.exe');
  const emxx = resolve(externalEmscripten, 'em++.exe');
  const existing = new Set([
    externalEmsdk,
    externalEmscripten,
    externalNode,
    externalPython,
    toolchainFile,
    emcc,
    emxx,
  ]);
  const probeEnvironments = [];

  const toolchain = resolveEmscriptenToolchain({
    repoRoot,
    platform: 'win32',
    env: {
      Path: 'D:/stale/path',
      EMSDK: externalEmsdk,
      EMCC: emcc,
      EMXX: emxx,
      EMSDK_PYTHON: 'D:/stale/emsdk/python.exe',
    },
    exists: (path) => existing.has(resolve(path)),
    probeExecutable: (command, args, env) => {
      probeEnvironments.push({ command, args, env });
      return command === emcc || command === emxx;
    },
  });

  assert.equal(toolchain.emsdk, externalEmsdk);
  assert.equal(toolchain.emcc, emcc);
  assert.equal(toolchain.emxx, emxx);
  assert.equal(toolchain.toolchainFile, toolchainFile);
  assert.equal(probeEnvironments.length, 2);
  for (const probe of probeEnvironments) {
    assert.equal(probe.env.EMSDK, externalEmsdk);
    assert.equal(probe.env.EMSDK_PYTHON, externalPython);
    assert.ok(probe.env.PATH.startsWith(`${externalEmsdk};${externalEmscripten};`));
    assert.ok(probe.env.PATH.includes('D:/stale/path'));
    assert.deepEqual(Object.keys(probe.env).filter((key) => key.toUpperCase() === 'PATH'), ['PATH']);
  }
});
