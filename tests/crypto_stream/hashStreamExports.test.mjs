// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// 静态读取真实 crypto_stream Native DLL 的导出表，不执行目标 DLL 的初始化代码。
import assert from 'node:assert/strict';
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment } from '../../scripts/native/run-with-vcvars.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { runNativeCommand } from '../crypto/nativeRunnerSupport.mjs';

assert.equal(process.platform, 'win32', '该能力探针要求 Windows Native DLL');
assert.ok(process.argv[2], '必须显式传入真实 crypto_stream DLL 路径');
const dllPath = resolve(process.argv[2]);
assert.ok(existsSync(dllPath) && statSync(dllPath).isFile(), '真实 crypto_stream DLL 必须是已存在的文件');
const symbols = ['create', 'update', 'complete', 'destroy'].map((verb) => `ofsn_hash_stream_${verb}`);
const root = resolve(import.meta.dirname, '../..');
const tools = resolveNativeTools();
const tempDir = mkRepoTempDir(root, ['tests', 'crypto_stream'], 'hash-stream-exports');
let output;
try {
  writeFileSync(resolve(tempDir, 'README.md'), '本目录属于 HashStream Native 导出表探针，只用于捕获既有 MSVC 环境，探针结束后清理。\n', 'utf8');
  const environment = captureVcvarsEnvironment({
    vcvars: tools.vcvars, cwd: root, temporaryDirectory: tempDir, timeout: 30000,
  });
  assert.ok(environment.VCToolsInstallDir, '正式 MSVC 环境必须提供 VCToolsInstallDir');
  const dumpbin = resolve(environment.VCToolsInstallDir, 'bin/Hostx64/x64/dumpbin.exe');
  assert.ok(existsSync(dumpbin), `所选 MSVC 工具链缺少 dumpbin：${dumpbin}`);
  output = runNativeCommand(dumpbin, ['/NOLOGO', '/EXPORTS', dllPath], '导出表读取', {
    cwd: root, timeoutMs: 30000,
  });
} finally {
  cleanupRepoTempDir(root, tempDir);
}

const lines = output.split(/\r?\n/u);
const header = lines.findIndex((line) => /^\s*ordinal\s+hint\s+RVA\s+name\s*$/u.test(line));
assert.ok(header >= 0, 'dumpbin 必须返回含 ordinal/hint/RVA/name 的真实导出表');
const exported = new Set();
for (const line of lines.slice(header + 1)) {
  if (/^\s*Summary\s*$/u.test(line)) break;
  const row = /^\s*\d+\s+[\dA-Fa-f]+\s+[\dA-Fa-f]+\s+(\S+)(?:\s.*)?$/u.exec(line);
  if (row) exported.add(row[1]);
}
assert.deepEqual(symbols.filter((symbol) => !exported.has(symbol)), [],
  '真实 DLL 必须提供完整 HashStream 生命周期；以下为缺失导出');
console.log('HashStream Native 导出能力通过');
