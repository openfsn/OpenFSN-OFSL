// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
/**
 * 对称密码算法契约单元（AES-GCM/CBC/CTR/CCM、ChaCha20/Poly1305、XChaCha20-Poly1305、AES-SIV 与 AES-KW）。
 *@ofsl.file.module ofsl.crypto_symmetric
 *@ofsl.file.idlModule crypto_symmetric
 *@ofsl.file.generated_core_anchor_namespace ofsl::crypto_symmetric
 *@ofsl.file.version 2.0.0
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes128cbc_decrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes128cbc_encrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes128ccm_decrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes128ccm_encrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes128ctr_crypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes128gcm_decrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes128gcm_encrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes192cbc_decrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes192cbc_encrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes192gcm_decrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes192gcm_encrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes256cbc_decrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes256cbc_encrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes256ccm_decrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes256ccm_encrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes256ctr_crypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes256gcm_decrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes256gcm_encrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes_kw_unwrap","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes_kw_wrap","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes_siv_decrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.aes_siv_encrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.chacha20_crypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.chacha20_poly1305_decrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.chacha20_poly1305_encrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.xchacha20_poly1305_decrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_symmetric.xchacha20_poly1305_encrypt","kind":"assignable_action"}
 *@ofsl.error INVALID_CIPHERTEXT 1
 *@ofsl.error INVALID_KEY 2
 */

