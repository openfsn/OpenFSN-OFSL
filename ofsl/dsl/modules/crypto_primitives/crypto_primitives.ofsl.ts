// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
/**
 * 密码学基础原语契约单元（摘要、XOF、MAC、KDF、CSPRNG 工具与密钥格式编解码）。
 *@ofsl.file.module ofsl.crypto_primitives
 *@ofsl.file.idlModule crypto_primitives
 *@ofsl.file.generated_core_anchor_namespace ofsl::crypto_primitives
 *@ofsl.file.version 2.0.0
 *@ofsl.permission_definition {"id":"crypto_primitives.argon2_derive","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.argon2id_derive","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.bcrypt_hash","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.bcrypt_verify","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.blake2b_256","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.blake2b_512","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.cmac_aes128","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.cmac_aes256","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.constant_time_equal","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.der_decode","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.der_encode","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.fips_sha3_224","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.fips_sha3_256","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.fips_sha3_384","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.fips_sha3_512","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.hkdf_sha256","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.hkdf_sha512","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.hmac_compute","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.hmac_sha256","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.hmac_sha512","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.jwk_decode","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.jwk_encode","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.keccak256","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.kmac_compute","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.md5_legacy","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.pbkdf2_sha256","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.pbkdf2_sha512","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.pem_decode","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.pem_encode","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.pkcs8_encrypted_decode","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.pkcs8_encrypted_encode","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.poly1305_mac","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.ripemd160_legacy","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.scrypt_derive","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.sha1_legacy","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.sha224","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.sha256","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.sha384","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.sha512","kind":"assignable_action"}
 *@ofsl.permission_definition {"id":"crypto_primitives.shake_derive","kind":"assignable_action"}
 *@ofsl.error INVALID_CIPHERTEXT 1
 *@ofsl.error INVALID_KEY 2
 *@ofsl.error UNSUPPORTED_ALGORITHM 3
 *@ofsl.error INVALID_STATE 4
 */

