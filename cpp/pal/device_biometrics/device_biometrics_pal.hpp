// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// 设备生物识别原子硬件签名认证平台抽象层内部头文件（由 6 宿主平台独立实现，零未授权 STL 与零异常）。
#ifndef OFSL_PAL_DEVICE_BIOMETRICS_PAL_HPP
#define OFSL_PAL_DEVICE_BIOMETRICS_PAL_HPP

#include <cstddef>
#include <cstdint>

#include "ofsn_status.h"

namespace ofsl::pal::device_biometrics {

// 宿主生物识别传感器与硬件私钥签名能力快照（Layer 0 纯 POD 结构）。
struct PalBiometricCapabilities final {
  bool available = false;
  bool enrolled = false;
  std::int32_t biometricKind = 1;
  std::int32_t authLevel = 1;
  bool hardwareKeySignSupported = false;
  bool webAuthnBridge = false;
  bool interactiveSession = false;
  char detail[256]{};
};

// 宿主原子生物识别签名请求（携带 Core 计算的域分离 SHA-256 绑定摘要）。
struct PalBiometricAuthRequest final {
  const std::uint8_t* bindingDigest = nullptr;
  std::size_t bindingDigestLen = 0U;
  const char* keyAlias = nullptr;
  std::size_t keyAliasLen = 0U;
  const char* principalId = nullptr;
  std::size_t principalIdLen = 0U;
  const char* sessionContext = nullptr;
  std::size_t sessionContextLen = 0U;
  const char* reason = nullptr;
  std::size_t reasonLen = 0U;
  bool allowDevicePinFallback = false;
};

// 宿主原子生物识别签名结果（仅当真实硬件/受保护认证通道通过时填充）。
struct PalBiometricAuthResult final {
  std::uint8_t signature[128]{};
  std::size_t signatureLen = 0U;
  std::uint8_t publicKeySpkiDer[256]{};
  std::size_t publicKeySpkiDerLen = 0U;
  char algorithm[32]{};
  std::int32_t authLevel = 1;
  std::uint64_t signCounter = 0U;
  std::int64_t authenticatedAtUnixSec = 0;
  // W3C WebAuthn 平台验证器签发模式：硬件签名为 authenticatorData || SHA-256(clientDataJson)，
  // Core 独立复算 clientDataJson 中内嵌的 base64url(bindingDigest) 与 UP/UV 标志位后执行密码学验真。
  bool isWebAuthnAssertion = false;
  std::uint8_t authenticatorData[256]{};
  std::size_t authenticatorDataLen = 0U;
  char clientDataJson[512]{};
  std::size_t clientDataJsonLen = 0U;
  char webAuthnRpId[128]{};
  char webAuthnExpectedOrigin[256]{};
};

// 探测当前宿主真实生物识别与硬件密钥签名能力（绝不虚报 BIOMETRIC_STRONG）。
ofsn_status_t probe_capabilities(PalBiometricCapabilities* out) noexcept;

// 在真实生物识别认证通过后使用硬件绑定密钥对绑定摘要签名；无物理硬件或无交互会话时诚实拒绝。
ofsn_status_t execute_authenticate_and_sign(
    const PalBiometricAuthRequest& req,
    PalBiometricAuthResult* out) noexcept;

// 保留最小 JSON 兼容入口（转发至 Core 或诚实返回不可用）。
ofsn_status_t query_capabilities_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t authenticate_and_sign_json(
    const std::uint8_t* request_json,
    std::uint64_t request_json_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::pal::device_biometrics

#endif  // OFSL_PAL_DEVICE_BIOMETRICS_PAL_HPP
