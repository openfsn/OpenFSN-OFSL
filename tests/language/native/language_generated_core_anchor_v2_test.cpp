#include "language_core.h"
#include "ofsn_deferred_completion.hpp"
#include "ofsn_language.h"

#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <memory>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

extern "C" void* ofsn_alloc(std::uint64_t size) {
  return size == 0 ? nullptr : std::malloc(static_cast<std::size_t>(size));
}

extern "C" void ofsn_free(void* pointer) { std::free(pointer); }

namespace ofsl::language {
ofsn_status_t create(ofsn_language_t** outHandle) noexcept;
ofsn_status_t configure(ofsn_language_t* handle, const std::uint8_t* config, std::uint64_t length) noexcept;
ofsn_status_t trans(ofsl::runtime::DeferredCoreInvocation* invocation) noexcept;
ofsn_status_t destroy(ofsn_language_t* handle) noexcept;
}

using CreateSignature = ofsn_status_t (*)(ofsn_language_t**) noexcept;
using ConfigureSignature = ofsn_status_t (*)(ofsn_language_t*, const std::uint8_t*, std::uint64_t) noexcept;
using TransSignature = ofsn_status_t (*)(ofsl::runtime::DeferredCoreInvocation*) noexcept;
using DestroySignature = ofsn_status_t (*)(ofsn_language_t*) noexcept;
static_assert(std::is_same_v<decltype(&ofsl::language::create), CreateSignature>);
static_assert(std::is_same_v<decltype(&ofsl::language::configure), ConfigureSignature>);
static_assert(std::is_same_v<decltype(&ofsl::language::trans), TransSignature>);
static_assert(std::is_same_v<decltype(&ofsl::language::destroy), DestroySignature>);
static_assert(OFSN_LANGUAGE_ERR_KEY_NOT_FOUND == -6001);
static_assert(OFSN_LANGUAGE_ERR_INVALID_DATA == -6002);
static_assert(OFSN_LANGUAGE_ERR_INVALID_OPTIONS == -6003);
static_assert(OFSN_LANGUAGE_ERR_LIMIT_EXCEEDED == -6004);
static_assert(OFSN_LANGUAGE_ERR_CALLBACK_PROTOCOL_ERROR == -6005);

