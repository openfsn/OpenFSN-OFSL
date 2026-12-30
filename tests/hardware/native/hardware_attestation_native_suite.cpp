// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
// hardware_attestation Core + 宿主 PAL C++ 实机验收驱动：
// 验证 P14 权限拒绝、输入挑战校验（短/全零/非法 hex nonce、非法请求）、诚实上报无硬件不可用及 30 次/分钟滑动窗口限流。
#include "ofsn_hardware_attestation.h"
#include "ofsn_context.h"

#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>

namespace {

ofsn_context_t* createContext(const char* permsJson) {
  ofsn_context_t* ctx = nullptr;
  const ofsn_status_t st = ofsn_context_create_from_json(
      reinterpret_cast<const std::uint8_t*>(permsJson),
      static_cast<std::uint64_t>(std::strlen(permsJson)),
      &ctx);
  if (st != OFSN_OK) return nullptr;
  return ctx;
}

ofsn_status_t callAttest(const ofsn_context_t* ctx, const char* reqJson) {
  std::uint8_t outBuf[4096]{};
  std::uint64_t outLen = 0U;
  return ofsn_hardware_attestation_sign(
      ctx,
      reinterpret_cast<const std::uint8_t*>(reqJson),
      static_cast<std::uint64_t>(std::strlen(reqJson)),
      outBuf,
      sizeof(outBuf),
      &outLen);
}

}  // namespace

