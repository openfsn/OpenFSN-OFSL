// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
/**
 * JOSE / JWS / JWT 紧凑签名与验签契约单元（RFC 7515 / RFC 7519）：
 * 强制显式算法白名单（永不信任 alg=none 与密钥混淆），底层复用 Botan 3 原语。
 * @ofsl.file.module ofsl.crypto_jose
 * @ofsl.file.idlModule crypto_jose
 * @ofsl.file.generated_core_anchor_namespace ofsl::crypto_jose
 * @ofsl.file.version 2.2.0
 * @ofsl.error INVALID_TOKEN 1
 * @ofsl.error ALGORITHM_NOT_ALLOWED 2
 * @ofsl.error SIGNATURE_INVALID 3
 * @ofsl.error TOKEN_EXPIRED 4
 * @ofsl.error TOKEN_NOT_YET_VALID 5
 * @ofsl.error CLAIM_MISMATCH 6
 * @ofsl.error UNSUPPORTED_KEY 7
 */

/**
 * 紧凑 JWS 验签结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner crypto_jose.JwsVerifyResult
 */
export interface JwsVerifyResult {
  valid: boolean;
  algorithm: string;
  headerJson: string;
  payloadBase64Url: string;
  errorReason: string;
}

/**
 * JWT 验签与声明约束选项（显式传入当前时间以保证 Native/WASM 确定性）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner crypto_jose.JwtVerifyOptions
 */
export interface JwtVerifyOptions {
  allowedAlgorithms: string[];
  nowUnixSec: uint64;
  clockSkewSec: uint32;
  expectedIssuer: string;
  expectedAudience: string;
  expectedSubject: string;
}

/**
 * 紧凑 JWT 验签与声明校验结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner crypto_jose.JwtVerifyResult
 */
export interface JwtVerifyResult {
  valid: boolean;
  algorithm: string;
  headerJson: string;
  claimsJson: string;
  errorReason: string;
}

/**
 * 六端全支持、零敏感权限的 JWS / JWT 紧凑签名与验签服务。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class CryptoJose {
  /**
   * 生成 RFC 7515 Compact JWS 字符串（支持 HS256/384/512、ES256/384、EdDSA、RS256/PS256，严禁 none）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner crypto_jose.JOSE
   * @ofsl.public_subject crypto_jws
   * @ofsl.public_verb sign
   * @ofsl.c_symbol ofsn_crypto_jws_sign
   * @ofsl.public_method jwsSignCompact
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_TOKEN,ALGORITHM_NOT_ALLOWED,UNSUPPORTED_KEY
   */
  abstract jwsSignCompact(
    algorithm: string,
    headerJson: string,
    payload: Uint8Array,
    keyMaterial: Uint8Array,
  ): string;

  /**
   * 按显式算法白名单验证 Compact JWS 签名并返回受保护头与载荷。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner crypto_jose.JOSE
   * @ofsl.public_subject crypto_jws
   * @ofsl.public_verb verify
   * @ofsl.c_symbol ofsn_crypto_jws_verify
   * @ofsl.public_method jwsVerifyCompact
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_TOKEN,ALGORITHM_NOT_ALLOWED,SIGNATURE_INVALID,UNSUPPORTED_KEY
   */
  abstract jwsVerifyCompact(
    compactJws: string,
    allowedAlgorithms: string[],
    keyMaterial: Uint8Array,
  ): JwsVerifyResult;

  /**
   * 按显式算法白名单、时钟偏移与标准声明（exp/nbf/iss/aud/sub）验证 Compact JWT。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner crypto_jose.JOSE
   * @ofsl.public_subject crypto_jwt
   * @ofsl.public_verb verify
   * @ofsl.c_symbol ofsn_crypto_jwt_verify
   * @ofsl.public_method jwtVerifyCompact
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_TOKEN,ALGORITHM_NOT_ALLOWED,SIGNATURE_INVALID,TOKEN_EXPIRED,TOKEN_NOT_YET_VALID,CLAIM_MISMATCH,UNSUPPORTED_KEY
   */
  abstract jwtVerifyCompact(
    compactJwt: string,
    keyMaterial: Uint8Array,
    options: JwtVerifyOptions,
  ): JwtVerifyResult;
}
