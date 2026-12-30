#include "../../../cpp/core/platform/system_core.h"
#include "../../../cpp/pal/platform/system_info_provider.hpp"

#include "../../../cpp/runtime/ofsn_alloc.h"
#include "../../../cpp/runtime/ofsn_clock_provider.h"

#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <limits>
#include <string>
#include <vector>

extern "C" void* ofsn_alloc(const std::uint64_t size) {
  return std::malloc(size == 0 ? 1 : static_cast<std::size_t>(size));
}

extern "C" void ofsn_free(void* const storage) {
  std::free(storage);
}

extern "C" ofsn_status_t ofsn_pal_clock_get_time(
    const std::int32_t kind,
    std::int64_t* const seconds,
    std::int32_t* const nanoseconds) {
  if (seconds == nullptr || nanoseconds == nullptr) return OFSN_ERR_NULL_PTR;
  if (kind != 1) return OFSN_ERR_INVALID_ARG;
  *seconds = 1'725'564'800;
  *nanoseconds = 123'000'000;
  return OFSN_OK;
}

namespace {

using ByteVector = std::vector<std::uint8_t>;
using ofsl::platform::SystemCore;
using ofsl::platform::pal::SystemInfoObservation;
using ofsl::platform::pal::SystemInfoProvider;
using ofsl::platform::pal::SystemInfoSource;

enum class FixtureShape { COMPLETE, PARTIAL, UNAVAILABLE, OVERSIZED };

class FakeSystemInfoProvider final : public SystemInfoProvider {
public:
  explicit FakeSystemInfoProvider(
      const ofsn_status_t status = OFSN_OK,
      const FixtureShape shape = FixtureShape::COMPLETE)
      : status_(status), shape_(shape) {}

  [[nodiscard]] SystemInfoSource source() const noexcept override {
    return SystemInfoSource::WINDOWS;
  }

