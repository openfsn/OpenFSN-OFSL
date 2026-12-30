// active ABI 只从已批准 Source 的原投影派生；历史读取复用父链已有权威作用域。
import assert from 'node:assert/strict';
import { resolve } from 'node:path';

import { isV2CAbiProjectionFunction } from '../../../scripts/generator/lib/emit-context-v2-projection.mjs';
import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { historicalContractAuthorityAtRoot } from './historicalContractAuthority.mjs';
import { repoRoot } from './inventoryModel.mjs';
import { buildSourceTargetExpectation } from './sourceTargetExpectation.mjs';

const VECTOR_COUNTS = Object.freeze({
  crypto: Object.freeze({ nativeVectorCount: 83, wasmVectorCount: 83 }),
  filesystem: Object.freeze({ nativeVectorCount: 49, wasmVectorCount: 33 }),
  logger: Object.freeze({ nativeVectorCount: 3, wasmVectorCount: 3 }),
});
let currentSourceExpectation;

// 普通 CLI 导入不应编译当前 Source；首次真实取值仍走完整投影与深冻结。
export function createDeferredCurrentModulesProfileExpectations() {
  let expectations;
  return Object.freeze(Object.defineProperties({}, Object.fromEntries(Object.keys(VECTOR_COUNTS).map((profile) => [
    profile,
    { enumerable: true, get: () => (expectations ??= buildModulesProfileExpectations())[profile] },
  ]))));
}

export function buildModulesProfileExpectations({ sourceRoot = repoRoot, allowHistoricalEvidence = false,
  candidate } = {}) {
  assert.ok(typeof sourceRoot === 'string' && sourceRoot.length > 0, 'modules Source root 声明缺失');
  const authorityRoot = resolve(sourceRoot);
  const expectation = authorityRoot === resolve(repoRoot)
    ? (currentSourceExpectation ??= freezeTree(buildSourceTargetExpectation()))
    : historicalExpectation(authorityRoot, allowHistoricalEvidence);
  assert.equal(resolve(expectation.sourceRoot), authorityRoot, 'modules Source expected root 漂移');
  if (candidate) {
    assert.equal(candidate.targetDecisions?.rowCount, expectation.rowCount, 'modules ABI 未绑定 Source target 行数');
    assert.equal(candidate.targetDecisions?.aggregateDigest, sha256OfCanonicalJson(expectation.rows),
      'modules ABI 未绑定 Source target exact-set');
  }
  return Object.freeze(Object.fromEntries(Object.entries(VECTOR_COUNTS).map(([profile, vectors]) => {
    const methods = expectation.rows.filter((row) => row.profile === profile && row.kind === 'method');
    assert.ok(methods.length > 0, `modules Source 缺少 ${profile} method 声明`);
    const active = methods.filter(isV2CAbiProjectionFunction);
    assert.ok(active.length > 0 && active.every((row) => typeof row.cSymbol === 'string' && row.cSymbol.length > 0),
      `modules Source ${profile} active ABI 缺少正式 C symbol`);
    assert.equal(new Set(active.map((row) => row.cSymbol)).size, active.length,
      `modules Source ${profile} active ABI C symbol 重复`);
    return [profile, Object.freeze({ activeMethodCount: active.length, ...vectors })];
  })));
}

function historicalExpectation(sourceRoot, allowHistoricalEvidence) {
  assert.equal(allowHistoricalEvidence, true, 'modules 历史 Source 只能在父链历史读取作用域使用');
  return historicalContractAuthorityAtRoot(sourceRoot).expectation;
}

function freezeTree(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) freezeTree(item);
    Object.freeze(value);
  }
  return value;
}
