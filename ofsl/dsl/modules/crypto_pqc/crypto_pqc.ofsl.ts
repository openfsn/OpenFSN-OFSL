// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
/**
 * 后量子密码算法契约单元（FIPS 203 ML-KEM / FIPS 204 ML-DSA / FIPS 205 SLH-DSA）。
 *@ofsl.file.module ofsl.crypto_pqc
 *@ofsl.file.idlModule crypto_pqc
 *@ofsl.file.generated_core_anchor_namespace ofsl::crypto_pqc
 *@ofsl.file.version 2.0.0
 *@ofsl.permission_definition {"id":"crypto_pqc.pqc","kind":"assignable_action"}
 *@ofsl.error INVALID_CIPHERTEXT 1
 *@ofsl.error INVALID_KEY 2
 *@ofsl.error INVALID_SIGNATURE 3
 *@ofsl.error UNSUPPORTED_ALGORITHM 4
 */

import type { KeyPairBytes } from '../crypto/crypto.ofsl-types';

/**
 * KEM 封装输出结果（密文与共享密钥）。
 *@ofsl.action add*@ofsl.exposure value_type*@ofsl.public_owner crypto.pqc.KemEncapsulateResult
 */
export interface KemEncapsulateResult {
  ciphertext: Uint8Array;
  sharedSecret: Uint8Array;
}

/**
 * 后量子密码算法服务类。
 *@ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class CryptoPqc {
  /** 生成后量子密钥封装（ML-KEM / FIPS 203）密钥对。
   *@ofsl.throws UNSUPPORTED_ALGORITHM*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.pqc.MLKEM*@ofsl.public_subject ml_kem_key*@ofsl.public_verb generate*@ofsl.c_symbol ofsn_ml_kem_key_generate*@ofsl.public_method generateKeyPair*@ofsl.thread_safe true*@ofsl.requires crypto_pqc.pqc*@ofsl.authorization_route legacy_literal */
  abstract mlKemGenerateKeyPair(variant: string): KeyPairBytes;

  /** 使用 ML-KEM 公钥执行密钥封装。
   *@ofsl.throws UNSUPPORTED_ALGORITHM,INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.pqc.MLKEM*@ofsl.public_subject ml_kem*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_ml_kem_encrypt*@ofsl.public_method encapsulate*@ofsl.thread_safe true*@ofsl.requires crypto_pqc.pqc*@ofsl.authorization_route legacy_literal */
  abstract mlKemEncapsulate(variant: string, publicKey: Uint8Array): KemEncapsulateResult;

  /** 使用 ML-KEM 私钥执行密钥解封装。
   *@ofsl.throws UNSUPPORTED_ALGORITHM,INVALID_KEY,INVALID_CIPHERTEXT*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.pqc.MLKEM*@ofsl.public_subject ml_kem*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_ml_kem_decrypt*@ofsl.public_method decapsulate*@ofsl.thread_safe true*@ofsl.requires crypto_pqc.pqc*@ofsl.authorization_route legacy_literal */
  abstract mlKemDecapsulate(variant: string, privateKey: Uint8Array, ciphertext: Uint8Array): Uint8Array;

  /** 生成后量子数字签名（ML-DSA / FIPS 204）密钥对。
   *@ofsl.throws UNSUPPORTED_ALGORITHM*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.pqc.MLDSA*@ofsl.public_subject ml_dsa_key*@ofsl.public_verb generate*@ofsl.c_symbol ofsn_ml_dsa_key_generate*@ofsl.public_method generateKeyPair*@ofsl.thread_safe true*@ofsl.requires crypto_pqc.pqc*@ofsl.authorization_route legacy_literal */
  abstract mlDsaGenerateKeyPair(variant: string): KeyPairBytes;

  /** 使用 ML-DSA 私钥签名。
   *@ofsl.throws UNSUPPORTED_ALGORITHM,INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.pqc.MLDSA*@ofsl.public_subject ml_dsa*@ofsl.public_verb sign*@ofsl.c_symbol ofsn_ml_dsa_sign*@ofsl.public_method sign*@ofsl.thread_safe true*@ofsl.requires crypto_pqc.pqc*@ofsl.authorization_route legacy_literal */
  abstract mlDsaSign(variant: string, privateKey: Uint8Array, message: Uint8Array): Uint8Array;

  /** 使用 ML-DSA 公钥验签。
   *@ofsl.throws UNSUPPORTED_ALGORITHM,INVALID_KEY,INVALID_SIGNATURE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.pqc.MLDSA*@ofsl.public_subject ml_dsa*@ofsl.public_verb verify*@ofsl.c_symbol ofsn_ml_dsa_verify*@ofsl.public_method verify*@ofsl.thread_safe true*@ofsl.requires crypto_pqc.pqc*@ofsl.authorization_route legacy_literal */
  abstract mlDsaVerify(variant: string, publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean;

  /** 生成无状态哈希后量子签名（SLH-DSA / FIPS 205）密钥对。
   *@ofsl.throws UNSUPPORTED_ALGORITHM*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.pqc.SLHDSA*@ofsl.public_subject slh_dsa_key*@ofsl.public_verb generate*@ofsl.c_symbol ofsn_slh_dsa_key_generate*@ofsl.public_method generateKeyPair*@ofsl.thread_safe true*@ofsl.requires crypto_pqc.pqc*@ofsl.authorization_route legacy_literal */
  abstract slhDsaGenerateKeyPair(variant: string): KeyPairBytes;

  /** 使用 SLH-DSA 私钥签名。
   *@ofsl.throws UNSUPPORTED_ALGORITHM,INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.pqc.SLHDSA*@ofsl.public_subject slh_dsa*@ofsl.public_verb sign*@ofsl.c_symbol ofsn_slh_dsa_sign*@ofsl.public_method sign*@ofsl.thread_safe true*@ofsl.requires crypto_pqc.pqc*@ofsl.authorization_route legacy_literal */
  abstract slhDsaSign(variant: string, privateKey: Uint8Array, message: Uint8Array): Uint8Array;

  /** 使用 SLH-DSA 公钥验签。
   *@ofsl.throws UNSUPPORTED_ALGORITHM,INVALID_KEY,INVALID_SIGNATURE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.pqc.SLHDSA*@ofsl.public_subject slh_dsa*@ofsl.public_verb verify*@ofsl.c_symbol ofsn_slh_dsa_verify*@ofsl.public_method verify*@ofsl.thread_safe true*@ofsl.requires crypto_pqc.pqc*@ofsl.authorization_route legacy_literal */
  abstract slhDsaVerify(variant: string, publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean;
}
