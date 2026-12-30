import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');

const unitConfigs = [
  {
    module: 'filesystem_io',
    service: 'FilesystemIo',
    expectedTotal: 30,
    files: [
      resolve(root, 'cpp/core/filesystem_io/filesystem_io_generated_core_anchor.cpp'),
      resolve(root, 'cpp/core/filesystem_io/filesystem_io_sync_core.cpp'),
      resolve(root, 'cpp/core/filesystem_io/filesystem_io_async_core.cpp'),
      resolve(root, 'cpp/core/filesystem_io/filesystem_io_advanced_core.cpp'),
    ],
  },
  {
    module: 'filesystem_meta',
    service: 'FilesystemMeta',
    expectedTotal: 12,
    files: [
      resolve(root, 'cpp/core/filesystem_meta/filesystem_meta_core.cpp'),
      resolve(root, 'cpp/core/filesystem_meta/filesystem_meta_walkdir_core.cpp'),
    ],
  },
  {
    module: 'filesystem_watch',
    service: 'FilesystemWatch',
    expectedTotal: 5,
    files: [resolve(root, 'cpp/core/filesystem_watch/filesystem_watch_core.cpp')],
  },
  {
    module: 'filesystem_lock',
    service: 'FilesystemLock',
    expectedTotal: 6,
    files: [resolve(root, 'cpp/core/filesystem_lock/filesystem_lock_core.cpp')],
  },
  {
    module: 'filesystem_acl',
    service: 'FilesystemAcl',
    expectedTotal: 3,
    files: [resolve(root, 'cpp/core/filesystem_acl/filesystem_acl_core.cpp')],
  },
];

test('filesystem 5 个拆分单元（56 方法）精确绑定各自 Core 实现', () => {
  let grandTotal = 0;
  for (const unit of unitConfigs) {
    const idl = JSON.parse(readFileSync(resolve(root, `ofsl/idl/${unit.module}/${unit.module}.json`), 'utf8'));
    const functions = Object.entries(idl.services[unit.service].functions);
    assert.equal(functions.length, unit.expectedTotal, `${unit.module} 方法数必须为 ${unit.expectedTotal}`);
    grandTotal += functions.length;

    const combinedCore = unit.files.map((p) => readFileSync(p, 'utf8')).join('\n');
    for (const [functionName, declaration] of functions) {
      const label = `${declaration.publicOwner}.${declaration.publicMethod} (${unit.module}.${functionName})`;
      assert.match(
        combinedCore,
        new RegExp(`ofsn_status_t\\s+${functionName}\\(`),
        `${label} 必须存在 Core 入口`,
      );
    }
  }
  assert.equal(grandTotal, 56, '5 个 filesystem 单元方法总和必须为 56');

  const syncCore = readFileSync(resolve(root, 'cpp/core/filesystem_io/filesystem_io_sync_core.cpp'), 'utf8');
  assert.match(syncCore, /reserveTypedResource/);
  assert.match(syncCore, /beginOwnedResourceOperation/);
  assert.doesNotMatch(syncCore, /(?:unordered_)?map\s*</);
  const ioAdv = readFileSync(resolve(root, 'cpp/core/filesystem_io/filesystem_io_advanced_core.cpp'), 'utf8');
  assert.match(ioAdv, /OperationTicket/);
});

test('filesystem 5 单元 Core 文件不得耦合 <uv.h>、旧扩展命名或手写 JSON parser', () => {
  const legacyPattern = new RegExp(`ofsn_filesystem_t|${['filesystem', 'ext'].join('_')}|${['ofsn', 'ext', ''].join('_')}|${['EXT', 'ERR', ''].join('_')}`);
  for (const unit of unitConfigs) {
    for (const filePath of unit.files) {
      const content = readFileSync(filePath, 'utf8');
      assert.doesNotMatch(content, /^\s*#\s*include\s*[<"][^">]*\buv\.h\s*[>"]/m);
      assert.doesNotMatch(content, legacyPattern);
      assert.doesNotMatch(content, /extractStringField|looksLikeJsonObject|jsonBytes/);
    }
  }
});
