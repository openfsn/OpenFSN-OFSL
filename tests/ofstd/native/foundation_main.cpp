#include "ofsn_alloc.h"
#include "ofsn_abi.h"
#include "ofsn_random.h"
#include "ofsn_status.h"
#include "Foundation.hpp"

#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <initializer_list>
#include <limits>
#include <memory>
#include <string>

static std::unique_ptr<char, decltype(&std::free)> env_text(const char* name) {
#if defined(_WIN32)
  char* value = nullptr;
  std::size_t length = 0;
  if (_dupenv_s(&value, &length, name) != 0) value = nullptr;
  return {value, &std::free};
#else
  const char* value = std::getenv(name);
  if (value == nullptr) return {nullptr, &std::free};
  const auto length = std::strlen(value) + 1;
  auto* copy = static_cast<char*>(std::malloc(length));
  if (copy == nullptr) return {nullptr, &std::free};
  std::memcpy(copy, value, length);
  return {copy, &std::free};
#endif
}

static long long json_number(const std::string& json, const char* key) {
  const auto marker = std::string{"\""} + key + "\":";
  const auto position = json.find(marker);
  return position == std::string::npos ? 0 : std::strtoll(json.c_str() + position + marker.size(), nullptr, 10);
}

static std::string json_string(const std::string& json, const char* key) {
  const auto marker = std::string{"\""} + key + "\":\"";
  const auto start = json.find(marker);
  if (start == std::string::npos) return {};
  const auto value_start = start + marker.size();
  return json.substr(value_start, json.find('"', value_start) - value_start);
}

int main() {
  const auto id_value = env_text("OFSTD_VECTOR_ID");
  const auto json_value = env_text("OFSTD_VECTOR_JSON");
  if (id_value == nullptr || json_value == nullptr) return 90;
  const std::string id{id_value.get()};
  const std::string json{json_value.get()};

  const auto finishVector = [&](bool ok, std::initializer_list<const char*> runtimeReceipts = {},
                               ofsn_status_t observedStatus = OFSN_OK, const char* outcome = "success",
                               const char* errorModule = "") {
    const auto emitReceipt = [&](const char* receiptId, const char* path) {
      if (observedStatus < 0) {
        std::printf("OFSTD_RECEIPT id=%s path=%s outcome=%s status=%d caseId=%s errorCode=%d errorName=%s errorMessage=%s errorModule=%s ok=%d\n",
                    receiptId, path, outcome, static_cast<int>(observedStatus), receiptId,
                    static_cast<int>(observedStatus), ofsn_status_name_get(observedStatus),
                    ofsn_status_message_get(observedStatus), errorModule, ok ? 1 : 0);
      } else {
        std::printf("OFSTD_RECEIPT id=%s path=%s outcome=%s status=%d caseId=%s ok=%d\n",
                    receiptId, path, outcome, static_cast<int>(observedStatus), receiptId, ok ? 1 : 0);
      }
    };
    const auto baseReceipt = std::string{"foundation-vector:"} + id;
    emitReceipt(baseReceipt.c_str(), "direct-raw");
    for (const auto* receipt : runtimeReceipts) {
      emitReceipt(receipt, "runtime-direct");
    }
    std::fflush(stdout);
    return ok ? 0 : 1;
  };

  if (id == "alloc-zero") return finishVector(ofsn_alloc(0) == nullptr);
  if (id == "alloc-nonzero") {
    const auto size = static_cast<std::uint64_t>(json_number(json, "size"));
    auto* allocation = ofsn_alloc(size);
    if (allocation == nullptr) return finishVector(false, {"foundation-core:ofsn_alloc"});
    ofsn_free(allocation);
    if constexpr (sizeof(std::size_t) < sizeof(std::uint64_t)) {
      const auto overflow = static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max()) + 2;
      const auto wrapped = ofsn_alloc(overflow);
      if (wrapped != nullptr) { ofsn_free(wrapped); return finishVector(false, {"foundation-core:ofsn_alloc"}); }
    }
    return finishVector(true, {"foundation-core:ofsn_alloc"});
  }
  if (id == "free-null") { ofsn_free(nullptr); return finishVector(true, {"foundation-core:ofsn_free"}); }
  if (id == "status-known" || id == "status-unknown") {
    const auto status = static_cast<ofsn_status_t>(json_number(json, "status"));
    const auto expectedName = json_string(json, "name");
    const auto expectedMessage = json_string(json, "message");
    const bool ok = std::strcmp(ofsn_status_name_get(status), expectedName.c_str()) == 0
        && std::strcmp(ofsn_status_message_get(status), expectedMessage.c_str()) == 0
        && openfsn::foundation::Status::name(status) == openfsn::StringView(expectedName.c_str(), expectedName.size())
        && openfsn::foundation::Status::message(status) == openfsn::StringView(expectedMessage.c_str(), expectedMessage.size());
    return id == "status-known"
        ? finishVector(ok, {"foundation-core:ofsn_status_name_get", "foundation-core:ofsn_status_message_get"})
        : finishVector(ok);
  }
  if (id == "random-zero" || id == "random-nonzero") {
    const auto length = static_cast<std::uint64_t>(json_number(json, "length"));
    std::uint8_t bytes[64]{};
    if (length > sizeof(bytes)) return finishVector(false, id == "random-nonzero" ? std::initializer_list<const char*>{"foundation-core:ofsn_random_fill"} : std::initializer_list<const char*>{});
    const auto sdkFillRes = openfsn::foundation::SecureRandom::fill(
        length == 0 ? nullptr : bytes, static_cast<std::size_t>(length));
    return finishVector(ofsn_random_fill(length == 0 ? nullptr : bytes, length) == OFSN_OK && sdkFillRes.ok(),
                        id == "random-nonzero" ? std::initializer_list<const char*>{"foundation-core:ofsn_random_fill"} : std::initializer_list<const char*>{});
  }
  if (id == "abi-version") {
    ofsn_version_t version = 0;
    const auto sdkVer = openfsn::foundation::Version::get();
    return finishVector(ofsn_version_get(&version) == OFSN_OK && version == OFSN_ABI_VERSION
                        && sdkVer.ok() && sdkVer.value().outVersion == OFSN_ABI_VERSION,
                        {"foundation-core:ofsn_version_get"});
  }
  if (id == "capability-known" || id == "capability-unknown") {
    const auto capability = static_cast<ofsn_capability_t>(json_number(json, "capability"));
    ofsn_version_t version = 0;
    std::int32_t supported = 0;
    const auto status = ofsn_capability_query(capability, &version, &supported);
    const auto sdkCap = openfsn::foundation::Capability::query(capability);
    if (id == "capability-unknown") {
      const bool statusMatches = status == json_number(json, "status") && !sdkCap.ok() && sdkCap.code() == status;
      const bool errorMatches = std::strcmp(ofsn_status_name_get(status), json_string(json, "name").c_str()) == 0
          && std::strcmp(ofsn_status_message_get(status), json_string(json, "message").c_str()) == 0;
      return finishVector(statusMatches && errorMatches, {}, status, "specified-negative", "foundation");
    }
    return finishVector(status == OFSN_OK && supported == 1 && version == OFSN_OFSTD_VERSION
                        && sdkCap.ok() && sdkCap.value().outSupported == 1
                        && sdkCap.value().outVersion == OFSN_OFSTD_VERSION,
                        {"foundation-core:ofsn_capability_query"});
  }
  return 91;
}
