// 全仓 C++ 模块内部源码级分层 DAG 依赖与防循环引用门禁单测（含裸文件名/<...>/环/僵尸豁免负例）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import {
  analyzeModuleDependencyDag,
  checkModuleDependencyDag,
} from '../../scripts/quality/check-module-dependency-dag.mjs';

const repoConfig = JSON.parse(readFileSync(resolve('config/module-dependency-dag.json'), 'utf8'));

test('全仓 C++ 模块内部依赖满足单向分层 DAG 且零循环引用与零僵尸豁免', () => {
  const result = checkModuleDependencyDag();
  assert.ok(result.scannedFiles >= 300, `应扫描全仓 cpp/{core,pal,runtime,c_api}，实际仅 ${result.scannedFiles}`);
  assert.ok(result.checkedCrossModuleEdges > 0, '应真实校验跨模块依赖边');
  assert.deepEqual(result.findings, [], `发现未备案跨模块依赖、僵尸豁免或循环引用：\n${result.findings.join('\n')}`);
});

test('DAG 门禁拦截裸文件名跨模块绕过与尖括号 <...> 包含绕过', () => {
  const minimalConfig = {
    ...repoConfig,
    frozenLegacyFileEdges: [],
  };
  const files = new Map([
    ['cpp/core/crypto/crypto_internal.h', '#pragma once\n'],
    ['cpp/c_api/ofsn_crypto.h', '#pragma once\n'],
    ['cpp/core/storage/bypass_bare.cpp', '#include "crypto_internal.h"\n'],
    ['cpp/core/storage/bypass_angle.cpp', '#include <ofsn_crypto.h>\n'],
  ]);
  const res = analyzeModuleDependencyDag(files, minimalConfig);
  assert.ok(
    res.findings.some((f) => f.includes('bypass_bare.cpp') && f.includes('crypto_internal.h')),
    `应拦截裸文件名越界包含，实际：${res.findings.join('; ')}`,
  );
  assert.ok(
    res.findings.some((f) => f.includes('bypass_angle.cpp') && f.includes('ofsn_crypto.h')),
    `应拦截尖括号跨模块 C API 包含，实际：${res.findings.join('; ')}`,
  );
});

test('DAG 门禁检测文件级循环引用与僵尸历史豁免', () => {
  const configWithZombie = {
    ...repoConfig,
    frozenLegacyFileEdges: [
      { fromFile: 'cpp/runtime/nonexistent.hpp', toFile: 'cpp/core/ofstd/nonexistent.h', reason: 'zombie' },
    ],
  };
  const files = new Map([
    ['cpp/core/storage/a.hpp', '#include "b.hpp"\n'],
    ['cpp/core/storage/b.hpp', '#include "a.hpp"\n'],
  ]);
  const res = analyzeModuleDependencyDag(files, configWithZombie);
  assert.ok(
    res.findings.some((f) => f.includes('文件级环') && f.includes('a.hpp') && f.includes('b.hpp')),
    `应检出文件级循环引用，实际：${res.findings.join('; ')}`,
  );
  assert.ok(
    res.findings.some((f) => f.includes('僵尸历史豁免') && f.includes('nonexistent.hpp')),
    `应检出未命中的僵尸历史豁免，实际：${res.findings.join('; ')}`,
  );
});
