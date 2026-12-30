// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
// device_identity.verifyAttestation 离线全链路真密码学防伪闭环验收测试：
// 运行期在内存动态构造真实 RFC 5280 Root CA + 合法叶证书（含真实 Android OID 1.3.6.1.4.1.11129.2.1.17 ASN.1 扩展
// 与 TPM 2.0 TPMS_ATTEST 载荷）及真实 ECDSA P-256 签名，覆盖全部 11 组安全正负例与 1200 次并发热吊销压测（零磁盘私钥文件）。
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveNativeCmakeToolchain } from '../../scripts/native/native-cmake-toolchain.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function currentTarget() {
  if (process.platform === 'win32') return 'windows-x64';
  if (process.platform === 'linux') return 'linux-x64';
  return null;
}

// ── 纯内存 ASN.1 DER 编码工具（零外部依赖，动态生成合规 X.509 v3 证书与 Android KeyDescription 扩展）──

function derLength(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let v = len;
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTlv(tagByte, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
  return Buffer.concat([Buffer.from([tagByte]), derLength(buf.length), buf]);
}

function derHighTagExplicit(tagNum, inner) {
  // ASN.1 高标签号编码（context-specific constructed = 0xBF + base-128 变长 tag）。
  const sub = [];
  let v = tagNum;
  sub.unshift(v & 0x7f);
  v >>= 7;
  while (v > 0) {
    sub.unshift(0x80 | (v & 0x7f));
    v >>= 7;
  }
  const buf = Buffer.isBuffer(inner) ? inner : Buffer.from(inner);
  return Buffer.concat([Buffer.from([0xbf, ...sub]), derLength(buf.length), buf]);
}

function derSequence(items) {
  return derTlv(0x30, Buffer.concat(items));
}

function derSet(items) {
  return derTlv(0x31, Buffer.concat(items));
}

function derInteger(numOrBuf) {
  let bytes;
  if (Buffer.isBuffer(numOrBuf)) {
    let i = 0;
    while (i + 1 < numOrBuf.length && numOrBuf[i] === 0) i += 1;
    bytes = numOrBuf.subarray(i);
    if (bytes[0] & 0x80) bytes = Buffer.concat([Buffer.from([0x00]), bytes]);
  } else {
    let n = BigInt(numOrBuf);
    const arr = [];
    do {
      arr.unshift(Number(n & 0xffn));
      n >>= 8n;
    } while (n > 0n);
    if (arr[0] & 0x80) arr.unshift(0x00);
    bytes = Buffer.from(arr);
  }
  return derTlv(0x02, bytes);
}

function derEnumerated(val) {
  return derTlv(0x0a, Buffer.from([val & 0xff]));
}

function derBoolean(v) {
  return derTlv(0x01, Buffer.from([v ? 0xff : 0x00]));
}

function derOctetString(buf) {
  return derTlv(0x04, buf);
}

function derBitString(buf, unusedBits = 0) {
  return derTlv(0x03, Buffer.concat([Buffer.from([unusedBits]), buf]));
}

function derOid(oidStr) {
  const parts = oidStr.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i += 1) {
    let v = parts[i];
    const enc = [v & 0x7f];
    v >>= 7;
    while (v > 0) {
      enc.unshift(0x80 | (v & 0x7f));
      v >>= 7;
    }
    out.push(...enc);
  }
  return derTlv(0x06, Buffer.from(out));
}

