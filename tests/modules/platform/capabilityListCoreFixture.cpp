#include "../../../cpp/core/platform/capability_list_core.h"
#include "../../../cpp/pal/platform/capability_provider.hpp"

#include <array>
#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <optional>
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
using ofsl::platform::CapabilityListCore;
using ofsl::platform::pal::CapabilityProvider;
using ofsl::platform::pal::CapabilityId;
using ofsl::platform::pal::CapabilitySource;
using ofsl::platform::pal::CapabilitySupport;

class FakeCapabilityProvider final : public CapabilityProvider {
public:
  explicit FakeCapabilityProvider(
      const bool invalidSource = false,
      const bool oversizedNotes = false,
      const bool invalidNotes = false)
      : invalidSource_(invalidSource) {
    for (const auto index : {0U, 1U, 5U, 24U}) {
      support_[index].available = true;
      support_[index].requiresPermission = false;
    }
    if (oversizedNotes) support_[2].notes = std::string(9'000, 'x');
    if (invalidNotes) support_[2].notes = "";
  }

  [[nodiscard]] CapabilitySource source() const noexcept override {
    return invalidSource_ ? static_cast<CapabilitySource>(99) : CapabilitySource::WINDOWS;
  }

  [[nodiscard]] const CapabilitySupport& support(const CapabilityId id) const noexcept override {
    ++calls;
    const auto index = static_cast<std::size_t>(id) - 1U;
    return support_[index];
  }

  mutable std::uint32_t calls = 0;

private:
  bool invalidSource_;
  std::array<CapabilitySupport, 25> support_{};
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
    const CapabilityListCore& core,
    const char* const name,
    const std::string& category,
    const std::string& options) {
  FakeCapabilityProvider probeProvider;
  std::uint64_t required = 0;
  const auto probeStatus = core.listJson(
      reinterpret_cast<const std::uint8_t*>(category.data()),
      category.size(),
      reinterpret_cast<const std::uint8_t*>(options.data()),
      options.size(),
      probeProvider,
      nullptr,
      0,
      &required);
  emit((std::string(name) + "_probe").c_str(), probeStatus, probeProvider.calls, required, {});

  if (probeStatus != OFSN_ERR_BUFFER_TOO_SMALL) return;
  FakeCapabilityProvider writeProvider;
  ByteVector output(static_cast<std::size_t>(required));
  std::uint64_t written = 0;
  const auto writeStatus = core.listJson(
      reinterpret_cast<const std::uint8_t*>(category.data()),
      category.size(),
      reinterpret_cast<const std::uint8_t*>(options.data()),
      options.size(),
      writeProvider,
      output.empty() ? nullptr : output.data(),
      output.size(),
      &written);
  emit((std::string(name) + "_write").c_str(), writeStatus, writeProvider.calls, written, output);

  FakeCapabilityProvider shortProvider;
  ByteVector shortOutput(static_cast<std::size_t>(required - 1), 0xa5U);
  std::uint64_t shortLength = 0;
  const auto shortStatus = core.listJson(
      reinterpret_cast<const std::uint8_t*>(category.data()),
      category.size(),
      reinterpret_cast<const std::uint8_t*>(options.data()),
      options.size(),
      shortProvider,
      shortOutput.empty() ? nullptr : shortOutput.data(),
      shortOutput.size(),
      &shortLength);
  emit((std::string(name) + "_short").c_str(), shortStatus, shortProvider.calls, shortLength, shortOutput);
}

void queryStatus(
    const CapabilityListCore& core,
    const char* const name,
    const std::string& category,
    const std::string& options,
    const bool invalidSource,
    const bool forceCategoryPointer = false,
    const bool forceOptionsPointer = false,
    const bool oversizedNotes = false,
    const bool invalidNotes = false) {
  FakeCapabilityProvider provider(invalidSource, oversizedNotes, invalidNotes);
  std::uint8_t sentinel = 0xa5U;
  std::uint64_t outLength = 0;
  const auto status = core.listJson(
      category.empty() && !forceCategoryPointer
          ? nullptr : reinterpret_cast<const std::uint8_t*>(category.data()),
      category.size(),
      options.empty() && !forceOptionsPointer
          ? nullptr : reinterpret_cast<const std::uint8_t*>(options.data()),
      options.size(),
      provider,
      &sentinel,
      sizeof(sentinel),
      &outLength);
  emit(name, status, provider.calls, outLength, {sentinel});
}

}  // namespace

