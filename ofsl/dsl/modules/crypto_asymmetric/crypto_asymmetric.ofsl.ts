// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
/**
 * 非对称密码算法契约单元（RSA、ECDSA/ECDH/ECIES、Ed25519/X25519 与 Ed448/X448）。
 *@ofsl.file.module ofsl.crypto_asymmetric
 *@ofsl.file.idlModule crypto_asymmetric
 *@ofsl.file.generated_core_anchor_namespace ofsl::crypto_asymmetric
 *@ofsl.file.version 2.0.0
 *@ofsl.permission_definition {"id":"crypto_asymmetric.ec_generate_keypair","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.ecdh_derive","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.ecdsa_sign","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.ecdsa_verify","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.ecies_decrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.ecies_encrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.ed25519_generate_keypair","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.ed25519_public_from_private","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.ed25519_sign","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.ed25519_verify","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.ed448_generate_keypair","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.ed448_sign","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.ed448_verify","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.rsa_generate_keypair","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.rsa_oaep_decrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.rsa_oaep_encrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.rsa_pkcs1v15_decrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.rsa_pkcs1v15_encrypt","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.rsa_pkcs1v15_sign","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.rsa_pkcs1v15_verify","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.rsa_pss_sign","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.rsa_pss_verify","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.x25519_derive_shared_secret","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.x25519_generate_keypair","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.x448_derive_shared_secret","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_asymmetric.x448_generate_keypair","kind":"assignable_action"}
 *@ofsl.error INVALID_CIPHERTEXT 1
 *@ofsl.error INVALID_KEY 2
 *@ofsl.error INVALID_SIGNATURE 3
 *@ofsl.error UNSUPPORTED_CURVE 4
 */

import type { KeyPairBytes } from '../crypto/crypto.ofsl-types';

