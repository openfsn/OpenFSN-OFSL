// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// 拆分后 7 单元 Windows Native 扩展接口往返与安全负例测试驱动。
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { resolveOfslOutputLayoutBinding } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { resolveNativeCmakeToolchain } from '../../scripts/native/native-cmake-toolchain.mjs';
import { runCommandResult } from '../framework/run-command.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CRYPTO_UNITS = [
  'crypto_primitives',
  'crypto_symmetric',
  'crypto_asymmetric',
  'crypto_stream',
  'crypto_gm',
  'crypto_pqc',
  'crypto_x509',
];

test('crypto 7 单元 Windows Native 扩展接口往返与安全负例通过', { timeout: 120_000 }, (t) => {
  const tools = resolveNativeTools({ allowMissing: true, activeOnly: true });
  if (!tools?.vcvars) {
    t.skip('当前宿主未配置 MSVC vcvars 工具链，跳过 Windows Native 深度构建与执行');
    return;
  }

  for (const unit of ['crypto_primitives', 'crypto_symmetric', 'crypto_stream', 'crypto_gm', 'crypto_x509']) {
    const p5VectorPath = resolve(repoRoot, `tests/modules/${unit}/vectors/p5-deterministic.json`);
    assert.ok(existsSync(p5VectorPath), `缺少 P5 确定性向量文件: ${p5VectorPath}`);
    const p5Vectors = JSON.parse(readFileSync(p5VectorPath, 'utf8'));
    assert.ok(Array.isArray(p5Vectors) && p5Vectors.length > 0, `${unit} P5 确定性向量为空`);
  }

  const layout = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot });
  const nativeRoot = resolve(layout.paths.libraries, 'native');
  // 7 个 crypto_* 单元未在 openfsn.package.json native.libraryGroups 声明 both，按默认 shared 交付：
  // 消费侧链接 C++ SDK 静态包装与 Core 导入库，运行期加载同目录 Core DLL，不依赖 static 归档。
  const unitLibs = [];
  const unitDlls = [];

  for (const unit of CRYPTO_UNITS) {
    const modDir = resolve(nativeRoot, unit);
    const sdkStaticLib = resolve(modDir, `ofsl_${unit}_cpp_sdk_static.lib`);
    const coreImportLib = resolve(modDir, `ofsl_${unit}.lib`);
    const coreDll = resolve(modDir, `ofsl_${unit}.dll`);
    assert.ok(existsSync(sdkStaticLib), `缺少 ${sdkStaticLib}，请先构建 ${unit} Native 产物`);
    assert.ok(existsSync(coreImportLib), `缺少 ${coreImportLib}`);
    assert.ok(existsSync(coreDll), `缺少 ${coreDll}`);
    unitLibs.push(sdkStaticLib, coreImportLib);
    unitDlls.push(coreDll);
  }

  const toolchain = resolveNativeCmakeToolchain({ vcvars: tools.vcvars, cwd: repoRoot });
  const workDir = mkdtempSync(resolve(repoRoot, 'temp', 'crypto-expansion-native-suite-'));
  writeFileSync(resolve(workDir, 'README.md'), '归属：crypto 7 单元 Windows Native 深度测试临时构建目录；结束自动清理。\n', 'utf8');
  t.after(() => rmSync(workDir, { recursive: true, force: true }));
  for (const dll of unitDlls) copyFileSync(dll, resolve(workDir, dll.split(/[\\/]/u).at(-1)));

  const exePath = resolve(workDir, 'crypto_expansion_native_suite.exe');
  const objPath = resolve(workDir, 'crypto_expansion_native_suite.obj');
  const cppSource = resolve(repoRoot, 'tests/crypto/native/crypto_expansion_native_suite.cpp');
  const sdkIncArgs = CRYPTO_UNITS.map((unit) => `/I${resolve(layout.paths.generated, `cpp_sdk/${unit}`)}`);
  const cApiInc = resolve(repoRoot, 'cpp/c_api');
  const runtimeInc = resolve(repoRoot, 'cpp/runtime');
  const x509TestInc = resolve(repoRoot, 'tests/crypto_x509/native');

  const clArgs = [
    '/nologo',
    '/std:c++20',
    '/EHsc',
    '/O2',
    '/MT',
    '/utf-8',
    '/DWIN32',
    '/D_WINDOWS',
    '/DNDEBUG',
    ...sdkIncArgs,
    `/I${cApiInc}`,
    `/I${runtimeInc}`,
    `/I${x509TestInc}`,
    cppSource,
    `/Fo${objPath}`,
    `/Fe${exePath}`,
    '/link',
    '/machine:x64',
    ...unitLibs,
  ];

  const compileRes = runCommandResult(toolchain.compiler, clArgs, {
    cwd: repoRoot,
    env: toolchain.executionEnvironment,
    timeout: 60_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  assert.equal(compileRes.status, 0, `MSVC 编译链接失败:\n${compileRes.stdout}\n${compileRes.stderr}`);
  assert.ok(existsSync(exePath), '未生成测试可执行文件');

  const runRes = runCommandResult(exePath, [], {
    cwd: workDir,
    timeout: 60_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  assert.equal(runRes.status, 0, `crypto 扩展 Native 测试运行失败 (status=${runRes.status}):\n${runRes.stdout}\n${runRes.stderr}`);
  assert.match(runRes.stdout, /OK: CSPRNG 与流式 Hash\/HMAC\/AEAD 验证通过/);
  assert.match(runRes.stdout, /OK: MAC\/GM\/PQC\/Modern\/KDF 全域正反例验证通过/);
  assert.match(runRes.stdout, /OK: X\.509 全部 8 个接口及安全负例验证通过/);
  assert.match(runRes.stdout, /CRYPTO_EXPANSION_NATIVE_SUITE=passed/);
});
