// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// device_biometrics Core 公开契约类型与 C ABI 锚点声明（零未授权 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_DEVICE_BIOMETRICS_DEVICE_BIOMETRICS_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_DEVICE_BIOMETRICS_DEVICE_BIOMETRICS_CORE_H_

#include "../../c_api/ofsn_device_biometrics.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_context.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::device_biometrics {

// 宿主设备生物识别传感器/后端类型枚举（与 device_biometrics.ofsl.ts 冻结值一一对应）。
enum class BiometricKind : std::int32_t {
  NONE = 1,
  FINGERPRINT = 2,
  FACE = 3,
  IRIS = 4,
  WINDOWS_HELLO = 5,
  TOUCH_ID = 6,
  WEBAUTHN_PLATFORM = 7,
};

// 生物识别认证安全强度等级枚举（与 device_biometrics.ofsl.ts 冻结值一一对应）。
enum class BiometricAuthLevel : std::int32_t {
  UNAVAILABLE = 1,
  DEVICE_CREDENTIAL = 2,
  BIOMETRIC_STRONG = 3,
};

// 设备生物识别与硬件密钥签名能力快照。
struct BiometricCapabilities final {
  bool available = false;
  bool enrolled = false;
  BiometricKind biometricKind = BiometricKind::NONE;
  BiometricAuthLevel authLevel = BiometricAuthLevel::UNAVAILABLE;
  bool hardwareKeySignSupported = false;
  bool webAuthnBridge = false;
  ofsl::ofstd::TextStorage detail;
};

// 生物识别原子鉴权与签名请求。
struct BiometricSignRequest final {
  ofsl::ofstd::TextStorage challengeHex;
  ofsl::ofstd::TextStorage keyAlias;
  ofsl::ofstd::TextStorage principalId;
  ofsl::ofstd::TextStorage sessionContext;
  ofsl::ofstd::TextStorage reason;
  bool allowDevicePinFallback = false;
};

// 生物识别原子鉴权并签名输出的密码学断言（绝不返回裸 boolean）。
struct BiometricSignAssertion final {
  ofsl::ofstd::TextStorage signatureHex;
  ofsl::ofstd::TextStorage publicKeySpkiBase64;
  ofsl::ofstd::TextStorage algorithm;
  BiometricAuthLevel authLevel = BiometricAuthLevel::UNAVAILABLE;
  std::uint64_t signCounter = 0U;
  std::int64_t authenticatedAtUnixSec = 0;
};

ofsn_status_t getCapabilities(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t authenticateAndSign(
    const ofsn_context_t* context,
    const std::uint8_t* request,
    std::uint64_t request_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::device_biometrics

#endif  // OPENFSN_OFSL_CPP_CORE_DEVICE_BIOMETRICS_DEVICE_BIOMETRICS_CORE_H_
