#include "../../../cpp/core/platform/runtime_core.h"

#include <cstdint>
#include <iostream>
#include <limits>
#include <string>
#include <vector>

namespace {

using ByteVector = std::vector<std::uint8_t>;
using ofsl::platform::RuntimeCore;
using ofsl::platform::pal::RuntimeInfoSource;
using ofsl::platform::pal::RuntimeInfoObservation;
using ofsl::platform::pal::RuntimeInfoProvider;

class FakeRuntimeInfoProvider final : public RuntimeInfoProvider {
public:
  explicit FakeRuntimeInfoProvider(
      const ofsn_status_t status = OFSN_OK,
      const bool includeRuntimeDetails = false)
      : status_(status), includeRuntimeDetails_(includeRuntimeDetails) {}

  [[nodiscard]] RuntimeInfoSource source() const noexcept override {
    // WHY：固定 source 让 fake PAL 结果脱离测试机宿主，仍覆盖 raw enum wire 值。
    return RuntimeInfoSource::WINDOWS;
  }

  [[nodiscard]] ofsn_status_t collect(RuntimeInfoObservation* out) const noexcept override {
    // WHY：固定 fixture 只验证 Core/PAL 契约，不读取当前宿主，避免把机器差异带入断言。
    ++calls;
    if (status_ != OFSN_OK) return status_;
    if (out == nullptr) return OFSN_ERR_NULL_PTR;
    out->executionKind = "NATIVE";
    out->processArchitecture = "X64";
    out->pointerBits = 64;
    out->byteOrder = "LITTLE";
    if (includeRuntimeDetails_) {
      out->runtimeName = "fixture-runtime";
      out->runtimeVersion = "1.2.3";
    } else {
      out->runtimeName.reset();
      out->runtimeVersion.reset();
    }
    return OFSN_OK;
  }

  mutable std::uint32_t calls = 0;

private:
  ofsn_status_t status_;
  bool includeRuntimeDetails_;
};

std::string hex(const std::uint8_t* bytes, const std::size_t length) {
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
    const char* name,
    const ofsn_status_t status,
    const std::uint32_t calls,
    const std::uint64_t outLength,
    const ByteVector& bytes) {
  std::cout << name << '\t' << status << '\t' << calls << '\t' << outLength << '\t';
  if (!bytes.empty()) std::cout << hex(bytes.data(), bytes.size());
  std::cout << '\n';
}

void queryWithTwoStageOutput(
    const RuntimeCore& core,
    const char* name,
    const std::string& query,
    const bool includeRuntimeDetails = false) {
  FakeRuntimeInfoProvider probeProvider(OFSN_OK, includeRuntimeDetails);
  std::uint64_t required = 0;
  const auto probeStatus = core.queryJson(
      reinterpret_cast<const std::uint8_t*>(query.data()),
      query.size(),
      probeProvider,
      nullptr,
      0,
      &required);
  const std::string probeName = std::string(name) + "_probe";
  emit(probeName.c_str(), probeStatus, probeProvider.calls, required, {});

  if (required > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    emit("oversized", OFSN_ERR_RESOURCE_EXHAUSTED, probeProvider.calls, required, {});
    return;
  }

  FakeRuntimeInfoProvider writeProvider(OFSN_OK, includeRuntimeDetails);
  ByteVector output(static_cast<std::size_t>(required));
  std::uint64_t written = 0;
  const auto writeStatus = core.queryJson(
      reinterpret_cast<const std::uint8_t*>(query.data()),
      query.size(),
      writeProvider,
      output.empty() ? nullptr : output.data(),
      output.size(),
      &written);
  const std::string writeName = std::string(name) + "_write";
  emit(writeName.c_str(), writeStatus, writeProvider.calls, written, output);

  if (required == 0) return;
  FakeRuntimeInfoProvider shortProvider(OFSN_OK, includeRuntimeDetails);
  ByteVector shortOutput(static_cast<std::size_t>(required - 1), 0xa5U);
  std::uint64_t shortLength = 0;
  const auto shortStatus = core.queryJson(
      reinterpret_cast<const std::uint8_t*>(query.data()),
      query.size(),
      shortProvider,
      shortOutput.empty() ? nullptr : shortOutput.data(),
      shortOutput.size(),
      &shortLength);
  const std::string shortName = std::string(name) + "_short";
  emit(shortName.c_str(), shortStatus, shortProvider.calls, shortLength, shortOutput);
}

void queryStatus(
    const RuntimeCore& core,
    const char* name,
    const std::uint8_t* query,
    const std::uint64_t queryLength,
    const ofsn_status_t providerStatus = OFSN_OK,
    std::uint8_t* output = nullptr,
    const std::uint64_t outputCapacity = 0,
    std::uint64_t* outputLength = nullptr) {
  FakeRuntimeInfoProvider provider(providerStatus);
  if (outputLength == nullptr) {
    const auto status = core.queryJson(
        query,
        queryLength,
        provider,
        output,
        outputCapacity,
        nullptr);
    const ByteVector bytes = output == nullptr || outputCapacity == 0
        ? ByteVector{}
        : ByteVector(output, output + static_cast<std::size_t>(outputCapacity));
    emit(name, status, provider.calls, 0, bytes);
    return;
  }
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
  emit(name, status, provider.calls, *outputLength, bytes);
}

}  // namespace

