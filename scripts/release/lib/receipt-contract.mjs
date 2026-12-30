// Release lane receipt 的统一外层合同；laneStatus 只描述宿主 CLI，不占用 status。
import { loadModulesRegistry, loadSdkTargetsRegistry } from '../../generator/load-sdk-targets.mjs';
import { sha256OfCanonicalJson } from './release-utils.mjs';
export const RECEIPT_STATUS_GO = 'GO';
export const RECEIPT_STATUS_NO_GO = 'NO-GO';
export const RECEIPT_TYPES = Object.freeze({
  native: 'native-artifacts-receipt',
  wasm: 'wasm-artifacts-receipt',
  sdk: 'sdk-package-receipt',
  fresh: 'fresh-offline-consumers-receipt',
  compatibility: 'compatibility-regression-receipt',
  formal: 'formal-gate-receipt',
});

export function resolveTargetContract({ rootDir, configuration = null, modulesRegistry = null, sdkTargetsRegistry = null } = {}) {
  const modules = modulesRegistry ?? loadModulesRegistry({ rootDir });
  const targets = sdkTargetsRegistry ?? loadSdkTargetsRegistry({ rootDir });
  const composition = configuration ?? modules.sdkCompositions?.ofstd ?? {};
  const activeTargets = [...(composition.activeTargets ?? composition.sdkTargets ?? [])];
  const frozenTargets = [...(composition.frozenTargets ?? (targets.targets ?? [])
    .filter((target) => target.supportStatus === 'frozen')
    .map((target) => target.id))];
  return { activeTargets, frozenTargets };
}

export function receiptContractFailures(receipt, { type, commit } = {}) {
  const failures = [];
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return ['receipt 缺失或不是对象'];
  if (receipt.receiptType !== type) failures.push(`receiptType 必须为 ${type}`);
  if (receipt.status !== RECEIPT_STATUS_GO) failures.push('status 必须为 GO');
  if (commit && receipt.commit !== commit && receipt.sourceCommit !== commit && receipt.candidateCommit !== commit) {
    failures.push('receipt commit 未绑定 source S');
  }
  return failures;
}

// receiptDigest 只绑定 receipt 自身的 canonical payload；文件格式化方式不是证据边界。
export function receiptDigestPayload(receipt) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return null;
  const { receiptDigest: _receiptDigest, ...payload } = receipt;
  return payload;
}

export function calculateReceiptDigest(receipt) {
  const payload = receiptDigestPayload(receipt);
  return payload === null ? null : sha256OfCanonicalJson(payload);
}

export function receiptDigestFailures(receipt, { label = 'receipt' } = {}) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return [`${label} 缺失或不是对象`];
  const expected = calculateReceiptDigest(receipt);
  return receipt.receiptDigest === expected ? [] : [`${label} receiptDigest 不是 canonical payload 摘要`];
}