  [[nodiscard]] ofsn_status_t collect(SystemInfoObservation* const out) const noexcept override {
    ++calls;
    if (status_ != OFSN_OK) return status_;
    if (out == nullptr) return OFSN_ERR_NULL_PTR;
    if (shape_ == FixtureShape::UNAVAILABLE) {
      *out = {};
      return OFSN_OK;
    }
    if (shape_ == FixtureShape::OVERSIZED) {
      *out = {};
      out->family = std::string(9'000, 'x');
      return OFSN_OK;
    }
    out->family = shape_ == FixtureShape::COMPLETE ? "Windows" : "Linux";
    out->name = shape_ == FixtureShape::COMPLETE
        ? std::optional<std::string>{"Windows 11"}
        : std::nullopt;
    out->version = shape_ == FixtureShape::COMPLETE
        ? std::optional<std::string>{"10.0"}
        : std::optional<std::string>{"6.8"};
    out->buildNumber = shape_ == FixtureShape::COMPLETE
        ? std::optional<std::string>{"26100"}
        : std::nullopt;
    out->kernelName = shape_ == FixtureShape::COMPLETE
        ? std::optional<std::string>{"Windows NT"}
        : std::optional<std::string>{"Linux"};
    out->kernelVersion = shape_ == FixtureShape::COMPLETE
        ? std::optional<std::string>{"10.0.26100"}
        : std::nullopt;
    return OFSN_OK;
  }

  mutable std::uint32_t calls = 0;

private:
  ofsn_status_t status_;
  FixtureShape shape_;
};

std::string hex(const std::uint8_t* const bytes, const std::size_t length) {
  std::string result;
  result.reserve(length * 2);
  for (std::size_t index = 0; index < length; ++index) {
    const auto value = static_cast<unsigned int>(bytes[index]);
    result.push_back("0123456789abcdef"[(value >> 4U) & 0x0fU]);
    result.push_back("0123456789abcdef"[value & 0x0fU]);
  }
  return result;
}

void emit(
    const char* const name,
    const ofsn_status_t status,
    const std::uint32_t calls,
    const std::uint64_t outLength,
    const ByteVector& bytes) {
  std::cout << name << '\t' << status << '\t' << calls << '\t' << outLength << '\t';
  if (!bytes.empty()) std::cout << hex(bytes.data(), bytes.size());
  std::cout << '\n';
}

void queryWithTwoStageOutput(
    const SystemCore& core,
    const char* const name,
    const std::string& query,
    const FixtureShape shape) {
  FakeSystemInfoProvider probeProvider(OFSN_OK, shape);
  std::uint64_t required = 0;
  const auto probeStatus = core.queryJson(
      reinterpret_cast<const std::uint8_t*>(query.data()),
      query.size(),
      probeProvider,
      nullptr,
      0,
      &required);
  emit((std::string(name) + "_probe").c_str(), probeStatus, probeProvider.calls, required, {});

  if (probeStatus != OFSN_ERR_BUFFER_TOO_SMALL) return;
  FakeSystemInfoProvider writeProvider(OFSN_OK, shape);
  ByteVector output(static_cast<std::size_t>(required));
  std::uint64_t written = 0;
  const auto writeStatus = core.queryJson(
      reinterpret_cast<const std::uint8_t*>(query.data()),
      query.size(),
      writeProvider,
      output.empty() ? nullptr : output.data(),
      output.size(),
      &written);
  emit((std::string(name) + "_write").c_str(), writeStatus, writeProvider.calls, written, output);

  if (required == 0) return;
  FakeSystemInfoProvider shortProvider(OFSN_OK, shape);
  ByteVector shortOutput(static_cast<std::size_t>(required - 1), 0xa5U);
  std::uint64_t shortLength = 0;
  const auto shortStatus = core.queryJson(
      reinterpret_cast<const std::uint8_t*>(query.data()),
      query.size(),
      shortProvider,
      shortOutput.empty() ? nullptr : shortOutput.data(),
      shortOutput.size(),
      &shortLength);
  emit((std::string(name) + "_short").c_str(), shortStatus, shortProvider.calls, shortLength, shortOutput);
}

void queryStatusRaw(
    const SystemCore& core,
    const char* const name,
    const std::uint8_t* const query,
    const std::uint64_t queryLength,
    const ofsn_status_t providerStatus,
    const FixtureShape shape,
    std::uint8_t* const output,
    const std::uint64_t outputCapacity,
    std::uint64_t* const outputLength) {
  FakeSystemInfoProvider provider(providerStatus, shape);
  const auto status = core.queryJson(
      query,
      queryLength,
      provider,
      output,
      outputCapacity,
      outputLength);
  const ByteVector bytes = output == nullptr || outputCapacity == 0
      ? ByteVector{}
      : ByteVector(output, output + static_cast<std::size_t>(outputCapacity));
  emit(name, status, provider.calls, outputLength == nullptr ? 0 : *outputLength, bytes);
}

void queryStatus(
    const SystemCore& core,
    const char* const name,
    const std::string& query,
    const ofsn_status_t providerStatus,
    const FixtureShape shape = FixtureShape::COMPLETE) {
  std::uint8_t sentinel = 0xa5U;
  std::uint64_t outLength = 0;
  queryStatusRaw(
      core,
      name,
      query.empty() ? nullptr : reinterpret_cast<const std::uint8_t*>(query.data()),
      query.size(),
      providerStatus,
      shape,
      &sentinel,
      sizeof(sentinel),
      &outLength);
}

}  // namespace

int main() {
  const SystemCore core;
  queryWithTwoStageOutput(core, "query_complete", "null", FixtureShape::COMPLETE);
  queryWithTwoStageOutput(core, "query_partial", "null", FixtureShape::PARTIAL);
  queryWithTwoStageOutput(core, "query_unavailable", "null", FixtureShape::UNAVAILABLE);
  queryWithTwoStageOutput(core, "max_age_60000", R"({"maxAgeMs":60000})", FixtureShape::COMPLETE);
  queryStatus(core, "budget_exhausted", "null", OFSN_OK, FixtureShape::OVERSIZED);

  queryStatus(core, "max_age_60001", R"({"maxAgeMs":60001})", OFSN_OK);
  queryStatus(core, "pal_failure", "null", OFSN_ERR_BUSY);
  queryStatus(core, "empty_query", "", OFSN_OK);
  queryStatus(core, "unknown_query_field", R"({"unknown":1})", OFSN_OK);
  queryStatus(core, "noncanonical_query", R"({"maxAgeMs": 0})", OFSN_OK);
  queryStatus(core, "query_type_error", R"({"maxAgeMs":"0"})", OFSN_OK);

  std::uint8_t sentinel = 0xa5U;
  std::uint64_t outLength = 0;
  const std::string nullQuery = "null";
  queryStatusRaw(
      core,
      "query_pointer",
      nullptr,
      1,
      OFSN_OK,
      FixtureShape::COMPLETE,
      &sentinel,
      sizeof(sentinel),
      &outLength);
  queryStatusRaw(
      core,
      "output_pointer",
      reinterpret_cast<const std::uint8_t*>(nullQuery.data()),
      nullQuery.size(),
      OFSN_OK,
      FixtureShape::COMPLETE,
      nullptr,
      1,
      &outLength);
  queryStatusRaw(
      core,
      "out_length_pointer",
      reinterpret_cast<const std::uint8_t*>(nullQuery.data()),
      nullQuery.size(),
      OFSN_OK,
      FixtureShape::COMPLETE,
      &sentinel,
      sizeof(sentinel),
      nullptr);
  queryStatusRaw(
      core,
      "empty_query",
      nullptr,
      0,
      OFSN_OK,
      FixtureShape::COMPLETE,
      &sentinel,
      sizeof(sentinel),
      &outLength);
  queryStatusRaw(
      core,
      "nonempty_zero_query",
      reinterpret_cast<const std::uint8_t*>(nullQuery.data()),
      0,
      OFSN_OK,
      FixtureShape::COMPLETE,
      &sentinel,
      sizeof(sentinel),
      &outLength);
  const std::string unknownQuery = R"({"unknown":1})";
  queryStatusRaw(
      core,
      "unknown_query_field",
      reinterpret_cast<const std::uint8_t*>(unknownQuery.data()),
      unknownQuery.size(),
      OFSN_OK,
      FixtureShape::COMPLETE,
      &sentinel,
      sizeof(sentinel),
      &outLength);
  const std::string nonCanonicalQuery = R"({"maxAgeMs": 0})";
  queryStatusRaw(
      core,
      "noncanonical_query",
      reinterpret_cast<const std::uint8_t*>(nonCanonicalQuery.data()),
      nonCanonicalQuery.size(),
      OFSN_OK,
      FixtureShape::COMPLETE,
      &sentinel,
      sizeof(sentinel),
      &outLength);
  const std::string typeErrorQuery = R"({"maxAgeMs":"0"})";
  queryStatusRaw(
      core,
      "query_type_error",
      reinterpret_cast<const std::uint8_t*>(typeErrorQuery.data()),
      typeErrorQuery.size(),
      OFSN_OK,
      FixtureShape::COMPLETE,
      &sentinel,
      sizeof(sentinel),
      &outLength);
  return 0;
}
