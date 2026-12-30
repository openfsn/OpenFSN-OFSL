// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-quic-unit
// 纯 Node.js crypto ASN.1 DER/PEM 证书链生成工具（仅用于测试内存自签 CA / 服务端 / mTLS 客户端证书）。

import { createHash, createPrivateKey, createSign, generateKeyPairSync, randomBytes, X509Certificate } from 'node:crypto';

function derLen(length) {
  if (length < 0x80) return Buffer.from([length]);
  const bytes = [];
  let v = length;
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derLen(content.length), content]);
}

function derSeq(...items) {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(...items) {
  return derTag(0x31, Buffer.concat(items));
}

function derOid(oidText) {
  const parts = oidText.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i += 1) {
    let val = parts[i];
    const stack = [val & 0x7f];
    val >>= 7;
    while (val > 0) {
      stack.unshift((val & 0x7f) | 0x80);
      val >>= 7;
    }
    out.push(...stack);
  }
  return derTag(0x06, Buffer.from(out));
}

function derInt(valueBytes) {
  let buf = Buffer.isBuffer(valueBytes) ? valueBytes : Buffer.from(valueBytes);
  if (buf.length === 0) buf = Buffer.from([0]);
  if ((buf[0] & 0x80) !== 0) buf = Buffer.concat([Buffer.from([0]), buf]);
  return derTag(0x02, buf);
}

function derBitString(content) {
  return derTag(0x03, Buffer.concat([Buffer.from([0]), content]));
}

function derUtf8(text) {
  return derTag(0x0c, Buffer.from(text, 'utf8'));
}

function derBool(flag) {
  return derTag(0x01, Buffer.from([flag ? 0xff : 0x00]));
}

function derUtcTime(date) {
  const digits = date.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z';
  return derTag(0x17, Buffer.from(digits, 'ascii'));
}

function derName(commonName) {
  return derSeq(derSet(derSeq(derOid('2.5.4.3'), derUtf8(commonName))));
}

function buildExtensions({ isCa, sanDns = [], sanIps = [], extKeyUsages = [] }) {
  const exts = [];
  exts.push(derSeq(
    derOid('2.5.29.19'),
    derBool(true),
    derTag(0x04, isCa ? derSeq(derBool(true)) : derSeq()),
  ));
  if (isCa) {
    // keyUsage: keyCertSign(5) + cRLSign(6) -> bit string 0x06, unused bits=1 -> 0x01 0x06
    exts.push(derSeq(derOid('2.5.29.15'), derBool(true), derTag(0x04, Buffer.from([0x03, 0x02, 0x01, 0x06]))));
  } else {
    // keyUsage: digitalSignature(0) + keyEncipherment(2) -> 0xa0
    exts.push(derSeq(derOid('2.5.29.15'), derBool(true), derTag(0x04, Buffer.from([0x03, 0x02, 0x05, 0xa0]))));
  }
  if (extKeyUsages.length > 0) {
    exts.push(derSeq(derOid('2.5.29.37'), derTag(0x04, derSeq(...extKeyUsages.map(derOid)))));
  }
  if (sanDns.length > 0 || sanIps.length > 0) {
    const entries = [];
    for (const dns of sanDns) entries.push(derTag(0x82, Buffer.from(dns, 'ascii')));
    for (const ip of sanIps) {
      const octets = ip.split('.').map(Number);
      entries.push(derTag(0x87, Buffer.from(octets)));
    }
    exts.push(derSeq(derOid('2.5.29.17'), derTag(0x04, derSeq(...entries))));
  }
  return derTag(0xa3, derSeq(...exts));
}

