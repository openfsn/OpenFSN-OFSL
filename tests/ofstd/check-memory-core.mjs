// MemoryBuffer 与 TextCodec Native Core 最小编译与行为测试入口。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const header = resolve(repoRoot, 'cpp/core/memory_buffer/memory_buffer_core.h');
const source = resolve(repoRoot, 'cpp/core/memory_buffer/memory_buffer_core.cpp');
const textCodecHeader = resolve(repoRoot, 'cpp/core/text_codec/text_codec_core.h');
const textCodecSource = resolve(repoRoot, 'cpp/core/text_codec/text_codec_utf8_core.cpp');
const driver = resolve(repoRoot, 'tests/ofstd/native/memory_core_test.cpp');
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'memory-core'], 'focused');
const executable = resolve(tempDir, process.platform === 'win32' ? 'memory_core_test.exe' : 'memory_core_test');

try {
  assert.ok(existsSync(header), 'MemoryBuffer Core header 尚未实现');
  assert.ok(existsSync(source), 'MemoryBuffer Core source 尚未实现');
  assert.ok(existsSync(textCodecHeader), 'TextCodec Core header 尚未实现');
  assert.ok(existsSync(textCodecSource), 'TextCodec Core source 尚未实现');

  const result = runNativeFixture({
    cwd: tempDir,
    sources: [driver, source, textCodecSource],
    includeDirectories: [repoRoot],
    output: executable,
    label: 'Memory Core focused',
    compileTimeout: 60_000,
    runTimeout: 30_000,
  });
  assert.equal(result.compile.status, 0, failure('Memory Core 编译失败', result.compile));
  assert.ok(result.run, 'Memory Core 未产生可执行运行结果');
  assert.equal(result.run.status, 0, failure('Memory Core 行为测试失败', result.run));
  assert.match(result.run.stdout.trim(), /^MEMORY_CORE_NATIVE checks=\d+ failures=0$/);
  console.log(`Memory Core focused PASS: ${result.run.stdout.trim()}`);
} finally {
  cleanupRepoTempDir(repoRoot, tempDir);
}

function failure(label, result) {
  return `${label}\nstatus=${result.status}\n${[result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n')}`;
}
