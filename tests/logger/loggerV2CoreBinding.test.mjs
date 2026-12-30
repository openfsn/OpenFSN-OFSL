// logger v2 核心绑定契约测试：校验 LoggerSession 10 方法锚点、零 STL 暴露与双端 PAL 隔离。
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '../..');

test('logger v2 零兼容 LoggerSession 10 方法绑定唯一 Core 锚点与双端 PAL', () => {
  const idl = JSON.parse(readFileSync(resolve(root, 'ofsl/idl/logger/logger.json'), 'utf8'));
  const anchor = readFileSync(resolve(root, 'cpp/core/logger/logger_generated_core_anchor.cpp'), 'utf8');
  const coreHeader = readFileSync(resolve(root, 'cpp/core/logger/logger_core.h'), 'utf8');
  const coreImpl = readFileSync(resolve(root, 'cpp/core/logger/logger_core.cpp'), 'utf8');
  const palHeader = readFileSync(resolve(root, 'cpp/pal/logger/logger_pal.h'), 'utf8');

  const functions = Object.entries(idl.services?.Logger?.functions ?? {});
  assert.equal(functions.length, 10);

  const expectedAnchors = [
    'loggerOwnerCleanup',
    'sessionCreate',
    'sessionDestroy',
    'sessionFlush',
    'sessionEmit',
    'sessionBeginSpan',
    'sessionEndSpan',
    'sessionDumpDiagnostics',
    'sessionQueryRecent',
    'sessionBindSinkProfile',
  ];
  for (const name of expectedAnchors) {
    const fn = idl.services.Logger.functions[name];
    assert.ok(fn, `IDL 缺少方法 ${name}`);
    assert.equal(fn.publicOwner, 'logger.LoggerSession');
    assert.equal(fn.generatedCoreAnchor, `ofsl::logger::${name}`);
    assert.match(anchor, new RegExp(`ofsn_status_t\\s+${name}\\s*\\(`));
  }

  assert.match(anchor, /ofsl::runtime::invokeWithExceptionStatus/);
  assert.doesNotMatch(anchor, /\bofsn_log_write\b/);
  assert.doesNotMatch(anchor, /\bofsn_log_emit\b/);
  assert.doesNotMatch(coreHeader, /#\s*include\s*[<"]uv\.h[>"]/);
  assert.doesNotMatch(coreImpl, /#\s*include\s*[<"]uv\.h[>"]/);
  assert.doesNotMatch(palHeader, /#\s*include\s*[<"]uv\.h[>"]/);

  assert.equal(existsSync(resolve(root, 'cpp/pal/logger/CMakeLists.txt')), true);
  assert.equal(existsSync(resolve(root, 'cpp/pal/logger/logger_pal_native.cpp')), true);
  assert.equal(existsSync(resolve(root, 'cpp/pal/logger/logger_pal_wasm.cpp')), true);
});
