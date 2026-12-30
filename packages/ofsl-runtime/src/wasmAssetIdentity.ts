// 身份是原包链声明的预期值；Runtime 独立验证实际 WASM 字节与 C ABI。

import { loadFailure } from './loadDiagnostics.js';

export interface OfslWasmAssetIdentity {
  readonly unit: string;
  readonly packageName: string;
  readonly packageVersion: string;
  readonly inputDigest: string;
  readonly wasmSha256: string;
  readonly wasmBytes: number;
  readonly expectedCAbi: string;
  readonly binaryUnit?: string;
}

const fields = ['unit', 'packageName', 'packageVersion', 'inputDigest', 'wasmSha256', 'wasmBytes', 'expectedCAbi'] as const;
const allowedFields = new Set<PropertyKey>([...fields, 'binaryUnit']);
const binaryUnitPattern = /^[a-z][a-z0-9_]{0,63}$/;

export function snapshotAssetIdentity(value: unknown, unit: string): OfslWasmAssetIdentity {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || fields.some((key) => !Object.hasOwn(value, key))
      || Reflect.ownKeys(value).some((key) => !allowedFields.has(key))) {
    throw new TypeError('WASM 资产身份必须仅包含规定的七个字段或可选 binaryUnit');
  }
  const raw = value as Record<string, unknown>;
  const hasBinaryUnit = Object.hasOwn(value, 'binaryUnit');
  const result = Object.fromEntries(fields.map((key) => [key, raw[key]])) as {
    unit: string;
    packageName: string;
    packageVersion: string;
    inputDigest: string;
    wasmSha256: string;
    wasmBytes: number;
    expectedCAbi: string;
    binaryUnit?: string;
  };
  if (hasBinaryUnit) {
    if (typeof raw.binaryUnit !== 'string' || !binaryUnitPattern.test(raw.binaryUnit)) {
      throw new TypeError('WASM 资产身份 binaryUnit 字段无效');
    }
    result.binaryUnit = raw.binaryUnit;
  }
  if (fields.some((key) => key !== 'wasmBytes' && typeof result[key] !== 'string')
      || !/^[a-z][a-z0-9_]*$/.test(result.unit) || result.unit !== unit
      || !/^@openfsn\/[a-z0-9][a-z0-9._-]*$/.test(result.packageName) || result.packageName.length > 214
      || !validSemver(result.packageVersion)
      || !/^[a-f0-9]{64}$/.test(result.inputDigest) || !/^[a-f0-9]{64}$/.test(result.wasmSha256)
      || !Number.isSafeInteger(result.wasmBytes) || result.wasmBytes < 0) {
    throw new TypeError('WASM 资产身份字段无效');
  }
  parseExpectedCAbi(result.expectedCAbi);
  return Object.freeze(result);
}

export function identityKey(identity: OfslWasmAssetIdentity): string {
  return JSON.stringify([...fields.map((field) => identity[field]), identity.binaryUnit ?? '']);
}

/** 生成用于同 binaryUnit 多契约单元共享实例的资产 proof 键。 */
export function assetProofKey(identity: OfslWasmAssetIdentity): string {
  const shared = identity.binaryUnit
    ? fields.map((field) => (field === 'unit' ? identity.binaryUnit! : identity[field]))
    : fields.map((field) => identity[field]);
  return JSON.stringify([...shared, identity.binaryUnit ?? '']);
}

export function parseExpectedCAbi(value: string): bigint {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) {
    throw new TypeError('expectedCAbi 必须为无前导零的 major.minor.patch');
  }
  const [major, minor, patch] = value.split('.').map(BigInt);
  if (major > 65535n || minor > 65535n || patch > 4294967295n) throw new RangeError('expectedCAbi 超出 C ABI 字段范围');
  return (major << 48n) | (minor << 32n) | patch;
}

function validSemver(value: string): boolean {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/.exec(value);
  return !!match && (!match[4] || match[4].split('.').every((part) => !/^\d+$/.test(part) || /^(0|[1-9]\d*)$/.test(part)));
}

export async function readVerifiedWasm(
  moduleName: string,
  moduleUrl: URL,
  identity: OfslWasmAssetIdentity,
): Promise<Uint8Array> {
  const wasmAssetName = identity.binaryUnit ?? moduleName;
  const wasmUrl = new URL(`${wasmAssetName}.wasm`, moduleUrl);
  let bytes: Uint8Array;
  let response: Response | undefined;
  try {
    if (wasmUrl.protocol === 'file:' && typeof process !== 'undefined' && process.versions?.node && process.release?.name === 'node') {
      const { readFile } = await import('node:fs/promises');
      bytes = new Uint8Array(await readFile(wasmUrl));
    } else if (wasmUrl.protocol === 'http:' || wasmUrl.protocol === 'https:') {
      const fetched = await fetch(wasmUrl);
      if (typeof Response !== 'undefined' && fetched instanceof Response) response = fetched;
      if (!fetched.ok) throw new Error('WASM HTTP 响应失败');
      bytes = new Uint8Array(await fetched.arrayBuffer());
    } else throw new Error('不支持的 WASM 字节协议');
  } catch (cause) {
    throw loadFailure(moduleName, 'wasm-read', wasmUrl, cause, response && !response.ok ? 'http-status' : 'unknown', response);
  }
  if (bytes.byteLength !== identity.wasmBytes) {
    throw loadFailure(moduleName, 'integrity', wasmUrl, new Error('WASM 字节长度不符'), 'length-mismatch', response);
  }
  let digest: string;
  try {
    digest = [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))]
      .map((byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch (cause) { throw loadFailure(moduleName, 'integrity', wasmUrl, cause, 'unknown', response); }
  if (digest !== identity.wasmSha256) {
    throw loadFailure(moduleName, 'integrity', wasmUrl, new Error('WASM 摘要不符'), 'sha256-mismatch', response);
  }
  return bytes;
}