/**
 * 对称密码算法服务类。
 *@ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class CryptoSymmetric {
  /** AES-256-GCM 加密。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES256GCM*@ofsl.public_subject aes256gcm*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_aes256gcm_encrypt*@ofsl.public_method encrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes256gcm_encrypt*@ofsl.authorization_route legacy_literal */
  abstract aes256GcmEncrypt(payload: Uint8Array): Uint8Array;

  /** AES-256-GCM 解密。
   *@ofsl.throws INVALID_CIPHERTEXT*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES256GCM*@ofsl.public_subject aes256gcm*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_aes256gcm_decrypt*@ofsl.public_method decrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes256gcm_decrypt*@ofsl.authorization_route legacy_literal */
  abstract aes256GcmDecrypt(payload: Uint8Array): Uint8Array;

  /** AES-256-CBC 加密。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES256CBC*@ofsl.public_subject aes256cbc*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_aes256cbc_encrypt*@ofsl.public_method encrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes256cbc_encrypt*@ofsl.authorization_route legacy_literal */
  abstract aes256CbcEncrypt(payload: Uint8Array): Uint8Array;

  /** AES-256-CBC 解密。
   *@ofsl.throws INVALID_CIPHERTEXT*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES256CBC*@ofsl.public_subject aes256cbc*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_aes256cbc_decrypt*@ofsl.public_method decrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes256cbc_decrypt*@ofsl.authorization_route legacy_literal */
  abstract aes256CbcDecrypt(payload: Uint8Array): Uint8Array;

  /** AES-128-GCM 加密。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES128GCM*@ofsl.public_subject aes128gcm*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_aes128gcm_encrypt*@ofsl.public_method encrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes128gcm_encrypt*@ofsl.authorization_route legacy_literal */
  abstract aes128GcmEncrypt(payload: Uint8Array): Uint8Array;

  /** AES-128-GCM 解密。
   *@ofsl.throws INVALID_CIPHERTEXT*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES128GCM*@ofsl.public_subject aes128gcm*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_aes128gcm_decrypt*@ofsl.public_method decrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes128gcm_decrypt*@ofsl.authorization_route legacy_literal */
  abstract aes128GcmDecrypt(payload: Uint8Array): Uint8Array;

  /** AES-128-CBC 加密。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES128CBC*@ofsl.public_subject aes128cbc*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_aes128cbc_encrypt*@ofsl.public_method encrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes128cbc_encrypt*@ofsl.authorization_route legacy_literal */
  abstract aes128CbcEncrypt(payload: Uint8Array): Uint8Array;

  /** AES-128-CBC 解密。
   *@ofsl.throws INVALID_CIPHERTEXT*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES128CBC*@ofsl.public_subject aes128cbc*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_aes128cbc_decrypt*@ofsl.public_method decrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes128cbc_decrypt*@ofsl.authorization_route legacy_literal */
  abstract aes128CbcDecrypt(payload: Uint8Array): Uint8Array;

  /** AES-192-GCM 加密。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES192GCM*@ofsl.public_subject aes192gcm*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_aes192gcm_encrypt*@ofsl.public_method encrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes192gcm_encrypt*@ofsl.authorization_route legacy_literal */
  abstract aes192GcmEncrypt(payload: Uint8Array): Uint8Array;

  /** AES-192-GCM 解密。
   *@ofsl.throws INVALID_CIPHERTEXT*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES192GCM*@ofsl.public_subject aes192gcm*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_aes192gcm_decrypt*@ofsl.public_method decrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes192gcm_decrypt*@ofsl.authorization_route legacy_literal */
  abstract aes192GcmDecrypt(payload: Uint8Array): Uint8Array;

  /** AES-192-CBC 加密。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES192CBC*@ofsl.public_subject aes192cbc*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_aes192cbc_encrypt*@ofsl.public_method encrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes192cbc_encrypt*@ofsl.authorization_route legacy_literal */
  abstract aes192CbcEncrypt(payload: Uint8Array): Uint8Array;

  /** AES-192-CBC 解密。
   *@ofsl.throws INVALID_CIPHERTEXT*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES192CBC*@ofsl.public_subject aes192cbc*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_aes192cbc_decrypt*@ofsl.public_method decrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes192cbc_decrypt*@ofsl.authorization_route legacy_literal */
  abstract aes192CbcDecrypt(payload: Uint8Array): Uint8Array;

  /** AES-128-CTR 加解密。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES128CTR*@ofsl.public_subject aes128ctr*@ofsl.public_verb []*@ofsl.c_symbol ofsn_aes128ctr*@ofsl.public_method crypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes128ctr_crypt*@ofsl.authorization_route legacy_literal */
  abstract aes128CtrCrypt(payload: Uint8Array): Uint8Array;

  /** AES-256-CTR 加解密。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES256CTR*@ofsl.public_subject aes256ctr*@ofsl.public_verb []*@ofsl.c_symbol ofsn_aes256ctr*@ofsl.public_method crypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes256ctr_crypt*@ofsl.authorization_route legacy_literal */
  abstract aes256CtrCrypt(payload: Uint8Array): Uint8Array;

  /** AES-128-CCM 加密。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES128CCM*@ofsl.public_subject aes128ccm*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_aes128ccm_encrypt*@ofsl.public_method encrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes128ccm_encrypt*@ofsl.authorization_route legacy_literal */
  abstract aes128CcmEncrypt(payload: Uint8Array): Uint8Array;

  /** AES-128-CCM 解密。
   *@ofsl.throws INVALID_CIPHERTEXT*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES128CCM*@ofsl.public_subject aes128ccm*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_aes128ccm_decrypt*@ofsl.public_method decrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes128ccm_decrypt*@ofsl.authorization_route legacy_literal */
  abstract aes128CcmDecrypt(payload: Uint8Array): Uint8Array;

  /** AES-256-CCM 加密。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES256CCM*@ofsl.public_subject aes256ccm*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_aes256ccm_encrypt*@ofsl.public_method encrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes256ccm_encrypt*@ofsl.authorization_route legacy_literal */
  abstract aes256CcmEncrypt(payload: Uint8Array): Uint8Array;

  /** AES-256-CCM 解密。
   *@ofsl.throws INVALID_CIPHERTEXT*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AES256CCM*@ofsl.public_subject aes256ccm*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_aes256ccm_decrypt*@ofsl.public_method decrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes256ccm_decrypt*@ofsl.authorization_route legacy_literal */
  abstract aes256CcmDecrypt(payload: Uint8Array): Uint8Array;

  /** ChaCha20 流密码加解密。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.ChaCha20*@ofsl.public_subject chacha20*@ofsl.public_verb crypt*@ofsl.c_symbol ofsn_chacha20_crypt*@ofsl.public_method crypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.chacha20_crypt*@ofsl.authorization_route legacy_literal */
  abstract chacha20Crypt(payload: Uint8Array): Uint8Array;

  /** ChaCha20-Poly1305 认证加密。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.ChaCha20Poly1305*@ofsl.public_subject chacha20_poly1305*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_chacha20_poly1305_encrypt*@ofsl.public_method encrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.chacha20_poly1305_encrypt*@ofsl.authorization_route legacy_literal */
  abstract chacha20Poly1305Encrypt(payload: Uint8Array): Uint8Array;

  /** ChaCha20-Poly1305 认证解密。
   *@ofsl.throws INVALID_CIPHERTEXT*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.ChaCha20Poly1305*@ofsl.public_subject chacha20_poly1305*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_chacha20_poly1305_decrypt*@ofsl.public_method decrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.chacha20_poly1305_decrypt*@ofsl.authorization_route legacy_literal */
  abstract chacha20Poly1305Decrypt(payload: Uint8Array): Uint8Array;

  /** 使用 XChaCha20-Poly1305（24 字节 Nonce）认证加密。
   *@ofsl.throws INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.XChaCha20Poly1305*@ofsl.public_subject xchacha20_poly1305*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_xchacha20_poly1305_encrypt*@ofsl.public_method encrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.xchacha20_poly1305_encrypt*@ofsl.authorization_route legacy_literal */
  abstract xchacha20Poly1305Encrypt(key: Uint8Array, nonce24: Uint8Array, aad: Uint8Array, plaintext: Uint8Array): Uint8Array;

  /** 使用 XChaCha20-Poly1305 认证解密。
   *@ofsl.throws INVALID_KEY,INVALID_CIPHERTEXT*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.XChaCha20Poly1305*@ofsl.public_subject xchacha20_poly1305*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_xchacha20_poly1305_decrypt*@ofsl.public_method decrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.xchacha20_poly1305_decrypt*@ofsl.authorization_route legacy_literal */
  abstract xchacha20Poly1305Decrypt(key: Uint8Array, nonce24: Uint8Array, aad: Uint8Array, ciphertext: Uint8Array): Uint8Array;

  /** 使用抗 Nonce 误用的 AES-SIV（RFC 5297）认证加密。
   *@ofsl.throws INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AESSIV*@ofsl.public_subject aes_siv*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_aes_siv_encrypt*@ofsl.public_method encrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes_siv_encrypt*@ofsl.authorization_route legacy_literal */
  abstract aesSivEncrypt(key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, plaintext: Uint8Array): Uint8Array;

  /** 使用 AES-SIV（RFC 5297）认证解密。
   *@ofsl.throws INVALID_KEY,INVALID_CIPHERTEXT*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AESSIV*@ofsl.public_subject aes_siv*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_aes_siv_decrypt*@ofsl.public_method decrypt*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes_siv_decrypt*@ofsl.authorization_route legacy_literal */
  abstract aesSivDecrypt(key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, ciphertext: Uint8Array): Uint8Array;

  /** 使用 AES Key Wrap（RFC 3394 / RFC 5649 KWP）封装密钥。
   *@ofsl.throws INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AESKW*@ofsl.public_subject aes_kw*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_aes_kw_encrypt*@ofsl.public_method wrap*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes_kw_wrap*@ofsl.authorization_route legacy_literal */
  abstract aesKwWrap(kek: Uint8Array, plaintextKey: Uint8Array, padded: boolean): Uint8Array;

  /** 使用 AES Key Wrap（RFC 3394 / RFC 5649 KWP）解封装密钥。
   *@ofsl.throws INVALID_KEY,INVALID_CIPHERTEXT*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.symmetric.AESKW*@ofsl.public_subject aes_kw*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_aes_kw_decrypt*@ofsl.public_method unwrap*@ofsl.thread_safe true*@ofsl.requires crypto_symmetric.aes_kw_unwrap*@ofsl.authorization_route legacy_literal */
  abstract aesKwUnwrap(kek: Uint8Array, wrappedKey: Uint8Array, padded: boolean): Uint8Array;
}
