// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
/**
 * 纯内存 X.509 / PKI 契约单元（解析、SPKI Pin、私钥匹配、链校验、CSR、签发与 PEM/DER 互转）。
 *@ofsl.file.module ofsl.crypto_x509
 *@ofsl.file.idlModule crypto_x509
 *@ofsl.file.generated_core_anchor_namespace ofsl::crypto_x509
 *@ofsl.file.version 2.0.0
 *@ofsl.permission_definition {"id":"crypto_x509.x509","kind":"assignable_action"}
 *@ofsl.error INVALID_KEY 1
 *@ofsl.error INVALID_CERTIFICATE 2
 *@ofsl.error CERTIFICATE_VERIFY_FAILED 3
 */

/**
 * X.509 证书解析结构化信息。
 *@ofsl.action add*@ofsl.exposure value_type*@ofsl.public_owner crypto.x509.X509CertInfo
 */
export interface X509CertInfo {
  subjectDn: string;
  issuerDn: string;
  serialHex: string;
  notBeforeEpochSec: int64;
  notAfterEpochSec: int64;
  dnsNames: Array<string>;
  ipAddresses: Array<string>;
  isCa: boolean;
  pathLen: int32;
  keyUsage: Array<string>;
  extKeyUsage: Array<string>;
  fingerprintSha256Hex: string;
  spkiSha256Hex: string;
  spkiSha256Base64: string;
  publicKeyAlgorithm: string;
  publicKeyDer: Uint8Array;
}

/**
 * X.509 SPKI 指纹 Pin（Hex、Base64 与原始 32 字节）。
 *@ofsl.action add*@ofsl.exposure value_type*@ofsl.public_owner crypto.x509.X509SpkiPin
 */
export interface X509SpkiPin {
  sha256Hex: string;
  sha256Base64: string;
  sha256Bytes: Uint8Array;
}

/**
 * X.509 证书链校验选项；可选字段为 null 时采用默认策略。
 *@ofsl.action add*@ofsl.exposure value_type*@ofsl.public_owner crypto.x509.X509VerifyOptions
 */
export interface X509VerifyOptions {
  hostname: string | null;
  verificationTimeEpochSec: int64 | null;
  maxChainDepth: uint32 | null;
  expectedSpkiPinsBase64: Array<string>;
  usage: string | null;
  crlPems: Array<string>;
  ocspResponses: Array<Uint8Array>;
  requireRevocationInfo: boolean;
}

/**
 * X.509 证书链校验结果。
 *@ofsl.action add*@ofsl.exposure value_type*@ofsl.public_owner crypto.x509.X509VerifyResult
 */
export interface X509VerifyResult {
  valid: boolean;
  statusCode: string;
  matchedSpkiPin: boolean;
  chainLength: uint32;
  leafFingerprintSha256Hex: string;
}

/**
 * X.509 证书签名请求（CSR）签发参数。
 *@ofsl.action add*@ofsl.exposure value_type*@ofsl.public_owner crypto.x509.X509CsrOptions
 */
export interface X509CsrOptions {
  commonName: string;
  organization: string | null;
  country: string | null;
  dnsNames: Array<string>;
  ipAddresses: Array<string>;
}

/**
 * X.509 证书签发参数（支持自签根证书与中间/终端证书）。
 *@ofsl.action add*@ofsl.exposure value_type*@ofsl.public_owner crypto.x509.X509SignOptions
 */
export interface X509SignOptions {
  commonName: string;
  organization: string | null;
  country: string | null;
  serialHex: string | null;
  validDays: uint32;
  isCa: boolean;
  pathLen: int32;
  dnsNames: Array<string>;
  ipAddresses: Array<string>;
}