function derUtcTime(unixSec) {
  const d = new Date(unixSec * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  const yy = pad(d.getUTCFullYear() % 100);
  const s = `${yy}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  return derTlv(0x17, Buffer.from(s, 'ascii'));
}

function derCommonName(cn) {
  return derSequence([
    derSet([
      derSequence([
        derOid('2.5.4.3'),
        derTlv(0x0c, Buffer.from(cn, 'utf8')),
      ]),
    ]),
  ]);
}

function derExtension(oidStr, critical, valueDer) {
  const parts = [derOid(oidStr)];
  if (critical) parts.push(derBoolean(true));
  parts.push(derOctetString(valueDer));
  return derSequence(parts);
}

function derToPemText(derBuf) {
  const b64 = derBuf.toString('base64');
  const lines = [];
  for (let i = 0; i < b64.length; i += 64) lines.push(b64.slice(i, i + 64));
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

// 构造符合 Android Key Attestation 规范的 KeyDescription ASN.1 DER 扩展值（OID 1.3.6.1.4.1.11129.2.1.17），
// 默认包含 teeEnforced [702] origin=GENERATED 与 [704] rootOfTrust（非空 verifiedBootKey + deviceLocked=true + VERIFIED=0）。
function buildAndroidKeyDescriptionDer({
  attestationSecurityLevel,
  keymasterSecurityLevel,
  challengeBuf,
  includeOriginGenerated = true,
  originValue = 0,
  includeRootOfTrust = true,
  verifiedBootKey = createHash('sha256').update('ofsl-verified-boot-key-v1').digest(),
  deviceLocked = true,
  verifiedBootState = 0,
}) {
  const teeTags = [];
  if (includeOriginGenerated) {
    teeTags.push(derHighTagExplicit(702, derInteger(originValue)));
  }
  if (includeRootOfTrust) {
    teeTags.push(derHighTagExplicit(704, derSequence([
      derOctetString(verifiedBootKey),
      derBoolean(deviceLocked),
      derEnumerated(verifiedBootState),
    ])));
  }
  return derSequence([
    derInteger(4),                          // attestationVersion
    derEnumerated(attestationSecurityLevel),// attestationSecurityLevel (0=SW, 1=TEE, 2=StrongBox)
    derInteger(4),                          // keymasterVersion
    derEnumerated(keymasterSecurityLevel),  // keymasterSecurityLevel
    derOctetString(challengeBuf),           // attestationChallenge
    derOctetString(Buffer.alloc(0)),        // uniqueId
    derSequence([]),                        // softwareEnforced
    derSequence(teeTags),                   // teeEnforced
  ]);
}

// 签发标准 RFC 5280 X.509 v3 证书（ECDSA P-256 + SHA-256，全内存无磁盘私钥）。
function issueEcdsaP256Cert({
  serialHex,
  subjectCn,
  issuerCn,
  subjectPublicKey,
  issuerPrivateKey,
  issuerPublicKey,
  notBeforeUnixSec,
  notAfterUnixSec,
  isCa,
  extraExtensions = [],
}) {
  const ecdsaSha256AlgId = derSequence([derOid('1.2.840.10045.4.3.2')]);
  const subjectSpki = subjectPublicKey.export({ type: 'spki', format: 'der' });
  const issuerSpki = issuerPublicKey.export({ type: 'spki', format: 'der' });
  const subjectSki = createHash('sha256').update(subjectSpki).digest().subarray(0, 20);
  const issuerSki = createHash('sha256').update(issuerSpki).digest().subarray(0, 20);

  const exts = [
    derExtension('2.5.29.19', true, isCa ? derSequence([derBoolean(true)]) : derSequence([])),
    derExtension(
      '2.5.29.15',
      true,
      isCa ? derBitString(Buffer.from([0x06]), 1) : derBitString(Buffer.from([0x80]), 7),
    ),
    derExtension('2.5.29.14', false, derOctetString(subjectSki)),
    ...(!isCa ? [derExtension('2.5.29.35', false, derSequence([derTlv(0x80, issuerSki)]))] : []),
    ...extraExtensions,
  ];

  const tbs = derSequence([
    derTlv(0xa0, derInteger(2)),
    derInteger(Buffer.from(serialHex, 'hex')),
    ecdsaSha256AlgId,
    derCommonName(issuerCn),
    derSequence([derUtcTime(notBeforeUnixSec), derUtcTime(notAfterUnixSec)]),
    derCommonName(subjectCn),
    subjectSpki,
    derTlv(0xa3, derSequence(exts)),
  ]);

  const sigDer = cryptoSign('sha256', tbs, issuerPrivateKey);
  const certDer = derSequence([tbs, ecdsaSha256AlgId, derBitString(sigDer, 0)]);
  return {
    der: certDer,
    pem: derToPemText(certDer),
    derBase64: certDer.toString('base64'),
    spkiSha256Hex: createHash('sha256').update(subjectSpki).digest('hex'),
    serialHex: serialHex.toLowerCase(),
  };
}

// 与 hardware_attestation Core 与 device_identity Core 100% 同源的确定性 HW-L4 挑战绑定摘要公式。
function computeBindingDigest({ nonceHex, fingerprintDigestHex, principalId, appId, keyVersion, sessionContext }) {
  const u32be = (n) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n >>> 0, 0);
    return b;
  };
  const lenPrefixed = (buf) => Buffer.concat([u32be(buf.length), buf]);
  const h = createHash('sha256');
  h.update(Buffer.from('ofsl-hw-l4-v1\0', 'utf8'));
  h.update(lenPrefixed(Buffer.from(nonceHex, 'hex')));
  h.update(lenPrefixed(Buffer.from(fingerprintDigestHex.toLowerCase(), 'utf8')));
  h.update(lenPrefixed(Buffer.from(principalId, 'utf8')));
  h.update(lenPrefixed(Buffer.from(appId, 'utf8')));
  h.update(u32be(keyVersion));
  h.update(lenPrefixed(Buffer.from(sessionContext, 'utf8')));
  return h.digest();
}

// 构造符合 TCG TPM 2.0 Part 2 规范的原始大端 TPMT_PUBLIC 结构。
function buildTpmtPublic({
  objectAttributes = 0x00000032, // fixedTPM (0x02) | fixedParent (0x10) | sensitiveDataOrigin (0x20)
  nameAlg = 0x000b,              // TPM_ALG_SHA256
  uniqueSeed = 'ofsl-tpm2-ecc-p256-leaf-v1',
} = {}) {
  const header = Buffer.alloc(10);
  header.writeUInt16BE(0x0023, 0);          // type = TPM_ALG_ECC
  header.writeUInt16BE(nameAlg, 2);         // nameAlg = SHA-256 (0x000B) / SHA-384 (0x000C)
  header.writeUInt32BE(objectAttributes >>> 0, 4); // objectAttributes (TPMA_OBJECT)
  header.writeUInt16BE(0, 8);               // authPolicy.size = 0
  // ECC P-256 parameters (symmetric=NULL, scheme=ECDSA/SHA256, curveID=NIST_P256, kdf=NULL) + 确定性公钥点载荷。
  const eccParams = Buffer.from([0x00, 0x10, 0x00, 0x18, 0x00, 0x0b, 0x00, 0x03, 0x00, 0x10]);
  const pubCoord = createHash('sha256').update(uniqueSeed).digest();
  const xLen = Buffer.alloc(2);
  xLen.writeUInt16BE(pubCoord.length, 0);
  return Buffer.concat([header, eccParams, xLen, pubCoord]);
}

// 计算 TPM 2.0 对象名：Name = nameAlg_BE(2B) || Hash(TPMT_PUBLIC)。
function computeTpmObjectName(tpmtPublicBuf, nameAlg = 0x000b) {
  const algBe = Buffer.alloc(2);
  algBe.writeUInt16BE(nameAlg, 0);
  const hashName = nameAlg === 0x000c ? 'sha384' : 'sha256';
  const digest = createHash(hashName).update(tpmtPublicBuf).digest();
  return Buffer.concat([algBe, digest]);
}

// 构造符合 TCG TPM 2.0 Part 2 规范的 TPMS_ATTEST (TPM_ST_ATTEST_CERTIFY 0x8017) 原始字节流。
function buildTpmsAttestCertify(bindingDigestBuf, certifiedObjectNameBuf) {
  const u16be = (n) => {
    const b = Buffer.alloc(2);
    b.writeUInt16BE(n, 0);
    return b;
  };
  const magic = Buffer.from([0xff, 0x54, 0x43, 0x47]);        // TPM_GENERATED_VALUE
  const type = Buffer.from([0x80, 0x17]);                     // TPM_ST_ATTEST_CERTIFY
  const signerName = Buffer.concat([Buffer.from([0x00, 0x0b]), createHash('sha256').update('ak-name-v1').digest()]);
  const clockInfo = Buffer.alloc(17, 0x01);
  const firmwareVersion = Buffer.from([0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x01]);
  const qualifiedName = Buffer.concat([Buffer.from([0x00, 0x0b]), createHash('sha256').update('ak-certify-qn-v1').digest()]);
  return Buffer.concat([
    magic,
    type,
    u16be(signerName.length), signerName,
    u16be(bindingDigestBuf.length), bindingDigestBuf,
    clockInfo,
    firmwareVersion,
    u16be(certifiedObjectNameBuf.length), certifiedObjectNameBuf,
    u16be(qualifiedName.length), qualifiedName,
  ]);
}

// 构造精简合法 RFC 8949 CBOR 硬件证明信封（用于验证跨单元 format_cbor -> device_identity 纯值交接）。
function cborHead(major, len) {
  if (len < 24) return Buffer.from([(major << 5) | len]);
  if (len < 256) return Buffer.from([(major << 5) | 24, len]);
  const b = Buffer.alloc(3);
  b[0] = (major << 5) | 25;
  b.writeUInt16BE(len, 1);
  return b;
}

function cborText(s) {
  const raw = Buffer.from(s, 'utf8');
  return Buffer.concat([cborHead(3, raw.length), raw]);
}

function cborBytes(buf) {
  return Buffer.concat([cborHead(2, buf.length), buf]);
}

function buildMinimalCborAttestationObject(leafDerBuf, sigDerBuf) {
  const authData = Buffer.alloc(37, 0x42);
  const attStmtMap = Buffer.concat([
    cborHead(5, 2),
    cborText('sig'), cborBytes(sigDerBuf),
    cborText('x5c'), cborHead(4, 1), cborBytes(leafDerBuf),
  ]);
  return Buffer.concat([
    cborHead(5, 3),
    cborText('fmt'), cborText('android-key'),
    cborText('authData'), cborBytes(authData),
    cborText('attStmt'), attStmtMap,
  ]);
}

function ensureBuiltDeviceIdentityNative(workDir) {
  const target = currentTarget();
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: target });
  const modDir = resolve(layout.paths.libraries, 'native', 'device_identity');
  const dllName = process.platform === 'win32' ? 'ofsl_device_identity.dll' : 'libofsl_device_identity.so';
  const impName = process.platform === 'win32' ? 'ofsl_device_identity.lib' : 'libofsl_device_identity.so';

  // 若当前构建树缺少或早于最新 device_identity 源码，直接定向构建单模块 device_identity（严禁调用 build:profiles）。
  const dllFile = resolve(modDir, dllName);
  const impFile = resolve(modDir, impName);
  const coreSrcDir = resolve(repoRoot, 'cpp/core/device_identity');
  const latestSrcMtime = Math.max(
    ...readdirSync(coreSrcDir).map((f) => statSync(resolve(coreSrcDir, f)).mtimeMs),
  );
  const needsRebuild = !existsSync(dllFile)
    || !existsSync(impFile)
    || statSync(dllFile).mtimeMs < latestSrcMtime
    || statSync(impFile).mtimeMs < latestSrcMtime;
  if (needsRebuild) {
    const buildRes = runTestProcess(
      process.execPath,
      [resolve(repoRoot, 'scripts/native/build-module-native.mjs'), '--module', 'device_identity', '--output-target', target],
      { cwd: repoRoot, encoding: 'utf8', timeout: 600_000 },
    );
    assert.equal(buildRes.error, undefined, `构建 device_identity Native 异常：${buildRes.error?.message}`);
    assert.equal(
      buildRes.status,
      0,
      `构建 device_identity Native 失败：\n${buildRes.stdout ?? ''}\n${buildRes.stderr ?? ''}`,
    );
  }
  assert.ok(existsSync(dllFile), `缺少构建产物：${dllFile}`);
  assert.ok(existsSync(impFile), `缺少构建产物：${impFile}`);

  // 生成或收集 format_cbor Core 源码供跨单元按值联测编译。
  const cborCoreDir = resolve(repoRoot, 'cpp/core/format_cbor');
  const cborCoreSources = readdirSync(cborCoreDir)
    .filter((f) => f.endsWith('.cpp') && !f.endsWith('_generated_core_anchor.cpp'))
    .sort()
    .map((f) => resolve(cborCoreDir, f));

  // 确保有最小 runtime 符号供 format_cbor 独立编入驱动。
  return {
    dllPath: resolve(modDir, dllName),
    impPath: resolve(modDir, impName),
    cborCoreSources,
    workDir,
  };
}

function generateAllTestVectors(vecDir) {
  mkdirSync(vecDir, { recursive: true });
  const nowSec = 1_767_000_000;
  const nonceHex = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const fpHex = '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff';
  const principalId = 'user:tenant-a:u-9001';
  const appId = 'app.openfsn.security.test';
  const keyVersion = 2;
  const sessionContext = 'session:login:2026-12-25:tx-42';

  const bindingDigest = computeBindingDigest({
    nonceHex,
    fingerprintDigestHex: fpHex,
    principalId,
    appId,
    keyVersion,
    sessionContext,
  });

  // 1. 生成受信任厂商 Root CA 与非受信任 Rogue CA（均纯内存）。
  const trustedRootKp = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const trustedRoot = issueEcdsaP256Cert({
    serialHex: '010001',
    subjectCn: 'OFSL Trusted Hardware Root CA',
    issuerCn: 'OFSL Trusted Hardware Root CA',
    subjectPublicKey: trustedRootKp.publicKey,
    issuerPrivateKey: trustedRootKp.privateKey,
    issuerPublicKey: trustedRootKp.publicKey,
    notBeforeUnixSec: nowSec - 86_400 * 30,
    notAfterUnixSec: nowSec + 86_400 * 365,
    isCa: true,
  });

  const rogueRootKp = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const rogueRoot = issueEcdsaP256Cert({
    serialHex: '099901',
    subjectCn: 'Rogue Untrusted Self CA',
    issuerCn: 'Rogue Untrusted Self CA',
    subjectPublicKey: rogueRootKp.publicKey,
    issuerPrivateKey: rogueRootKp.privateKey,
    issuerPublicKey: rogueRootKp.publicKey,
    notBeforeUnixSec: nowSec - 86_400,
    notAfterUnixSec: nowSec + 86_400 * 30,
    isCa: true,
  });

  // 2. TPM 2.0 合法叶证书 + 真实 TPMT_PUBLIC + 实时计算 Name 写入 TPMS_ATTEST (CERTIFY) 再签名。
  const tpmLeafKp = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const tpmLeaf = issueEcdsaP256Cert({
    serialHex: '020010',
    subjectCn: 'TPM2 Hardware AK Leaf',
    issuerCn: 'OFSL Trusted Hardware Root CA',
    subjectPublicKey: tpmLeafKp.publicKey,
    issuerPrivateKey: trustedRootKp.privateKey,
    issuerPublicKey: trustedRootKp.publicKey,
    notBeforeUnixSec: nowSec - 3600,
    notAfterUnixSec: nowSec + 86_400 * 30,
    isCa: false,
  });
  const validTpmtPublic = buildTpmtPublic({ objectAttributes: 0x00000032, nameAlg: 0x000b });
  const validTpmName = computeTpmObjectName(validTpmtPublic, 0x000b);
  const tpmQuote = buildTpmsAttestCertify(bindingDigest, validTpmName);
  const tpmSig = cryptoSign('sha256', tpmQuote, tpmLeafKp.privateKey);

  // 2b. 缺少 fixedTPM (0x02) 位但摘要与签名均合法的 TPMT_PUBLIC（用于验证必从受保护二进制位校验）。
  const exportableTpmtPublic = buildTpmtPublic({ objectAttributes: 0x00000030, nameAlg: 0x000b });
  const exportableTpmName = computeTpmObjectName(exportableTpmtPublic, 0x000b);
  const exportableTpmQuote = buildTpmsAttestCertify(bindingDigest, exportableTpmName);
  const exportableTpmSig = cryptoSign('sha256', exportableTpmQuote, tpmLeafKp.privateKey);

  // 2c. 篡改 1 字节导致 TPMS_CERTIFY_INFO.name 错配的 TPMT_PUBLIC。
  const tamperedTpmtPublic = Buffer.from(validTpmtPublic);
  tamperedTpmtPublic[tamperedTpmtPublic.length - 1] ^= 0x01;

  // 3. Android TEE 合法叶证书（含真实 OID 1.3.6.1.4.1.11129.2.1.17 扩展）。
  const teeLeafKp = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const teeExtDer = buildAndroidKeyDescriptionDer({
    attestationSecurityLevel: 1,
    keymasterSecurityLevel: 1,
    challengeBuf: bindingDigest,
    includeOriginGenerated: true,
    originValue: 0,
  });
  const teeLeaf = issueEcdsaP256Cert({
    serialHex: '030020',
    subjectCn: 'Android TEE Key Attestation Leaf',
    issuerCn: 'OFSL Trusted Hardware Root CA',
    subjectPublicKey: teeLeafKp.publicKey,
    issuerPrivateKey: trustedRootKp.privateKey,
    issuerPublicKey: trustedRootKp.publicKey,
    notBeforeUnixSec: nowSec - 3600,
    notAfterUnixSec: nowSec + 86_400 * 30,
    isCa: false,
    extraExtensions: [derExtension('1.3.6.1.4.1.11129.2.1.17', false, teeExtDer)],
  });
  const teeSig = cryptoSign('sha256', bindingDigest, teeLeafKp.privateKey);

  // 4. 非受信任 CA 签发的叶证书。
  const rogueLeafKp = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const rogueLeaf = issueEcdsaP256Cert({
    serialHex: '040030',
    subjectCn: 'Rogue Attestation Leaf',
    issuerCn: 'Rogue Untrusted Self CA',
    subjectPublicKey: rogueLeafKp.publicKey,
    issuerPrivateKey: rogueRootKp.privateKey,
    issuerPublicKey: rogueRootKp.publicKey,
    notBeforeUnixSec: nowSec - 3600,
    notAfterUnixSec: nowSec + 86_400 * 30,
    isCa: false,
    extraExtensions: [derExtension('1.3.6.1.4.1.11129.2.1.17', false, teeExtDer)],
  });
  const rogueSig = cryptoSign('sha256', bindingDigest, rogueLeafKp.privateKey);

  // 5. Android SOFTWARE (0) 模拟级叶证书（即使由受信任 Root CA 签发仍必拒）。
  const swLeafKp = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const swExtDer = buildAndroidKeyDescriptionDer({
    attestationSecurityLevel: 0,
    keymasterSecurityLevel: 0,
    challengeBuf: bindingDigest,
    includeOriginGenerated: true,
    originValue: 0,
  });
  const swLeaf = issueEcdsaP256Cert({
    serialHex: '050040',
    subjectCn: 'Android Software Emulated Leaf',
    issuerCn: 'OFSL Trusted Hardware Root CA',
    subjectPublicKey: swLeafKp.publicKey,
    issuerPrivateKey: trustedRootKp.privateKey,
    issuerPublicKey: trustedRootKp.publicKey,
    notBeforeUnixSec: nowSec - 3600,
    notAfterUnixSec: nowSec + 86_400 * 30,
    isCa: false,
    extraExtensions: [derExtension('1.3.6.1.4.1.11129.2.1.17', false, swExtDer)],
  });
  const swSig = cryptoSign('sha256', bindingDigest, swLeafKp.privateKey);

  // 6. 已过期叶证书。
  const expiredLeaf = issueEcdsaP256Cert({
    serialHex: '060050',
    subjectCn: 'Expired TEE Leaf',
    issuerCn: 'OFSL Trusted Hardware Root CA',
    subjectPublicKey: teeLeafKp.publicKey,
    issuerPrivateKey: trustedRootKp.privateKey,
    issuerPublicKey: trustedRootKp.publicKey,
    notBeforeUnixSec: nowSec - 86_400 * 20,
    notAfterUnixSec: nowSec - 86_400,
    isCa: false,
    extraExtensions: [derExtension('1.3.6.1.4.1.11129.2.1.17', false, teeExtDer)],
  });

  // 7. Android rootOfTrust 负例（缺失 rootOfTrust、解锁 Bootloader、UNVERIFIED 启动状态）与越界安全等级 99。
  const issueAndroidVariantLeaf = (serialHex, cn, extOpts) => {
    const extDer = buildAndroidKeyDescriptionDer({
      attestationSecurityLevel: 1,
      keymasterSecurityLevel: 1,
      challengeBuf: bindingDigest,
      ...extOpts,
    });
    return issueEcdsaP256Cert({
      serialHex,
      subjectCn: cn,
      issuerCn: 'OFSL Trusted Hardware Root CA',
      subjectPublicKey: teeLeafKp.publicKey,
      issuerPrivateKey: trustedRootKp.privateKey,
      issuerPublicKey: trustedRootKp.publicKey,
      notBeforeUnixSec: nowSec - 3600,
      notAfterUnixSec: nowSec + 86_400 * 30,
      isCa: false,
      extraExtensions: [derExtension('1.3.6.1.4.1.11129.2.1.17', false, extDer)],
    });
  };
  const noRotLeaf = issueAndroidVariantLeaf('070061', 'Android Missing RootOfTrust Leaf', { includeRootOfTrust: false });
  const unlockedLeaf = issueAndroidVariantLeaf('070062', 'Android Unlocked Bootloader Leaf', { deviceLocked: false });
  const unverifiedBootLeaf = issueAndroidVariantLeaf('070063', 'Android Unverified Boot Leaf', { verifiedBootState: 2 });
  const badSecLevelLeaf = issueAndroidVariantLeaf('070064', 'Android Bad SecLevel 99 Leaf', { attestationSecurityLevel: 99 });

  const basePolicy = {
    trustedRootCaPems: [trustedRoot.pem],
    authoritativeNowUnixSec: nowSec,
    minAcceptedTimestampUnixSec: nowSec - 600,
    maxClockSkewSec: 300,
    revokedSerialHexList: [],
    revokedSpkiSha256HexList: [],
    minSecurityLevel: 3,
    expectedNonceHex: nonceHex,
    expectedFingerprintDigestHex: fpHex,
    expectedPrincipalId: principalId,
    expectedAppId: appId,
    minKeyVersion: 2,
    expectedSessionContext: sessionContext,
  };

  const tpmInput = {
    schemaVersion: 'ofsl.attest.v1',
    attestationLevel: 4,
    issuedAtUnixSec: nowSec - 10,
    nonceHex,
    fingerprintDigestHex: fpHex,
    principalId,
    appId,
    keyVersion,
    sessionContext,
    signatureHex: tpmSig.toString('hex'),
    signatureAlgorithm: 'ECDSA_P256_SHA256',
    certificateChainPem: [tpmLeaf.pem],
    certificateChainDerBase64: [],
    hardwareQuoteHex: tpmQuote.toString('hex'),
    hardwareClaimsJson: JSON.stringify({
      tpmtPublicHex: validTpmtPublic.toString('hex'),
      bindingDigestHex: bindingDigest.toString('hex'),
    }),
  };

  const teeInput = {
    schemaVersion: 'ofsl.attest.v1',
    attestationLevel: 3,
    issuedAtUnixSec: nowSec - 5,
    nonceHex,
    fingerprintDigestHex: fpHex,
    principalId,
    appId,
    keyVersion,
    sessionContext,
    signatureHex: teeSig.toString('hex'),
    signatureAlgorithm: 'ECDSA_P256_SHA256',
    certificateChainPem: [teeLeaf.pem],
    certificateChainDerBase64: [],
    hardwareQuoteHex: null,
    hardwareClaimsJson: JSON.stringify({ bindingDigestHex: bindingDigest.toString('hex') }),
  };

  const writeCase = (id, inputObj, policyObj) => {
    writeFileSync(join(vecDir, `${id}.input.json`), JSON.stringify(inputObj), 'utf8');
    writeFileSync(join(vecDir, `${id}.policy.json`), JSON.stringify(policyObj), 'utf8');
  };

  // 用例 1~10
  writeCase('01_valid_tpm', tpmInput, basePolicy);
  writeCase('02_valid_android_tee', teeInput, basePolicy);

  // 用例 3：CBOR 二进制样本 + 按值交接 DER Base64 证书链输入
  writeFileSync(join(vecDir, '03_cbor_envelope.bin'), buildMinimalCborAttestationObject(teeLeaf.der, teeSig));
  writeCase('03_cbor_handoff', {
    ...teeInput,
    certificateChainPem: [],
    certificateChainDerBase64: [teeLeaf.derBase64],
  }, basePolicy);

  writeCase('04a_untrusted_root', {
    ...teeInput,
    certificateChainPem: [rogueLeaf.pem, rogueRoot.pem],
    signatureHex: rogueSig.toString('hex'),
  }, basePolicy);
  writeCase('04b_missing_root', teeInput, { ...basePolicy, trustedRootCaPems: [] });

  writeCase('05a_android_software_level', {
    ...teeInput,
    certificateChainPem: [swLeaf.pem],
    signatureHex: swSig.toString('hex'),
  }, basePolicy);
  writeCase('05b_missing_non_exportable_ext', {
    ...tpmInput,
    attestationLevel: 3,
    hardwareQuoteHex: null,
    signatureHex: cryptoSign('sha256', bindingDigest, tpmLeafKp.privateKey).toString('hex'),
  }, basePolicy);
  writeCase('05c_tpm_missing_fixed_attrs', {
    ...tpmInput,
    hardwareQuoteHex: exportableTpmQuote.toString('hex'),
    signatureHex: exportableTpmSig.toString('hex'),
    hardwareClaimsJson: JSON.stringify({
      tpmtPublicHex: exportableTpmtPublic.toString('hex'),
    }),
  }, basePolicy);
  writeCase('05d_tpm_forged_unsigned_claims_only', {
    ...tpmInput,
    hardwareClaimsJson: JSON.stringify({
      tpmaObjectAttributes: 50,
      credentialBinding: 'forged-unsigned-json-claim',
    }),
  }, basePolicy);
  writeCase('05e_tpm_public_tampered_name_mismatch', {
    ...tpmInput,
    hardwareClaimsJson: JSON.stringify({
      tpmtPublicHex: tamperedTpmtPublic.toString('hex'),
    }),
  }, basePolicy);

  writeCase('06_session_context_tampered', {
    ...teeInput,
    sessionContext: 'session:hijacked:relay-farm-99',
  }, basePolicy);

  const tamperedSig = Buffer.from(teeSig);
  tamperedSig[tamperedSig.length - 1] ^= 0x01;
  writeCase('07_signature_tampered', {
    ...teeInput,
    signatureHex: tamperedSig.toString('hex'),
  }, basePolicy);

  writeCase('08a_clock_rollback', teeInput, {
    ...basePolicy,
    authoritativeNowUnixSec: nowSec - 1000,
    minAcceptedTimestampUnixSec: nowSec,
  });
  writeCase('08b_cert_expired', {
    ...teeInput,
    certificateChainPem: [expiredLeaf.pem],
  }, basePolicy);

  writeCase('09_key_version_downgrade', {
    ...teeInput,
    keyVersion: 1,
  }, { ...basePolicy, minKeyVersion: 2 });

  writeCase('10a_revoked_serial', teeInput, {
    ...basePolicy,
    revokedSerialHexList: [teeLeaf.serialHex.toUpperCase()],
  });
  writeCase('10b_revoked_spki', teeInput, {
    ...basePolicy,
    revokedSpkiSha256HexList: [teeLeaf.spkiSha256Hex],
  });
  const colonSpki = `0x${teeLeaf.spkiSha256Hex.toUpperCase().match(/../g).join(':')}`;
  writeCase('10c_revoked_spki_colon_format', teeInput, {
    ...basePolicy,
    revokedSpkiSha256HexList: [colonSpki],
  });
  writeCase('10d_malformed_revoked_spki_not_hex', teeInput, {
    ...basePolicy,
    revokedSpkiSha256HexList: ['not-hex'],
  });
  writeCase('10e_malformed_revoked_spki_short', teeInput, {
    ...basePolicy,
    revokedSpkiSha256HexList: ['00112233445566778899aabbccddeeff'],
  });
  writeCase('10f_malformed_revoked_serial', teeInput, {
    ...basePolicy,
    revokedSerialHexList: ['zz-invalid'],
  });

  // 用例 12：Android rootOfTrust 完整性与安全等级上界回归
  writeCase('12a_android_missing_root_of_trust', {
    ...teeInput,
    certificateChainPem: [noRotLeaf.pem],
  }, basePolicy);
  writeCase('12b_android_unlocked_bootloader', {
    ...teeInput,
    certificateChainPem: [unlockedLeaf.pem],
  }, basePolicy);
  writeCase('12c_android_unverified_boot_state', {
    ...teeInput,
    certificateChainPem: [unverifiedBootLeaf.pem],
  }, basePolicy);
  writeCase('12d_android_invalid_security_level_99', {
    ...teeInput,
    certificateChainPem: [badSecLevelLeaf.pem],
  }, basePolicy);
}

test('HW-L4 device_identity.verifyAttestation 全 11 项防伪闭环与 1200 次并发热吊销 Native 实机验收', {
  skip: currentTarget() === null,
  timeout: 360_000,
}, () => {
  const workDir = mkRepoTempDir(repoRoot, ['device-identity-attest'], 'closure');
  writeFileSync(
    join(workDir, 'README.md'),
    '# device_identity.verifyAttestation 实机验收临时目录\n\n归属：verifyAttestationSecurityClosure.test.mjs；测试结束自动清理。\n',
    'utf8',
  );
  try {
    const vecDir = join(workDir, 'vectors');
    generateAllTestVectors(vecDir);

    const built = ensureBuiltDeviceIdentityNative(workDir);
    const driverCpp = resolve(repoRoot, 'tests/device_identity/native/verify_attestation_security_suite.cpp');
    const cApiInc = resolve(repoRoot, 'cpp/c_api');
    const runtimeInc = resolve(repoRoot, 'cpp/runtime');
    const ofstdInc = resolve(repoRoot, 'cpp/core/ofstd');
    const cborInc = resolve(repoRoot, 'cpp/core/format_cbor');

    if (process.platform === 'win32') {
      copyFileSync(built.dllPath, join(workDir, 'ofsl_device_identity.dll'));
      const tools = resolveNativeTools();
      const toolchain = resolveNativeCmakeToolchain({ vcvars: tools.vcvars, cwd: repoRoot });
      const exePath = join(workDir, 'verify_attestation_security_suite.exe');
      const objDir = join(workDir, 'obj');
      mkdirSync(objDir, { recursive: true });
      const compile = runTestProcess(
        toolchain.compiler,
        [
          '/nologo', '/std:c++20', '/EHsc', '/O2', '/MT', '/utf-8', '/DNOMINMAX',
          `/I${cApiInc}`, `/I${runtimeInc}`, `/I${ofstdInc}`, `/I${cborInc}`,
          driverCpp, ...built.cborCoreSources,
          `/Fo${objDir}\\`, `/Fe${exePath}`,
          '/link', built.impPath,
        ],
        { cwd: repoRoot, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 120_000 },
      );
      assert.equal(compile.error, undefined, `编译 verify_attestation_security_suite 异常：${compile.error?.message}`);
      assert.equal(compile.status, 0, `编译失败：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`);

      const run = runTestProcess(exePath, [vecDir], {
        cwd: workDir,
        env: toolchain.executionEnvironment,
        encoding: 'utf8',
        timeout: 120_000,
      });
      assert.equal(run.error, undefined, `运行套件异常：${run.error?.message}`);
      assert.equal(run.status, 0, `套件运行失败：\n${run.stdout ?? ''}\n${run.stderr ?? ''}`);
      assert.match(run.stdout ?? '', /DEVICE_IDENTITY_VERIFY_ATTESTATION_CLOSURE_OK total_concurrent=1200/u);
    } else {
      const exePath = join(workDir, 'verify_attestation_security_suite');
      const libDir = dirname(built.impPath);
      const compile = runTestProcess(
        'c++',
        [
          '-std=c++20', '-O2', '-pthread',
          `-I${cApiInc}`, `-I${runtimeInc}`, `-I${ofstdInc}`, `-I${cborInc}`,
          driverCpp, ...built.cborCoreSources,
          built.impPath, `-Wl,-rpath,${libDir}`,
          '-o', exePath,
        ],
        { cwd: repoRoot, encoding: 'utf8', timeout: 120_000 },
      );
      assert.equal(compile.error, undefined, `编译异常：${compile.error?.message}`);
      assert.equal(compile.status, 0, `编译失败：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`);

      const run = runTestProcess(exePath, [vecDir], {
        cwd: workDir,
        encoding: 'utf8',
        timeout: 120_000,
      });
      assert.equal(run.error, undefined, `运行异常：${run.error?.message}`);
      assert.equal(run.status, 0, `运行失败：\n${run.stdout ?? ''}\n${run.stderr ?? ''}`);
      assert.match(run.stdout ?? '', /DEVICE_IDENTITY_VERIFY_ATTESTATION_CLOSURE_OK total_concurrent=1200/u);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});

test('负向回归：软件叶证书伪造 TPM_ST_ATTEST_QUOTE (0x8018) + 未签名 tpmtPublicHex 必被拒绝且绝不授予 HARDWARE_TPM', {
  skip: currentTarget() === null,
  timeout: 180_000,
}, () => {
  const workDir = mkRepoTempDir(repoRoot, ['device-identity-attest'], 'forged-quote');
  writeFileSync(
    join(workDir, 'README.md'),
    '# B-1 伪造 TPM_ST_ATTEST_QUOTE 负向回归临时目录\n\n归属：verifyAttestationSecurityClosure.test.mjs；测试结束自动清理。\n',
    'utf8',
  );
  try {
    const nowSec = 1_767_000_000;
    const nonceHex = 'b1c2d3e4f5061728394a5b6c7d8e9f01';
    const fpHex = '223344556677889900aabbccddeeff11223344556677889900aabbccddeeff11';
    const principalId = 'user:tenant-b:u-404';
    const appId = 'app.openfsn.security.test';
    const keyVersion = 1;
    const sessionContext = 'session:forged-quote:tx-1';
    const bindingDigest = computeBindingDigest({
      nonceHex, fingerprintDigestHex: fpHex, principalId, appId, keyVersion, sessionContext,
    });

    const rootKp = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const rootCert = issueEcdsaP256Cert({
      serialHex: '010099', subjectCn: 'OFSL Test Root CA', issuerCn: 'OFSL Test Root CA',
      subjectPublicKey: rootKp.publicKey, issuerPrivateKey: rootKp.privateKey, issuerPublicKey: rootKp.publicKey,
      notBeforeUnixSec: nowSec - 86_400, notAfterUnixSec: nowSec + 86_400 * 30, isCa: true,
    });
    const swLeafKp = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const swLeaf = issueEcdsaP256Cert({
      serialHex: '020099', subjectCn: 'Software Forged Quote Leaf', issuerCn: 'OFSL Test Root CA',
      subjectPublicKey: swLeafKp.publicKey, issuerPrivateKey: rootKp.privateKey, issuerPublicKey: rootKp.publicKey,
      notBeforeUnixSec: nowSec - 3600, notAfterUnixSec: nowSec + 86_400 * 10, isCa: false,
    });

    // 构造合法格式但未覆盖 TPMT_PUBLIC Name 的 TPM_ST_ATTEST_QUOTE (0x8018) 载荷并用软件叶证书签名。
    const signerName = Buffer.from([0x00, 0x0b, ...createHash('sha256').update('sw-forged-ak').digest()]);
    const forgedQuote = Buffer.concat([
      Buffer.from([0xff, 0x54, 0x43, 0x47, 0x80, 0x18]),
      Buffer.from([(signerName.length >> 8) & 0xff, signerName.length & 0xff]), signerName,
      Buffer.from([0x00, 0x20]), bindingDigest,
      Buffer.alloc(25, 0x01),
      Buffer.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
    ]);
    const forgedSig = cryptoSign('sha256', forgedQuote, swLeafKp.privateKey);

    const inputObj = {
      schemaVersion: 'ofsl.attest.v1',
      attestationLevel: 4,
      issuedAtUnixSec: nowSec - 10,
      nonceHex,
      fingerprintDigestHex: fpHex,
      principalId,
      appId,
      keyVersion,
      sessionContext,
      signatureHex: forgedSig.toString('hex'),
      signatureAlgorithm: 'ECDSA_P256_SHA256',
      certificateChainPem: [swLeaf.pem],
      certificateChainDerBase64: [],
      hardwareQuoteHex: forgedQuote.toString('hex'),
      hardwareClaimsJson: JSON.stringify({
        tpmtPublicHex: '0023000b00030472000000000000',
        bindingDigestHex: bindingDigest.toString('hex'),
      }),
    };
    const policyObj = {
      trustedRootCaPems: [rootCert.pem],
      authoritativeNowUnixSec: nowSec,
      minAcceptedTimestampUnixSec: nowSec - 600,
      maxClockSkewSec: 300,
      revokedSerialHexList: [],
      revokedSpkiSha256HexList: [],
      minSecurityLevel: 4,
      expectedNonceHex: nonceHex,
      expectedFingerprintDigestHex: fpHex,
      expectedPrincipalId: principalId,
      expectedAppId: appId,
      minKeyVersion: keyVersion,
      expectedSessionContext: sessionContext,
    };

    const inPath = join(workDir, 'forged_input.json');
    const polPath = join(workDir, 'forged_policy.json');
    writeFileSync(inPath, JSON.stringify(inputObj), 'utf8');
    writeFileSync(polPath, JSON.stringify(policyObj), 'utf8');

    const driverPath = join(workDir, 'check_forged_quote.cpp');
    writeFileSync(driverPath, [
      '// 负向回归测试驱动：验证软件伪造 TPM_ST_ATTEST_QUOTE 被严格拒绝。',
      '#include "ofsn_device_identity.h"',
      '#include <cstdio>',
      '#include <fstream>',
      '#include <sstream>',
      '#include <string>',
      'static std::string rd(const char* p){std::ifstream f(p,std::ios::binary);std::ostringstream s;s<<f.rdbuf();return s.str();}',
      'int main(int c,char** v){if(c<3)return 2;auto a=rd(v[1]),b=rd(v[2]);uint64_t n=0;',
      'if(ofsn_device_identity_attestation_verify(reinterpret_cast<const uint8_t*>(a.data()),a.size(),reinterpret_cast<const uint8_t*>(b.data()),b.size(),nullptr,0,&n)!=OFSN_OK)return 3;',
      'std::string o(static_cast<size_t>(n),0);uint64_t g=0;',
      'if(ofsn_device_identity_attestation_verify(reinterpret_cast<const uint8_t*>(a.data()),a.size(),reinterpret_cast<const uint8_t*>(b.data()),b.size(),reinterpret_cast<uint8_t*>(o.data()),n,&g)!=OFSN_OK)return 4;',
      'std::fwrite(o.data(),1,static_cast<size_t>(g),stdout);return 0;}',
    ].join('\n') + '\n', 'utf8');

    const built = ensureBuiltDeviceIdentityNative(workDir);
    const cApiInc = resolve(repoRoot, 'cpp/c_api');
    const runtimeInc = resolve(repoRoot, 'cpp/runtime');
    let run;
    if (process.platform === 'win32') {
      copyFileSync(built.dllPath, join(workDir, 'ofsl_device_identity.dll'));
      const tools = resolveNativeTools();
      const toolchain = resolveNativeCmakeToolchain({ vcvars: tools.vcvars, cwd: repoRoot });
      const exePath = join(workDir, 'check_forged_quote.exe');
      const compile = runTestProcess(
        toolchain.compiler,
        ['/nologo', '/std:c++20', '/EHsc', '/O2', '/MT', '/utf-8', `/I${cApiInc}`, `/I${runtimeInc}`, driverPath, `/Fe${exePath}`, '/link', built.impPath],
        { cwd: workDir, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 120_000 },
      );
      assert.equal(compile.status, 0, `编译负向回归驱动失败：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`);
      run = runTestProcess(exePath, [inPath, polPath], { cwd: workDir, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 60_000 });
    } else {
      const exePath = join(workDir, 'check_forged_quote');
      const compile = runTestProcess(
        'c++',
        ['-std=c++20', '-O2', `-I${cApiInc}`, `-I${runtimeInc}`, driverPath, built.impPath, `-Wl,-rpath,${dirname(built.impPath)}`, '-o', exePath],
        { cwd: workDir, encoding: 'utf8', timeout: 120_000 },
      );
      assert.equal(compile.status, 0, `编译负向回归驱动失败：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`);
      run = runTestProcess(exePath, [inPath, polPath], { cwd: workDir, encoding: 'utf8', timeout: 60_000 });
    }
    assert.equal(run.status, 0, `执行负向回归驱动失败：\n${run.stdout ?? ''}\n${run.stderr ?? ''}`);
    const verdict = JSON.parse((run.stdout ?? '').trim());
    assert.equal(verdict.valid, false, `伪造 TPM_ST_ATTEST_QUOTE 必须被拒绝：${run.stdout}`);
    assert.notEqual(verdict.verifiedLevel, 4, `伪造 TPM_ST_ATTEST_QUOTE 绝不得授予 HARDWARE_TPM(4)：${run.stdout}`);
    assert.equal(verdict.verifiedLevel, 1, `伪造 TPM_ST_ATTEST_QUOTE verifiedLevel 应降为 NONE(1)：${run.stdout}`);
    const reasons = verdict.failureReasons ?? verdict.reasons ?? [];
    assert.ok(Array.isArray(reasons) && reasons.length > 0, `伪造 TPM_ST_ATTEST_QUOTE 必须返回拒绝原因：${run.stdout}`);
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});
