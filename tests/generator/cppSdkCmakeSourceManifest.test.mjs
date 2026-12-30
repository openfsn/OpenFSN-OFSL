import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { cleanupRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');

function write(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf8');
}

function writeManifest(manifestPath, sources = ['Server.cpp', 'Server.part-001.cpp', 'Server.part-000.cpp']) {
  write(manifestPath, `${JSON.stringify({
    format: 'ofsl.cpp-sdk-sources.v1',
    module: 'network_server',
    surface: 'Server',
    sources,
    privateSupport: ['Server.support.hpp', 'Server.support.part-000.inc'],
  }, null, 2)}\n`);
}

function runCmake(fixtureRoot, runnerPath) {
  return spawnSync(resolveCmakeTools().cmake, ['-P', runnerPath], {
    cwd: fixtureRoot,
    encoding: 'utf8',
    windowsHide: true,
  });
}

test('CMake 仅按 sources.json 顺序消费 C++ SDK parts，并拒绝 missing/stale/oversized', (t) => {
  const tempParent = resolve(repoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const fixtureRoot = mkdtempSync(resolve(tempParent, 'cpp-sdk-cmake-source-manifest-'));
  t.after(() => cleanupRepoTempDir(repoRoot, fixtureRoot));
  write(resolve(fixtureRoot, 'README.md'), '# C++ SDK CMake manifest 测试夹具\n\n本目录由 cppSdkCmakeSourceManifest.test.mjs 独占创建，测试结束仅清理本目录。\n');
  const sdkRoot = resolve(fixtureRoot, 'dist', 'cpp_sdk', 'network_server');
  const manifestPath = resolve(sdkRoot, 'Server.sources.json');
  const runnerPath = resolve(fixtureRoot, 'check.cmake');
  for (const name of ['Server.cpp', 'Server.part-000.cpp', 'Server.part-001.cpp', 'Server.support.hpp', 'Server.support.part-000.inc']) {
    write(resolve(sdkRoot, name), `${name}\n`);
  }
  writeManifest(manifestPath);
  write(runnerPath, `
set(OFSL_ROOT "${repoRoot.replaceAll('\\', '/')}")
set(OFSL_GENERATED_OUTPUT_ROOT "${resolve(fixtureRoot, 'dist').replaceAll('\\', '/')}")
include("${resolve(repoRoot, 'cmake', 'ofsl-module.cmake').replaceAll('\\', '/')}")
ofsl_collect_cpp_sdk_manifest_sources(network_server Server sources)
message(STATUS "SOURCES=\${sources}")
`);

  const valid = runCmake(fixtureRoot, runnerPath);
  assert.equal(valid.status, 0, `${valid.stdout}\n${valid.stderr}`);
  const output = `${valid.stdout}\n${valid.stderr}`.replaceAll('\\', '/');
  assert.match(output, /SOURCES=.*Server\.cpp;.*Server\.part-001\.cpp;.*Server\.part-000\.cpp/u);

  rmSync(resolve(sdkRoot, 'Server.part-001.cpp'));
  const missing = runCmake(fixtureRoot, runnerPath);
  assert.notEqual(missing.status, 0);
  assert.match(`${missing.stdout}\n${missing.stderr}`, /missing|not a regular file/i);
  write(resolve(sdkRoot, 'Server.part-001.cpp'), 'part\n');

  write(resolve(sdkRoot, 'Server.part-999.cpp'), 'stale\n');
  const stale = runCmake(fixtureRoot, runnerPath);
  assert.notEqual(stale.status, 0);
  assert.match(`${stale.stdout}\n${stale.stderr}`, /stale C\+\+ SDK part/u);
  rmSync(resolve(sdkRoot, 'Server.part-999.cpp'));

  write(resolve(sdkRoot, 'Server.part-001.cpp'), 'x'.repeat(40_000));
  const oversized = runCmake(fixtureRoot, runnerPath);
  assert.notEqual(oversized.status, 0);
  assert.match(`${oversized.stdout}\n${oversized.stderr}`, /exceeds 40000 bytes/u);

  const cmakeSource = readFileSync(resolve(repoRoot, 'cmake', 'ofsl-module.cmake'), 'utf8');
  const collector = cmakeSource.match(/function\(ofsl_collect_cpp_sdk_manifest_sources[\s\S]*?endfunction\(\)/u)?.[0] ?? '';
  assert.doesNotMatch(collector, /file\(GLOB/u, 'CMake 不得用 glob 决定 source 或 stale 校验');
});
