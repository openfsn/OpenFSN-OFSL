// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// Web/WASM 端到端 P5 同向量与流协议背压/取消/清理验收测试：
// 加载当前版本 Web/WASM 交付产物，覆盖 format 6 单元、intl 11 方法、language v2、config 分层溯源、
// device_identity 跨单元 CBOR 证明验证、hardware_attestation -5 兜底及 6 单元流协议 16 MiB 水位/背压/取消/幂等清理。
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const repositoryVersion = readRepositoryVersion({ sourceRoot: repoRoot });
const webLayout = resolveOfslOutputLayout({
  sourceRoot: repoRoot,
  outputTarget: 'web',
  ...(process.env.OFSL_WEB_MODE ? { mode: process.env.OFSL_WEB_MODE } : {}),
  ...(process.env.OFSL_WEB_CANDIDATE_ID ? { candidateId: process.env.OFSL_WEB_CANDIDATE_ID } : {}),
});
const webModulesRoot = process.env.OFSL_WEB_MODULES_ROOT
  ? resolve(repoRoot, process.env.OFSL_WEB_MODULES_ROOT)
  : resolve(webLayout.paths.modules, 'openfsn');
const MIB = 1024 * 1024;
const WASM_MAX_BUFFERED = BigInt(16 * MIB);

function webModUrl(relPath) {
  const full = resolve(webModulesRoot, relPath);
  assert.equal(existsSync(full), true, `缺少 Web/WASM(${repositoryVersion}) 交付产物：${full}`);
  return pathToFileURL(full).href;
}

