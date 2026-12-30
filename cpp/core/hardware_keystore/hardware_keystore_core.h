// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// hardware_keystore Core 公开契约类型与 C ABI 锚点声明（独立 HardwareKeyRef 句柄，零未授权 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_HARDWARE_KEYSTORE_HARDWARE_KEYSTORE_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_HARDWARE_KEYSTORE_HARDWARE_KEYSTORE_CORE_H_

#include "../../c_api/ofsn_hardware_keystore.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_context.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::hardware_keystore {

// 硬件密钥库支持的现代签名算法枚举（与 hardware_keystore.ofsl.ts 冻结值一一对应）。
enum class HardwareKeyAlgorithm : std::int32_t {
  ECDSA_P256 = 1,
  ED25519 = 2,
};

// 密钥底层保护强度等级枚举（与 hardware_keystore.ofsl.ts 冻结值一一对应）。
enum class HardwareKeyProtectionLevel : std::int32_t {
  SOFTWARE_ISOLATED = 1,
  OS_KEYSTORE = 2,
  TPM_OR_TEE = 3,
  SECURE_ENCLAVE_OR_STRONGBOX = 4,
};

// 生成不可导出硬件密钥的配置选项。
struct HardwareKeyGenerateOptions final {
  ofsl::ofstd::TextStorage alias;
  ofsl::ofstd::TextStorage principalId;
  HardwareKeyAlgorithm algorithm = HardwareKeyAlgorithm::ECDSA_P256;
  bool requireBiometric = false;
  ofsl::ofstd::Optional<bool> overwrite;
};

// 硬件密钥公开元数据与 SPKI 公钥（严禁导出私钥字节）。
struct HardwareKeyPublicInfo final {
  ofsl::ofstd::TextStorage alias;
  ofsl::ofstd::TextStorage principalId;
  HardwareKeyAlgorithm algorithm = HardwareKeyAlgorithm::ECDSA_P256;
  ofsl::ofstd::TextStorage publicKeySpkiBase64;
  bool exportable = false;
  bool requireBiometric = false;
  HardwareKeyProtectionLevel protectionLevel = HardwareKeyProtectionLevel::SOFTWARE_ISOLATED;
  std::int64_t createdAtUnixSec = 0;
};

// 硬件密钥签名附加选项。
struct HardwareKeySignOptions final {
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> reason;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> sessionContext;
  ofsl::ofstd::Optional<bool> allowDevicePinFallback;
};

// 硬件密钥签名结果。
struct HardwareKeySignResult final {
  ofsl::ofstd::TextStorage signatureHex;
  HardwareKeyAlgorithm algorithm = HardwareKeyAlgorithm::ECDSA_P256;
  std::uint64_t signCounter = 0U;
};

// 离线纯值验签结果。
struct HardwareKeyVerifyResult final {
  bool valid = false;
  HardwareKeyAlgorithm algorithm = HardwareKeyAlgorithm::ECDSA_P256;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> reason;
};

ofsn_status_t generateKey(
    const ofsn_context_t* context,
    const std::uint8_t* options,
    std::uint64_t options_len,
    ofsn_hardware_key_t** out_handle) noexcept;

ofsn_status_t openKey(
    const ofsn_context_t* context,
    const char* alias,
    std::uint64_t alias_len,
    const char* principal_id,
    std::uint64_t principal_id_len,
    ofsn_hardware_key_t** out_handle) noexcept;

ofsn_status_t getPublicKey(
    const ofsn_context_t* context,
    ofsn_hardware_key_t* key,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t sign(
    const ofsn_context_t* context,
    ofsn_hardware_key_t* key,
    const std::uint8_t* payload,
    std::uint64_t payload_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t verify(
    const char* public_key_spki_base64,
    std::uint64_t public_key_spki_base64_len,
    std::int32_t algorithm,
    const std::uint8_t* payload,
    std::uint64_t payload_len,
    const char* signature_hex,
    std::uint64_t signature_hex_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t deleteKey(
    const ofsn_context_t* context,
    const char* alias,
    std::uint64_t alias_len,
    const char* principal_id,
    std::uint64_t principal_id_len,
    std::int32_t* out_value) noexcept;

ofsn_status_t closeKey(
    ofsn_hardware_key_t* key) noexcept;

ofsn_status_t ownerCleanup() noexcept;

}  // namespace ofsl::hardware_keystore

#endif  // OPENFSN_OFSL_CPP_CORE_HARDWARE_KEYSTORE_HARDWARE_KEYSTORE_CORE_H_
