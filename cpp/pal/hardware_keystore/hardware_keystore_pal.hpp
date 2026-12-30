// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// 不可导出硬件密钥库与离线验签平台抽象层内部头文件（由 6 宿主平台独立实现，零未授权 STL 与零异常）。
#ifndef OFSL_PAL_HARDWARE_KEYSTORE_PAL_HPP
#define OFSL_PAL_HARDWARE_KEYSTORE_PAL_HPP

#include <cstddef>
#include <cstdint>

#include "ofsn_status.h"

#if defined(__APPLE__)
#include <TargetConditionals.h>
#endif

namespace ofsl::pal::hardware_keystore {

// 宿主底层实际承接密钥的提供方类别枚举（用于诚实审计与跨进程恢复，绝不伪造硬件等级）。
enum class PalKeyProviderKind : std::int32_t {
  NONE = 0,
  WINDOWS_CNG_PCP = 1,
  WINDOWS_CNG_KSP = 2,
  WINDOWS_DPAPI_FILE = 3,
  LINUX_TPM2_CHARDEV = 4,
  LINUX_LIBSECRET_AEAD = 5,
  LINUX_MACHINE_AEAD = 6,
  SESSION_ISOLATED = 7,
};

// 宿主密钥库底层硬件探测与隔离存储能力快照（Layer 0 纯 POD 结构）。
struct PalKeystoreCapabilities final {
  std::int32_t protectionLevel = 1;
  bool hardwareBacked = false;
  bool platformProviderAvailable = false;
  bool osKeystoreAvailable = false;
  char storageClass[64]{};
  char detail[256]{};
};

// PAL 生成持久化不可导出密钥的输入请求（绝不暴露私钥）。
struct PalGenerateKeyRequest final {
  const char* alias = nullptr;
  std::size_t aliasLen = 0U;
  const char* principalId = nullptr;
  std::size_t principalIdLen = 0U;
  std::int32_t algorithm = 0;
  bool requireBiometric = false;
  bool overwrite = false;
};

// PAL 持久化密钥公开元数据（绝不包含私钥明文或敏感材料）。
struct PalKeyMetadata final {
  char alias[129]{};
  char principalId[257]{};
  std::int32_t algorithm = 0;
  std::int64_t createdAtUnixSec = 0;
  std::uint64_t signCounter = 0U;
  bool requireBiometric = false;
  std::int32_t protectionLevel = 1;
  bool hardwareBacked = false;
  std::int32_t providerKind = 0;
  char publicKeySpkiBase64[1024]{};
  char storageKeyId[128]{};
};

// 进程内不透明 PAL 密钥句柄（仅关联运行时句柄与元数据，close 绝不删除底层持久化密钥）。
struct PalKeyHandle final {
  void* opaque = nullptr;
};

// 探测当前宿主平台真实硬件/OS 密钥库保护能力（只读，绝不虚报硬件级别）。
ofsn_status_t probe_keystore_capabilities(PalKeystoreCapabilities* out) noexcept;

// 探测当前宿主平台实际落地的保护强度等级枚举值。
ofsn_status_t probe_keystore_protection_level(std::int32_t* out_level) noexcept;

// 返回宿主当前 UNIX 秒级时间戳，供密钥元数据记录。
std::int64_t current_unix_seconds() noexcept;

// 宿主实例退出清理钩子（仅清理进程内缓存与瞬态会话，绝不删除持久化密钥；WASM 端必须幂等返回 OFSN_OK）。
ofsn_status_t pal_owner_cleanup() noexcept;

#if defined(__ANDROID__) || (defined(__APPLE__) && defined(TARGET_OS_IPHONE) && TARGET_OS_IPHONE)
// 移动端宿主暂未接入原生 JNI/Secure Enclave 持久化，内联返回 OFSN_ERR_NOT_SUPPORTED 由 Core 会话隔离承接。
inline ofsn_status_t pal_generate_key(
    const PalGenerateKeyRequest& req,
    PalKeyHandle* const out_handle,
    PalKeyMetadata* const out_meta) noexcept {
  static_cast<void>(req);
  if (out_handle != nullptr) out_handle->opaque = nullptr;
  if (out_meta != nullptr) *out_meta = PalKeyMetadata{};
  return OFSN_ERR_NOT_SUPPORTED;
}

inline ofsn_status_t pal_open_key(
    const char* const alias,
    const std::size_t alias_len,
    const char* const principal_id,
    const std::size_t principal_id_len,
    PalKeyHandle* const out_handle,
    PalKeyMetadata* const out_meta) noexcept {
  static_cast<void>(alias);
  static_cast<void>(alias_len);
  static_cast<void>(principal_id);
  static_cast<void>(principal_id_len);
  if (out_handle != nullptr) out_handle->opaque = nullptr;
  if (out_meta != nullptr) *out_meta = PalKeyMetadata{};
  return OFSN_ERR_NOT_SUPPORTED;
}

inline ofsn_status_t pal_get_public_info(
    const PalKeyHandle& handle,
    PalKeyMetadata* const out_meta) noexcept {
  static_cast<void>(handle);
  if (out_meta != nullptr) *out_meta = PalKeyMetadata{};
  return OFSN_ERR_NOT_SUPPORTED;
}

inline ofsn_status_t pal_sign(
    const PalKeyHandle& handle,
    const std::uint8_t* const payload,
    const std::size_t payload_len,
    std::uint8_t* const out_sig,
    const std::size_t out_sig_cap,
    std::size_t* const out_sig_len,
    std::uint64_t* const out_new_sign_counter) noexcept {
  static_cast<void>(handle);
  static_cast<void>(payload);
  static_cast<void>(payload_len);
  static_cast<void>(out_sig);
  static_cast<void>(out_sig_cap);
  if (out_sig_len != nullptr) *out_sig_len = 0U;
  if (out_new_sign_counter != nullptr) *out_new_sign_counter = 0U;
  return OFSN_ERR_NOT_SUPPORTED;
}

inline ofsn_status_t pal_delete_key(
    const char* const alias,
    const std::size_t alias_len,
    const char* const principal_id,
    const std::size_t principal_id_len,
    bool* const out_deleted) noexcept {
  static_cast<void>(alias);
  static_cast<void>(alias_len);
  static_cast<void>(principal_id);
  static_cast<void>(principal_id_len);
  if (out_deleted != nullptr) *out_deleted = false;
  return OFSN_ERR_NOT_SUPPORTED;
}

inline void pal_close_key(PalKeyHandle* const handle) noexcept {
  if (handle != nullptr) handle->opaque = nullptr;
}
#else
// 在宿主硬件/OS 持久化密钥库中生成不可导出密钥并持久化元数据；不支持持久化时返回 OFSN_ERR_NOT_SUPPORTED。
ofsn_status_t pal_generate_key(
    const PalGenerateKeyRequest& req,
    PalKeyHandle* out_handle,
    PalKeyMetadata* out_meta) noexcept;

// 从宿主持久化密钥库打开既有密钥并恢复公开元数据与 signCounter（跨主体别名冲突返回 PRINCIPAL_MISMATCH）。
ofsn_status_t pal_open_key(
    const char* alias,
    std::size_t alias_len,
    const char* principal_id,
    std::size_t principal_id_len,
    PalKeyHandle* out_handle,
    PalKeyMetadata* out_meta) noexcept;

// 查询已打开 PAL 密钥句柄对应的公开元数据与 SPKI 公钥。
ofsn_status_t pal_get_public_info(
    const PalKeyHandle& handle,
    PalKeyMetadata* out_meta) noexcept;

// 使用底层不可导出密钥对载荷执行签名，并原子递增且持久化 signCounter（ECDSA 输出规范 ASN.1 DER）。
ofsn_status_t pal_sign(
    const PalKeyHandle& handle,
    const std::uint8_t* payload,
    std::size_t payload_len,
    std::uint8_t* out_sig,
    std::size_t out_sig_cap,
    std::size_t* out_sig_len,
    std::uint64_t* out_new_sign_counter) noexcept;

// 永久销毁宿主持久化密钥与元数据（跨主体别名冲突返回 PRINCIPAL_MISMATCH，不存在则 *out_deleted=false 且返回 OFSN_OK）。
ofsn_status_t pal_delete_key(
    const char* alias,
    std::size_t alias_len,
    const char* principal_id,
    std::size_t principal_id_len,
    bool* out_deleted) noexcept;

// 仅释放进程内 PAL 密钥句柄并清零瞬态缓存，严禁删除底层持久化密钥与元数据。
void pal_close_key(PalKeyHandle* handle) noexcept;
#endif

}  // namespace ofsl::pal::hardware_keystore

#endif  // OFSL_PAL_HARDWARE_KEYSTORE_PAL_HPP
