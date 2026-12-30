import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

import { runNativeFixture } from '../../../scripts/native/run-with-vcvars.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..', '..');
const testSource = resolve(repoRoot, 'tests/language/native/language_generated_core_anchor_v2_test.cpp');
const coreSource = resolve(repoRoot, 'cpp/core/language/language_core.cpp');
const anchorSource = resolve(repoRoot, 'cpp/core/language/language_generated_core_anchor.cpp');
const anchorText = readFileSync(anchorSource, 'utf8');
const anchorNames = [...anchorText.matchAll(/\bofsn_status_t\s+(create|configure|trans|destroy)\s*\(/gu)]
  .map((match) => match[1])
  .sort();
assert.deepEqual(anchorNames, ['configure', 'create', 'destroy', 'trans'],
  'Language 必须只公开四个 canonical Core anchor');
assert.doesNotMatch(anchorText, /_with_auth|WithAuth|call\w+WithAuth/u,
  'Language Core anchor 不得暴露兼容接口');
for (const [errorCode, statusName] of [
  ['key_not_found', 'OFSN_LANGUAGE_ERR_KEY_NOT_FOUND'],
  ['invalid_data', 'OFSN_LANGUAGE_ERR_INVALID_DATA'],
  ['invalid_options', 'OFSN_LANGUAGE_ERR_INVALID_OPTIONS'],
  ['limit_exceeded', 'OFSN_LANGUAGE_ERR_LIMIT_EXCEEDED'],
  ['callback_protocol_error', 'OFSN_LANGUAGE_ERR_CALLBACK_PROTOCOL_ERROR'],
]) {
  assert.match(anchorText, new RegExp(`case ErrorCode::${errorCode}:\\s*return ${statusName};`, 'u'),
    `${errorCode} 必须映射到 ${statusName}`);
}

if (process.platform !== 'win32') {
  throw new Error('Language generated Core anchor focused gate 需要 Windows MSVC');
}

const tempDir = mkdtempSync(resolve(repoRoot, 'temp/language-generated-core-anchor-v2-'));
const executable = resolve(tempDir, 'language-generated-core-anchor-v2.exe');
try {
  const result = runNativeFixture({
    cwd: repoRoot,
    sources: [testSource, coreSource, anchorSource],
    includeDirectories: [
      resolve(repoRoot, 'cpp/core/language'),
      resolve(repoRoot, 'cpp/core'),
      resolve(repoRoot, 'cpp/c_api'),
      resolve(repoRoot, 'cpp/runtime'),
    ],
    output: executable,
    label: 'Language 生成 Core anchor focused 测试',
    compileTimeout: 60_000,
    runTimeout: 30_000,
  });
  assert.equal(result.compile.status, 0,
    [result.compile.error?.message, result.compile.stdout, result.compile.stderr].filter(Boolean).join('\n'));
  assert.ok(result.run, 'Language anchor 编译成功后必须返回运行结果');
  assert.equal(result.run.status, 0,
    [result.run.error?.message, result.run.stdout, result.run.stderr].filter(Boolean).join('\n'));
  if (result.run.stdout) process.stdout.write(result.run.stdout);
  if (result.run.stderr) process.stderr.write(result.run.stderr);
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