/**
 * 密码学基础原语服务类。
 *@ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class CryptoPrimitives {
  /** 计算 SHA-256 摘要。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.hash.SHA256*@ofsl.public_subject sha256*@ofsl.public_verb []*@ofsl.c_symbol ofsn_sha256*@ofsl.public_method digest*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.sha256*@ofsl.authorization_route legacy_literal */
  abstract sha256(data: Uint8Array): Uint8Array;

  /** 计算 SHA-1 摘要（历史兼容）。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.hash.SHA1Legacy*@ofsl.public_subject sha1_legacy*@ofsl.public_verb []*@ofsl.c_symbol ofsn_sha1_legacy*@ofsl.public_method digest*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.sha1_legacy*@ofsl.authorization_route legacy_literal */
  abstract sha1Legacy(data: Uint8Array): Uint8Array;

  /** 计算 SHA-224 摘要。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.hash.SHA224*@ofsl.public_subject sha224*@ofsl.public_verb []*@ofsl.c_symbol ofsn_sha224*@ofsl.public_method digest*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.sha224*@ofsl.authorization_route legacy_literal */
  abstract sha224(data: Uint8Array): Uint8Array;

  /** 计算 SHA-384 摘要。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.hash.SHA384*@ofsl.public_subject sha384*@ofsl.public_verb []*@ofsl.c_symbol ofsn_sha384*@ofsl.public_method digest*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.sha384*@ofsl.authorization_route legacy_literal */
  abstract sha384(data: Uint8Array): Uint8Array;

  /** 计算 SHA-512 摘要。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.hash.SHA512*@ofsl.public_subject sha512*@ofsl.public_verb []*@ofsl.c_symbol ofsn_sha512*@ofsl.public_method digest*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.sha512*@ofsl.authorization_route legacy_literal */
  abstract sha512(data: Uint8Array): Uint8Array;

  /** 计算 MD5 摘要（历史兼容）。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.hash.MD5Legacy*@ofsl.public_subject md5_legacy*@ofsl.public_verb []*@ofsl.c_symbol ofsn_md5_legacy*@ofsl.public_method digest*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.md5_legacy*@ofsl.authorization_route legacy_literal */
  abstract md5Legacy(data: Uint8Array): Uint8Array;

  /** 计算 RIPEMD-160 摘要（历史兼容）。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.hash.RIPEMD160Legacy*@ofsl.public_subject ripemd160_legacy*@ofsl.public_verb []*@ofsl.c_symbol ofsn_ripemd160_legacy*@ofsl.public_method digest*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.ripemd160_legacy*@ofsl.authorization_route legacy_literal */
  abstract ripemd160Legacy(data: Uint8Array): Uint8Array;

  /** 计算 FIPS SHA3-224 摘要。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.hash.SHA3_224*@ofsl.public_subject sha3_224*@ofsl.public_verb []*@ofsl.c_symbol ofsn_sha3_224*@ofsl.public_method digest*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.fips_sha3_224*@ofsl.authorization_route legacy_literal */
  abstract fipsSha3224(data: Uint8Array): Uint8Array;

  /** 计算 FIPS SHA3-256 摘要。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.hash.SHA3_256*@ofsl.public_subject sha3_256*@ofsl.public_verb []*@ofsl.c_symbol ofsn_sha3_256*@ofsl.public_method digest*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.fips_sha3_256*@ofsl.authorization_route legacy_literal */
  abstract fipsSha3256(data: Uint8Array): Uint8Array;

  /** 计算 FIPS SHA3-384 摘要。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.hash.SHA3_384*@ofsl.public_subject sha3_384*@ofsl.public_verb []*@ofsl.c_symbol ofsn_sha3_384*@ofsl.public_method digest*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.fips_sha3_384*@ofsl.authorization_route legacy_literal */
  abstract fipsSha3384(data: Uint8Array): Uint8Array;

  /** 计算 FIPS SHA3-512 摘要。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.hash.SHA3_512*@ofsl.public_subject sha3_512*@ofsl.public_verb []*@ofsl.c_symbol ofsn_sha3_512*@ofsl.public_method digest*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.fips_sha3_512*@ofsl.authorization_route legacy_literal */
  abstract fipsSha3512(data: Uint8Array): Uint8Array;

  /** 计算 Keccak-256 摘要。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.hash.Keccak256*@ofsl.public_subject keccak256*@ofsl.public_verb []*@ofsl.c_symbol ofsn_keccak256*@ofsl.public_method digest*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.keccak256*@ofsl.authorization_route legacy_literal */
  abstract keccak256(data: Uint8Array): Uint8Array;

  /** BLAKE2b-256 摘要。
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.hash.BLAKE2b256*@ofsl.public_subject blake2b_256*@ofsl.public_verb derive*@ofsl.c_symbol ofsn_blake2b_256_derive*@ofsl.public_method digest*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.blake2b_256*@ofsl.authorization_route legacy_literal */
  abstract blake2b256(data: Uint8Array): Uint8Array;

  /** BLAKE2b-512 摘要。
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.hash.BLAKE2b512*@ofsl.public_subject blake2b_512*@ofsl.public_verb derive*@ofsl.c_symbol ofsn_blake2b_512_derive*@ofsl.public_method digest*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.blake2b_512*@ofsl.authorization_route legacy_literal */
  abstract blake2b512(data: Uint8Array): Uint8Array;

  /** 计算 HMAC-SHA256 认证码。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.mac.HMACSHA256*@ofsl.public_subject hmac_sha256*@ofsl.public_verb []*@ofsl.c_symbol ofsn_hmac_sha256*@ofsl.public_method mac*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.hmac_sha256*@ofsl.authorization_route legacy_literal */
  abstract hmacSha256(payload: Uint8Array): Uint8Array;

  /** 计算 HMAC-SHA512 认证码。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.mac.HMACSHA512*@ofsl.public_subject hmac_sha512*@ofsl.public_verb []*@ofsl.c_symbol ofsn_hmac_sha512*@ofsl.public_method mac*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.hmac_sha512*@ofsl.authorization_route legacy_literal */
  abstract hmacSha512(payload: Uint8Array): Uint8Array;

  /** 计算 AES-128-CMAC 认证码。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.mac.AES128CMAC*@ofsl.public_subject cmac_aes128*@ofsl.public_verb []*@ofsl.c_symbol ofsn_cmac_aes128*@ofsl.public_method mac*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.cmac_aes128*@ofsl.authorization_route legacy_literal */
  abstract cmacAes128(payload: Uint8Array): Uint8Array;

  /** 计算 AES-256-CMAC 认证码。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.mac.AES256CMAC*@ofsl.public_subject cmac_aes256*@ofsl.public_verb []*@ofsl.c_symbol ofsn_cmac_aes256*@ofsl.public_method mac*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.cmac_aes256*@ofsl.authorization_route legacy_literal */
  abstract cmacAes256(payload: Uint8Array): Uint8Array;

  /** 计算 Poly1305 一次性认证码。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.mac.Poly1305*@ofsl.public_subject poly1305*@ofsl.public_verb mac*@ofsl.c_symbol ofsn_poly1305_mac*@ofsl.public_method mac*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.poly1305_mac*@ofsl.authorization_route legacy_literal */
  abstract poly1305Mac(payload: Uint8Array): Uint8Array;

  /** HKDF-SHA256 密钥派生。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.kdf.HKDFSHA256*@ofsl.public_subject hkdf_sha256*@ofsl.public_verb []*@ofsl.c_symbol ofsn_hkdf_sha256*@ofsl.public_method derive*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.hkdf_sha256*@ofsl.authorization_route legacy_literal */
  abstract hkdfSha256(payload: Uint8Array): Uint8Array;

  /** HKDF-SHA512 密钥派生。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.kdf.HKDFSHA512*@ofsl.public_subject hkdf_sha512*@ofsl.public_verb []*@ofsl.c_symbol ofsn_hkdf_sha512*@ofsl.public_method derive*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.hkdf_sha512*@ofsl.authorization_route legacy_literal */
  abstract hkdfSha512(payload: Uint8Array): Uint8Array;

  /** PBKDF2-HMAC-SHA256 口令派生。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.kdf.PBKDF2SHA256*@ofsl.public_subject pbkdf2_sha256*@ofsl.public_verb []*@ofsl.c_symbol ofsn_pbkdf2_sha256*@ofsl.public_method derive*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.pbkdf2_sha256*@ofsl.authorization_route legacy_literal */
  abstract pbkdf2Sha256(payload: Uint8Array): Uint8Array;

  /** PBKDF2-HMAC-SHA512 口令派生。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.kdf.PBKDF2SHA512*@ofsl.public_subject pbkdf2_sha512*@ofsl.public_verb []*@ofsl.c_symbol ofsn_pbkdf2_sha512*@ofsl.public_method derive*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.pbkdf2_sha512*@ofsl.authorization_route legacy_literal */
  abstract pbkdf2Sha512(payload: Uint8Array): Uint8Array;

  /** Argon2id 密钥派生。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.kdf.Argon2id*@ofsl.public_subject argon2id*@ofsl.public_verb derive*@ofsl.c_symbol ofsn_argon2id_derive*@ofsl.public_method derive*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.argon2id_derive*@ofsl.authorization_route legacy_literal */
  abstract argon2idDerive(payload: Uint8Array): Uint8Array;

  /** scrypt 密钥派生。
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.kdf.Scrypt*@ofsl.public_subject scrypt*@ofsl.public_verb derive*@ofsl.c_symbol ofsn_scrypt_derive*@ofsl.public_method derive*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.scrypt_derive*@ofsl.authorization_route legacy_literal */
  abstract scryptDerive(payload: Uint8Array): Uint8Array;

  /** 恒定时间字节比较。
   *@ofsl.action move*@ofsl.exposure portable_api*@ofsl.public_owner crypto.utils.ConstantTime*@ofsl.public_subject constant_time_equal*@ofsl.public_verb []*@ofsl.c_symbol ofsn_constant_time_equal*@ofsl.public_method equal*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.constant_time_equal*@ofsl.authorization_route legacy_literal */
  abstract constantTimeEqual(payload: Uint8Array): Uint8Array;

  /** 安全随机整数。
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.random.CSPRNG*@ofsl.public_subject csprng_int*@ofsl.public_verb generate*@ofsl.c_symbol ofsn_csprng_int_generate*@ofsl.public_method randomInt*@ofsl.thread_safe true*@ofsl.requires []*@ofsl.authorization_route legacy_literal */
  abstract randomInt(minInclusive: int64, maxExclusive: int64): int64;

  /** 安全随机浮点。
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.random.CSPRNG*@ofsl.public_subject csprng_float*@ofsl.public_verb generate*@ofsl.c_symbol ofsn_csprng_float_generate*@ofsl.public_method randomFloat*@ofsl.thread_safe true*@ofsl.requires []*@ofsl.authorization_route legacy_literal */
  abstract randomFloat(): float64;

  /** 安全 UUIDv4。
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.random.CSPRNG*@ofsl.public_subject csprng_uuid_v4*@ofsl.public_verb generate*@ofsl.c_symbol ofsn_csprng_uuid_v4_generate*@ofsl.public_method uuidV4*@ofsl.thread_safe true*@ofsl.requires []*@ofsl.authorization_route legacy_literal */
  abstract uuidV4(): string;

  /** PKCS#8 加密编码。
   *@ofsl.throws INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.key.PKCS8Encrypted*@ofsl.public_subject pkcs8_encrypted*@ofsl.public_verb encode*@ofsl.c_symbol ofsn_pkcs8_encrypted_encode*@ofsl.public_method encode*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.pkcs8_encrypted_encode*@ofsl.authorization_route legacy_literal */
  abstract pkcs8EncryptedEncode(payload: Uint8Array): Uint8Array;

  /** PKCS#8 加密解码。
   *@ofsl.throws INVALID_CIPHERTEXT,INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.key.PKCS8Encrypted*@ofsl.public_subject pkcs8_encrypted*@ofsl.public_verb decode*@ofsl.c_symbol ofsn_pkcs8_encrypted_decode*@ofsl.public_method decode*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.pkcs8_encrypted_decode*@ofsl.authorization_route legacy_literal */
  abstract pkcs8EncryptedDecode(payload: Uint8Array): Uint8Array;

  /** PEM 编码。
   *@ofsl.throws INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.format.PEM*@ofsl.public_subject pem*@ofsl.public_verb encode*@ofsl.c_symbol ofsn_pem_encode*@ofsl.public_method encode*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.pem_encode*@ofsl.authorization_route legacy_literal */
  abstract pemEncode(payload: Uint8Array): Uint8Array;

  /** PEM 解码。
   *@ofsl.throws INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.format.PEM*@ofsl.public_subject pem*@ofsl.public_verb decode*@ofsl.c_symbol ofsn_pem_decode*@ofsl.public_method decode*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.pem_decode*@ofsl.authorization_route legacy_literal */
  abstract pemDecode(payload: Uint8Array): Uint8Array;

  /** DER 编码。
   *@ofsl.throws INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.format.DER*@ofsl.public_subject der*@ofsl.public_verb encode*@ofsl.c_symbol ofsn_der_encode*@ofsl.public_method encode*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.der_encode*@ofsl.authorization_route legacy_literal */
  abstract derEncode(payload: Uint8Array): Uint8Array;

  /** DER 解码。
   *@ofsl.throws INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.format.DER*@ofsl.public_subject der*@ofsl.public_verb decode*@ofsl.c_symbol ofsn_der_decode*@ofsl.public_method decode*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.der_decode*@ofsl.authorization_route legacy_literal */
  abstract derDecode(payload: Uint8Array): Uint8Array;

  /** JWK 编码。
   *@ofsl.throws INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.format.JWK*@ofsl.public_subject jwk*@ofsl.public_verb encode*@ofsl.c_symbol ofsn_jwk_encode*@ofsl.public_method encode*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.jwk_encode*@ofsl.authorization_route legacy_literal */
  abstract jwkEncode(payload: Uint8Array): Uint8Array;

  /** JWK 解码。
   *@ofsl.throws INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.format.JWK*@ofsl.public_subject jwk*@ofsl.public_verb decode*@ofsl.c_symbol ofsn_jwk_decode*@ofsl.public_method decode*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.jwk_decode*@ofsl.authorization_route legacy_literal */
  abstract jwkDecode(payload: Uint8Array): Uint8Array;

  /** 生成指定字节长度的密码学安全随机字节序列。
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.random.CSPRNG*@ofsl.public_subject csprng*@ofsl.public_verb generate*@ofsl.c_symbol ofsn_csprng_generate*@ofsl.public_method randomBytes*@ofsl.thread_safe true*@ofsl.requires []*@ofsl.authorization_route legacy_literal */
  abstract randomBytes(length: uint32): Uint8Array;

  /** 计算通用一次性 HMAC 认证码。
   *@ofsl.throws UNSUPPORTED_ALGORITHM,INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.mac.HMAC*@ofsl.public_subject hmac*@ofsl.public_verb mac*@ofsl.c_symbol ofsn_hmac_mac*@ofsl.public_method compute*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.hmac_compute*@ofsl.authorization_route legacy_literal */
  abstract hmacCompute(algorithm: string, key: Uint8Array, data: Uint8Array): Uint8Array;

  /** 计算 SHAKE128 / SHAKE256 可变长输出 XOF 派生。
   *@ofsl.throws UNSUPPORTED_ALGORITHM*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.hash.SHAKE*@ofsl.public_subject shake*@ofsl.public_verb derive*@ofsl.c_symbol ofsn_shake_derive*@ofsl.public_method derive*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.shake_derive*@ofsl.authorization_route legacy_literal */
  abstract shakeDerive(variant: string, data: Uint8Array, outputLength: uint32): Uint8Array;

  /** 计算 KMAC128 / KMAC256 消息认证码。
   *@ofsl.throws UNSUPPORTED_ALGORITHM,INVALID_KEY*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.mac.KMAC*@ofsl.public_subject kmac*@ofsl.public_verb mac*@ofsl.c_symbol ofsn_kmac_mac*@ofsl.public_method compute*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.kmac_compute*@ofsl.authorization_route legacy_literal */
  abstract kmacCompute(variant: string, key: Uint8Array, data: Uint8Array, customization: Uint8Array, outputLength: uint32): Uint8Array;

  /** 使用 Argon2（Argon2d/Argon2i/Argon2id）执行内存困难型密钥派生。
   *@ofsl.throws UNSUPPORTED_ALGORITHM*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.kdf.Argon2*@ofsl.public_subject argon2*@ofsl.public_verb derive*@ofsl.c_symbol ofsn_argon2_derive*@ofsl.public_method derive*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.argon2_derive*@ofsl.authorization_route legacy_literal */
  abstract argon2Derive(
    variant: string,
    password: Uint8Array,
    salt: Uint8Array,
    memoryKiB: uint32,
    iterations: uint32,
    parallelism: uint32,
    outputLength: uint32,
  ): Uint8Array;

  /** 生成 bcrypt 口令哈希字符串。
   *@ofsl.throws INVALID_STATE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.kdf.Bcrypt*@ofsl.public_subject bcrypt*@ofsl.public_verb generate*@ofsl.c_symbol ofsn_bcrypt_generate*@ofsl.public_method hash*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.bcrypt_hash*@ofsl.authorization_route legacy_literal */
  abstract bcryptHash(password: string, workFactor: uint32): string;

  /** 校验口令是否匹配给定的 bcrypt 哈希字符串。
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.kdf.Bcrypt*@ofsl.public_subject bcrypt*@ofsl.public_verb verify*@ofsl.c_symbol ofsn_bcrypt_verify*@ofsl.public_method verify*@ofsl.thread_safe true*@ofsl.requires crypto_primitives.bcrypt_verify*@ofsl.authorization_route legacy_literal */
  abstract bcryptVerify(password: string, hash: string): boolean;
}