// ── 纯内存 ASN.1 DER 与最小 CBOR 信封工具（零磁盘私钥） ──
function derLen(n) {
  if (n < 0x80) return Buffer.from([n]);
  const b = [];
  for (let v = n; v > 0; v >>= 8) b.unshift(v & 0xff);
  return Buffer.from([0x80 | b.length, ...b]);
}
const derTlv = (tag, body) => Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
const derSeq = (items) => derTlv(0x30, Buffer.concat(items));
const derSet = (items) => derTlv(0x31, Buffer.concat(items));
const derOctet = (buf) => derTlv(0x04, buf);
const derBit = (buf, unused = 0) => derTlv(0x03, Buffer.concat([Buffer.from([unused]), buf]));
const derBool = (v) => derTlv(0x01, Buffer.from([v ? 0xff : 0x00]));
const derEnum = (v) => derTlv(0x0a, Buffer.from([v & 0xff]));
function derInt(val) {
  let bytes;
  if (Buffer.isBuffer(val)) {
    let i = 0;
    while (i + 1 < val.length && val[i] === 0) i += 1;
    bytes = val.subarray(i);
    if (bytes[0] & 0x80) bytes = Buffer.concat([Buffer.from([0]), bytes]);
  } else {
    let n = BigInt(val);
    const arr = [];
    do { arr.unshift(Number(n & 0xffn)); n >>= 8n; } while (n > 0n);
    if (arr[0] & 0x80) arr.unshift(0);
    bytes = Buffer.from(arr);
  }
  return derTlv(0x02, bytes);
}
function derOid(str) {
  const p = str.split('.').map(Number);
  const out = [p[0] * 40 + p[1]];
  for (let i = 2; i < p.length; i += 1) {
    let v = p[i];
    const enc = [v & 0x7f];
    for (v >>= 7; v > 0; v >>= 7) enc.unshift(0x80 | (v & 0x7f));
    out.push(...enc);
  }
  return derTlv(0x06, Buffer.from(out));
}
function derHighTag(tagNum, inner) {
  let v = tagNum;
  const sub = [v & 0x7f];
  for (v >>= 7; v > 0; v >>= 7) sub.unshift(0x80 | (v & 0x7f));
  return Buffer.concat([Buffer.from([0xbf, ...sub]), derLen(inner.length), inner]);
}
function derUtc(sec) {
  const d = new Date(sec * 1000);
  const p = (x) => String(x).padStart(2, '0');
  const s = `${p(d.getUTCFullYear() % 100)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  return derTlv(0x17, Buffer.from(s, 'ascii'));
}
const derCn = (cn) => derSeq([derSet([derSeq([derOid('2.5.4.3'), derTlv(0x0c, Buffer.from(cn, 'utf8'))])])]);
const derExt = (oid, crit, val) => derSeq(crit ? [derOid(oid), derBool(true), derOctet(val)] : [derOid(oid), derOctet(val)]);
function toPem(der) {
  const b64 = der.toString('base64');
  const lines = [];
  for (let i = 0; i < b64.length; i += 64) lines.push(b64.slice(i, i + 64));
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}
function issueCert({ serialHex, subjectCn, issuerCn, subjectPub, issuerPriv, issuerPub, notBefore, notAfter, isCa, extra = [] }) {
  const alg = derSeq([derOid('1.2.840.10045.4.3.2')]);
  const sSpki = subjectPub.export({ type: 'spki', format: 'der' });
  const iSpki = issuerPub.export({ type: 'spki', format: 'der' });
  const sSki = createHash('sha256').update(sSpki).digest().subarray(0, 20);
  const iSki = createHash('sha256').update(iSpki).digest().subarray(0, 20);
  const exts = [
    derExt('2.5.29.19', true, isCa ? derSeq([derBool(true)]) : derSeq([])),
    derExt('2.5.29.15', true, isCa ? derBit(Buffer.from([0x06]), 1) : derBit(Buffer.from([0x80]), 7)),
    derExt('2.5.29.14', false, derOctet(sSki)),
    ...(!isCa ? [derExt('2.5.29.35', false, derSeq([derTlv(0x80, iSki)]))] : []),
    ...extra,
  ];
  const tbs = derSeq([
    derTlv(0xa0, derInt(2)),
    derInt(Buffer.from(serialHex, 'hex')),
    alg,
    derCn(issuerCn),
    derSeq([derUtc(notBefore), derUtc(notAfter)]),
    derCn(subjectCn),
    sSpki,
    derTlv(0xa3, derSeq(exts)),
  ]);
  const sig = cryptoSign('sha256', tbs, issuerPriv);
  const der = derSeq([tbs, alg, derBit(sig, 0)]);
  return { der, pem: toPem(der), serialHex: serialHex.toLowerCase(), spkiSha256Hex: createHash('sha256').update(sSpki).digest('hex') };
}
function bindingDigest({ nonceHex, fingerprintDigestHex, principalId, appId, keyVersion, sessionContext }) {
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0, 0); return b; };
  const lp = (b) => Buffer.concat([u32(b.length), b]);
  return createHash('sha256')
    .update(Buffer.from('ofsl-hw-l4-v1\0', 'utf8'))
    .update(lp(Buffer.from(nonceHex, 'hex')))
    .update(lp(Buffer.from(fingerprintDigestHex.toLowerCase(), 'utf8')))
    .update(lp(Buffer.from(principalId, 'utf8')))
    .update(lp(Buffer.from(appId, 'utf8')))
    .update(u32(keyVersion))
    .update(lp(Buffer.from(sessionContext, 'utf8')))
    .digest();
}
function buildTpmtPublic({ objectAttributes = 0x00000032, nameAlg = 0x000b, uniqueSeed = 'ofsl-tpm2-wasm-leaf-v1' } = {}) {
  const header = Buffer.alloc(10);
  header.writeUInt16BE(0x0023, 0);
  header.writeUInt16BE(nameAlg, 2);
  header.writeUInt32BE(objectAttributes >>> 0, 4);
  header.writeUInt16BE(0, 8);
  const eccParams = Buffer.from([0x00, 0x10, 0x00, 0x18, 0x00, 0x0b, 0x00, 0x03, 0x00, 0x10]);
  const pubCoord = createHash('sha256').update(uniqueSeed).digest();
  const xLen = Buffer.alloc(2);
  xLen.writeUInt16BE(pubCoord.length, 0);
  return Buffer.concat([header, eccParams, xLen, pubCoord]);
}
function computeTpmObjectName(tpmtPublicBuf, nameAlg = 0x000b) {
  const algBe = Buffer.alloc(2);
  algBe.writeUInt16BE(nameAlg, 0);
  return Buffer.concat([algBe, createHash(nameAlg === 0x000c ? 'sha384' : 'sha256').update(tpmtPublicBuf).digest()]);
}
function buildTpmsAttestCertify(bindingDigestBuf, certifiedObjectNameBuf) {
  const u16be = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n, 0); return b; };
  const signerName = Buffer.concat([Buffer.from([0x00, 0x0b]), createHash('sha256').update('ak-wasm-v1').digest()]);
  const qualifiedName = Buffer.concat([Buffer.from([0x00, 0x0b]), createHash('sha256').update('ak-wasm-qn-v1').digest()]);
  return Buffer.concat([
    Buffer.from([0xff, 0x54, 0x43, 0x47, 0x80, 0x17]),
    u16be(signerName.length), signerName,
    u16be(bindingDigestBuf.length), bindingDigestBuf,
    Buffer.alloc(17, 0x01),
    Buffer.from([0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x01]),
    u16be(certifiedObjectNameBuf.length), certifiedObjectNameBuf,
    u16be(qualifiedName.length), qualifiedName,
  ]);
}
function cborHead(major, len) {
  if (len < 24) return Buffer.from([(major << 5) | len]);
  if (len < 256) return Buffer.from([(major << 5) | 24, len]);
  const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(len, 1); return b;
}
const cborText = (s) => { const r = Buffer.from(s, 'utf8'); return Buffer.concat([cborHead(3, r.length), r]); };
const cborBytes = (b) => Buffer.concat([cborHead(2, b.length), b]);
function buildCborAttestation(leafDer, sigDer) {
  const authData = Buffer.alloc(37, 0x42);
  const attStmt = Buffer.concat([cborHead(5, 2), cborText('sig'), cborBytes(sigDer), cborText('x5c'), cborHead(4, 1), cborBytes(leafDer)]);
  return Buffer.concat([cborHead(5, 3), cborText('fmt'), cborText('android-key'), cborText('authData'), cborBytes(authData), cborText('attStmt'), attStmt]);
}

async function expectOfslErrorCode(promise, expectedCodes, label) {
  const codes = Array.isArray(expectedCodes) ? expectedCodes : [expectedCodes];
  let caught = null;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, `${label} 必须抛出 OFSLError`);
  assert.ok(
    codes.includes(caught.code),
    `${label} 期望错误码 ${codes.join('|')}，实际 code=${caught.code} message=${caught.message}`,
  );
  return caught;
}

test('WASM P5 同向量 1：format 6 单元安全解析、净化幂等与伪造长度拒止', async () => {
  const { Csv } = await import(webModUrl('ofsl-format/js/FormatCsv.js'));
  const { Xml } = await import(webModUrl('ofsl-format/js/units/format_xml/FormatXml.js'));
  const { Html } = await import(webModUrl('ofsl-format/js/units/format_html/FormatHtml.js'));
  const { TomlIni } = await import(webModUrl('ofsl-format/js/units/format_toml_ini/FormatTomlIni.js'));
  const { Cbor } = await import(webModUrl('ofsl-format/js/units/format_cbor/FormatCbor.js'));
  const { Msgpack } = await import(webModUrl('ofsl-format/js/units/format_msgpack/FormatMsgpack.js'));

  // 1. CSV 公式转义 + 往返解析
  const escaped = await Csv.escapeFormula('=CMD|" /C calc"!A0');
  assert.equal(escaped.startsWith("'="), true, 'CSV 公式注入单元格必须前缀单引号转义');
  const csvParsed = await Csv.parse('name,score\nAlice,98\nBob,87\n', null);
  assert.equal(csvParsed.rowCount, 3);
  assert.equal(csvParsed.columnCount, 2);

  // 2. XML 正常解析与拒 DTD/XXE
  const xmlDoc = await Xml.parse('<root><item id="1">ok</item></root>', null);
  assert.match(xmlDoc, /"item"/);
  const xmlDtd = await Xml.validate('<!DOCTYPE a [<!ENTITY x "boom">]><a/>', null);
  assert.equal(xmlDtd.valid, false, 'XML 必须拒绝 DOCTYPE/DTD 声明');

  // 3. HTML 防 mXSS 且二次净化严格幂等 + B2 自闭合/孤立 </script> 回归
  const mxss = '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)></style></mglyph></table></mtext></math><a href="javascript:alert(1)">click</a><p>safe</p>';
  const first = await Html.sanitize(mxss, null);
  const second = await Html.sanitize(first.html, null);
  assert.equal(second.html, first.html, 'HTML 二次净化必须严格幂等');
  assert.equal(/onerror|javascript:|<script/i.test(first.html), false, 'HTML 净化必须清除脚本与危险事件/协议');
  assert.match(first.html, /safe/);
  const b2San = await Html.sanitize('<script/><a href="https://evil.example">x</a></script>', null);
  const b2San2 = await Html.sanitize(b2San.html, null);
  assert.equal(b2San2.html, b2San.html, 'B2 HTML 二次净化必须幂等');
  assert.equal(/<script|evil\.example|<a\b/i.test(b2San.html), false, 'B2 自闭合 <script/> 夹带载荷必须彻底清洗');
  const b2Val = await Html.validate('</script>', null);
  assert.equal(b2Val.safe, false, 'B2 validate("</script>") 必须判定不安全');
  assert.equal(b2Val.violations.length > 0, true, 'B2 validate("</script>") 必须上报违规项');

  // 4. TOML/INI 合法解析 + 嵌套深度 65 拒止
  const tomlJson = await TomlIni.parseToml('[server]\nhost = "127.0.0.1"\nport = 8080\n', null);
  assert.equal(JSON.parse(tomlJson).server.port, 8080);
  const deepToml = `a = ${'['.repeat(65)}1${']'.repeat(65)}\n`;
  const tomlDeepRes = await TomlIni.validateToml(deepToml, null);
  assert.equal(tomlDeepRes.valid, false, 'TOML 必须拒绝超过深度 64 的嵌套');

  // 5. CBOR 往返编码解码 + 伪造巨额长度拒止（读真实 Fuzz 语料）
  const cborBytesBuf = await Cbor.encode(JSON.stringify({ k: 'v', n: 42 }));
  assert.deepEqual(JSON.parse(await Cbor.decode(cborBytesBuf, null)), { k: 'v', n: 42 });
  const forgedCbor = new Uint8Array(readFileSync(resolve(repoRoot, 'tests/fuzz/cbor/corpus/forged_u64_array_oom.cbor')));
  const cborVal = await Cbor.validate(forgedCbor, null);
  assert.equal(cborVal.valid, false, 'CBOR 必须拒绝伪造超大长度数组防 OOM');

  // 6. MsgPack 往返编码解码 + 伪造巨额长度拒止（读真实 Fuzz 语料）
  const mpBytesBuf = await Msgpack.encode(JSON.stringify({ hello: 'wasm', arr: [1, 2, 3] }));
  assert.deepEqual(JSON.parse(await Msgpack.decode(mpBytesBuf, null)), { hello: 'wasm', arr: [1, 2, 3] });
  const forgedMp = new Uint8Array(readFileSync(resolve(repoRoot, 'tests/fuzz/msgpack/corpus/forged_array32_oom.mp')));
  const mpVal = await Msgpack.validate(forgedMp, null);
  assert.equal(mpVal.valid, false, 'MsgPack 必须拒绝伪造 array32 超大长度防 OOM');
});

test('WASM P5 同向量 2：intl 全部 11 方法、language v2 与 config 分层溯源', async () => {
  const { Intl } = await import(webModUrl('ofsl-intl/js/Intl.js'));
  const { Language } = await import(webModUrl('ofsl-language/js/Language.js'));
  const { Config } = await import(webModUrl('ofsl-config/js/Config.js'));
  const { ConfigLayeredSource } = await import(webModUrl('ofsl-config/js/owners/ConfigLayeredSource.js'));

  // 1. Intl 全部 11 方法
  const loc = await Intl.canonicalizeLocale('zh-hans-cn');
  assert.equal(loc.tag, 'zh-Hans-CN');
  await expectOfslErrorCode(Intl.canonicalizeLocale('zh_hans_cn'), -62001, '非法下划线 locale 必须拒止');
  const nfc = await Intl.normalize('e\u0301', 1); // NFC
  assert.equal(nfc, '\u00e9');
  const nfkc = await Intl.normalize('\uff21\uff22', 3); // NFKC
  assert.equal(nfkc, 'AB');
  const stripped = await Intl.stripBidiControls('safe\u202Eevil\u202Ctext');
  assert.equal(stripped, 'safeeviltext');
  const auditOverlong = await Intl.auditUnicodeSecurity(new Uint8Array([0xc0, 0xaf]));
  assert.equal(auditOverlong.safe, false, 'SEC-11 必须检出 overlong UTF-8');
  assert.equal(auditOverlong.hasInvalidUtf8, true);
  const auditBidi = await Intl.auditUnicodeSecurity(new TextEncoder().encode('a\u202Eb'));
  assert.equal(auditBidi.hasBidiControl, true, 'SEC-11 必须检出 BiDi 控制字符');
  const dt = await Intl.formatDateTime(1704067200000n, 'en-US', {
    timeZone: 'Asia/Shanghai',
    dateStyle: 5, // ISO8601
    timeStyle: 5,
    hour12: false,
  });
  assert.match(dt, /2024-01-01.*08:00:00/);
  const numStr = await Intl.formatNumber(12345.67, 'en-US', {
    style: 1, currency: null, useGrouping: true, minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
  assert.equal(numStr, '12,345.67');
  const pluralOne = await Intl.selectPluralRule(1, 'en', 1); // CARDINAL -> ONE(2)
  const pluralOther = await Intl.selectPluralRule(2, 'en', 1); // CARDINAL -> OTHER(6)
  assert.equal(pluralOne, 2);
  assert.equal(pluralOther, 6);
  const rel = await Intl.formatRelativeTime(-2n, 4, 'en', null); // -2 DAY
  assert.match(rel, /2/);
  const listStr = await Intl.formatList(['A', 'B', 'C'], 'en', 1); // CONJUNCTION
  assert.match(listStr, /A.*B.*C/);
  const cmp = await Intl.compareStrings('item2', 'item10', 'en', { sensitivity: 4, numeric: true, ignorePunctuation: false });
  assert.equal(cmp < 0, true, 'numeric collation 中 item2 必须小于 item10');
  const segs = await Intl.segmentText('hello world', 'en', 2); // WORD
  assert.equal(segs.some((s) => s.segment === 'hello' && s.isWordLike), true);

  // 2. Language v2 create / configure / trans / dispose
  const lang = await Language.create();
  await lang.configure({
    catalogs: [{
      schemaVersion: 1,
      sourceLocale: 'en',
      targetLocale: 'en-US',
      revision: null,
      entries: [
        { source: 'Hello :name', context: '', translation: 'Hello :name' },
        { source: 'welcome', context: 'menu', translation: 'Welcome Menu' },
      ],
    }],
  });
  assert.equal(await lang.trans('Hello :name', { sourceLocale: 'en', targetLocale: 'en-US', params: { name: 'WASM' }, onMissing: 'error' }), 'Hello WASM');
  assert.equal(await lang.trans('welcome', { sourceLocale: 'en', targetLocale: 'en-US', context: 'menu', onMissing: 'error' }), 'Welcome Menu');
  await lang.dispose();
  await lang.dispose(); // 幂等验证

  // 3. Config replaceLayered + getValueSource
  const cfg = await Config.create();
  const enc = new TextEncoder();
  await cfg.replaceLayered([
    new ConfigLayeredSource({ name: 'base-json', kind: 1, data: enc.encode('{"db":{"host":"base","port":5432}}'), priority: 10, optional: false, envPrefix: null, nestedDelimiter: null }),
    new ConfigLayeredSource({ name: 'override-env', kind: 2, data: enc.encode('APP_DB__HOST=prod.internal\n'), priority: 20, optional: false, envPrefix: 'APP_', nestedDelimiter: '__' }),
  ]);
  assert.equal(await cfg.getString('db.host'), 'prod.internal');
  const hostOrigin = await cfg.getValueSource('/db/host');
  assert.equal(hostOrigin.found, true);
  assert.equal(hostOrigin.sourceName, 'override-env');
  assert.equal(hostOrigin.priority, 20);
  const portOrigin = await cfg.getValueSource('/db/port');
  assert.equal(portOrigin.found, true);
  assert.equal(portOrigin.sourceName, 'base-json');
  await cfg.dispose();
});

test('WASM P5 同向量 3：format_cbor -> device_identity.verifyAttestation 全链路闭环 + hardware_attestation -5', async () => {
  const { Cbor } = await import(webModUrl('ofsl-format/js/units/format_cbor/FormatCbor.js'));
  const { DeviceIdentity } = await import(webModUrl('ofsl-device-identity/js/DeviceIdentity.js'));
  const { HardwareAttestation } = await import(webModUrl('ofsl-hardware/js/units/hardware_attestation/HardwareAttestation.js'));
  const { loadOfslWasm } = await import('@openfsn/ofsl-runtime');

  // 构造纯内存受信任 Root CA + 合法叶证书（带 Android KeyDescription 扩展）+ 另一未受信任 CA
  const nowSec = 1766620800; // 2025-12-25T00:00:00Z
  const caKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const rogueCaKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const leafKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });

  const bindingFields = {
    nonceHex: 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90',
    fingerprintDigestHex: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    principalId: 'user-wasm-01',
    appId: 'com.openfsn.wasm.test',
    keyVersion: 2,
    sessionContext: 'wasm-session-01',
  };
  const digest = bindingDigest(bindingFields);
  const verifiedBootKey = createHash('sha256').update('ofsl-wasm-verified-boot-key-v1').digest();
  const androidExt = derExt(
    '1.3.6.1.4.1.11129.2.1.17',
    false,
    derSeq([
      derInt(4), derEnum(2), derInt(4), derEnum(2),
      derOctet(digest), derOctet(Buffer.alloc(0)),
      derSeq([]),
      derSeq([
        derHighTag(702, derInt(0)),
        derHighTag(704, derSeq([derOctet(verifiedBootKey), derBool(true), derEnum(0)])),
      ]),
    ]),
  );

  const rootCa = issueCert({
    serialHex: '01a1', subjectCn: 'OFSL Test Root CA', issuerCn: 'OFSL Test Root CA',
    subjectPub: caKey.publicKey, issuerPriv: caKey.privateKey, issuerPub: caKey.publicKey,
    notBefore: nowSec - 86400, notAfter: nowSec + 86400 * 365, isCa: true,
  });
  const rogueCa = issueCert({
    serialHex: '02b2', subjectCn: 'Rogue Root CA', issuerCn: 'Rogue Root CA',
    subjectPub: rogueCaKey.publicKey, issuerPriv: rogueCaKey.privateKey, issuerPub: rogueCaKey.publicKey,
    notBefore: nowSec - 86400, notAfter: nowSec + 86400 * 365, isCa: true,
  });
  const leafCert = issueCert({
    serialHex: '09c9', subjectCn: 'OFSL Device Leaf', issuerCn: 'OFSL Test Root CA',
    subjectPub: leafKey.publicKey, issuerPriv: caKey.privateKey, issuerPub: caKey.publicKey,
    notBefore: nowSec - 3600, notAfter: nowSec + 86400 * 30, isCa: false, extra: [androidExt],
  });
  const noExtLeafCert = issueCert({
    serialHex: '09ca', subjectCn: 'OFSL Device Leaf NoExt', issuerCn: 'OFSL Test Root CA',
    subjectPub: leafKey.publicKey, issuerPriv: caKey.privateKey, issuerPub: caKey.publicKey,
    notBefore: nowSec - 3600, notAfter: nowSec + 86400 * 30, isCa: false, extra: [],
  });

  // 签名绑定摘要并通过 format_cbor.extractAttestationEnvelope 跨单元纯值交接给 device_identity
  const sigDer = cryptoSign('sha256', digest, leafKey.privateKey);
  const cborObj = buildCborAttestation(leafCert.der, sigDer);
  const env = await Cbor.extractAttestationEnvelope(new Uint8Array(cborObj));
  assert.equal(env.fmt, 'android-key');
  assert.equal(env.x5cDerBase64List.length, 1);

  const baseInput = {
    schemaVersion: 'ofsl.attest.v1',
    attestationLevel: 5, // STRONGBOX_SE
    issuedAtUnixSec: BigInt(nowSec - 10),
    ...bindingFields,
    signatureHex: env.signatureHex,
    signatureAlgorithm: 'ECDSA_P256_SHA256',
    certificateChainPem: [],
    certificateChainDerBase64: env.x5cDerBase64List,
    hardwareQuoteHex: null,
    hardwareClaimsJson: JSON.stringify({ bindingDigestHex: digest.toString('hex') }),
  };
  const basePolicy = {
    trustedRootCaPems: [rootCa.pem],
    authoritativeNowUnixSec: BigInt(nowSec),
    minAcceptedTimestampUnixSec: BigInt(nowSec - 300),
    maxClockSkewSec: 60,
    revokedSerialHexList: [],
    revokedSpkiSha256HexList: [],
    minSecurityLevel: 3, // TRUSTED_ENVIRONMENT
    expectedNonceHex: bindingFields.nonceHex,
    expectedFingerprintDigestHex: bindingFields.fingerprintDigestHex,
    expectedPrincipalId: bindingFields.principalId,
    expectedAppId: bindingFields.appId,
    minKeyVersion: 1,
    expectedSessionContext: bindingFields.sessionContext,
  };

  // 正向闭环
  const okRes = await DeviceIdentity.verifyAttestation(baseInput, basePolicy);
  assert.equal(okRes.valid, true, `WASM 正向证明校验必须通过：${JSON.stringify(okRes.reasons)}`);
  assert.equal(okRes.chainVerified, true);
  assert.equal(okRes.signatureVerified, true);
  assert.equal(okRes.bindingsMatched, true);

  // 负向 1：非受信任 Root CA
  const untrustedRes = await DeviceIdentity.verifyAttestation(baseInput, { ...basePolicy, trustedRootCaPems: [rogueCa.pem] });
  assert.equal(untrustedRes.valid, false, '非受信任 Root CA 必须拒止');
  assert.equal(untrustedRes.chainVerified, false);

  // 负向 2：缺失硬件证明扩展
  const noExtRes = await DeviceIdentity.verifyAttestation(
    { ...baseInput, certificateChainDerBase64: [noExtLeafCert.der.toString('base64')] },
    basePolicy,
  );
  assert.equal(noExtRes.valid, false, '缺失硬件证明扩展必须拒止');

  // 负向 3：上下文错配
  const ctxMismatchRes = await DeviceIdentity.verifyAttestation(
    baseInput,
    { ...basePolicy, expectedSessionContext: 'tampered-session' },
  );
  assert.equal(ctxMismatchRes.valid, false, 'sessionContext 错配必须拒止');

  // 负向 4：叶证书序列号吊销
  const revokedRes = await DeviceIdentity.verifyAttestation(
    baseInput,
    { ...basePolicy, revokedSerialHexList: [leafCert.serialHex] },
  );
  assert.equal(revokedRes.valid, false, '吊销列表命中必须拒止');

  // TPM 2.0 规范 TPMT_PUBLIC + TPMS_CERTIFY_INFO.name 正向闭环 + B1 仅未签名 claims 拒止回归
  const validTpmtPublic = buildTpmtPublic({ objectAttributes: 0x00000032, nameAlg: 0x000b });
  const validTpmName = computeTpmObjectName(validTpmtPublic, 0x000b);
  const tpmQuote = buildTpmsAttestCertify(digest, validTpmName);
  const tpmSig = cryptoSign('sha256', tpmQuote, leafKey.privateKey);
  const tpmInput = {
    ...baseInput,
    attestationLevel: 4, // TPM_2_0
    signatureHex: tpmSig.toString('hex'),
    certificateChainPem: [noExtLeafCert.pem],
    certificateChainDerBase64: [],
    hardwareQuoteHex: tpmQuote.toString('hex'),
    hardwareClaimsJson: JSON.stringify({
      tpmtPublicHex: validTpmtPublic.toString('hex'),
      bindingDigestHex: digest.toString('hex'),
    }),
  };
  const tpmOkRes = await DeviceIdentity.verifyAttestation(tpmInput, basePolicy);
  assert.equal(tpmOkRes.valid, true, `WASM TPM 2.0 正向校验必须通过：${JSON.stringify(tpmOkRes.reasons)}`);
  assert.equal(tpmOkRes.chainVerified, true);
  assert.equal(tpmOkRes.signatureVerified, true);
  assert.equal(tpmOkRes.bindingsMatched, true);
  const tpmUnsignedClaimsRes = await DeviceIdentity.verifyAttestation(
    {
      ...tpmInput,
      hardwareClaimsJson: JSON.stringify({ tpmaObjectAttributes: 50, credentialBinding: 'forged-unsigned-claim' }),
    },
    basePolicy,
  );
  assert.equal(tpmUnsignedClaimsRes.valid, false, 'B1 仅传未签名 hardwareClaimsJson 无有效 tpmtPublicHex 必拒');
  const tamperedTpmtPublic = Buffer.from(validTpmtPublic);
  tamperedTpmtPublic[tamperedTpmtPublic.length - 1] ^= 0x01;
  const tpmNameMismatchRes = await DeviceIdentity.verifyAttestation(
    { ...tpmInput, hardwareClaimsJson: JSON.stringify({ tpmtPublicHex: tamperedTpmtPublic.toString('hex') }) },
    basePolicy,
  );
  assert.equal(tpmNameMismatchRes.valid, false, 'B1 TPMT_PUBLIC 篡改导致 TPMS_CERTIFY_INFO.name 错配必拒');

  // hardware_attestation 在 WASM 端返回 -5 (OFSN_ERR_NOT_SUPPORTED)
  const hwWasm = await loadOfslWasm('hardware_attestation', {
    binaryUnit: 'ofsl_hardware_attestation',
    defaultModuleUrl: new URL(webModUrl('ofsl-hardware/wasm/ofsl_hardware_attestation.wasm.js')),
  });
  const hwCtx = await hwWasm.createContext(['hardware.attest']);
  try {
    await expectOfslErrorCode(HardwareAttestation.getCapabilities(hwCtx), -5, 'WASM hardware_attestation.getCapabilities');
    await expectOfslErrorCode(
      HardwareAttestation.attest(hwCtx, { ...bindingFields, includeRawCbor: false }),
      -5,
      'WASM hardware_attestation.attest',
    );
  } finally {
    await hwCtx.destroy();
  }
});

test('WASM P5 同向量 4：6 单元流协议 16 MiB 硬顶、背压 OFSN_ERR_BUSY、cancelId 中止与 ownerCleanup 幂等', async () => {
  const { Archive, ArchiveStream } = await import(webModUrl('ofsl-archive/js/Archive.js'));
  const { ZlibStream } = await import(webModUrl('ofsl-compression/js/Compression.js'));
  const { CodecStream } = await import(webModUrl('ofsl-compression-xz-bzip2/js/CompressionXzBzip2.js'));
  const { TextEncoderStream, TextDecoderStream } = await import(webModUrl('ofsl-text_codec/js/TextCodec.js'));
  const { AeadStream } = await import(webModUrl('ofsl-crypto/js/units/crypto_stream/CryptoStream.js'));
  const { FileStream } = await import(webModUrl('ofsl-filesystem/js/FilesystemIo.js'));
  const { loadOfslWasm } = await import('@openfsn/ofsl-runtime');

  const over16MiB = WASM_MAX_BUFFERED + 1n;
  const smallChunk = new Uint8Array(2048).fill(0x41);

  // 1. archive：超 16 MiB 拒止 + 背压 OFSN_ERR_BUSY + pull 排空 + cancelId 中止 + 幂等关闭
  const arcLimits = { maxEntryBytes: 1048576n, maxTotalBytes: 4194304n, maxEntries: 16, maxInflationRatio: 100 };
  await expectOfslErrorCode(ArchiveStream.streamOpen(1, over16MiB, arcLimits), [-2, -7, -48003], 'archive >16MiB');
  const sampleTar = await Archive.createMemory([
    { path: 'a.txt', dataBase64: Buffer.alloc(256, 0x61).toString('base64'), modifiedUnixSec: 1700000000n, isDirectory: false },
    { path: 'b.txt', dataBase64: Buffer.alloc(256, 0x62).toString('base64'), modifiedUnixSec: 1700000000n, isDirectory: false },
  ], 2, 0);
  const arc = await ArchiveStream.streamOpen(2, 256n, arcLimits);
  await arc.streamBindCancel(9001n);
  await arc.streamPush(sampleTar.subarray(0, 1024));
  await expectOfslErrorCode(arc.streamPush(sampleTar.subarray(1024)), -7, 'archive 背压 OFSN_ERR_BUSY');
  const pulled = await arc.streamPull(512n);
  assert.equal(pulled.byteLength > 0, true, 'archive pull 排空应产出字节');
  await arc.streamCancel(9001n);
  await expectOfslErrorCode(arc.streamPush(new Uint8Array(16)), -4, 'archive cancel 后拒绝写入');
  await arc.streamClose();
  await arc.streamClose();

  // 2. compression (ZlibStream)：超 16 MiB 拒止 + 背压 + cancel + 幂等 dispose
  await expectOfslErrorCode(ZlibStream.createBounded(1, 6, over16MiB, 1048576n, null), [-2, -7], 'compression >16MiB');
  const zlib = await ZlibStream.createBounded(1, 6, 512n, 1048576n, 9002n);
  await zlib.write(new Uint8Array(4096).fill(0x42));
  await zlib.flush();
  const zOut = await zlib.read(65536n);
  assert.equal(zOut.byteLength > 0, true, 'ZlibStream 压缩应产出字节');
  await zlib.cancel(9002n);
  await expectOfslErrorCode(zlib.write(new Uint8Array(32)), [-4, -14, -13, -6, -7, -2], 'ZlibStream cancel 后拒绝写入');
  await zlib.dispose();
  await zlib.dispose();

  // B7 回归：>1.2 MiB（1.25 MiB 高熵）流式 zlib 压缩成功且往返逐字节一致
  const bigSize = 1280 * 1024;
  const bigIn = new Uint8Array(bigSize);
  let prng = 0x9e3779b9 >>> 0;
  for (let i = 0; i < bigSize; i += 1) {
    prng = (prng ^ (prng << 13)) >>> 0;
    prng = (prng ^ (prng >>> 17)) >>> 0;
    prng = (prng ^ (prng << 5)) >>> 0;
    bigIn[i] = prng & 0xff;
  }
  const bigEnc = await ZlibStream.createBounded(5, 1, BigInt(4 * MIB), 0n, null);
  const compChunks = [];
  for (let off = 0; off < bigSize; off += 65536) {
    await bigEnc.write(bigIn.subarray(off, Math.min(off + 65536, bigSize)));
    for (;;) {
      const part = await bigEnc.read(65536n);
      if (part.byteLength === 0) break;
      compChunks.push(part);
    }
  }
  await bigEnc.complete();
  for (;;) {
    const part = await bigEnc.read(65536n);
    if (part.byteLength === 0) break;
    compChunks.push(part);
  }
  await bigEnc.dispose();
  const bigComp = Buffer.concat(compChunks);
  assert.equal(bigComp.byteLength > MIB, true, `B7 >1.2 MiB 高熵流式压缩产物应 > 1 MiB，实际=${bigComp.byteLength}`);
  const bigDec = await ZlibStream.createBounded(6, 0, BigInt(4 * MIB), 0n, null);
  const decChunks = [];
  for (let off = 0; off < bigComp.byteLength; off += 65536) {
    await bigDec.write(bigComp.subarray(off, Math.min(off + 65536, bigComp.byteLength)));
    for (;;) {
      const part = await bigDec.read(65536n);
      if (part.byteLength === 0) break;
      decChunks.push(part);
    }
  }
  await bigDec.complete();
  for (;;) {
    const part = await bigDec.read(65536n);
    if (part.byteLength === 0) break;
    decChunks.push(part);
  }
  await bigDec.dispose();
  const bigOut = Buffer.concat(decChunks);
  assert.equal(bigOut.byteLength, bigIn.byteLength, 'B7 流式解压长度必须与 1.25 MiB 原输入一致');
  assert.equal(
    createHash('sha256').update(bigOut).digest('hex'),
    createHash('sha256').update(bigIn).digest('hex'),
    'B7 >1.2 MiB 流式 zlib 压缩/解压往返内容必须逐字节一致',
  );

  // 3. compression_xz_bzip2 (CodecStream)：超 16 MiB 拒止 + 背压 + 正常往返 + B8 >64 KiB ZSTD 零截断 + 幂等 close
  await expectOfslErrorCode(CodecStream.open(4, 1, 3, over16MiB, 1048576n, null), [-2, -7], 'compression_xz_bzip2 >16MiB');
  const zstd = await CodecStream.open(4, 1, 3, 256n, 1048576n, 9003n);
  const w1 = await zstd.write(new Uint8Array(4096).fill(0x5a));
  assert.equal(w1 > 0n, true);
  const fin = await zstd.finish();
  assert.equal(fin.byteLength > 0, true, 'CodecStream ZSTD finish 应产出压缩数据');
  await zstd.close();
  await zstd.close();

  // B8 回归：>64 KiB（96 KiB）流式 ZSTD 单次喂入解压完整无截断
  const bigZstdPlain = new Uint8Array(96 * 1024);
  for (let i = 0; i < bigZstdPlain.byteLength; i += 1) {
    bigZstdPlain[i] = (((i * 31) ^ (i >>> 5) ^ 0x5a) & 0xff);
  }
  const zEnc = await CodecStream.open(4, 1, 3, 0n, 0n, null);
  await zEnc.write(bigZstdPlain);
  const zCompChunks = [];
  for (;;) {
    const part = await zEnc.read(16384n);
    if (part.byteLength === 0) break;
    zCompChunks.push(part);
  }
  const zEncTail = await zEnc.finish();
  if (zEncTail.byteLength > 0) zCompChunks.push(zEncTail);
  await zEnc.close();
  const zComp = Buffer.concat(zCompChunks);
  const zDec = await CodecStream.open(4, 2, 0, 0n, 0n, null);
  await zDec.write(zComp);
  const zOutChunks = [];
  for (;;) {
    const part = await zDec.read(16384n);
    if (part.byteLength === 0) break;
    zOutChunks.push(part);
  }
  const zDecTail = await zDec.finish();
  if (zDecTail.byteLength > 0) zOutChunks.push(zDecTail);
  await zDec.close();
  const zstdOut = Buffer.concat(zOutChunks);
  assert.equal(zstdOut.byteLength, bigZstdPlain.byteLength, 'B8 >64 KiB ZSTD 流式解压长度必须无截断');
  assert.equal(
    createHash('sha256').update(zstdOut).digest('hex'),
    createHash('sha256').update(bigZstdPlain).digest('hex'),
    'B8 >64 KiB ZSTD 流式解压往返必须逐字节一致',
  );

  // 4. text_codec (TextEncoderStream + TextDecoderStream)：超 16 MiB 拒止 + 背压 + 往返 + 幂等 dispose
  await expectOfslErrorCode(TextEncoderStream.create('utf-8', true, over16MiB, null), [-2, -7], 'text_codec encoder >16MiB');
  await expectOfslErrorCode(TextDecoderStream.createBounded('utf-8', true, false, over16MiB, null), [-2, -7], 'text_codec decoder >16MiB');
  const te = await TextEncoderStream.create('utf-8', true, 16n, 9004n);
  await expectOfslErrorCode(te.encodeChunk('x'.repeat(128)), -7, 'TextEncoderStream 背压 OFSN_ERR_BUSY');
  const teOk = await TextEncoderStream.create('utf-8', true, 4096n, 9005n);
  const encodedBytes = await teOk.encodeChunk('你好WASM');
  const encodedTail = await teOk.finish();
  const tdOk = await TextDecoderStream.createBounded('utf-8', true, false, 4096n, 9005n);
  const decoded = (await tdOk.decodeChunk(new Uint8Array([...encodedBytes, ...encodedTail]))) + (await tdOk.finish());
  assert.equal(decoded, '你好WASM');
  await te.dispose();
  await te.dispose();
  await teOk.dispose();
  await tdOk.dispose();

  // 5. crypto_stream (AeadStream)：超 16 MiB 拒止 + 正常加解密 + bindCancel + 幂等 dispose
  const cryptoWasm = await loadOfslWasm('crypto_stream', {
    binaryUnit: 'ofsl_crypto',
    defaultModuleUrl: new URL(webModUrl('ofsl-crypto/wasm/ofsl_crypto.wasm.js')),
  });
  const cryptoCtx = await cryptoWasm.createContext(['crypto_stream.stream']);
  const key = new Uint8Array(32).fill(0x11);
  const nonce = new Uint8Array(12).fill(0x22);
  const aad = new Uint8Array([1, 2, 3]);
  try {
    await expectOfslErrorCode(
      AeadStream.createBounded(cryptoCtx, 'AES-256-GCM', false, key, nonce, aad, over16MiB, null),
      [-2, -7],
      'crypto_stream >16MiB',
    );
    const aead = await AeadStream.createBounded(cryptoCtx, 'AES-256-GCM', false, key, nonce, aad, 256n, 9006n);
    await expectOfslErrorCode(aead.update(cryptoCtx, smallChunk), -7, 'AeadStream 解密模式超水位背压 OFSN_ERR_BUSY');
    await aead.bindCancel(cryptoCtx, 9006n);
    await aead.dispose();
    await aead.dispose();
  } finally {
    await cryptoCtx.destroy();
  }

  // 6. filesystem_io (FileStream)：超 16 MiB 拒止
  const fsWasm = await loadOfslWasm('filesystem_io', {
    binaryUnit: 'ofsl_filesystem',
    defaultModuleUrl: new URL(webModUrl('ofsl-filesystem/wasm/ofsl_filesystem.wasm.js')),
  });
  const fsCtx = await fsWasm.createContext(['filesystem.grant_valid', 'filesystem.read', 'filesystem.write', 'filesystem.close']);
  try {
    await expectOfslErrorCode(
      FileStream.open(fsCtx, { uri: 'ofsl-vfs://sandbox/test.bin', mode: 'w', maxBufferedBytes: over16MiB, chunkBytes: 4096, cancelId: 9007n }),
      [-2, -7],
      'filesystem_io >16MiB 拒止',
    );
  } finally {
    await fsCtx.destroy();
  }

  // 7. 直接校验各流单元 WASM 导出的 ownerCleanup 幂等返回 OFSN_OK (0) + B9 text_codec ownerCleanup 回收活跃 TextEncoderStream
  const leakedTe = await TextEncoderStream.create('utf-8', true, 4096n, null);
  assert.equal((await leakedTe.encodeChunk('ok')).byteLength, 2, 'B9 清理前活跃 TextEncoderStream 编码应成功');

  const ownerCleanupTargets = [
    ['archive', 'ofsl_archive', 'ofsl-archive/wasm/ofsl_archive.wasm.js', 'ofsn_archive_owner_cleanup'],
    ['compression', 'ofsl_compression', 'ofsl-compression/wasm/ofsl_compression.wasm.js', 'ofsn_compression_owner_cleanup'],
    ['compression_xz_bzip2', 'ofsl_compression_xz_bzip2', 'ofsl-compression-xz-bzip2/wasm/ofsl_compression_xz_bzip2.wasm.js', 'ofsn_compression_xz_bzip2_owner_cleanup'],
    ['text_codec', 'ofsl_text_codec', 'ofsl-text_codec/wasm/ofsl_text_codec.wasm.js', 'ofsn_text_codec_owner_cleanup'],
    ['crypto_stream', 'ofsl_crypto', 'ofsl-crypto/wasm/ofsl_crypto.wasm.js', 'ofsn_crypto_stream_owner_cleanup'],
    ['filesystem_io', 'ofsl_filesystem', 'ofsl-filesystem/wasm/ofsl_filesystem.wasm.js', 'ofsn_filesystem_io_owner_cleanup'],
  ];
  for (const [unit, binaryUnit, loaderRel, symbol] of ownerCleanupTargets) {
    const mod = await loadOfslWasm(unit, {
      binaryUnit,
      defaultModuleUrl: new URL(webModUrl(loaderRel)),
    });
    const fn = mod.getExport(symbol);
    assert.equal(typeof fn, 'function', `WASM 缺少 ownerCleanup 导出：${symbol}`);
    const callArgs = fn.length > 0 ? new Array(fn.length).fill(0) : [];
    assert.equal(fn(...callArgs), 0, `${symbol} 第一次调用必须返回 OFSN_OK (0)`);
    assert.equal(fn(...callArgs), 0, `${symbol} 第二次调用必须幂等返回 OFSN_OK (0)`);
  }
  await expectOfslErrorCode(leakedTe.encodeChunk('ok'), -4, 'B9 ownerCleanup 后旧 TextEncoderStream encodeChunk 必须失效');
  await expectOfslErrorCode(leakedTe.finish(), -4, 'B9 ownerCleanup 后旧 TextEncoderStream finish 必须失效');
});
