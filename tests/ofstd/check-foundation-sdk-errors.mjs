// 验证 WASM C ABI 与 C++ SDK 对无效 capability 返回相同错误字段。
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

import { repoRoot } from '../../scripts/lib/ofsl-contract-utils.mjs';

const tempDir = resolve(repoRoot, 'temp/ofstd-foundation-sdk-errors');
const unknownCapability = 999999;
const expected = {
  code: -2,
  name: 'OFSN_ERR_INVALID_ARG',
  message: 'invalid argument',
};
mkdirSync(tempDir, { recursive: true });

const createFoundationModule = (await import('../../dist/wasm/foundation/foundation.js')).default;
const wasm = await createFoundationModule();
const out = wasm._ofsn_alloc(12n);
assert.notEqual(out, 0);
try {
  const status = wasm._ofsn_capability_query(unknownCapability, out, out + 8);
  assert.equal(status, expected.code);
  assert.equal(readCString(wasm, wasm._ofsn_status_name_get(status)), expected.name);
  assert.equal(readCString(wasm, wasm._ofsn_status_message_get(status)), expected.message);
} finally {
  wasm._ofsn_free(out);
}
runCpp();

console.log('[OFSTD Foundation SDK] WASM C ABI、C++ SDK 统一错误字段已验证');

function readCString(wasm, pointer) {
  let end = pointer;
  while (wasm.HEAPU8[end] !== 0) end += 1;
  return new TextDecoder().decode(wasm.HEAPU8.subarray(pointer, end));
}

function runCpp() {
  const source = resolve(tempDir, 'foundation_error.cpp');
  const runner = resolve(tempDir, 'run-foundation-error-x86.cmd');
  writeFileSync(source, `
#include "ofsn_abi.h"
#include <cstring>

int main() {
  ofsn_version_t version = 0;
  int32_t supported = 0;
  const auto status = ofsn_capability_query(${unknownCapability}u, &version, &supported);
  if (status != ${expected.code}) return 31;
  const char* name = ofsn_status_name_get(status);
  const char* message = ofsn_status_message_get(status);
  return name != nullptr && message != nullptr &&
      std::strcmp(name, "${expected.name}") == 0 &&
      std::strcmp(message, "${expected.message}") == 0 ? 0 : 32;
}
`, 'utf8');
  writeFileSync(runner, `@echo off\r\nsetlocal\r\nfor %%I in ("%~dp0..\\..") do set "OFSTD_ROOT=%%~fI"\r\nset "OFSTD_VSWHERE=%ProgramFiles(x86)%\\Microsoft Visual Studio\\Installer\\vswhere.exe"\r\nfor /f "usebackq tokens=*" %%I in (\`"%OFSTD_VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath\`) do set "OFSTD_VS=%%I"\r\ncall "%OFSTD_VS%\\VC\\Auxiliary\\Build\\vcvars32.bat" >nul\r\ncd /d "%~dp0"\r\ncl.exe /nologo /std:c++20 /EHsc /utf-8 /W4 /WX "%OFSTD_ROOT%\\cpp\\runtime\\ofsn_runtime.cpp" "%~dp0foundation_error.cpp" /I"%OFSTD_ROOT%\\cpp\\runtime" bcrypt.lib /Fe:"%~dp0foundation_error.exe"\r\nif errorlevel 1 exit /b 41\r\n"%~dp0foundation_error.exe"\r\nexit /b %errorlevel%\r\n`, 'utf8');
  run('cmd.exe', ['/d', '/c', runner], 'C++');
}

function run(command, args, label) {
  const result = spawnSync(command, args, { cwd: repoRoot, encoding: 'utf8', shell: false });
  assert.equal(result.status, 0, [label, result.stdout, result.stderr].filter(Boolean).join('\n'));
}