/**
 * 非对称密码算法服务类。
 *@ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class CryptoAsymmetric {
  /** 生成 RSA 密钥对。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.key.RSAKey*@ofsl.public_subject rsa_key*@ofsl.public_verb generate*@ofsl.c_symbol ofsn_rsa_key_generate*@ofsl.public_method generate*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.rsa_generate_keypair*@ofsl.authorization_route legacy_literal */
  abstract rsaGenerateKeyPair(payload: Uint8Array): Uint8Array;

  /** RSA-OAEP 加密。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.RSAOAEP*@ofsl.public_subject rsa_oaep*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_rsa_oaep_encrypt*@ofsl.public_method encrypt*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.rsa_oaep_encrypt*@ofsl.authorization_route legacy_literal */
  abstract rsaOaepEncrypt(payload: Uint8Array): Uint8Array;

  /** RSA-OAEP 解密。
   *@ofsl.throws INVALID_CIPHERTEXT*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.RSAOAEP*@ofsl.public_subject rsa_oaep*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_rsa_oaep_decrypt*@ofsl.public_method decrypt*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.rsa_oaep_decrypt*@ofsl.authorization_route legacy_literal */
  abstract rsaOaepDecrypt(payload: Uint8Array): Uint8Array;

  /** RSA PKCS#1 v1.5 加密。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.RSAPKCS1v15*@ofsl.public_subject rsa_pkcs1v15*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_rsa_pkcs1v15_encrypt*@ofsl.public_method encrypt*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.rsa_pkcs1v15_encrypt*@ofsl.authorization_route legacy_literal */
  abstract rsaPkcs1v15Encrypt(payload: Uint8Array): Uint8Array;

  /** RSA PKCS#1 v1.5 解密（支持定长 expectedPlaintextBytes 以恒定时间防御 Bleichenbacher 填充预言机）。
   *@ofsl.throws INVALID_CIPHERTEXT*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.RSAPKCS1v15*@ofsl.public_subject rsa_pkcs1v15*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_rsa_pkcs1v15_decrypt*@ofsl.public_method decrypt*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.rsa_pkcs1v15_decrypt*@ofsl.authorization_route legacy_literal */
  abstract rsaPkcs1v15Decrypt(payload: Uint8Array, expectedPlaintextBytes: uint32 | null): Uint8Array;

  /** RSA PKCS#1 v1.5 签名。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.RSAPKCS1v15*@ofsl.public_subject rsa_pkcs1v15*@ofsl.public_verb sign*@ofsl.c_symbol ofsn_rsa_pkcs1v15_sign*@ofsl.public_method sign*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.rsa_pkcs1v15_sign*@ofsl.authorization_route legacy_literal */
  abstract rsaPkcs1v15Sign(payload: Uint8Array): Uint8Array;

  /** RSA PKCS#1 v1.5 验签。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.RSAPKCS1v15*@ofsl.public_subject rsa_pkcs1v15*@ofsl.public_verb verify*@ofsl.c_symbol ofsn_rsa_pkcs1v15_verify*@ofsl.public_method verify*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.rsa_pkcs1v15_verify*@ofsl.authorization_route legacy_literal */
  abstract rsaPkcs1v15Verify(payload: Uint8Array): Uint8Array;

  /** RSA-PSS 签名。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.RSAPSS*@ofsl.public_subject rsa_pss*@ofsl.public_verb sign*@ofsl.c_symbol ofsn_rsa_pss_sign*@ofsl.public_method sign*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.rsa_pss_sign*@ofsl.authorization_route legacy_literal */
  abstract rsaPssSign(payload: Uint8Array): Uint8Array;

  /** RSA-PSS 验签。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.RSAPSS*@ofsl.public_subject rsa_pss*@ofsl.public_verb verify*@ofsl.c_symbol ofsn_rsa_pss_verify*@ofsl.public_method verify*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.rsa_pss_verify*@ofsl.authorization_route legacy_literal */
  abstract rsaPssVerify(payload: Uint8Array): Uint8Array;

  /** 生成 EC 椭圆曲线密钥对。
   *@ofsl.throws UNSUPPORTED_CURVE*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.key.ECKey*@ofsl.public_subject ec_key*@ofsl.public_verb generate*@ofsl.c_symbol ofsn_ec_key_generate*@ofsl.public_method generate*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.ec_generate_keypair*@ofsl.authorization_route legacy_literal */
  abstract ecGenerateKeyPair(payload: Uint8Array): Uint8Array;

  /** ECDSA 签名。
   *@ofsl.throws INVALID_KEY,UNSUPPORTED_CURVE*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.ECDSA*@ofsl.public_subject ecdsa*@ofsl.public_verb sign*@ofsl.c_symbol ofsn_ecdsa_sign*@ofsl.public_method sign*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.ecdsa_sign*@ofsl.authorization_route legacy_literal */
  abstract ecdsaSign(payload: Uint8Array): Uint8Array;

  /** ECDSA 验签。
   *@ofsl.throws UNSUPPORTED_CURVE*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.ECDSA*@ofsl.public_subject ecdsa*@ofsl.public_verb verify*@ofsl.c_symbol ofsn_ecdsa_verify*@ofsl.public_method verify*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.ecdsa_verify*@ofsl.authorization_route legacy_literal */
  abstract ecdsaVerify(payload: Uint8Array): Uint8Array;

  /** ECDH 共享密钥派生。
   *@ofsl.throws INVALID_KEY,UNSUPPORTED_CURVE*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.ECDH*@ofsl.public_subject ecdh*@ofsl.public_verb derive*@ofsl.c_symbol ofsn_ecdh_derive*@ofsl.public_method derive*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.ecdh_derive*@ofsl.authorization_route legacy_literal */
  abstract ecdhDeriveSharedSecret(payload: Uint8Array): Uint8Array;

  /** 生成 Ed25519 密钥对。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.key.Ed25519Key*@ofsl.public_subject ed25519_key*@ofsl.public_verb generate*@ofsl.c_symbol ofsn_ed25519_key_generate*@ofsl.public_method generate*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.ed25519_generate_keypair*@ofsl.authorization_route legacy_literal */
  abstract ed25519GenerateKeyPair(payload: Uint8Array): Uint8Array;

  /** 由 Ed25519 私钥推导公钥。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.key.Ed25519Key*@ofsl.public_subject ed25519_public*@ofsl.public_verb derive*@ofsl.c_symbol ofsn_ed25519_public_derive*@ofsl.public_method derivePublic*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.ed25519_public_from_private*@ofsl.authorization_route legacy_literal */
  abstract ed25519PublicFromPrivate(payload: Uint8Array): Uint8Array;

  /** Ed25519 签名。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.Ed25519*@ofsl.public_subject ed25519*@ofsl.public_verb sign*@ofsl.c_symbol ofsn_ed25519_sign*@ofsl.public_method sign*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.ed25519_sign*@ofsl.authorization_route legacy_literal */
  abstract ed25519Sign(payload: Uint8Array): Uint8Array;

  /** Ed25519 验签。
   *@ofsl.throws INVALID_KEY*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.Ed25519*@ofsl.public_subject ed25519*@ofsl.public_verb verify*@ofsl.c_symbol ofsn_ed25519_verify*@ofsl.public_method verify*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.ed25519_verify*@ofsl.authorization_route legacy_literal */
  abstract ed25519Verify(payload: Uint8Array): Uint8Array;

  /** 生成 X25519 密钥对。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.key.X25519Key*@ofsl.public_subject x25519_key*@ofsl.public_verb generate*@ofsl.c_symbol ofsn_x25519_key_generate*@ofsl.public_method generate*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.x25519_generate_keypair*@ofsl.authorization_route legacy_literal */
  abstract x25519GenerateKeyPair(payload: Uint8Array): Uint8Array;

  /** X25519 共享密钥派生。
   *@ofsl.throws INVALID_KEY*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.X25519*@ofsl.public_subject x25519*@ofsl.public_verb derive*@ofsl.c_symbol ofsn_x25519_derive*@ofsl.public_method derive*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.x25519_derive_shared_secret*@ofsl.authorization_route legacy_literal */
  abstract x25519DeriveSharedSecret(payload: Uint8Array): Uint8Array;

  /** ECIES 加密。
   *@ofsl.throws INVALID_KEY,UNSUPPORTED_CURVE*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.ECIES*@ofsl.public_subject ecies*@ofsl.public_verb encrypt*@ofsl.c_symbol ofsn_ecies_encrypt*@ofsl.public_method encrypt*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.ecies_encrypt*@ofsl.authorization_route legacy_literal */
  abstract eciesEncrypt(payload: Uint8Array): Uint8Array;

  /** ECIES 解密。
   *@ofsl.throws INVALID_CIPHERTEXT,INVALID_KEY,UNSUPPORTED_CURVE*@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.ECIES*@ofsl.public_subject ecies*@ofsl.public_verb decrypt*@ofsl.c_symbol ofsn_ecies_decrypt*@ofsl.public_method decrypt*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.ecies_decrypt*@ofsl.authorization_route legacy_literal */
  abstract eciesDecrypt(payload: Uint8Array): Uint8Array;

  /** 生成 Ed448（RFC 8032）数字签名密钥对。
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.Ed448*@ofsl.public_subject ed448_key*@ofsl.public_verb generate*@ofsl.c_symbol ofsn_ed448_key_generate*@ofsl.public_method generateKeyPair*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.ed448_generate_keypair*@ofsl.authorization_route legacy_literal */
  abstract ed448GenerateKeyPair(): KeyPairBytes;

  /** 使用 Ed448 私钥（含可选域上下文）签名。
   *@ofsl.throws INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.Ed448*@ofsl.public_subject ed448*@ofsl.public_verb sign*@ofsl.c_symbol ofsn_ed448_sign*@ofsl.public_method sign*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.ed448_sign*@ofsl.authorization_route legacy_literal */
  abstract ed448Sign(privateKeyDer: Uint8Array, ed448Context: Uint8Array, message: Uint8Array): Uint8Array;

  /** 使用 Ed448 公钥（含可选域上下文）验签。
   *@ofsl.throws INVALID_KEY,INVALID_SIGNATURE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.Ed448*@ofsl.public_subject ed448*@ofsl.public_verb verify*@ofsl.c_symbol ofsn_ed448_verify*@ofsl.public_method verify*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.ed448_verify*@ofsl.authorization_route legacy_literal */
  abstract ed448Verify(publicKeyDer: Uint8Array, ed448Context: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean;

  /** 生成 X448（RFC 7748）密钥协商密钥对。
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.X448*@ofsl.public_subject x448_key*@ofsl.public_verb generate*@ofsl.c_symbol ofsn_x448_key_generate*@ofsl.public_method generateKeyPair*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.x448_generate_keypair*@ofsl.authorization_route legacy_literal */
  abstract x448GenerateKeyPair(): KeyPairBytes;

  /** 使用 X448 执行 Diffie-Hellman 共享密钥派生。
   *@ofsl.throws INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.asymmetric.X448*@ofsl.public_subject x448*@ofsl.public_verb derive*@ofsl.c_symbol ofsn_x448_derive*@ofsl.public_method deriveSharedSecret*@ofsl.thread_safe true*@ofsl.requires crypto_asymmetric.x448_derive_shared_secret*@ofsl.authorization_route legacy_literal */
  abstract x448DeriveSharedSecret(privateKeyDer: Uint8Array, peerPublicKeyDer: Uint8Array): Uint8Array;
}
