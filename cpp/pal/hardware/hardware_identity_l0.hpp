// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave1a-device-identity-pure
// Layer 0/1 硬件设备指纹脱敏原语：版本化 OEM 黑名单、香农熵筛、随机/扩展坞 MAC 过滤、
// scopeSalt 域分离 HMAC-SHA256 与 TPM 调用限流器（零 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_HARDWARE_IDENTITY_L0_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_HARDWARE_IDENTITY_L0_HPP_

#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>

namespace ofsl::hardware::l0 {

inline constexpr char kBlacklistVersion[] = "2026.12.v1";
inline constexpr char kFingerprintSchemaVersion[] = "ofsl.fp.v1";
inline constexpr std::size_t kMinScopeSaltBytes = 16U;
inline constexpr std::size_t kMaxRawSignalBytes = 512U;
inline constexpr std::size_t kMaxFingerprintComponents = 16U;

// 参与设备指纹派生的硬件信号类别（与 RFC-0057 冻结枚举值一一对应）。
enum class ComponentKind : std::int32_t {
  TPM_EK_DIGEST = 1,
  SYSTEM_SERIAL = 2,
  MAINBOARD_SERIAL = 3,
  DISK_SERIAL = 4,
  PERMANENT_MAC = 5,
  APP_SCOPED_ID = 6,
  OS_MACHINE_ID = 7,
  CPU_SIGNATURE = 8,
  PCI_TOPOLOGY = 9,
  EDID_PANEL = 10,
};

// PAL 层提交的单个原始硬件信号（仅在 Layer 0/1 内部消费，严禁外泄）。
struct RawSignalInput final {
  ComponentKind kind = ComponentKind::CPU_SIGNATURE;
  const char* value = nullptr;
  std::size_t valueLen = 0U;
  const char* sourceTag = nullptr;
  bool degraded = false;
  bool isVirtualOrRandom = false;
};

// 经黑名单、熵筛与 scopeSalt 域分离 HMAC 脱敏后的单个组件摘要。
struct SanitizedDigest final {
  ComponentKind kind = ComponentKind::CPU_SIGNATURE;
  char digestHex[65]{};
  std::uint32_t weight = 0U;
  bool uniqueSignal = false;
  bool degraded = false;
  char sourceTag[64]{};
};

// 脱敏指纹构建结果（含最低熵门槛与整体置信度）。
struct FingerprintBuildOutput final {
  SanitizedDigest components[kMaxFingerprintComponents]{};
  std::size_t componentCount = 0U;
  std::uint32_t uniqueSignalCount = 0U;
  std::uint32_t totalWeight = 0U;
  std::int32_t confidence = 1;  // 1=LOW, 2=MEDIUM, 3=HIGH
  bool insufficientEntropy = true;
};

std::uint32_t baselineWeightForKind(ComponentKind kind) noexcept;
bool isUniqueKind(ComponentKind kind) noexcept;
const char* componentKindName(ComponentKind kind) noexcept;
bool isOemPlaceholder(const char* value, std::size_t len) noexcept;
double computeShannonEntropy(const char* value, std::size_t len) noexcept;
bool hasSufficientSignalEntropy(const char* value, std::size_t len) noexcept;
bool isRandomOrDockMac(const std::uint8_t mac[6], const char* adapterDesc, std::size_t descLen) noexcept;
bool formatNormalizedMac(const std::uint8_t mac[6], char out18[18]) noexcept;
bool isValidScopeSalt(const std::uint8_t* salt, std::size_t saltLen) noexcept;
ofsn_status_t deriveComponentDigestHex(
    const std::uint8_t* salt, std::size_t saltLen,
    ComponentKind kind, const char* rawValue, std::size_t rawLen,
    char outHex65[65]) noexcept;
ofsn_status_t buildSanitizedFingerprint(
    const std::uint8_t* salt, std::size_t saltLen,
    const RawSignalInput* inputs, std::size_t inputCount,
    FingerprintBuildOutput* out) noexcept;
ofsn_status_t acquireTpmRateLimitSlot(std::uint64_t nowMs) noexcept;
void resetTpmRateLimiterForTesting() noexcept;

}  // namespace ofsl::hardware::l0

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_HARDWARE_IDENTITY_L0_HPP_