int main() {
  // 1. P14 权限校验：空 context、无权限、错权限均被拒（OFSN_ERR_PERMISSION_DENIED）。
  {
    std::uint8_t buf[1024]{};
    std::uint64_t len = 0U;
    if (ofsn_hardware_attestation_get_capabilities(nullptr, buf, sizeof(buf), &len)
        != OFSN_ERR_PERMISSION_DENIED) {
      std::fprintf(stderr, "[FAIL] null context not rejected in getCapabilities\n");
      return 1;
    }

    ofsn_context_t* emptyCtx = createContext("[]");
    ofsn_context_t* wrongCtx = createContext("[\"hardware.fingerprint\"]");
    if (emptyCtx == nullptr || wrongCtx == nullptr) {
      std::fprintf(stderr, "[FAIL] failed to create test contexts\n");
      return 1;
    }

    const char* validReq =
        "{\"nonceHex\":\"a1b2c3d4e5f60718293a4b5c6d7e8f90\","
        "\"fingerprintDigestHex\":\"11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff\","
        "\"principalId\":\"u1\",\"appId\":\"app1\",\"keyVersion\":1,"
        "\"sessionContext\":\"sess1\",\"includeRawCbor\":false}";

    if (ofsn_hardware_attestation_get_capabilities(emptyCtx, buf, sizeof(buf), &len)
        != OFSN_ERR_PERMISSION_DENIED) {
      std::fprintf(stderr, "[FAIL] empty permission context not rejected\n");
      return 1;
    }
    if (ofsn_hardware_attestation_get_capabilities(wrongCtx, buf, sizeof(buf), &len)
        != OFSN_ERR_PERMISSION_DENIED) {
      std::fprintf(stderr, "[FAIL] wrong permission context not rejected\n");
      return 1;
    }
    if (callAttest(emptyCtx, validReq) != OFSN_ERR_PERMISSION_DENIED) {
      std::fprintf(stderr, "[FAIL] attest did not reject missing hardware.attest\n");
      return 1;
    }
    if (callAttest(wrongCtx, validReq) != OFSN_ERR_PERMISSION_DENIED) {
      std::fprintf(stderr, "[FAIL] attest did not reject wrong permission\n");
      return 1;
    }
    ofsn_context_destroy(emptyCtx);
    ofsn_context_destroy(wrongCtx);
  }

  ofsn_context_t* attestCtx = createContext("[\"hardware.attest\"]");
  if (attestCtx == nullptr) {
    std::fprintf(stderr, "[FAIL] cannot create hardware.attest context\n");
    return 1;
  }

  // 2. getCapabilities 校验（配额 30/min 与真实平台探测，绝不伪造）。
  {
    std::uint8_t buf[2048]{};
    std::uint64_t len = 0U;
    const ofsn_status_t st = ofsn_hardware_attestation_get_capabilities(attestCtx, buf, sizeof(buf), &len);
    if (st != OFSN_OK || len == 0U || len >= sizeof(buf)) {
      std::fprintf(stderr, "[FAIL] getCapabilities failed st=%d len=%llu\n",
          static_cast<int>(st), static_cast<unsigned long long>(len));
      ofsn_context_destroy(attestCtx);
      return 1;
    }
    const std::string caps(reinterpret_cast<const char*>(buf), static_cast<std::size_t>(len));
    if (caps.find("\"rateLimitPerMinute\":30") == std::string::npos
        || caps.find("\"remainingQuota\":30") == std::string::npos) {
      std::fprintf(stderr, "[FAIL] getCapabilities missing rate limit fields: %s\n", caps.c_str());
      ofsn_context_destroy(attestCtx);
      return 1;
    }
    std::printf("[CAPS] %s\n", caps.c_str());
  }

  // 3. 挑战输入校验：短 nonce / 全零 nonce / 非法 hex / 非法 keyVersion 均被精确拒绝。
  {
    const char* shortNonceReq =
        "{\"nonceHex\":\"01020304\","
        "\"fingerprintDigestHex\":\"11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff\","
        "\"principalId\":\"u1\",\"appId\":\"app1\",\"keyVersion\":1,"
        "\"sessionContext\":\"sess1\",\"includeRawCbor\":false}";
    if (callAttest(attestCtx, shortNonceReq) != OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_NONCE_INVALID) {
      std::fprintf(stderr, "[FAIL] short nonce was not rejected with ATTEST_NONCE_INVALID\n");
      ofsn_context_destroy(attestCtx);
      return 1;
    }

    const char* zeroNonceReq =
        "{\"nonceHex\":\"00000000000000000000000000000000\","
        "\"fingerprintDigestHex\":\"11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff\","
        "\"principalId\":\"u1\",\"appId\":\"app1\",\"keyVersion\":1,"
        "\"sessionContext\":\"sess1\",\"includeRawCbor\":false}";
    if (callAttest(attestCtx, zeroNonceReq) != OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_NONCE_INVALID) {
      std::fprintf(stderr, "[FAIL] all-zero nonce was not rejected with ATTEST_NONCE_INVALID\n");
      ofsn_context_destroy(attestCtx);
      return 1;
    }

    const char* badHexNonceReq =
        "{\"nonceHex\":\"zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz\","
        "\"fingerprintDigestHex\":\"11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff\","
        "\"principalId\":\"u1\",\"appId\":\"app1\",\"keyVersion\":1,"
        "\"sessionContext\":\"sess1\",\"includeRawCbor\":false}";
    if (callAttest(attestCtx, badHexNonceReq) != OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_NONCE_INVALID) {
      std::fprintf(stderr, "[FAIL] non-hex nonce was not rejected with ATTEST_NONCE_INVALID\n");
      ofsn_context_destroy(attestCtx);
      return 1;
    }

    const char* badKeyVerReq =
        "{\"nonceHex\":\"a1b2c3d4e5f60718293a4b5c6d7e8f90\","
        "\"fingerprintDigestHex\":\"11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff\","
        "\"principalId\":\"u1\",\"appId\":\"app1\",\"keyVersion\":0,"
        "\"sessionContext\":\"sess1\",\"includeRawCbor\":false}";
    if (callAttest(attestCtx, badKeyVerReq) != OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST) {
      std::fprintf(stderr, "[FAIL] keyVersion=0 was not rejected with ATTEST_INVALID_REQUEST\n");
      ofsn_context_destroy(attestCtx);
      return 1;
    }
  }

  // 4. 滑动窗口限流验证（30 次/分钟）：前 30 次在无激活硬件 AK 时诚实返回 ATTEST_UNAVAILABLE，第 31 次返回 ATTEST_RATE_LIMITED。
  {
    const char* validReq =
        "{\"nonceHex\":\"a1b2c3d4e5f60718293a4b5c6d7e8f90\","
        "\"fingerprintDigestHex\":\"11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff\","
        "\"principalId\":\"u1\",\"appId\":\"app1\",\"keyVersion\":1,"
        "\"sessionContext\":\"sess1\",\"includeRawCbor\":false}";
    for (int i = 0; i < 30; ++i) {
      const ofsn_status_t st = callAttest(attestCtx, validReq);
      if (st != OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_UNAVAILABLE && st != OFSN_OK) {
        std::fprintf(stderr, "[FAIL] iter=%d unexpected status=%d\n", i, static_cast<int>(st));
        ofsn_context_destroy(attestCtx);
        return 1;
      }
    }
    const ofsn_status_t limitedSt = callAttest(attestCtx, validReq);
    if (limitedSt != OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_RATE_LIMITED) {
      std::fprintf(stderr, "[FAIL] 31st call not rate limited: status=%d\n", static_cast<int>(limitedSt));
      ofsn_context_destroy(attestCtx);
      return 1;
    }
  }

  ofsn_context_destroy(attestCtx);
  std::printf("HARDWARE_ATTESTATION_NATIVE_SUITE_OK\n");
  return 0;
}
