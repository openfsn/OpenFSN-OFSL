#include "../../../cpp/core/hardware/cpu_list_core.h"
#include "../../../cpp/core/ofstd/ofstd_canonical_json.h"
#include "../../../cpp/pal/hardware/cpu_list_provider.hpp"

#include <cstdint>
#include <cstddef>
#include <cstdlib>
#include <iostream>
#include <limits>
#include <new>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace allocation_budget {

struct alignas(std::max_align_t) Header final {
  std::size_t countedBytes;
};

bool enabled = false;
std::size_t remaining = 0;

void* allocate(const std::size_t requested) {
  const auto size = requested == 0 ? std::size_t{1} : requested;
  if (size > std::numeric_limits<std::size_t>::max() - sizeof(Header)) throw std::bad_alloc{};
  if (enabled && size > remaining) throw std::bad_alloc{};
  auto* const header = static_cast<Header*>(std::malloc(sizeof(Header) + size));
  if (header == nullptr) throw std::bad_alloc{};
  header->countedBytes = enabled ? size : 0;
  if (enabled) remaining -= size;
  return header + 1;
}

void release(void* const storage) noexcept {
  if (storage == nullptr) return;
  auto* const header = static_cast<Header*>(storage) - 1;
  if (header->countedBytes != 0) remaining += header->countedBytes;
  std::free(header);
}

class Scope final {
public:
  explicit Scope(const std::size_t bytes) {
    remaining = bytes;
    enabled = true;
  }

  ~Scope() { enabled = false; }

  Scope(const Scope&) = delete;
  Scope& operator=(const Scope&) = delete;
};

}  // namespace allocation_budget

void* operator new(const std::size_t size) { return allocation_budget::allocate(size); }
void* operator new[](const std::size_t size) { return allocation_budget::allocate(size); }
void operator delete(void* const storage) noexcept { allocation_budget::release(storage); }
void operator delete[](void* const storage) noexcept { allocation_budget::release(storage); }
void operator delete(void* const storage, std::size_t) noexcept { allocation_budget::release(storage); }
void operator delete[](void* const storage, std::size_t) noexcept { allocation_budget::release(storage); }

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
using ofsl::hardware::CPUInfo;
using ofsl::hardware::CPUListCore;
using ofsl::hardware::pal::CPUInfoObservation;
using ofsl::hardware::pal::CPUListObservation;
using ofsl::hardware::pal::CPUListProvider;
using ofsl::hardware::pal::CPUListSource;

