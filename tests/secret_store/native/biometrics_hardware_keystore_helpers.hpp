// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// hardware_keystore 与 device_biometrics 实机验收套件共用 C ABI 调用、JSON 解析与断言辅助头。
#ifndef OFSL_TESTS_BIOMETRICS_HARDWARE_KEYSTORE_HELPERS_HPP
#define OFSL_TESTS_BIOMETRICS_HARDWARE_KEYSTORE_HELPERS_HPP

#include "ofsn_context.h"
#include "ofsn_device_biometrics.h"
#include "ofsn_hardware_keystore.h"

#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

namespace ofsl_test::hwks {

inline ofsn_context_t* makeContext(const std::string& permsJson) {
  ofsn_context_t* ctx = nullptr;
  const ofsn_status_t st = ofsn_context_create_from_json(
      reinterpret_cast<const std::uint8_t*>(permsJson.data()),
      static_cast<std::uint64_t>(permsJson.size()),
      &ctx);
  if (st != OFSN_OK || ctx == nullptr) {
    std::fprintf(stderr, "[FAIL] ofsn_context_create_from_json(%s) => %d\n", permsJson.c_str(), st);
    return nullptr;
  }
  return ctx;
}

inline bool callGetPublicKey(
    const ofsn_context_t* ctx,
    ofsn_hardware_key_t* key,
    ofsn_status_t& outStatus,
    std::string& outJson) {
  outJson.clear();
  std::uint64_t need = 0U;
  outStatus = ofsn_hardware_key_public_get(ctx, key, nullptr, 0U, &need);
  if (outStatus != OFSN_OK) return false;
  outJson.resize(static_cast<std::size_t>(need));
  std::uint64_t got = 0U;
  outStatus = ofsn_hardware_key_public_get(
      ctx, key, reinterpret_cast<std::uint8_t*>(outJson.data()), need, &got);
  return outStatus == OFSN_OK && got == need;
}

inline bool callSign(
    const ofsn_context_t* ctx,
    ofsn_hardware_key_t* key,
    const std::string& payload,
    const std::string* optJson,
    ofsn_status_t& outStatus,
    std::string& outJson) {
  outJson.clear();
  const std::uint8_t* optPtr = optJson ? reinterpret_cast<const std::uint8_t*>(optJson->data()) : nullptr;
  const std::uint64_t optLen = optJson ? static_cast<std::uint64_t>(optJson->size()) : 0U;
  std::uint64_t need = 0U;
  outStatus = ofsn_hardware_key_sign(
      ctx, key,
      reinterpret_cast<const std::uint8_t*>(payload.data()), static_cast<std::uint64_t>(payload.size()),
      optPtr, optLen,
      nullptr, 0U, &need);
  if (outStatus != OFSN_OK) return false;
  outJson.resize(static_cast<std::size_t>(need));
  std::uint64_t got = 0U;
  outStatus = ofsn_hardware_key_sign(
      ctx, key,
      reinterpret_cast<const std::uint8_t*>(payload.data()), static_cast<std::uint64_t>(payload.size()),
      optPtr, optLen,
      reinterpret_cast<std::uint8_t*>(outJson.data()), need, &got);
  if (outStatus != OFSN_OK || got == 0U || got > need) return false;
  outJson.resize(static_cast<std::size_t>(got));
  return true;
}

inline bool callVerify(
    const std::string& spkiB64,
    std::int32_t alg,
    const std::string& payload,
    const std::string& sigHex,
    ofsn_status_t& outStatus,
    std::string& outJson) {
  outJson.clear();
  std::uint64_t need = 0U;
  outStatus = ofsn_hardware_key_signature_verify(
      spkiB64.data(), static_cast<std::uint64_t>(spkiB64.size()),
      alg,
      reinterpret_cast<const std::uint8_t*>(payload.data()), static_cast<std::uint64_t>(payload.size()),
      sigHex.data(), static_cast<std::uint64_t>(sigHex.size()),
      nullptr, 0U, &need);
  if (outStatus != OFSN_OK) return false;
  outJson.resize(static_cast<std::size_t>(need));
  std::uint64_t got = 0U;
  outStatus = ofsn_hardware_key_signature_verify(
      spkiB64.data(), static_cast<std::uint64_t>(spkiB64.size()),
      alg,
      reinterpret_cast<const std::uint8_t*>(payload.data()), static_cast<std::uint64_t>(payload.size()),
      sigHex.data(), static_cast<std::uint64_t>(sigHex.size()),
      reinterpret_cast<std::uint8_t*>(outJson.data()), need, &got);
  return outStatus == OFSN_OK && got == need;
}

inline bool callBiometricCaps(
    const ofsn_context_t* ctx,
    ofsn_status_t& outStatus,
    std::string& outJson) {
  outJson.clear();
  std::uint64_t need = 0U;
  outStatus = ofsn_device_biometrics_get_capabilities(ctx, nullptr, 0U, &need);
  if (outStatus != OFSN_OK) return false;
  outJson.resize(static_cast<std::size_t>(need));
  std::uint64_t got = 0U;
  outStatus = ofsn_device_biometrics_get_capabilities(
      ctx, reinterpret_cast<std::uint8_t*>(outJson.data()), need, &got);
  return outStatus == OFSN_OK && got == need;
}

inline ofsn_status_t callBiometricSign(
    const ofsn_context_t* ctx,
    const std::string& reqJson,
    std::string& outJson) {
  outJson.clear();
  std::uint64_t need = 0U;
  ofsn_status_t st = ofsn_device_biometrics_assertion_sign(
      ctx,
      reinterpret_cast<const std::uint8_t*>(reqJson.data()), static_cast<std::uint64_t>(reqJson.size()),
      nullptr, 0U, &need);
  if (st != OFSN_OK && st != OFSN_ERR_BUFFER_TOO_SMALL) return st;
  outJson.resize(static_cast<std::size_t>(need == 0U ? 1U : need));
  std::uint64_t got = 0U;
  st = ofsn_device_biometrics_assertion_sign(
      ctx,
      reinterpret_cast<const std::uint8_t*>(reqJson.data()), static_cast<std::uint64_t>(reqJson.size()),
      reinterpret_cast<std::uint8_t*>(outJson.data()), static_cast<std::uint64_t>(outJson.size()), &got);
  return st;
}

inline std::string extractJsonStringField(const std::string& json, const std::string& key) {
  const std::string needle = "\"" + key + "\":\"";
  const std::size_t pos = json.find(needle);
  if (pos == std::string::npos) return "";
  const std::size_t start = pos + needle.size();
  const std::size_t end = json.find('"', start);
  if (end == std::string::npos) return "";
  return json.substr(start, end - start);
}

inline int extractJsonIntField(const std::string& json, const std::string& key) {
  const std::string needle = "\"" + key + "\":";
  const std::size_t pos = json.find(needle);
  if (pos == std::string::npos) return -1;
  const std::size_t start = pos + needle.size();
  return std::atoi(json.c_str() + start);
}

inline bool expect(bool cond, const char* msg) {
  if (!cond) {
    std::fprintf(stderr, "[FAIL] %s\n", msg);
    return false;
  }
  return true;
}

inline bool expectContains(const std::string& haystack, const char* needle, const char* label) {
  if (haystack.find(needle) == std::string::npos) {
    std::fprintf(stderr, "[FAIL] %s: expected '%s' in %s\n", label, needle, haystack.c_str());
    return false;
  }
  return true;
}

inline std::string flipLastHexNibble(std::string hex) {
  if (hex.empty()) return "00";
  char& c = hex.back();
  c = (c == '0') ? '1' : '0';
  return hex;
}

inline bool genKey(
    const ofsn_context_t* ctx,
    const std::string& json,
    ofsn_hardware_key_t** out,
    ofsn_status_t* stOut = nullptr) {
  const ofsn_status_t st = ofsn_hardware_key_generate(
      ctx, reinterpret_cast<const std::uint8_t*>(json.data()), json.size(), out);
  if (stOut) *stOut = st;
  return st == OFSN_OK;
}

inline void removeKeyBestEffort(
    const ofsn_context_t* ctx,
    const std::string& alias,
    const std::string& pid) {
  std::int32_t removed = 0;
  static_cast<void>(ofsn_hardware_key_remove(
      ctx, alias.data(), alias.size(), pid.data(), pid.size(), &removed));
}

inline std::string mkGenOpt(
    int alg,
    const std::string& alias,
    const std::string& pid,
    bool overwrite = false,
    bool bio = false) {
  return "{\"algorithm\":" + std::to_string(alg) + ",\"alias\":\"" + alias + "\",\"overwrite\":"
      + (overwrite ? "true" : "false") + ",\"principalId\":\"" + pid + "\",\"requireBiometric\":"
      + (bio ? "true" : "false") + "}";
}

inline std::string mkBioReq(const std::string& chHex, const std::string& pid, bool withChallenge = true) {
  return std::string("{\"allowDevicePinFallback\":false,")
      + (withChallenge ? "\"challengeHex\":\"" + chHex + "\"," : "")
      + "\"keyAlias\":\"k1\",\"principalId\":\"" + pid + "\",\"reason\":\"login\",\"sessionContext\":\"s1\"}";
}

}  // namespace ofsl_test::hwks

#endif  // OFSL_TESTS_BIOMETRICS_HARDWARE_KEYSTORE_HELPERS_HPP