function signCert({ subjectCn, issuerCn, issuerPrivateKeyPem, subjectPublicKeyDer, serialHex, isCa, sanDns = [], sanIps = [], extKeyUsages = [] }) {
  const notBefore = new Date(Date.now() - 60_000);
  const notAfter = new Date(Date.now() + 3600_000 * 24);
  const sigAlg = derSeq(derOid('1.2.840.10045.4.3.2')); // ecdsa-with-SHA256
  const tbs = derSeq(
    derTag(0xa0, derInt(Buffer.from([0x02]))), // v3
    derInt(Buffer.from(serialHex, 'hex')),
    sigAlg,
    derName(issuerCn),
    derSeq(derUtcTime(notBefore), derUtcTime(notAfter)),
    derName(subjectCn),
    subjectPublicKeyDer,
    buildExtensions({ isCa, sanDns, sanIps, extKeyUsages }),
  );
  const signer = createSign('SHA256');
  signer.update(tbs);
  const sig = signer.sign(createPrivateKey(issuerPrivateKeyPem));
  const certDer = derSeq(tbs, sigAlg, derBitString(sig));
  const b64 = certDer.toString('base64').match(/.{1,64}/g).join('\n');
  const pem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;
  const x509 = new X509Certificate(pem);
  const certSha256Hex = createHash('sha256').update(x509.raw).digest('hex');
  const spkiDer = x509.publicKey.export({ type: 'spki', format: 'der' });
  const spkiSha256Base64 = createHash('sha256').update(spkiDer).digest('base64');
  return { pem, der: certDer, certSha256Hex, spkiSha256Base64 };
}

function makeSerialHex() {
  const buf = randomBytes(8);
  buf[0] = (buf[0] & 0x7f) | 0x01;
  return buf.toString('hex');
}

export function generateTestPkiBundle() {
  const makeKey = () => generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const caKey = makeKey();
  const ca = signCert({
    subjectCn: 'OFSL Test Root CA',
    issuerCn: 'OFSL Test Root CA',
    issuerPrivateKeyPem: caKey.privateKey,
    subjectPublicKeyDer: caKey.publicKey,
    serialHex: makeSerialHex(),
    isCa: true,
  });

  const serverKey = makeKey();
  const server = signCert({
    subjectCn: 'localhost',
    issuerCn: 'OFSL Test Root CA',
    issuerPrivateKeyPem: caKey.privateKey,
    subjectPublicKeyDer: serverKey.publicKey,
    serialHex: makeSerialHex(),
    isCa: false,
    sanDns: ['localhost'],
    sanIps: ['127.0.0.1'],
    extKeyUsages: ['1.3.6.1.5.5.7.3.1'], // serverAuth
  });

  const clientKey = makeKey();
  const client = signCert({
    subjectCn: 'ofsl-test-client',
    issuerCn: 'OFSL Test Root CA',
    issuerPrivateKeyPem: caKey.privateKey,
    subjectPublicKeyDer: clientKey.publicKey,
    serialHex: makeSerialHex(),
    isCa: false,
    extKeyUsages: ['1.3.6.1.5.5.7.3.2'], // clientAuth
  });

  const badCaKey = makeKey();
  const badCa = signCert({
    subjectCn: 'OFSL Untrusted CA',
    issuerCn: 'OFSL Untrusted CA',
    issuerPrivateKeyPem: badCaKey.privateKey,
    subjectPublicKeyDer: badCaKey.publicKey,
    serialHex: makeSerialHex(),
    isCa: true,
  });

  const badClientKey = makeKey();
  const badClient = signCert({
    subjectCn: 'ofsl-untrusted-client',
    issuerCn: 'OFSL Untrusted CA',
    issuerPrivateKeyPem: badCaKey.privateKey,
    subjectPublicKeyDer: badClientKey.publicKey,
    serialHex: makeSerialHex(),
    isCa: false,
    extKeyUsages: ['1.3.6.1.5.5.7.3.2'],
  });

  return {
    caPem: ca.pem,
    serverCertPem: server.pem,
    serverKeyPem: serverKey.privateKey,
    serverCertSha256Hex: server.certSha256Hex,
    serverSpkiSha256Base64: server.spkiSha256Base64,
    clientCertPem: client.pem,
    clientKeyPem: clientKey.privateKey,
    clientCertSha256Hex: client.certSha256Hex,
    clientSpkiSha256Base64: client.spkiSha256Base64,
    badCaPem: badCa.pem,
    badClientCertPem: badClient.pem,
    badClientKeyPem: badClientKey.privateKey,
  };
}