namespace {

using Value = ofsl::ofstd::CanonicalJsonValue;
using Invocation = ofsl::runtime::DeferredCoreInvocation;
using CarrierKind = ofsl::runtime::DeferredCoreCarrierKind;

Value object(std::initializer_list<std::pair<std::string, Value>> members) {
  return Value::object(std::vector<std::pair<std::string, Value>>(members));
}

Value array(std::initializer_list<Value> values) {
  return Value::array(std::vector<Value>(values));
}

Value text(const char* value) { return Value::string(value); }

std::vector<std::uint8_t> encode(const Value& value) {
  const auto bytes = ofsl::ofstd::encodeCanonicalJsonValue(
      value, ofsl::ofstd::kCanonicalJsonValueDescriptor,
      ofsl::ofstd::JsonBudget{16'777'216, 1'048'576, 256, 1'000'000});
  return {bytes.begin(), bytes.end()};
}

std::string resultText(const Invocation& invocation) {
  return {invocation.result.begin(), invocation.result.end()};
}

Value makeConfig(const char* translation, bool tinyInputBudget = false) {
  auto config = object({
      {"catalogs", array({object({
          {"schemaVersion", Value::unsignedInteger(1)},
          {"sourceLocale", text("en")},
          {"targetLocale", text("fr")},
          {"revision", Value{}},
          {"entries", array({object({
              {"source", text("hello")},
              {"context", text("")},
              {"translation", text(translation)},
          })})},
      })})},
  });
  if (tinyInputBudget) {
    config.members.emplace_back("limits", object({{"inputBytes", Value::unsignedInteger(4)}}));
  }
  return config;
}

ofsn_status_t configureValue(ofsn_language_t* handle, const Value& value) {
  const auto bytes = encode(value);
  return ofsl::language::configure(handle, bytes.data(), bytes.size());
}

Invocation makeTrans(ofsn_language_t* handle, const std::vector<std::uint8_t>& value,
                     const std::vector<std::uint8_t>& options, ofsl::runtime::DeferredCorePhase phase) {
  Invocation invocation;
  invocation.phase = phase;
  auto status = ofsl::runtime::appendDeferredCoreRawCarrier(
      invocation, CarrierKind::resource, &handle, sizeof(handle));
  if (status != OFSN_OK) throw std::runtime_error("Language resource carrier 分配失败");
  status = ofsl::runtime::appendDeferredCoreRawCarrier(
      invocation, CarrierKind::bytes, value.data(), value.size());
  if (status != OFSN_OK) throw std::runtime_error("Language value carrier 分配失败");
  status = ofsl::runtime::appendDeferredCoreRawCarrier(
      invocation, CarrierKind::bytes, options.data(), options.size());
  if (status != OFSN_OK) throw std::runtime_error("Language options carrier 分配失败");
  return invocation;
}

Value translationOptions(const char* missing = "error") {
  return object({
      {"sourceLocale", text("en")},
      {"targetLocale", text("fr")},
      {"onMissing", text(missing)},
  });
}

void check(bool condition, const char* message, int& failures) {
  if (!condition) {
    std::printf("失败：%s\n", message);
    ++failures;
  }
}

bool sameBytes(const std::vector<std::uint8_t>& left, const std::vector<std::uint8_t>& right) {
  return left == right;
}

int run() {
  int failures = 0;
  ofsn_language_t* handle = nullptr;
  check(ofsl::language::create(&handle) == OFSN_OK && handle != nullptr,
        "create 返回拥有型资源", failures);
  if (handle == nullptr) return failures + 1;

  check(configureValue(handle, makeConfig("bonjour")) == OFSN_OK,
        "configure 安装 catalog", failures);
  check(configureValue(handle, makeConfig("{name}")) == OFSN_LANGUAGE_ERR_INVALID_DATA,
        "非法 catalog 返回 Language INVALID_DATA", failures);

  const auto hello = encode(text("hello"));
  const auto options = encode(translationOptions());
  auto preservedAfterInvalidData = makeTrans(handle, hello, options,
                                             ofsl::runtime::DeferredCorePhase::synchronous);
  check(ofsl::language::trans(&preservedAfterInvalidData) == OFSN_OK &&
            resultText(preservedAfterInvalidData) == "\"bonjour\"",
        "INVALID_DATA configure 失败不污染既有 catalog", failures);

  auto synchronous = makeTrans(handle, hello, options, ofsl::runtime::DeferredCorePhase::synchronous);
  check(ofsl::language::trans(&synchronous) == OFSN_OK,
        "同步 trans 通过唯一 anchor 成功", failures);
  check(resultText(synchronous) == "\"bonjour\"" && !synchronous.pending,
        "同步 trans 返回 canonical JSON", failures);

  auto started = makeTrans(handle, hello, options, ofsl::runtime::DeferredCorePhase::start);
  check(ofsl::language::trans(&started) == OFSN_OK,
        "无 process callback 时 start trans 成功", failures);
  check(!started.pending && resultText(started) == resultText(synchronous),
        "无 process 的 start 立即完成且与同步 trans 一致", failures);
  check(started.retainedOwner != nullptr,
        "deferred invocation 持有资源状态 lease", failures);

  const auto absent = encode(text("unknown"));
  const auto sourceOptions = encode(translationOptions("source"));
  auto sourceStart = makeTrans(handle, absent, sourceOptions, ofsl::runtime::DeferredCorePhase::start);
  check(ofsl::language::trans(&sourceStart) == OFSN_OK && !sourceStart.pending &&
            resultText(sourceStart) == "\"unknown\"",
        "无 process 的 start 遵循 onMissing source", failures);
  sourceStart.retainedOwner.reset();
  auto errorStart = makeTrans(handle, absent, options, ofsl::runtime::DeferredCorePhase::start);
  errorStart.result = {0xa5};
  errorStart.resultPresent = false;
  check(ofsl::language::trans(&errorStart) == OFSN_LANGUAGE_ERR_KEY_NOT_FOUND &&
            errorStart.result == std::vector<std::uint8_t>{0xa5} && !errorStart.resultPresent,
        "无 process 的 start 遵循 onMissing error 且不提交输出", failures);

  Value unsupportedProcess = object({{"process", Value{}}});
  check(configureValue(handle, unsupportedProcess) == OFSN_LANGUAGE_ERR_INVALID_OPTIONS,
        "当前不支持 process 配置", failures);
  auto stillConfigured = makeTrans(handle, hello, options, ofsl::runtime::DeferredCorePhase::synchronous);
  check(ofsl::language::trans(&stillConfigured) == OFSN_OK && resultText(stillConfigured) == "\"bonjour\"",
        "configure 失败保留实例原状态", failures);

  auto malformed = makeTrans(handle, {'{'}, {}, ofsl::runtime::DeferredCorePhase::start);
  malformed.result = {0xa5};
  malformed.request = {0xb6};
  malformed.continuation = {0xc7};
  malformed.resultPresent = false;
  malformed.pending = true;
  const auto malformedResult = malformed.result;
  const auto malformedRequest = malformed.request;
  const auto malformedContinuation = malformed.continuation;
  const auto malformedOwner = malformed.retainedOwner;
  check(ofsl::language::trans(&malformed) == OFSN_LANGUAGE_ERR_INVALID_DATA &&
            malformed.result == malformedResult && malformed.request == malformedRequest &&
            malformed.continuation == malformedContinuation && malformed.retainedOwner == malformedOwner &&
            !malformed.resultPresent && malformed.pending,
        "非法 JSON 不改变任何显式输出", failures);

  auto invalidCarrier = makeTrans(handle, hello, options, ofsl::runtime::DeferredCorePhase::start);
  invalidCarrier.inputs[1].kind = CarrierKind::resource;
  invalidCarrier.result = {0x31};
  invalidCarrier.request = {0x32};
  invalidCarrier.response = {0x33};
  invalidCarrier.continuation = {0x34};
  invalidCarrier.resultPresent = false;
  invalidCarrier.pending = true;
  const auto invalidCarrierOwner = std::make_shared<int>(35);
  invalidCarrier.retainedOwner = invalidCarrierOwner;
  check(ofsl::language::trans(&invalidCarrier) == OFSN_LANGUAGE_ERR_INVALID_DATA &&
            invalidCarrier.result == std::vector<std::uint8_t>{0x31} &&
            invalidCarrier.request == std::vector<std::uint8_t>{0x32} &&
            invalidCarrier.response == std::vector<std::uint8_t>{0x33} &&
            invalidCarrier.continuation == std::vector<std::uint8_t>{0x34} &&
            !invalidCarrier.resultPresent && invalidCarrier.pending &&
            invalidCarrier.retainedOwner == invalidCarrierOwner,
        "INVALID_DATA trans 失败不污染输出或 lease", failures);

  ofsn_language_t* limited = nullptr;
  check(ofsl::language::create(&limited) == OFSN_OK && limited != nullptr,
        "创建第二个隔离实例", failures);
  if (limited != nullptr) {
    check(configureValue(limited, makeConfig("bonjour", true)) == OFSN_OK,
          "配置较小输入预算", failures);
    auto oversized = makeTrans(limited, hello, options, ofsl::runtime::DeferredCorePhase::start);
    oversized.result = {0x11};
    oversized.request = {0x22};
    oversized.continuation = {0x33};
    oversized.resultPresent = false;
    oversized.pending = true;
    check(ofsl::language::trans(&oversized) == OFSN_LANGUAGE_ERR_LIMIT_EXCEEDED &&
              oversized.result == std::vector<std::uint8_t>{0x11} &&
              oversized.request == std::vector<std::uint8_t>{0x22} &&
              oversized.continuation == std::vector<std::uint8_t>{0x33} &&
              !oversized.resultPresent && oversized.pending,
          "超预算输入不改变输出", failures);
    check(ofsl::language::destroy(limited) == OFSN_OK, "销毁隔离实例", failures);
  }

  auto lease = std::static_pointer_cast<ofsl::language::LanguageCore>(started.retainedOwner);
  std::weak_ptr<ofsl::language::LanguageCore> weakLease = lease;
  check(ofsl::language::destroy(handle) == OFSN_OK,
        "destroy 无 context 并释放 wrapper", failures);
  handle = nullptr;
  check(!weakLease.expired(), "destroy 后 deferred lease 仍保持 Core 存活", failures);

  Invocation late;
  late.phase = ofsl::runtime::DeferredCorePhase::complete;
  late.retainedOwner = started.retainedOwner;
  late.response = encode(object({{"schemaVersion", Value::unsignedInteger(2)}}));
  late.continuation = started.continuation;
  late.request = {0x43};
  late.result = {0x55};
  late.resultPresent = false;
  late.pending = true;
  auto lateOwner = late.retainedOwner;
  const auto lateRequest = late.request;
  const auto lateResponse = late.response;
  const auto lateContinuation = late.continuation;
  const auto lateResult = late.result;
  check(ofsl::language::trans(&late) == OFSN_LANGUAGE_ERR_CALLBACK_PROTOCOL_ERROR &&
            late.response == lateResponse && late.request == lateRequest &&
            late.result == lateResult && late.continuation == lateContinuation &&
            late.retainedOwner == lateOwner &&
            !late.resultPresent && late.pending,
        "无 pending continuation 的回调响应必须报协议错误且不污染 invocation", failures);
  started.retainedOwner.reset();
  late.retainedOwner.reset();
  lateOwner.reset();
  lease.reset();
  check(weakLease.expired(), "最后一个 type-erased lease 释放后 Core 可销毁", failures);

  return failures;
}

} // namespace

int main() {
  try {
    const int failures = run();
    std::printf(failures == 0 ? "Language generated Core anchor 检查通过\n"
                              : "Language generated Core anchor 检查失败（%d）\n", failures);
    return failures;
  } catch (const std::exception& error) {
    std::printf("致命错误：%s\n", error.what());
    return 2;
  }
}
