// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
/**
 * 国密密码算法契约单元（SM3 / SM4 / SM2）。
 *@ofsl.file.module ofsl.crypto_gm
 *@ofsl.file.idlModule crypto_gm
 *@ofsl.file.generated_core_anchor_namespace ofsl::crypto_gm
 *@ofsl.file.version 2.0.0
 *@ofsl.permission_definition {"id":"crypto_gm.gm","kind":"assignable_action"}
 *@ofsl.error INVALID_CIPHERTEXT 1
 *@ofsl.error INVALID_KEY 2
 *@ofsl.error INVALID_SIGNATURE 3
 *@ofsl.error UNSUPPORTED_ALGORITHM 4
 */

import type { KeyPairBytes } from '../crypto/crypto.ofsl-types';

/**
 * 国密密码算法服务类。
 *@ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class CryptoGm {
  /** 计算国密 SM3 256 位密码杂凑摘要。
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.gm.SM3*@ofsl.public_subject sm3*@ofsl.public_verb derive*@ofsl.c_symbol ofsn_sm3_derive*@ofsl.public_method digest*@ofsl.thread_safe true*@ofsl.requires crypto_gm.gm*@ofsl.authorization_route legacy_literal */
  abstract sm3Digest(data: Uint8Array): Uint8Array;

  /** 使用国密 SM4 对称算法（GCM/CBC/CTR）加密数据。
   *@ofsl.throws UNSUPPORTED_ALGORITHM,INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.gm.SM4*@ofsl.public_subject sm4*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_sm4_encrypt*@ofsl.public_method encrypt*@ofsl.thread_safe true*@ofsl.requires crypto_gm.gm*@ofsl.authorization_route legacy_literal */
  abstract sm4Encrypt(mode: string, key: Uint8Array, nonceOrIv: Uint8Array, aad: Uint8Array, plaintext: Uint8Array): Uint8Array;

  /** 使用国密 SM4 对称算法（GCM/CBC/CTR）解密数据。
   *@ofsl.throws UNSUPPORTED_ALGORITHM,INVALID_KEY,INVALID_CIPHERTEXT*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.gm.SM4*@ofsl.public_subject sm4*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_sm4_decrypt*@ofsl.public_method decrypt*@ofsl.thread_safe true*@ofsl.requires crypto_gm.gm*@ofsl.authorization_route legacy_literal */
  abstract sm4Decrypt(mode: string, key: Uint8Array, nonceOrIv: Uint8Array, aad: Uint8Array, ciphertext: Uint8Array): Uint8Array;

  /** 生成国密 SM2 椭圆曲线密钥对（DER 编码）。
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.gm.SM2*@ofsl.public_subject sm2_key*@ofsl.public_verb generate*@ofsl.c_symbol ofsn_sm2_key_generate*@ofsl.public_method generateKeyPair*@ofsl.thread_safe true*@ofsl.requires crypto_gm.gm*@ofsl.authorization_route legacy_literal */
  abstract sm2GenerateKeyPair(): KeyPairBytes;

  /** 使用国密 SM2 私钥对消息签名。
   *@ofsl.throws INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.gm.SM2*@ofsl.public_subject sm2*@ofsl.public_verb sign*@ofsl.c_symbol ofsn_sm2_sign*@ofsl.public_method sign*@ofsl.thread_safe true*@ofsl.requires crypto_gm.gm*@ofsl.authorization_route legacy_literal */
  abstract sm2Sign(privateKeyDer: Uint8Array, userId: string, message: Uint8Array): Uint8Array;

  /** 使用国密 SM2 公钥验签。
   *@ofsl.throws INVALID_KEY,INVALID_SIGNATURE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.gm.SM2*@ofsl.public_subject sm2*@ofsl.public_verb verify*@ofsl.c_symbol ofsn_sm2_verify*@ofsl.public_method verify*@ofsl.thread_safe true*@ofsl.requires crypto_gm.gm*@ofsl.authorization_route legacy_literal */
  abstract sm2Verify(publicKeyDer: Uint8Array, userId: string, message: Uint8Array, signature: Uint8Array): boolean;

  /** 使用国密 SM2 公钥加密明文。
   *@ofsl.throws INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.gm.SM2*@ofsl.public_subject sm2*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_sm2_encrypt*@ofsl.public_method encrypt*@ofsl.thread_safe true*@ofsl.requires crypto_gm.gm*@ofsl.authorization_route legacy_literal */
  abstract sm2Encrypt(publicKeyDer: Uint8Array, plaintext: Uint8Array): Uint8Array;

  /** 使用国密 SM2 私钥解密密文。
   *@ofsl.throws INVALID_KEY,INVALID_CIPHERTEXT*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.gm.SM2*@ofsl.public_subject sm2*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_sm2_decrypt*@ofsl.public_method decrypt*@ofsl.thread_safe true*@ofsl.requires crypto_gm.gm*@ofsl.authorization_route legacy_literal */
  abstract sm2Decrypt(privateKeyDer: Uint8Array, ciphertext: Uint8Array): Uint8Array;
}
