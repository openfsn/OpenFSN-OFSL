// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
/**
 * crypto 模块族跨单元共享值类型定义（仅纯类型导出）。
 */

/**
 * 非对称或后量子密钥对字节表示。
 *@ofsl.action add*@ofsl.exposure value_type*@ofsl.public_owner crypto.KeyPairBytes
 */
export interface KeyPairBytes {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
}
