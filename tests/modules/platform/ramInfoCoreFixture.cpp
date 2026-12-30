#include "../../../cpp/core/platform/ram_info_core.h"
#include "../../../cpp/pal/platform/ram_info_provider.hpp"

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
using ofsl::platform::RAMCore;
using ofsl::platform::pal::RAMInfoObservation;
using ofsl::platform::pal::RAMInfoProvider;
using ofsl::platform::pal::RAMInfoSource;

enum class FixtureShape { COMPLETE, PARTIAL, UNAVAILABLE, RELATION, OVERSIZED, CONVERSION_OVERFLOW };

class FakeRAMInfoProvider final : public RAMInfoProvider {
public:
  explicit FakeRAMInfoProvider(
      const ofsn_status_t status = OFSN_OK,
      const FixtureShape shape = FixtureShape::COMPLETE)
      : status_(status), shape_(shape) {}

  [[nodiscard]] RAMInfoSource source() const noexcept override {
    return RAMInfoSource::WINDOWS;
  }

  [[nodiscard]] ofsn_status_t collect(RAMInfoObservation* const out) const noexcept override {
    ++calls;
    if (status_ != OFSN_OK) return status_;
    if (out == nullptr) return OFSN_ERR_NULL_PTR;
    *out = {};
    if (shape_ == FixtureShape::UNAVAILABLE) return OFSN_OK;
    if (shape_ == FixtureShape::CONVERSION_OVERFLOW) {
      out->data.usableBytes = 12'884'901'888ULL;
      out->data.availableBytes = 8'589'934'592ULL;
      out->data.swapTotalBytes = 8'589'934'592ULL;
      out->data.swapFreeBytes = 4'294'967'296ULL;
      out->invalidSource[0] = true;
      return OFSN_OK;
    }
    if (shape_ == FixtureShape::OVERSIZED) {
      out->data.installedBytes = (std::numeric_limits<std::uint64_t>::max)();
      out->data.usableBytes = 18'014'398'509'481'984ULL;
      out->data.availableBytes = 9'007'199'254'740'992ULL;
      out->data.swapTotalBytes = 8ULL * 1024ULL * 1024ULL * 1024ULL;
      out->data.swapFreeBytes = 4ULL * 1024ULL * 1024ULL * 1024ULL;
      return OFSN_OK;
    }
    if (shape_ == FixtureShape::RELATION) {
      out->data.installedBytes = 10;
      out->data.usableBytes = 20;
      out->data.availableBytes = 30;
      out->data.swapTotalBytes = 5;
      out->data.swapFreeBytes = 9;
      return OFSN_OK;
    }
    out->data.installedBytes = shape_ == FixtureShape::COMPLETE
        ? std::optional<std::uint64_t>{17'179'869'184ULL}
        : std::nullopt;
    out->data.usableBytes = 12'884'901'888ULL;
    out->data.availableBytes = shape_ == FixtureShape::COMPLETE
        ? std::optional<std::uint64_t>{8'589'934'592ULL}
        : std::nullopt;
    out->data.swapTotalBytes = 8'589'934'592ULL;
    out->data.swapFreeBytes = shape_ == FixtureShape::COMPLETE
        ? std::optional<std::uint64_t>{4'294'967'296ULL}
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
    const RAMCore& core,
    const char* const name,
    const std::string& query,
    const FixtureShape shape) {
  FakeRAMInfoProvider probeProvider(OFSN_OK, shape);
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
  FakeRAMInfoProvider writeProvider(OFSN_OK, shape);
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

  FakeRAMInfoProvider shortProvider(OFSN_OK, shape);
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

void queryStatus(
    const RAMCore& core,
    const char* const name,
    const std::string& query,
    const ofsn_status_t providerStatus,
    const FixtureShape shape = FixtureShape::COMPLETE) {
  FakeRAMInfoProvider provider(providerStatus, shape);
  std::uint8_t sentinel = 0xa5U;
  std::uint64_t outLength = 0;
  const auto status = core.queryJson(
      query.empty() ? nullptr : reinterpret_cast<const std::uint8_t*>(query.data()),
      query.size(),
      provider,
      &sentinel,
      sizeof(sentinel),
      &outLength);
  emit(name, status, provider.calls, outLength, {sentinel});
}

}  // namespace

int main() {
  const RAMCore core;
  queryWithTwoStageOutput(core, "query_complete", "null", FixtureShape::COMPLETE);
  queryWithTwoStageOutput(core, "query_partial", "null", FixtureShape::PARTIAL);
  queryWithTwoStageOutput(core, "query_unavailable", "null", FixtureShape::UNAVAILABLE);
  queryWithTwoStageOutput(core, "query_relation", "null", FixtureShape::RELATION);
  queryWithTwoStageOutput(core, "query_oversized", "null", FixtureShape::OVERSIZED);
  queryWithTwoStageOutput(core, "query_overflow", "null", FixtureShape::CONVERSION_OVERFLOW);
  queryWithTwoStageOutput(core, "max_age_60000", R"({"maxAgeMs":60000})", FixtureShape::COMPLETE);

  queryStatus(core, "max_age_60001", R"({"maxAgeMs":60001})", OFSN_OK);
  queryStatus(core, "pal_failure", "null", OFSN_ERR_BUSY);
  queryStatus(core, "empty_query", "", OFSN_OK);
  queryStatus(core, "unknown_query_field", R"({"unknown":1})", OFSN_OK);
  queryStatus(core, "noncanonical_query", R"({"maxAgeMs": 0})", OFSN_OK);
  queryStatus(core, "query_type_error", R"({"maxAgeMs":"0"})", OFSN_OK);

  std::uint8_t sentinel = 0xa5U;
  std::uint64_t outLength = 0;
  const std::string nullQuery = "null";
  const auto queryPointerStatus = core.queryJson(
      nullptr, 1, FakeRAMInfoProvider{}, &sentinel, sizeof(sentinel), &outLength);
  emit("query_pointer", queryPointerStatus, 0, outLength, {sentinel});
  const auto outputPointerStatus = core.queryJson(
      reinterpret_cast<const std::uint8_t*>(nullQuery.data()), nullQuery.size(),
      FakeRAMInfoProvider{}, nullptr, 1, &outLength);
  emit("output_pointer", outputPointerStatus, 0, outLength, {});
  const auto outLengthPointerStatus = core.queryJson(
      reinterpret_cast<const std::uint8_t*>(nullQuery.data()), nullQuery.size(),
      FakeRAMInfoProvider{}, &sentinel, sizeof(sentinel), nullptr);
  emit("out_length_pointer", outLengthPointerStatus, 0, 0, {sentinel});
  return 0;
}
