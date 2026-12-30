// current-schema v2 复合 SDK/runtime adapter 门禁：始终从 live DSL 走唯一 Compiler/Generator 链。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { configureOfslRuntime, loadOfslWasm } from '@openfsn/ofsl-runtime';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { compileTypeScriptProject, createPreferredTypeScriptEnvironment } from '../../scripts/sdk/build-sdk.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../..');
const typeScriptSelection = createPreferredTypeScriptEnvironment({ root: repoRoot, environment: process.env });
const decoder = new TextDecoder();
const encoder = new TextEncoder();

test('live logger DSL 的 LogRecord 经 current v2 TS SDK/runtime adapter 以 canonical JSON 调用 v2 cSymbol', async () => {
  const tempDir = mkRepoTempDir(repoRoot, ['active-composite-sdk'], 'logger-v2');
  try {
    const { generatorRoot, idl } = compileGeneratedSdk({
      tempDir,
      moduleName: 'logger',
      sourcePath: 'ofsl/dsl/modules/logger/logger.ofsl.ts',
      sdkEntryName: 'Logger',
    });
    const sessionEmit = idl.services?.Logger?.functions?.sessionEmit;
    assert.equal(sessionEmit?.cSymbol, 'ofsn_logger_event_emit');
    assert.deepEqual(sessionEmit?.attributes?.requires, { all: ['logger.write'] });
    assert.equal(sessionEmit?.attributes?.authorizationRoute, 'legacy_literal');

    const { LoggerSession, LogLevel } = await importGeneratedSdk(generatorRoot, 'logger', 'Logger');
    const calls = [];
    configureOfslRuntime({
      moduleFactories: {
        logger: () => createLoggerSessionModule({
          expectedPermissions: ['logger.write'],
          calls,
        }),
      },
    });

    const wasm = await loadOfslWasm('logger');
    const context = await wasm.createContext(['logger.write']);
    const session = await LoggerSession.create({
      serviceName: 'composite-test',
      minLevel: LogLevel.INFO,
      capacity: 16,
    });
    try {
      await session.emit(context, {
        level: LogLevel.INFO,
        message: 'hello',
        spanId: null,
        context: { zeta: 'last', alpha: 'first' },
      });
    } finally {
      await session.dispose();
      await context.destroy();
    }

    assert.equal(calls.length, 1);
    assert.equal(calls[0].functionName, sessionEmit.cSymbol);
    assert.equal(calls[0].contextHandle, 0x4567);
    assert.deepEqual(decoder.decode(calls[0].payload),
      '{"context":{"alpha":"first","zeta":"last"},"level":2,"message":"hello","spanId":null}',
    );
    console.log(`[current v2 composite runtime adapter] logger.LogRecord → ${sessionEmit.cSymbol} canonical JSON passed`);
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

test('live filesystem_meta DSL 的 FileStat 经 current v2 TS SDK/runtime adapter 解码 canonical JSON 返回值', async () => {
  const tempDir = mkRepoTempDir(repoRoot, ['active-composite-sdk'], 'filesystem-v2');
  try {
    const { generatorRoot, idl } = compileGeneratedSdk({
      tempDir,
      moduleName: 'filesystem_meta',
      sourcePath: 'ofsl/dsl/modules/filesystem_meta/filesystem_meta.ofsl.ts',
      sdkEntryName: 'FilesystemMeta',
    });
    const stat = idl.services?.FilesystemMeta?.functions?.stat;
    assert.equal(stat?.cSymbol, 'ofsn_path_stat');
    assert.deepEqual(stat?.attributes?.requires, { all: ['filesystem.stat'] });
    assert.equal(stat?.attributes?.authorizationRoute, 'legacy_literal');

    const { Metadata } = await importGeneratedSdk(generatorRoot, 'filesystem_meta', 'FilesystemMeta');
    const calls = [];
    configureOfslRuntime({
      moduleFactories: {
        filesystem_meta: () => createCompositeModule({
          functionName: stat.cSymbol,
          expectedPermissions: ['filesystem.stat'],
          calls,
          responseJson: '{"kind":"file","size":"7","uri":"file:///tmp/example"}',
        }),
      },
    });

    const wasm = await loadOfslWasm('filesystem_meta', { binaryUnit: 'ofsl_filesystem' });
    const context = await wasm.createContext(['filesystem.stat']);
    let result;
    try {
      result = await Metadata.stat(context, { uri: 'file:///tmp/example' });
    } finally {
      await context.destroy();
    }

    assert.equal(calls.length, 1);
    assert.equal(calls[0].functionName, stat.cSymbol);
    assert.equal(calls[0].contextHandle, 0x4567);
    assert.deepEqual(decoder.decode(calls[0].payload),
      '{"uri":"file:///tmp/example"}',
    );
    assert.deepEqual(result, {
      uri: 'file:///tmp/example',
      kind: 'file',
      size: 7n,
    });
    console.log(`[current v2 composite runtime adapter] filesystem.FileStat ← ${stat.cSymbol} canonical JSON passed`);
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
});

function compileGeneratedSdk({ tempDir, moduleName, sourcePath, sdkEntryName }) {
  const compilerRoot = resolve(tempDir, 'compiler');
  const generatorRoot = resolve(tempDir, 'generator');
  const outputLayout = resolveOfslOutputLayout({
    sourceRoot: repoRoot, outputBaseRoot: generatorRoot, mode: 'development', outputTarget: 'web',
  });
  runNodeScript([
    'scripts/compiler/compile-dsl.mjs', sourcePath, '--profile', 'v2', '--out-dir', relativeRepoPath(compilerRoot),
  ]);

  const idlPath = resolve(compilerRoot, 'ofsl/idl', moduleName, `${moduleName}.json`);
  assert.ok(existsSync(idlPath), `生产 Compiler CLI 必须在隔离目录发射 ${moduleName} v2 IDL`);
  const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
  runNodeScript([
    'scripts/generator/generate-from-idl.mjs', '--module', moduleName, relativeRepoPath(idlPath),
    '--out-dir', relativeRepoPath(generatorRoot), '--output-target', 'web',
  ], createOfslOutputLayoutEnvironment(outputLayout));

  const sdkRoot = resolve(outputLayout.paths.generated, 'ts', moduleName);
  assert.ok(existsSync(resolve(sdkRoot, `${sdkEntryName}.ts`)), `生产 Generator CLI 必须发射 ${moduleName} TypeScript SDK`);
  writeFileSync(resolve(tempDir, 'package.json'), '{"type":"module"}\n', 'utf8');
  compileTypeScriptProject({
    tsconfigPath: resolve(sdkRoot, 'tsconfig.json'),
    typescriptRoot: typeScriptSelection.toolchain.typescriptRoot,
  });
  return { generatorRoot: outputLayout.paths.generated, idl };
}

function createLoggerSessionModule({ expectedPermissions, calls }) {
  const heap = new Uint8Array(new ArrayBuffer(16 * 1024));
  const view = new DataView(heap.buffer);
  let nextPointer = 64;
  const exports = {
    ofsn_alloc(size) {
      const pointer = nextPointer;
      nextPointer += Math.max(1, Number(size));
      return pointer;
    },
    ofsn_free() {
      return 0;
    },
    ofsn_context_create_from_json(payloadPointer, payloadLength, contextOutPointer) {
      const payload = heap.slice(Number(payloadPointer), Number(payloadPointer) + Number(payloadLength));
      assert.deepEqual(JSON.parse(decoder.decode(payload)), expectedPermissions);
      view.setUint32(Number(contextOutPointer), 0x4567, true);
      return 0;
    },
    ofsn_context_destroy(handle) {
      assert.equal(Number(handle), 0x4567);
      return 0;
    },
    ofsn_logger_session_create(optionsPointer, optionsLength, handleOutPointer) {
      const optionsPayload = heap.slice(Number(optionsPointer), Number(optionsPointer) + Number(optionsLength));
      assert.deepEqual(JSON.parse(decoder.decode(optionsPayload)), {
        capacity: 16, minLevel: 2, serviceName: 'composite-test',
      });
      view.setUint32(Number(handleOutPointer), 0x1234, true);
      return 0;
    },
    ofsn_logger_event_emit(contextHandle, sessionHandle, payloadPointer, payloadLength) {
      assert.equal(Number(sessionHandle), 0x1234);
      const payload = heap.slice(Number(payloadPointer), Number(payloadPointer) + Number(payloadLength));
      calls.push({ functionName: 'ofsn_logger_event_emit', contextHandle: Number(contextHandle), payload });
      return 0;
    },
    ofsn_logger_session_destroy(sessionHandle) {
      assert.equal(Number(sessionHandle), 0x1234);
      return 0;
    },
  };
  return { HEAPU8: heap, exports };
}

function createCompositeModule({ functionName, expectedPermissions, calls, responseJson }) {
  const heap = new Uint8Array(new ArrayBuffer(16 * 1024));
  const view = new DataView(heap.buffer);
  let nextPointer = 64;
  const exports = {
    ofsn_alloc(size) {
      const pointer = nextPointer;
      nextPointer += Math.max(1, Number(size));
      return pointer;
    },
    ofsn_free() {
      return 0;
    },
    ofsn_context_create_from_json(payloadPointer, payloadLength, contextOutPointer) {
      const payload = heap.slice(Number(payloadPointer), Number(payloadPointer) + Number(payloadLength));
      assert.deepEqual(JSON.parse(decoder.decode(payload)), expectedPermissions);
      view.setUint32(Number(contextOutPointer), 0x4567, true);
      return 0;
    },
    ofsn_context_destroy(handle) {
      assert.equal(Number(handle), 0x4567);
      return 0;
    },
    [functionName](contextHandle, payloadPointer, payloadLength, outPointer, outCapacity, outLengthPointer) {
      const payload = heap.slice(Number(payloadPointer), Number(payloadPointer) + Number(payloadLength));
      if (responseJson === undefined) {
        calls.push({ functionName, contextHandle: Number(contextHandle), payload });
        return 0;
      }
      const response = encoder.encode(responseJson);
      view.setBigUint64(Number(outLengthPointer), BigInt(response.byteLength), true);
      if (Number(outPointer) === 0) {
        calls.push({ functionName, contextHandle: Number(contextHandle), payload });
      } else {
        assert.ok(Number(outCapacity) >= response.byteLength);
        heap.set(response, Number(outPointer));
      }
      return 0;
    },
  };
  return { HEAPU8: heap, exports };
}

function runNodeScript(args, environment = process.env) {
  const result = spawnSync(process.execPath, args, {
    cwd: repoRoot,
    env: environment,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    // 并发门禁负载下 Compiler/Generator 子进程可能超过 30 秒，放宽单次调用超时至 120 秒。
    timeout: 120_000,
    maxBuffer: 1024 * 1024,
  });
  assert.equal(result.status, 0, [
    `Command failed: node ${args.join(' ')}`,
    `exitCode=${result.status}`,
    result.stdout?.trim(),
    result.stderr?.trim(),
  ].filter(Boolean).join('\n'));
  return result;
}

function relativeRepoPath(path) {
  const relativePath = relative(repoRoot, resolve(path));
  return relativePath.replaceAll('\\', '/');
}

async function importGeneratedSdk(generatorRoot, moduleName, sdkEntryName) {
  return import(pathToFileURL(resolve(generatorRoot, 'ts', moduleName, `${sdkEntryName}.js`)).href);
}