int main() {
  const CapabilityListCore core;
  const std::string nullCarrier = "null";
  const std::string completeOptions = R"({"maxItems":256,"query":null})";
  const std::string cpuCarrier = "1";
  const std::string truncatedOptions = R"({"maxItems":3,"query":null})";
  const std::string freshOptions = R"({"maxItems":256,"query":{"maxAgeMs":60000}})";

  queryWithTwoStageOutput(core, "query_complete", nullCarrier, completeOptions);
  queryWithTwoStageOutput(core, "query_cpu", cpuCarrier, nullCarrier);
  queryWithTwoStageOutput(core, "query_truncated", nullCarrier, truncatedOptions);
  queryWithTwoStageOutput(core, "query_fresh", nullCarrier, freshOptions);

  queryStatus(core, "pal_failure", nullCarrier, completeOptions, true);
  queryStatus(core, "json_budget", nullCarrier, completeOptions, false, false, false, true);
  queryStatus(core, "invalid_pal_text", nullCarrier, completeOptions, false, false, false, false, true);
  queryStatus(core, "empty_query", "", nullCarrier, false);
  const std::string emptyCarrierStorage;
  queryStatus(core, "nonempty_zero_category", emptyCarrierStorage, nullCarrier, false, true);
  queryStatus(core, "nonempty_zero_options", nullCarrier, emptyCarrierStorage, false, false, true);
  queryStatus(core, "unknown_request_field", nullCarrier, R"({"maxItems":256,"query":null,"unknown":1})", false);
  queryStatus(core, "missing_options_field", nullCarrier, R"({"query":null})", false);
  queryStatus(core, "invalid_category", "99", nullCarrier, false);
  queryStatus(core, "invalid_max_items", nullCarrier, R"({"maxItems":0,"query":null})", false);
  queryStatus(core, "invalid_max_age", nullCarrier, R"({"maxItems":256,"query":{"maxAgeMs":60001}})", false);
  queryStatus(core, "noncanonical_request", " null", nullCarrier, false);

  std::uint8_t sentinel = 0xa5U;
  std::uint64_t outLength = 0;
  const auto queryPointerStatus = core.listJson(
      nullptr,
      1,
      reinterpret_cast<const std::uint8_t*>(nullCarrier.data()),
      nullCarrier.size(),
      FakeCapabilityProvider{},
      &sentinel,
      sizeof(sentinel),
      &outLength);
  emit("query_pointer", queryPointerStatus, 0, outLength, {sentinel});
  const auto outputPointerStatus = core.listJson(
      reinterpret_cast<const std::uint8_t*>(nullCarrier.data()),
      nullCarrier.size(),
      reinterpret_cast<const std::uint8_t*>(completeOptions.data()),
      completeOptions.size(),
      FakeCapabilityProvider{},
      nullptr,
      1,
      &outLength);
  emit("output_pointer", outputPointerStatus, 0, outLength, {});
  const auto outLengthPointerStatus = core.listJson(
      reinterpret_cast<const std::uint8_t*>(nullCarrier.data()),
      nullCarrier.size(),
      reinterpret_cast<const std::uint8_t*>(completeOptions.data()),
      completeOptions.size(),
      FakeCapabilityProvider{},
      &sentinel,
      sizeof(sentinel),
      nullptr);
  emit("out_length_pointer", outLengthPointerStatus, 0, 0, {sentinel});
  return 0;
}
