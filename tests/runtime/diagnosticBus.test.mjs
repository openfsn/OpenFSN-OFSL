// Web @openfsn/ofsl-runtime 多实例粘性诊断总线聚合与 P6 两阶段 WASM 故障读取测试。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  OFSN_DEBUG_FLAG_CONSOLE_STDOUT,
  OFSN_DEBUG_FLAG_FAULT_RING,
  OFSN_DEBUG_MODE_DIAGNOSTIC,
  OFSN_DEBUG_MODE_PROD_SILENT,
  OfslWasmModule,
  collectDiagnosticFaults,
  configureDiagnosticBus,
  getDiagnosticBusConfig,
  registerDiagnosticInstance,
  resetDiagnosticBus,
} from '@openfsn/ofsl-runtime';

function makeDiagnosticMockWasm(moduleName, faults, initialMode = 0) {
  const buffer = new ArrayBuffer(16384);
  const heap = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const encoder = new TextEncoder();
  let nextPtr = 64;
  let configuredMode = initialMode;
  let configuredConsole = 1;

  const instance = {
    HEAPU8: heap,
    ptrSize: 4,
    ofsn_alloc(size) {
      const bytes = Number(size);
      if (bytes === 0) return 0;
      const ptr = nextPtr;
      nextPtr += bytes + 8;
      return ptr;
    },
    ofsn_free() {
      return 0;
    },
    ofsn_status_name_get() {
      return 1;
    },
    ofsn_status_message_get() {
      return 16;
    },
    [`ofsn_${moduleName}_owner_cleanup`]() {
      return 0;
    },
    ofsn_debug_configure(configPtr) {
      const offset = Number(configPtr);
      assert.equal(view.getUint32(offset + 0, true), 20);
      configuredMode = view.getUint32(offset + 4, true);
      configuredConsole = view.getInt32(offset + 8, true);
      return 0;
    },
    ofsn_debug_read_faults(outPtr, outCap, outLenPtr) {
      const payload = encoder.encode(JSON.stringify({
        schemaVersion: 1,
        mode: configuredMode,
        consoleStdoutEnabled: configuredConsole !== 0,
        capacity: 64,
        count: faults.length,
        dropped: moduleName === 'crypto' ? 1 : 0,
        nextSequence: faults.length + 1,
        faults,
      }));
      view.setBigUint64(Number(outLenPtr), BigInt(payload.byteLength), true);
      if (Number(outPtr) === 0) return 0;
      if (Number(outCap) < payload.byteLength) return -3;
      heap.set(payload, Number(outPtr));
      return 0;
    },
  };
  heap.set(encoder.encode('OFSN_MOCK_ERR'), 1);
  heap.set(encoder.encode('mock error'), 16);
  return {
    wasm: new OfslWasmModule(moduleName, instance),
    readMode: () => configuredMode,
    readConsole: () => configuredConsole,
  };
}

test('Web diagnosticBus 支持粘性配置、多 .wasm 实例 P6 两阶段读取与卸载粘性聚合', async () => {
  resetDiagnosticBus();
  const initial = getDiagnosticBusConfig();
  assert.equal(initial.mode, OFSN_DEBUG_MODE_PROD_SILENT);
  assert.equal(initial.consoleStdoutEnabled, true);
  assert.equal(
    initial.flags,
    OFSN_DEBUG_FLAG_CONSOLE_STDOUT | OFSN_DEBUG_FLAG_FAULT_RING,
  );

  // 先设置粘性配置，再实例化新 .wasm 模块时自动继承该配置。
  configureDiagnosticBus({
    mode: OFSN_DEBUG_MODE_DIAGNOSTIC,
    consoleStdoutEnabled: false,
    minLevel: 4,
  });

  const cryptoMock = makeDiagnosticMockWasm('crypto', [
    {
      sequence: 1,
      timestampNs: 200,
      status: -2,
      level: 4,
      kind: 'exception',
      summary: 'crypto invalid arg',
      file: 'crypto_core.cpp',
      line: 42,
      function: 'digest',
    },
  ]);
  const fsMock = makeDiagnosticMockWasm('filesystem', [
    {
      sequence: 1,
      timestampNs: 100,
      status: -9,
      level: 4,
      kind: 'assert',
      summary: 'fs assert',
      file: 'fs_core.cpp',
      line: 12,
      function: 'open',
    },
  ]);

  assert.equal(cryptoMock.readMode(), OFSN_DEBUG_MODE_DIAGNOSTIC);
  assert.equal(cryptoMock.readConsole(), 0);
  assert.equal(fsMock.readMode(), OFSN_DEBUG_MODE_DIAGNOSTIC);
  assert.equal(fsMock.readConsole(), 0);

  let customSinkCount = 0;
  const detachCustom = registerDiagnosticInstance({
    instanceId: 'custom-logger#1',
    moduleName: 'logger',
    readFaults: () => ({
      schemaVersion: 1,
      mode: 1,
      consoleStdoutEnabled: true,
      capacity: 64,
      count: 1,
      dropped: 2,
      nextSequence: 4,
      faults: [
        {
          sequence: 3,
          timestampNs: 150,
          status: -999,
          level: 5,
          kind: 'runtime',
          summary: 'logger fault',
          file: 'logger.cpp',
          line: 99,
          function: 'flush',
        },
      ],
    }),
    setSink: (sink) => {
      if (sink) customSinkCount += 1;
    },
  });

  configureDiagnosticBus({ sink: () => {} });
  assert.equal(customSinkCount, 1);

  const snapshot = collectDiagnosticFaults();
  assert.equal(snapshot.instanceCount, 3);
  assert.equal(snapshot.activeInstanceCount, 3);
  assert.equal(snapshot.retainedInstanceCount, 0);
  assert.equal(snapshot.totalFaults, 3);
  assert.equal(snapshot.totalDropped, 3);
  assert.deepEqual(
    snapshot.faults.map((item) => [item.moduleName, item.timestampNs, item.retained]),
    [
      ['filesystem', 100, false],
      ['logger', 150, false],
      ['crypto', 200, false],
    ],
  );

  // 卸载 crypto 实例后，其故障快照按粘性策略保留在聚合器中。
  await cryptoMock.wasm.teardown();
  detachCustom();
  const afterTeardown = collectDiagnosticFaults();
  assert.equal(afterTeardown.activeInstanceCount, 1);
  assert.equal(afterTeardown.retainedInstanceCount, 2);
  assert.equal(afterTeardown.totalFaults, 3);
  assert.equal(
    afterTeardown.faults.find((item) => item.moduleName === 'crypto')?.retained,
    true,
  );

  resetDiagnosticBus();
  assert.equal(collectDiagnosticFaults().totalFaults, 0);
});
