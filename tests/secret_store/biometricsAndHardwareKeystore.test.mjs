// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// device_biometrics 与 hardware_keystore 实机全链路密码学闭环、权限隔离、静态零共享审计与 1600 次并发压测。
import assert from 'node:assert/strict';
import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveNativeCmakeToolchain } from '../../scripts/native/native-cmake-toolchain.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function currentTarget() {
  if (process.platform === 'win32') return 'windows-x64';
  if (process.platform === 'linux') return 'linux-x64';
  return null;
}

function collectFilesRecursive(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectFilesRecursive(full, out);
    else out.push(full);
  }
  return out;
}

// 在当前目标 dist 构建槽（或显式指定的 OFSL_BOTAN_BUILD_ROOT）中定位已编译的 vendored Botan 静态库与公开头文件目录。
function findBuiltBotan(target) {
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: target });
  const candidateRoots = [
    process.env.OFSL_BOTAN_BUILD_ROOT ? resolve(process.env.OFSL_BOTAN_BUILD_ROOT) : null,
    resolve(layout.paths.runRoot, 'build'),
  ].filter(Boolean);
  const libNames = process.platform === 'win32'
    ? ['botan.lib', 'botan-3.lib']
    : ['libbotan.a', 'libbotan-3.a', 'botan.lib'];

  for (const buildRoot of candidateRoots) {
    if (!existsSync(buildRoot)) continue;
    for (const entry of readdirSync(buildRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const botanDir = resolve(buildRoot, entry.name, 'third_party', 'botan');
      const incDir = resolve(botanDir, 'build', 'include', 'public');
      if (!existsSync(incDir)) continue;
      for (const libName of libNames) {
        const libPath = resolve(botanDir, libName);
        if (existsSync(libPath)) {
          return { libPath, includeDir: incDir };
        }
      }
    }
  }
  return null;
}

test('静态审计：device_biometrics 与 hardware_keystore 与旧 SecretStore 零共享且 6 宿主 PAL 完整', () => {
  const checkedDirs = [
    resolve(repoRoot, 'cpp/core/device_biometrics'),
    resolve(repoRoot, 'cpp/pal/device_biometrics'),
    resolve(repoRoot, 'cpp/core/hardware_keystore'),
    resolve(repoRoot, 'cpp/pal/hardware_keystore'),
  ];
  const forbiddenPatterns = [
    /\bsecret_store\b/i,
    /\bSecretStore\b/,
    /\bofsn_secret_store\b/i,
  ];

  let scannedCount = 0;
  for (const dir of checkedDirs) {
    for (const filePath of collectFilesRecursive(dir)) {
      if (!/\.(?:h|hpp|cpp|c)$/i.test(filePath)) continue;
      scannedCount += 1;
      const text = readFileSync(filePath, 'utf8');
      for (const pat of forbiddenPatterns) {
        assert.equal(
          pat.test(text),
          false,
          `禁止引用旧 SecretStore 符号或头（零共享句柄红线）：${filePath} 命中 ${pat}`,
        );
      }
    }
  }
  assert.ok(scannedCount >= 18, `应至少审计 18 个 Core/PAL 源文件，实际 ${scannedCount}`);

  // 核验 hardware_keystore 使用独立 L0 代际句柄表（SlotBits=14U）与 Botan 敏感内存清零。
  const ksCore = readFileSync(
    resolve(repoRoot, 'cpp/core/hardware_keystore/hardware_keystore_core.cpp'),
    'utf8',
  );
  assert.match(ksCore, /kHandleSlotBits\s*=\s*14U/u, 'hardware_keystore 须使用 14 位槽宽代际句柄表');
  assert.match(
    ksCore,
    /GenerationalHandleTable<std::shared_ptr<KeySlot>,\s*kHandleSlotBits>/u,
    'hardware_keystore 须使用独立 GenerationalHandleTable<std::shared_ptr<KeySlot>, 14U>',
  );
  assert.match(ksCore, /Botan::secure_scrub_memory/u, 'hardware_keystore 销毁/删除路径须执行 Botan 内存清零');

  // 核验 6 宿主 PAL 均完整存在且 WASM ownerCleanup 返回 OFSN_OK。
  const hosts = ['windows', 'linux', 'macos', 'android', 'ios', 'wasm'];
  for (const host of hosts) {
    assert.equal(
      existsSync(resolve(repoRoot, `cpp/pal/device_biometrics/${host}/device_biometrics_${host}.cpp`)),
      true,
      `缺少 device_biometrics ${host} PAL`,
    );
    assert.equal(
      existsSync(resolve(repoRoot, `cpp/pal/hardware_keystore/${host}/hardware_keystore_${host}.cpp`)),
      true,
      `缺少 hardware_keystore ${host} PAL`,
    );
  }
  const wasmKsPal = readFileSync(
    resolve(repoRoot, 'cpp/pal/hardware_keystore/wasm/hardware_keystore_wasm.cpp'),
    'utf8',
  );
  assert.match(wasmKsPal, /WEB_SESSION_NON_EXPORTABLE/u, 'WASM PAL 须诚实标记会话级不可导出存储类别');
  assert.match(wasmKsPal, /pal_owner_cleanup[\s\S]*return OFSN_OK;/u, 'WASM PAL ownerCleanup 须返回 OFSN_OK');
});

