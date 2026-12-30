// 普通 V2 与唯一的 2.0.0 cutover 合同必须明确分开。
import { isValidSemVer } from '../../lib/ofsl-contract-utils.mjs';

export function isOrdinaryV2ReleaseVersion(version) {
  if (!isValidSemVer(version)) return false;
  const [major, minor, patch] = version.split(/[+-]/u, 1)[0].split('.');
  return major === '2' && (minor !== '0' || patch !== '0');
}

export function isV2CutoverVersionVariant(version) {
  return isValidSemVer(version) && version !== '2.0.0' && version.split(/[+-]/u, 1)[0] === '2.0.0';
}