int main() {
  const RuntimeCore core;
  queryWithTwoStageOutput(core, "query_null", "null");
  queryWithTwoStageOutput(core, "query_complete", "null", true);
  queryWithTwoStageOutput(core, "max_age_60000", R"({"maxAgeMs":60000})");

  const std::string maxAgeTooLarge = R"({"maxAgeMs":60001})";
  std::uint64_t statusLength = 0;
  queryStatus(
      core,
      "max_age_60001",
      reinterpret_cast<const std::uint8_t*>(maxAgeTooLarge.data()),
      maxAgeTooLarge.size(),
      OFSN_OK,
      nullptr,
      0,
      &statusLength);

  const std::string nullQuery = "null";
  queryStatus(
      core,
      "pal_failure",
      reinterpret_cast<const std::uint8_t*>(nullQuery.data()),
      nullQuery.size(),
      OFSN_ERR_NOT_SUPPORTED,
      nullptr,
      0,
      &statusLength);

  std::uint8_t pointerSentinel = 0xa5U;
  std::uint64_t pointerLength = 0;
  queryStatus(
      core,
      "query_pointer",
      nullptr,
      1,
      OFSN_OK,
      &pointerSentinel,
      1,
      &pointerLength);
  queryStatus(
      core,
      "output_pointer",
      reinterpret_cast<const std::uint8_t*>(nullQuery.data()),
      nullQuery.size(),
      OFSN_OK,
      nullptr,
      1,
      &pointerLength);
  queryStatus(
      core,
      "out_length_pointer",
      reinterpret_cast<const std::uint8_t*>(nullQuery.data()),
      nullQuery.size(),
      OFSN_OK,
      &pointerSentinel,
      1,
      nullptr);
  queryStatus(core, "empty_query", nullptr, 0, OFSN_OK, &pointerSentinel, 1, &pointerLength);

  queryStatus(
      core,
      "nonempty_zero_query",
      reinterpret_cast<const std::uint8_t*>(nullQuery.data()),
      0,
      OFSN_OK,
      &pointerSentinel,
      1,
      &pointerLength);
  const std::string unknownQuery = R"({"unknown":1})";
  queryStatus(
      core,
      "unknown_query_field",
      reinterpret_cast<const std::uint8_t*>(unknownQuery.data()),
      unknownQuery.size(),
      OFSN_OK,
      &pointerSentinel,
      1,
      &pointerLength);
  const std::string nonCanonicalQuery = R"({"maxAgeMs": 0})";
  queryStatus(
      core,
      "noncanonical_query",
      reinterpret_cast<const std::uint8_t*>(nonCanonicalQuery.data()),
      nonCanonicalQuery.size(),
      OFSN_OK,
      &pointerSentinel,
      1,
      &pointerLength);
  const std::string typeErrorQuery = R"({"maxAgeMs":"0"})";
  queryStatus(
      core,
      "query_type_error",
      reinterpret_cast<const std::uint8_t*>(typeErrorQuery.data()),
      typeErrorQuery.size(),
      OFSN_OK,
      &pointerSentinel,
      1,
      &pointerLength);

  return 0;
}
