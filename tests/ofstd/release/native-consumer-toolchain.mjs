import { dirname, resolve } from 'node:path';

import { resolveNativeCmakeToolchain } from '../../../scripts/native/native-cmake-toolchain.mjs';
import { captureVcvarsEnvironment } from '../../../scripts/native/run-with-vcvars.mjs';
import { resolveVisualStudioVcvars } from '../../../scripts/native/resolve-native-tools.mjs';

export const NATIVE_CONSUMER_MSVC_RUNTIME_LIBRARY = 'MultiThreaded$<$<CONFIG:Debug>:Debug>';
const NATIVE_BUILDER_ENV_KEYS = new Set([
  'OFSL_VCVARS', 'OFSL_NODE', 'OFSL_NPM', 'OFSL_NPX',
  'NODE', 'NODE_PATH', 'NPM', 'NPX',
  'NODE_OPTIONS',
  'CC', 'CXX', 'CFLAGS', 'CXXFLAGS', 'LDFLAGS',
  'LLVM', 'LLVM_HOME', 'LLVM_PATH', 'LLVM_ROOT', 'LLVM_DIR', 'OFSL_LLVM_BIN',
  'OPENFSN_CANDIDATE_DIRTY_STATE_FILE', 'OPENFSN_CANDIDATE_CLEAN',
  'OPENFSN_CANDIDATE_SOURCE_COMMIT', 'OPENFSN_CANDIDATE_SOURCE_TREE_DIGEST',
  'OPENFSN_OFSL_OUTPUT_LAYOUT',
]);

export function stripNativeConsumerToolchainEnvironment(env = {}) {
  const consumerEnv = { ...env };
  for (const key of Object.keys(consumerEnv)) {
    if (NATIVE_BUILDER_ENV_KEYS.has(key.toUpperCase())) delete consumerEnv[key];
  }
  return consumerEnv;
}

export function stripNativeConsumerExecutionEnvironment(env = {}) {
  const consumerEnv = stripNativeConsumerToolchainEnvironment(env);
  // 父 CI 可能已捕获 vcvars；执行消费者时不继承其构建工具身份。
  for (const key of Object.keys(consumerEnv)) {
    if (['VCTOOLSINSTALLDIR', 'VCTOOLSVERSION'].includes(key.toUpperCase())) delete consumerEnv[key];
  }
  return consumerEnv;
}

export function resolveNativeConsumerToolchain({
  platform,
  cwd,
  env,
  resolveVcvars = resolveVisualStudioVcvars,
  resolveToolchain = resolveNativeCmakeToolchain,
  captureEnvironment = captureVcvarsEnvironment,
} = {}) {
  if (platform !== 'windows-x64') return null;

  const consumerEnv = stripNativeConsumerToolchainEnvironment(env);

  let toolchain;
  let compilerEnvironment;
  try {
    const vcvars = resolveVcvars({ env: consumerEnv })[0];
    if (!vcvars) throw new Error('未找到 Windows consumer 所需的 MSVC vcvars64.bat');
    toolchain = resolveToolchain({ vcvars, cwd, env: consumerEnv, captureEnvironment });
    if (!toolchain.executionEnvironment) throw new Error('MSVC 工具链缺少本次捕获环境');
    compilerEnvironment = stripNativeConsumerToolchainEnvironment(
      toolchain.executionEnvironment,
    );
    const toolsetVersion = /^msvc-(\d+\.\d+\.\d+)$/u.exec(toolchain.key)?.[1];
    if (!toolsetVersion) throw new Error(`MSVC 工具链版本标识无效：${toolchain.key}`);
    const generatorInstance = resolve(dirname(vcvars), '..', '..', '..').replaceAll('\\', '/');
    const generator = 'Visual Studio 17 2022';
    const generatorToolset = `v143,version=${toolsetVersion}`;
    const resolved = {
      toolchain,
      generator,
      generatorInstance,
      generatorToolset,
      runtimeLibrary: NATIVE_CONSUMER_MSVC_RUNTIME_LIBRARY,
      configureArguments: [
        '-G', generator,
        '-A', 'x64',
        '-T', generatorToolset,
        `-DCMAKE_GENERATOR_INSTANCE=${generatorInstance}`,
        `-DCMAKE_MSVC_RUNTIME_LIBRARY=${NATIVE_CONSUMER_MSVC_RUNTIME_LIBRARY}`,
      ],
    };
    Object.defineProperty(resolved, 'environment', { value: compilerEnvironment, enumerable: false });
    return resolved;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`无法解析 Windows consumer 的 MSVC 工具链：${reason}`);
  }
}
