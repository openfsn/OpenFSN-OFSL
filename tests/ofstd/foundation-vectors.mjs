// 单一 Foundation conformance corpus 加载器；所有宿主 smoke 必须从这里取得输入与期望。
import { readFileSync } from 'node:fs';

const versionHeader = readFileSync(new URL('../../cpp/runtime/ofsn_abi.h', import.meta.url), 'utf8');
export const foundationRuntimeVersions = Object.freeze(readFoundationRuntimeVersions(versionHeader));
const rawFoundationVectors = JSON.parse(
  readFileSync(new URL('../modules/ofstd/vectors/foundation.json', import.meta.url), 'utf8'),
);
export const foundationVectors = resolveFoundationVersionTokens(rawFoundationVectors, foundationRuntimeVersions);

export function foundationVector(id) {
  const vector = foundationVectors.find((item) => item.id === id);
  if (!vector) throw new Error(`缺少 Foundation vector: ${id}`);
  return vector;
}

export function readFoundationRuntimeVersions(header) {
  return {
    abi: readEncodedVersion(header, 'OFSN_ABI_VERSION'),
    ofstd: readEncodedVersion(header, 'OFSN_OFSTD_VERSION'),
  };
}

export function resolveFoundationVersionTokens(vectors, versions) {
  const replacements = new Map([
    ['$OFSN_ABI_VERSION', versions.abi.encoded],
    ['$OFSN_OFSTD_VERSION', versions.ofstd.encoded],
  ]);
  return vectors.map((vector) => {
    const resolved = structuredClone(vector);
    const version = resolved.expect?.version;
    if (typeof version === 'string' && version.startsWith('$OFSN_')) {
      if (!replacements.has(version)) throw new Error(`未知 Foundation version token: ${version}`);
      resolved.expect.version = replacements.get(version);
    }
    return resolved;
  });
}

function readEncodedVersion(header, prefix) {
  const parts = ['MAJOR', 'MINOR', 'PATCH'].map((part) => {
    const match = header.match(new RegExp(`^#define ${prefix}_${part} (\\d+)$`, 'mu'));
    if (!match) throw new Error(`Foundation version header 缺少 ${prefix}_${part}`);
    return Number(match[1]);
  });
  const [major, minor, patch] = parts;
  const encoded = (BigInt(major) << 48n) | (BigInt(minor) << 32n) | BigInt(patch);
  return { major, minor, patch, encoded: `0x${encoded.toString(16).padStart(16, '0')}` };
}
