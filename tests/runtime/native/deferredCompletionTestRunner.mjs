import { existsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runCommandResult } from '../../framework/run-command.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import { resolveNativeTools } from '../../../scripts/native/resolve-native-tools.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const COMPILE_TIMEOUT_MS = 180_000;
const RUN_TIMEOUT_MS = 30_000;
const DEFAULT_VECTOR = {
  id: 'deferred-completion-scope-v2',
  ownerBase: 11,
  firstGeneration: 7,
  nextGeneration: 8,
  firstKey: 'alpha',
  sharedKey: 'same-key',
  independentA: 'a',
  independentB: 'b',
  cancelKey: 'cancel',
  destroyKey: 'destroy',
  generationKey: 'generation',
  forgedKey: 'forged',
  disposeKey: 'dispose',
  raceKey: 'race',
  raceCancelKey: 'race-cancel',
  raceDestroyKey: 'race-destroy',
};

export function runNativeDeferredCompletion(vector = DEFAULT_VECTOR) {
  if (!vector || typeof vector !== 'object' || typeof vector.id !== 'string') throw new Error('未知 deferred vector');
  const tempDir = mkRepoTempDir(root, ['tests', 'runtime', 'deferred-completion'], 'native');
  const executable = resolve(tempDir, process.platform === 'win32' ? 'deferredCompletionTest.exe' : 'deferredCompletionTest');
  try {
    compileNative({ tempDir, executable });
    const result = runCommandResult(executable, [], {
      cwd: tempDir,
      env: { ...process.env, OFSL_DEFERRED_VECTOR: JSON.stringify(vector) },
      timeout: RUN_TIMEOUT_MS,
      windowsHide: true,
    });
    const output = [result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n').trim();
    if (result.error || result.status !== 0) {
      throw new Error(`Native deferred vector 运行失败：exit=${result.status ?? '[error]'}\n${output}`);
    }
    return result.stdout.trim();
  } finally {
    cleanupRepoTempDir(root, tempDir);
  }
}

function compileNative({ tempDir, executable }) {
  const source = resolve(root, 'tests/runtime/native/deferredCompletionTest.cpp');
  if (!existsSync(source)) throw new Error(`缺少 Native deferred 测试源：${source}`);
  if (process.platform === 'win32') {
    const tools = resolveNativeTools({ allowMissing: true, activeOnly: true });
    if (!tools.vcvars) throw new Error(`BLOCKED: MSVC vcvars64.bat 不可用：${tools.failures.join('; ')}`);
    const compileScript = resolve(tempDir, 'compile.cmd');
    writeFileSync(compileScript, [
      '@echo off',
      `call "${tools.vcvars}" >nul`,
      'if errorlevel 1 exit /b 91',
      `cl.exe /nologo /std:c++20 /EHsc /utf-8 /W4 /WX "${source}" /I"${root}" /I"${resolve(root, 'cpp/runtime')}" /Fe:"${executable}"`,
      'exit /b %errorlevel%',
    ].join('\r\n'), 'utf8');
    runChecked('cmd.exe', ['/d', '/s', '/c', compileScript], tempDir, 'Native deferred vector 编译');
    return;
  }
  const compiler = ['clang++', 'g++', 'c++'].find((candidate) => runCommandResult(candidate, ['--version'], {
    timeout: 10_000,
  }).status === 0);
  if (!compiler) throw new Error('BLOCKED: 未找到可用 C++20 编译器');
  runChecked(
    compiler,
    ['-std=c++20', '-Wall', '-Wextra', '-Werror', source, '-I', root, '-I', resolve(root, 'cpp/runtime'), '-pthread', '-o', executable],
    root,
    'Native deferred vector 编译',
  );
}

function runChecked(executable, args, cwd, label) {
  const result = runCommandResult(executable, args, {
    cwd,
    timeout: COMPILE_TIMEOUT_MS,
    windowsHide: true,
  });
  const output = [result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n').trim();
  if (result.error || result.status !== 0) {
    throw new Error(`${label}失败：exit=${result.status ?? '[error]'}\n${output}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(`${runNativeDeferredCompletion()}\n`);
}