test('实机密码学闭环：hardware_keystore + device_biometrics 链接 ofsl_botan 验收与 1600 次并发压测', {
  skip: currentTarget() === null,
  timeout: 360_000,
}, async (t) => {
  const target = currentTarget();
  const botan = findBuiltBotan(target);
  assert.ok(
    botan !== null,
    `未在 dist/${target} 下找到已构建的 vendored Botan 静态库；请先执行单模块构建初始化 Botan 缓存`,
  );

  const workDir = mkRepoTempDir(repoRoot, ['secret-store-biometrics-keystore'], 'suite');
  writeFileSync(
    join(workDir, 'README.md'),
    '# device_biometrics 与 hardware_keystore 实机验收临时目录\n\n归属：biometricsAndHardwareKeystore.test.mjs；测试结束自动清理。\n',
    'utf8',
  );

  try {
    // 1. 通过正式 Generator 生成两单元 C ABI 胶水，确保 Core 头文件与生成层 100% 编译对齐。
    const genRoot = join(workDir, 'gen');
    mkdirSync(genRoot, { recursive: true });
    const genResult = runGenerator({
      moduleNames: ['device_biometrics', 'hardware_keystore'],
      outputRoot: workDir,
      generatedRoot: genRoot,
      outputTarget: target,
    });
    assert.deepEqual(
      genResult.failures,
      [],
      `Generator 生成 C ABI 胶水失败：${genResult.failures.join('\n')}`,
    );

    const genBioCApi = resolve(genRoot, 'cpp/device_biometrics/device_biometrics_c_api.cpp');
    const genKsCApi = resolve(genRoot, 'cpp/hardware_keystore/hardware_keystore_c_api.cpp');
    assert.equal(existsSync(genBioCApi), true, `缺少生成的 ${genBioCApi}`);
    assert.equal(existsSync(genKsCApi), true, `缺少生成的 ${genKsCApi}`);

    const palHost = process.platform === 'win32' ? 'windows' : 'linux';
    const sources = [
      resolve(repoRoot, 'tests/secret_store/native/biometrics_hardware_keystore_suite.cpp'),
      resolve(repoRoot, 'cpp/core/device_biometrics/device_biometrics_core.cpp'),
      resolve(repoRoot, `cpp/pal/device_biometrics/${palHost}/device_biometrics_${palHost}.cpp`),
      genBioCApi,
      resolve(repoRoot, 'cpp/core/hardware_keystore/hardware_keystore_core.cpp'),
      resolve(repoRoot, `cpp/pal/hardware_keystore/${palHost}/hardware_keystore_${palHost}.cpp`),
      genKsCApi,
      resolve(repoRoot, 'cpp/runtime/ofsn_authority.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_authority_tokens.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_authority_operations.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_authority_database.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_policy.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_policy_database.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_policy_json.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_policy_model.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_platform_policy.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_policy_host.cpp'),
      resolve(repoRoot, 'cpp/pal/filesystem/filesystem_provider.cpp'),
      resolve(repoRoot, `cpp/pal/filesystem/filesystem_provider_${palHost}.cpp`),
      resolve(repoRoot, 'cpp/runtime/ofsn_context.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_debug.cpp'),
    ];

    const includeDirs = [
      resolve(repoRoot, 'cpp/c_api'),
      resolve(repoRoot, 'cpp/runtime'),
      resolve(repoRoot, 'cpp/core/ofstd'),
      resolve(repoRoot, 'cpp/core/device_biometrics'),
      resolve(repoRoot, 'cpp/core/hardware_keystore'),
      resolve(genRoot, 'cpp/device_biometrics'),
      resolve(genRoot, 'cpp/hardware_keystore'),
      botan.includeDir,
    ];

    const exportJsonPath = join(workDir, 'cross_verify.json');
    const keystoreDir = join(workDir, 'isolated_keystore');
    const persistDir = join(workDir, 'isolated_persist_keystore');
    mkdirSync(keystoreDir, { recursive: true });
    mkdirSync(persistDir, { recursive: true });
    const phase1JsonPath = join(workDir, 'persist_phase1.json');
    const phase2JsonPath = join(workDir, 'persist_phase2.json');

    let run;
    let exePath;
    let runEnv;
    if (process.platform === 'win32') {
      const tools = resolveNativeTools();
      const toolchain = resolveNativeCmakeToolchain({ vcvars: tools.vcvars, cwd: repoRoot });
      exePath = join(workDir, 'biometrics_hardware_keystore_suite.exe');
      const objDir = join(workDir, 'obj');
      mkdirSync(objDir, { recursive: true });
      const compileArgs = [
        '/nologo', '/std:c++20', '/EHsc', '/O2', '/MT', '/utf-8', '/DNOMINMAX',
        ...includeDirs.map((dir) => `/I${dir}`),
        ...sources,
        `/Fo${objDir}\\`,
        `/Fe${exePath}`,
        '/link',
        botan.libPath,
        'bcrypt.lib',
        'advapi32.lib',
        'user32.lib',
        'crypt32.lib',
        'ws2_32.lib',
      ];
      const compile = runTestProcess(toolchain.compiler, compileArgs, {
        cwd: repoRoot,
        env: toolchain.executionEnvironment,
        encoding: 'utf8',
        timeout: 180_000,
      });
      assert.equal(compile.error, undefined, `编译 Native 验收套件异常：${compile.error?.message}`);
      assert.equal(
        compile.status,
        0,
        `编译 Native 验收套件失败：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`,
      );

      runEnv = { ...toolchain.executionEnvironment, OFSL_HARDWARE_KEYSTORE_DIR: keystoreDir };
      run = runTestProcess(exePath, [exportJsonPath], {
        cwd: workDir,
        env: runEnv,
        encoding: 'utf8',
        timeout: 240_000,
      });
    } else {
      // 非 Windows（含 WSL2 DrvFs）通过标准 CMake 并行构建编链，复用唯一受控 runTestProcess 入口并避免串行编译超时。
      const cmakeDir = join(workDir, 'cmake-src');
      const buildDir = join(workDir, 'cmake-build');
      mkdirSync(cmakeDir, { recursive: true });
      const quoteCmake = (p) => `"${p.replaceAll('\\', '/')}"`;
      const cmakeLists = [
        'cmake_minimum_required(VERSION 3.16)',
        'project(biometrics_hardware_keystore_suite LANGUAGES CXX)',
        'set(CMAKE_CXX_STANDARD 20)',
        'set(CMAKE_CXX_STANDARD_REQUIRED ON)',
        'add_executable(biometrics_hardware_keystore_suite',
        ...sources.map((src) => `  ${quoteCmake(src)}`),
        ')',
        'target_include_directories(biometrics_hardware_keystore_suite PRIVATE',
        ...includeDirs.map((dir) => `  ${quoteCmake(dir)}`),
        ')',
        'target_compile_options(biometrics_hardware_keystore_suite PRIVATE -O1 -pipe -pthread)',
        `target_link_libraries(biometrics_hardware_keystore_suite PRIVATE ${quoteCmake(botan.libPath)} dl pthread)`,
        '',
      ].join('\n');
      writeFileSync(join(cmakeDir, 'CMakeLists.txt'), cmakeLists, 'utf8');

      const ninjaProbe = runTestProcess('ninja', ['--version'], { cwd: repoRoot, encoding: 'utf8', timeout: 10_000 });
      const configureArgs = ['-S', cmakeDir, '-B', buildDir];
      if (!ninjaProbe.error && ninjaProbe.status === 0) {
        configureArgs.push('-G', 'Ninja');
      }
      const configure = runTestProcess('cmake', configureArgs, {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 120_000,
      });
      assert.equal(configure.error, undefined, `配置 Native 验收套件异常：${configure.error?.message}`);
      assert.equal(
        configure.status,
        0,
        `配置 Native 验收套件失败：\n${configure.stdout ?? ''}\n${configure.stderr ?? ''}`,
      );

      const parallelJobs = String(Math.min(Math.max(availableParallelism(), 2), 6));
      const compile = runTestProcess('cmake', ['--build', buildDir, '--parallel', parallelJobs], {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 240_000,
      });
      assert.equal(compile.error, undefined, `编译 Native 验收套件异常：${compile.error?.message}`);
      assert.equal(
        compile.status,
        0,
        `编译 Native 验收套件失败：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`,
      );

      exePath = join(buildDir, 'biometrics_hardware_keystore_suite');
      runEnv = { ...process.env, OFSL_HARDWARE_KEYSTORE_DIR: keystoreDir };
      run = runTestProcess(exePath, [exportJsonPath], {
        cwd: workDir,
        env: runEnv,
        encoding: 'utf8',
        timeout: 240_000,
      });
    }

    assert.equal(run.error, undefined, `运行 Native 验收套件异常：${run.error?.message}`);
    assert.equal(
      run.status,
      0,
      `运行 Native 验收套件失败：\n${run.stdout ?? ''}\n${run.stderr ?? ''}`,
    );
    assert.match(
      run.stdout ?? '',
      /BIOMETRICS_AND_HARDWARE_KEYSTORE_CLOSURE_OK total_concurrent=1600/u,
      `未命中并发压测通过标记：${run.stdout ?? ''}`,
    );
    for (const line of (run.stdout ?? '').split(/\r?\n/u)) {
      if (line.startsWith('[HWKS_PROBES]') || line.startsWith('[BIO_CAPS]') || line.startsWith('BIOMETRICS_AND_HARDWARE_KEYSTORE_CLOSURE_OK')) {
        t.diagnostic(line);
      }
    }

    // 2. 使用 Node.js 原生 node:crypto 独立二次验真 C++ Core 产出的真实 ECDSA P-256 与 Ed25519 签名。
    const exported = JSON.parse(readFileSync(exportJsonPath, 'utf8'));
    const payloadBuf = Buffer.from(exported.payload, 'utf8');
    const tamperedBuf = Buffer.from(payloadBuf);
    tamperedBuf[0] ^= 0x01;

    const ecPubKey = createPublicKey({
      key: Buffer.from(exported.ecSpki, 'base64'),
      format: 'der',
      type: 'spki',
    });
    const ecSigBuf = Buffer.from(exported.ecSigHex, 'hex');
    assert.equal(cryptoVerify('sha256', payloadBuf, ecPubKey, ecSigBuf), true, 'Node crypto 验真 ECDSA P-256 应通过');
    assert.equal(cryptoVerify('sha256', tamperedBuf, ecPubKey, ecSigBuf), false, 'Node crypto 篡改载荷 ECDSA 必败');

    const edPubKey = createPublicKey({
      key: Buffer.from(exported.edSpki, 'base64'),
      format: 'der',
      type: 'spki',
    });
    const edSigBuf = Buffer.from(exported.edSigHex, 'hex');
    assert.equal(cryptoVerify(null, payloadBuf, edPubKey, edSigBuf), true, 'Node crypto 验真 Ed25519 应通过');
    assert.equal(cryptoVerify(null, tamperedBuf, edPubKey, edSigBuf), false, 'Node crypto 篡改载荷 Ed25519 必败');

    // 3. 真实跨进程持久化验收：进程 1 generateKey + sign(1) + ownerCleanup 退出 -> 进程 2 openKey 恢复 + sign(2) + PRINCIPAL_MISMATCH + deleteKey 彻底清除。
    const persistEnv = { ...runEnv, OFSL_HARDWARE_KEYSTORE_DIR: persistDir };
    const p1 = runTestProcess(exePath, ['--persist-phase1', phase1JsonPath], {
      cwd: workDir,
      env: persistEnv,
      encoding: 'utf8',
      timeout: 60_000,
    });
    assert.equal(p1.status, 0, `跨进程持久化阶段 1 失败：\n${p1.stdout ?? ''}\n${p1.stderr ?? ''}`);
    assert.match(p1.stdout ?? '', /PERSIST_PHASE1_OK/u);

    const filesAfterP1 = readdirSync(persistDir);
    assert.ok(filesAfterP1.length >= 2, `阶段 1 退出后持久化目录应留存元数据与密文，实际 ${filesAfterP1.length} 项`);

    const p2 = runTestProcess(exePath, ['--persist-phase2', phase1JsonPath, phase2JsonPath], {
      cwd: workDir,
      env: persistEnv,
      encoding: 'utf8',
      timeout: 60_000,
    });
    assert.equal(p2.status, 0, `跨进程持久化阶段 2 失败：\n${p2.stdout ?? ''}\n${p2.stderr ?? ''}`);
    assert.match(p2.stdout ?? '', /PERSIST_PHASE2_OK/u);
    t.diagnostic((p1.stdout ?? '').trim());
    t.diagnostic((p2.stdout ?? '').trim());

    const p2Data = JSON.parse(readFileSync(phase2JsonPath, 'utf8'));
    if (process.platform === 'win32') {
      assert.ok(
        p2Data.ecProtectionLevel === 2 || p2Data.ecProtectionLevel === 3,
        `Windows 跨进程 ECDSA 保护等级须为 OS_KEYSTORE(2) 或 TPM_OR_TEE(3)，实际 ${p2Data.ecProtectionLevel}`,
      );
      assert.equal(
        p2Data.edProtectionLevel,
        2,
        `Windows 跨进程 ED25519 保护等级须为 OS_KEYSTORE(2)，实际 ${p2Data.edProtectionLevel}`,
      );
    }

    const pEcPub = createPublicKey({ key: Buffer.from(p2Data.ecSpki, 'base64'), format: 'der', type: 'spki' });
    const pEdPub = createPublicKey({ key: Buffer.from(p2Data.edSpki, 'base64'), format: 'der', type: 'spki' });
    assert.equal(cryptoVerify('sha256', Buffer.from(p2Data.payload1, 'utf8'), pEcPub, Buffer.from(p2Data.ecSig1, 'hex')), true, 'Node crypto 验真进程 1 ECDSA 跨进程签名');
    assert.equal(cryptoVerify('sha256', Buffer.from(p2Data.payload2, 'utf8'), pEcPub, Buffer.from(p2Data.ecSig2, 'hex')), true, 'Node crypto 验真进程 2 ECDSA 跨进程签名');
    assert.equal(cryptoVerify(null, Buffer.from(p2Data.payload1, 'utf8'), pEdPub, Buffer.from(p2Data.edSig1, 'hex')), true, 'Node crypto 验真进程 1 ED25519 跨进程签名');
    assert.equal(cryptoVerify(null, Buffer.from(p2Data.payload2, 'utf8'), pEdPub, Buffer.from(p2Data.edSig2, 'hex')), true, 'Node crypto 验真进程 2 ED25519 跨进程签名');

    // deleteKey 后持久化目录必须彻底清空（零磁盘/CNG 残留）。
    assert.deepEqual(readdirSync(persistDir), [], '阶段 2 deleteKey 后持久化目录必须彻底清空');
    assert.deepEqual(readdirSync(keystoreDir), [], '全量闭环套件结束后隔离存储目录必须零残留');
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});