inline constexpr ofsl::ofstd::JsonBudget kP005CpuJsonBudget{65'536, 8'192, 5, 4'096};

class FakeCPUListProvider final : public CPUListProvider {
public:
  FakeCPUListProvider(
      CPUListObservation observation,
      const CPUListSource source = CPUListSource::WINDOWS,
      const ofsn_status_t status = OFSN_OK)
      : observation_(std::move(observation)), source_(source), status_(status) {}

  [[nodiscard]] ofsn_status_t collect(CPUListObservation* const out) const noexcept override {
    ++calls;
    if (out == nullptr) return OFSN_ERR_NULL_PTR;
    if (status_ != OFSN_OK) return status_;
    *out = observation_;
    return OFSN_OK;
  }

  [[nodiscard]] CPUListSource source() const noexcept override { return source_; }

  mutable std::uint32_t calls = 0;

private:
  CPUListObservation observation_;
  CPUListSource source_;
  ofsn_status_t status_;
};

class MovingCPUListProvider final : public CPUListProvider {
public:
  explicit MovingCPUListProvider(CPUListObservation observation)
      : observation_(std::move(observation)) {}

  [[nodiscard]] ofsn_status_t collect(CPUListObservation* const out) const noexcept override {
    ++calls;
    if (out == nullptr) return OFSN_ERR_NULL_PTR;
    *out = std::move(observation_);
    return OFSN_OK;
  }

  [[nodiscard]] CPUListSource source() const noexcept override { return CPUListSource::WINDOWS; }

  mutable std::uint32_t calls = 0;

private:
  mutable CPUListObservation observation_;
};

CPUInfoObservation completeCpu(
    const std::string& manufacturer,
    const std::string& model,
    const std::string& architecture,
    const std::uint32_t physicalCores,
    const std::uint32_t logicalProcessors,
    const std::uint64_t baseFrequencyHz,
    const std::uint64_t maxFrequencyHz) {
  CPUInfoObservation result;
  result.manufacturer = manufacturer;
  result.model = model;
  result.architecture = architecture;
  result.physicalCores = physicalCores;
  result.logicalProcessors = logicalProcessors;
  result.baseFrequencyHz = baseFrequencyHz;
  result.maxFrequencyHz = maxFrequencyHz;
  result.caches = std::vector<ofsl::hardware::pal::CPUCacheObservation>{};
  result.instructionSets = std::vector<std::string>{};
  return result;
}

CPUListObservation observation(std::vector<CPUInfoObservation> items, const bool aggregated = false) {
  CPUListObservation result;
  result.items = std::move(items);
  result.topologyAggregated = aggregated;
  return result;
}

CPUListObservation unknownCpuObservation() {
  auto item = completeCpu("OpenFSN", "Unknown Fixture", "X64", 8, 16, 3'200'000'000, 4'800'000'000);
  item.baseFrequencyHz.reset();
  item.maxFrequencyHz.reset();
  item.caches.reset();
  item.instructionSets = std::vector<std::string>{};
  return observation({std::move(item)});
}

CPUListObservation allEmptyObservation() {
  return observation({CPUInfoObservation{}});
}

CPUListObservation cacheObservation() {
  auto item = completeCpu("OpenFSN", "CacheFixture", "X64", 8, 16, 3'200'000'000, 4'800'000'000);
  item.caches = std::vector<ofsl::hardware::pal::CPUCacheObservation>{
      ofsl::hardware::pal::CPUCacheObservation{
          std::uint32_t{3}, std::uint64_t{9'007'199'254'740'993ULL}, std::uint32_t{64}}};
  return observation({std::move(item)});
}

CPUListObservation nestedUnknownObservation() {
  auto item = completeCpu("OpenFSN", "Nested Unknown Fixture", "X64", 8, 16, 3'200'000'000, 4'800'000'000);
  item.caches = std::vector<ofsl::hardware::pal::CPUCacheObservation>{
      ofsl::hardware::pal::CPUCacheObservation{
          std::uint32_t{3}, std::nullopt, std::nullopt}};
  return observation({std::move(item)});
}

CPUListObservation largeReverseObservation(const std::size_t count) {
  std::vector<CPUInfoObservation> items;
  items.reserve(count);
  for (std::size_t index = count; index != 0; --index) {
    auto suffix = std::to_string(index - 1);
    suffix.insert(0, 5 - suffix.size(), '0');
    items.push_back(completeCpu(
        "OpenFSN", "CPU " + suffix, "X64", 8, 16, 3'200'000'000, 4'800'000'000));
  }
  return observation(std::move(items));
}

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
    const CPUListCore& core,
    const char* const name,
    const CPUListObservation& fixture,
    const std::string& options) {
  FakeCPUListProvider probeProvider(fixture);
  std::uint64_t required = 0;
  const auto probeStatus = core.listJson(
      reinterpret_cast<const std::uint8_t*>(options.data()),
      options.size(),
      probeProvider,
      nullptr,
      0,
      &required);
  emit((std::string(name) + "_probe").c_str(), probeStatus, probeProvider.calls, required, {});

  if (probeStatus != OFSN_ERR_BUFFER_TOO_SMALL) return;
  FakeCPUListProvider writeProvider(fixture);
  ByteVector output(static_cast<std::size_t>(required));
  std::uint64_t written = 0;
  const auto writeStatus = core.listJson(
      reinterpret_cast<const std::uint8_t*>(options.data()),
      options.size(),
      writeProvider,
      output.empty() ? nullptr : output.data(),
      output.size(),
      &written);
  emit((std::string(name) + "_write").c_str(), writeStatus, writeProvider.calls, written, output);

  FakeCPUListProvider shortProvider(fixture);
  ByteVector shortOutput(static_cast<std::size_t>(required - 1), 0xa5U);
  std::uint64_t shortLength = 0;
  const auto shortStatus = core.listJson(
      reinterpret_cast<const std::uint8_t*>(options.data()),
      options.size(),
      shortProvider,
      shortOutput.empty() ? nullptr : shortOutput.data(),
      shortOutput.size(),
      &shortLength);
  emit((std::string(name) + "_short").c_str(), shortStatus, shortProvider.calls, shortLength, shortOutput);
}

void queryStatus(
    const CPUListCore& core,
    const char* const name,
    const CPUListObservation& fixture,
    const std::string& options,
    const CPUListSource source = CPUListSource::WINDOWS,
    const ofsn_status_t palStatus = OFSN_OK,
    const bool forceOptionsPointer = false) {
  FakeCPUListProvider provider(fixture, source, palStatus);
  std::uint8_t sentinel = 0xa5U;
  std::uint64_t outLength = 0;
  const auto status = core.listJson(
      options.empty() && !forceOptionsPointer
          ? nullptr : reinterpret_cast<const std::uint8_t*>(options.data()),
      options.size(),
      provider,
      &sentinel,
      sizeof(sentinel),
      &outLength);
  emit(name, status, provider.calls, outLength, {sentinel});
}

void querySummary(
    const CPUListCore& core,
    const char* const name,
    const CPUListObservation& fixture) {
  FakeCPUListProvider provider(fixture);
  try {
    const auto result = core.list(std::nullopt, provider);
    const ByteVector summary = {
        static_cast<std::uint8_t>(result.meta.visibility),
        static_cast<std::uint8_t>(result.meta.coverage),
    };
    emit(name, OFSN_OK, provider.calls, result.meta.issues.size(), summary);
  } catch (const ofsl::hardware::CPUListError& error) {
    emit(name, error.status(), provider.calls, 0, {});
  }
}

void queryIssueFields(
    const CPUListCore& core,
    const char* const name,
    const CPUListObservation& fixture) {
  FakeCPUListProvider provider(fixture);
  try {
    const auto result = core.list(std::nullopt, provider);
    std::string fields;
    for (const auto& issue : result.meta.issues) {
      fields += issue.field;
      fields.push_back('\n');
    }
    const ByteVector payload(fields.begin(), fields.end());
    emit(name, OFSN_OK, provider.calls, result.meta.issues.size(), payload);
  } catch (const ofsl::hardware::CPUListError& error) {
    emit(name, error.status(), provider.calls, 0, {});
  }
}

void queryLargeBoundedSelection(const CPUListCore& core) {
  MovingCPUListProvider provider(largeReverseObservation(4'097));
  ofsn_status_t status = OFSN_OK;
  std::uint64_t totalCount = 0;
  ByteVector selectedModel;
  try {
    allocation_budget::Scope budget(256 * 1'024);
    ofsl::hardware::ListOptions options;
    options.maxItems = 1;
    const auto result = core.list(options, provider);
    totalCount = result.totalCount.value_or(0);
    if (!result.items.empty() && result.items.front().model.has_value()) {
      selectedModel.assign(result.items.front().model->begin(), result.items.front().model->end());
    }
  } catch (const std::bad_alloc&) {
    status = OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const ofsl::hardware::CPUListError& error) {
    status = error.status();
  }
  emit("large_provider_bounded_selection", status, provider.calls, totalCount, selectedModel);
}

ofsn_status_t validateP005JsonBudget(const std::string& json) {
  try {
    const ofsl::ofstd::ByteStorage bytes(json.begin(), json.end());
    static_cast<void>(ofsl::ofstd::validateCanonicalJson(bytes, kP005CpuJsonBudget));
    return OFSN_OK;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
}

std::string repeatedJsonValues(
    const std::size_t count,
    const std::string_view value) {
  std::string json = "[";
  for (std::size_t index = 0; index < count; ++index) {
    if (index != 0) json.push_back(',');
    json += value;
  }
  json.push_back(']');
  return json;
}

void queryP005JsonBudgetBoundaries() {
  emit("p005_budget_depth5", validateP005JsonBudget("[[[[[null]]]]]"), 0, 0, {});
  emit("p005_budget_depth6", validateP005JsonBudget("[[[[[[null]]]]]]"), 0, 0, {});
  emit("p005_budget_nodes4096", validateP005JsonBudget(repeatedJsonValues(4'095, "null")), 0, 0, {});
  emit("p005_budget_nodes4097", validateP005JsonBudget(repeatedJsonValues(4'096, "null")), 0, 0, {});
  emit("p005_budget_bytes_over", validateP005JsonBudget(repeatedJsonValues(4'095, "\"0123456789abcdef\"")), 0, 0, {});
}

}  // namespace

int main() {
  const CPUListCore core;
  const auto complete = observation({completeCpu(
      "OpenFSN", "CPU Fixture", "X64", 8, 16, 9'007'199'254'740'993ULL,
      18'014'398'509'481'985ULL)});
  const auto second = completeCpu("OpenFSN", "CPU Fixture 2", "X64", 4, 8, 2'400'000'000, 3'600'000'000);
  const auto multiple = observation({complete.items.front(), second});
  const auto unordered = observation({
      completeCpu("OpenFSN", "Z CPU", "X64", 8, 16, 3'200'000'000, 4'800'000'000),
      completeCpu("OpenFSN", "A CPU", "X64", 8, 16, 3'200'000'000, 4'800'000'000),
  });
  const auto multipleWithTruncatedNull = observation({complete.items.front(), unknownCpuObservation().items.front()});
  const auto aggregated = observation({complete.items.front()}, true);
  const auto unknown = unknownCpuObservation();
  const auto invalidArchitecture = observation({completeCpu(
      "OpenFSN", "Invalid Architecture Fixture", "WASM64", 8, 16,
      3'200'000'000, 4'800'000'000)});
  const std::string nullOptions = "null";
  const std::string maxItemsOne = R"({"maxItems":1,"query":null})";
  const std::string maxItems4096 = R"({"maxItems":4096,"query":null})";
  const std::string freshOptions = R"({"maxItems":256,"query":{"maxAgeMs":0}})";

  queryWithTwoStageOutput(core, "complete", complete, nullOptions);
  queryWithTwoStageOutput(core, "multiple_truncated", multiple, maxItemsOne);
  queryWithTwoStageOutput(core, "unordered_truncated", unordered, maxItemsOne);
  queryWithTwoStageOutput(core, "multiple_truncated_null", multipleWithTruncatedNull, maxItemsOne);
  queryWithTwoStageOutput(core, "aggregated", aggregated, maxItems4096);
  queryWithTwoStageOutput(core, "fresh", complete, freshOptions);
  queryWithTwoStageOutput(core, "unknown_fields", unknown, nullOptions);
  queryWithTwoStageOutput(core, "invalid_architecture", invalidArchitecture, nullOptions);
  querySummary(core, "empty_list_summary", observation({}));
  querySummary(core, "all_empty_summary", allEmptyObservation());
  queryIssueFields(core, "nested_unknown_summary", nestedUnknownObservation());
  queryLargeBoundedSelection(core);

  queryStatus(core, "invalid_source", complete, nullOptions, static_cast<CPUListSource>(99));
  queryStatus(core, "pal_failure", complete, nullOptions, CPUListSource::WINDOWS, OFSN_ERR_INTERNAL);
  queryWithTwoStageOutput(core, "cache_budget_gap", cacheObservation(), nullOptions);
  queryP005JsonBudgetBoundaries();
  queryStatus(core, "empty_options", complete, "");
  queryStatus(core, "nonempty_zero_options", complete, "", CPUListSource::WINDOWS, OFSN_OK, true);
  queryStatus(core, "unknown_request_field", complete, R"({"maxItems":256,"query":null,"unknown":1})");
  queryStatus(core, "missing_options_field", complete, R"({"query":null})");
  queryStatus(core, "invalid_max_items_zero", complete, R"({"maxItems":0,"query":null})");
  queryStatus(core, "invalid_max_items_high", complete, R"({"maxItems":4097,"query":null})");
  queryStatus(core, "invalid_max_age", complete, R"({"maxItems":256,"query":{"maxAgeMs":60001}})");
  queryStatus(core, "noncanonical_options", complete, " {\"maxItems\":256,\"query\":null}");

  std::uint8_t sentinel = 0xa5U;
  std::uint64_t outLength = 0;
  const auto options = nullOptions;
  const auto queryPointerStatus = core.listJson(
      nullptr,
      1,
      FakeCPUListProvider(complete),
      &sentinel,
      sizeof(sentinel),
      &outLength);
  emit("options_pointer", queryPointerStatus, 0, outLength, {sentinel});
  const auto outputPointerStatus = core.listJson(
      reinterpret_cast<const std::uint8_t*>(options.data()),
      options.size(),
      FakeCPUListProvider(complete),
      nullptr,
      1,
      &outLength);
  emit("output_pointer", outputPointerStatus, 0, outLength, {});
  const auto outLengthPointerStatus = core.listJson(
      reinterpret_cast<const std::uint8_t*>(options.data()),
      options.size(),
      FakeCPUListProvider(complete),
      &sentinel,
      sizeof(sentinel),
      nullptr);
  emit("out_length_pointer", outLengthPointerStatus, 0, 0, {sentinel});
  return 0;
}