/**
 * 纯内存 X.509 / PKI 服务类。
 *@ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class CryptoX509 {
  /** 纯内存解析 DER/PEM 编码的 X.509 证书。
   *@ofsl.throws INVALID_CERTIFICATE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.x509.X509*@ofsl.public_subject x509_cert*@ofsl.public_verb parse*@ofsl.c_symbol ofsn_x509_cert_parse*@ofsl.public_method parse*@ofsl.thread_safe true*@ofsl.requires crypto_x509.x509*@ofsl.authorization_route legacy_literal */
  abstract x509Parse(certInput: Uint8Array): X509CertInfo;

  /** 计算 X.509 证书公钥信息（SPKI）的 SHA-256 Pin。
   *@ofsl.throws INVALID_CERTIFICATE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.x509.X509*@ofsl.public_subject x509_spki*@ofsl.public_verb derive*@ofsl.c_symbol ofsn_x509_spki_derive*@ofsl.public_method computeSpkiPin*@ofsl.thread_safe true*@ofsl.requires crypto_x509.x509*@ofsl.authorization_route legacy_literal */
  abstract x509ComputeSpkiPin(certInput: Uint8Array): X509SpkiPin;

  /** 校验 X.509 证书与私钥是否数学匹配。
   *@ofsl.throws INVALID_CERTIFICATE,INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.x509.X509*@ofsl.public_subject x509_key*@ofsl.public_verb compare*@ofsl.c_symbol ofsn_x509_key_compare*@ofsl.public_method checkPrivateKey*@ofsl.thread_safe true*@ofsl.requires crypto_x509.x509*@ofsl.authorization_route legacy_literal */
  abstract x509CheckPrivateKey(certInput: Uint8Array, privateKeyInput: Uint8Array): boolean;

  /** 纯内存校验 X.509 证书链（含路径构建、主机名与 SPKI Pin 核验）。
   *@ofsl.throws INVALID_CERTIFICATE,CERTIFICATE_VERIFY_FAILED*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.x509.X509*@ofsl.public_subject x509_chain*@ofsl.public_verb verify*@ofsl.c_symbol ofsn_x509_chain_verify*@ofsl.public_method verifyChain*@ofsl.thread_safe true*@ofsl.requires crypto_x509.x509*@ofsl.authorization_route legacy_literal */
  abstract x509VerifyChain(
    leafInput: Uint8Array,
    intermediates: Array<Uint8Array>,
    trustAnchors: Array<Uint8Array>,
    options: X509VerifyOptions | null,
  ): X509VerifyResult;

  /** 生成 PKCS#10 PEM 证书签名请求（CSR）。
   *@ofsl.throws INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.x509.X509*@ofsl.public_subject x509_csr*@ofsl.public_verb generate*@ofsl.c_symbol ofsn_x509_csr_generate*@ofsl.public_method createCsr*@ofsl.thread_safe true*@ofsl.requires crypto_x509.x509*@ofsl.authorization_route legacy_literal */
  abstract x509CreateCsr(privateKeyInput: Uint8Array, options: X509CsrOptions): string;

  /** 签发自签名或由签发者 CA 签名的 X.509 PEM 证书。
   *@ofsl.throws INVALID_CERTIFICATE,INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.x509.X509*@ofsl.public_subject x509_cert*@ofsl.public_verb sign*@ofsl.c_symbol ofsn_x509_cert_sign*@ofsl.public_method signCertificate*@ofsl.thread_safe true*@ofsl.requires crypto_x509.x509*@ofsl.authorization_route legacy_literal */
  abstract x509SignCertificate(
    subjectPublicKeyOrCsr: Uint8Array,
    issuerCertInput: Uint8Array | null,
    issuerPrivateKeyInput: Uint8Array,
    options: X509SignOptions,
  ): string;

  /** 将 PEM 文本解码为 DER 原始字节。
   *@ofsl.throws INVALID_CERTIFICATE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.x509.X509*@ofsl.public_subject x509_pem*@ofsl.public_verb decode*@ofsl.c_symbol ofsn_x509_pem_decode*@ofsl.public_method pemToDer*@ofsl.thread_safe true*@ofsl.requires crypto_x509.x509*@ofsl.authorization_route legacy_literal */
  abstract x509PemToDer(pem: string): Uint8Array;

  /** 将 DER 原始字节编码为指定标签的 PEM 文本。
   *@ofsl.throws INVALID_CERTIFICATE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.x509.X509*@ofsl.public_subject x509_pem*@ofsl.public_verb encode*@ofsl.c_symbol ofsn_x509_pem_encode*@ofsl.public_method derToPem*@ofsl.thread_safe true*@ofsl.requires crypto_x509.x509*@ofsl.authorization_route legacy_literal */
  abstract x509DerToPem(der: Uint8Array, label: string): string;
}
