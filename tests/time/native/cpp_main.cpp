#include "../../framework/native/json_line_driver.h"
#include "../../../cpp/core/time/time_core.h"

#include <cstdint>
#include <iostream>
#include <limits>
#include <string>
#include <vector>

namespace jl = ofsl::test::jsonline;

namespace {

constexpr std::int64_t kI64Sentinel = std::numeric_limits<std::int64_t>::min();

std::string durationPair(std::int32_t status, std::int64_t seconds, std::int32_t nanoseconds) {
  if (status != OFSN_OK) {
    const auto preserved = seconds == kI64Sentinel && nanoseconds == jl::kI32Sentinel;
    return jl::errorResponse("time", preserved ? status : OFSN_ERR_INTERNAL);
  }
  return jl::successJson(jl::object({
      {"seconds", jl::JsonValue::i64(seconds)},
      {"nanoseconds", jl::JsonValue::number(std::to_string(nanoseconds))},
  }));
}

std::int64_t durationSeconds(const jl::JsonValue& duration) {
  return jl::asI64(jl::requireField(duration, "seconds"));
}

std::int32_t durationNanoseconds(const jl::JsonValue& duration) {
  return jl::asI32(jl::requireField(duration, "nanoseconds"));
}

std::int32_t instantKind(const jl::JsonValue& instant) {
  return jl::asI32(jl::requireField(instant, "kind"));
}

std::uint64_t instantDomain(const jl::JsonValue& instant, std::string_view field) {
  return jl::asU64(jl::requireField(instant, field));
}

// WHY：direct int32 return 在公共 SDK 中是 scalar；只有显式 out 参数才生成 named result wrapper。
std::string dispatch(ofsl::time::TimeCore& core, const jl::Request& request) {
  if (request.method == "durationNormalize") {
    const auto& value = request.arg("value");
    std::int64_t seconds = kI64Sentinel;
    std::int32_t nanoseconds = jl::kI32Sentinel;
    const auto status = ofsl::time::durationNormalize(
        &core, durationSeconds(value), durationNanoseconds(value),
        &seconds, &nanoseconds);
    return durationPair(status, seconds, nanoseconds);
  }
  if (request.method == "durationCompare") {
    const auto& left = request.arg("left");
    const auto& right = request.arg("right");
    std::int32_t order = jl::kI32Sentinel;
    const auto status = ofsl::time::durationCompare(
        &core, durationSeconds(left), durationNanoseconds(left),
        durationSeconds(right), durationNanoseconds(right), &order);
    if (status != OFSN_OK) {
      return jl::errorResponse("time", order == jl::kI32Sentinel ? status : OFSN_ERR_INTERNAL);
    }
    return jl::successJson(jl::JsonValue::number(std::to_string(order)));
  }
  if (request.method == "durationAdd") {
    const auto& left = request.arg("left");
    const auto& right = request.arg("right");
    std::int64_t seconds = kI64Sentinel;
    std::int32_t nanoseconds = jl::kI32Sentinel;
    const auto status = ofsl::time::durationAdd(
        &core, durationSeconds(left), durationNanoseconds(left),
        durationSeconds(right), durationNanoseconds(right),
        &seconds, &nanoseconds);
    return durationPair(status, seconds, nanoseconds);
  }
  if (request.method == "instantCompare") {
    const auto& left = request.arg("left");
    const auto& right = request.arg("right");
    std::int32_t order = jl::kI32Sentinel;
    const auto status = ofsl::time::instantCompare(
        &core,
        instantKind(left), durationSeconds(left), durationNanoseconds(left), instantDomain(left, "domainHi"),
        instantDomain(left, "domainLo"), instantKind(right), durationSeconds(right),
        durationNanoseconds(right), instantDomain(right, "domainHi"), instantDomain(right, "domainLo"), &order);
    if (status != OFSN_OK) {
      return jl::errorResponse("time", order == jl::kI32Sentinel ? status : OFSN_ERR_INTERNAL);
    }
    return jl::successJson(jl::JsonValue::number(std::to_string(order)));
  }
  if (request.method == "instantFormatIso8601") {
    const auto& instant = request.arg("instant");
    std::uint64_t requiredLength = 0;
    auto status = ofsl::time::instantFormatIso8601(
        &core,
        instantKind(instant), durationSeconds(instant), durationNanoseconds(instant),
        instantDomain(instant, "domainHi"), instantDomain(instant, "domainLo"),
        nullptr, 0, &requiredLength);
    if (status != OFSN_OK) {
      return jl::errorResponse("time", status);
    }
    std::vector<std::uint8_t> buffer(static_cast<std::size_t>(requiredLength));
    status = ofsl::time::instantFormatIso8601(
        &core,
        instantKind(instant), durationSeconds(instant), durationNanoseconds(instant),
        instantDomain(instant, "domainHi"), instantDomain(instant, "domainLo"),
        buffer.data(), buffer.size(), &requiredLength);
    if (status != OFSN_OK) {
      return jl::errorResponse("time", status);
    }
    return jl::successJson(jl::JsonValue::string(std::string(
        reinterpret_cast<const char*>(buffer.data()), static_cast<std::size_t>(requiredLength))));
  }
  if (request.method == "instantParseIso8601") {
    const auto text = jl::asString(request.arg("text"));
    std::int32_t kind = jl::kI32Sentinel;
    std::int64_t seconds = kI64Sentinel;
    std::int32_t nanoseconds = jl::kI32Sentinel;
    std::uint64_t domainHi = 1;
    std::uint64_t domainLo = 1;
    const auto status = ofsl::time::instantParseIso8601(
        &core, text.data(), static_cast<std::uint64_t>(text.size()),
        &kind, &seconds, &nanoseconds, &domainHi, &domainLo);
    if (status != OFSN_OK) {
      const auto preserved = kind == jl::kI32Sentinel && seconds == kI64Sentinel
          && nanoseconds == jl::kI32Sentinel && domainHi == 1 && domainLo == 1;
      return jl::errorResponse("time", preserved ? status : OFSN_ERR_INTERNAL);
    }
    return jl::successJson(jl::object({
        {"kind", jl::JsonValue::number(std::to_string(kind))},
        {"seconds", jl::JsonValue::i64(seconds)},
        {"nanoseconds", jl::JsonValue::number(std::to_string(nanoseconds))},
        {"domainHi", jl::JsonValue::u64(domainHi)},
        {"domainLo", jl::JsonValue::u64(domainLo)},
    }));
  }
  if (request.method == "calendarIsLeapYear") {
    const auto year = jl::asI32(request.arg("year"));
    std::int32_t isLeap = jl::kI32Sentinel;
    const auto status = ofsl::time::calendarIsLeapYear(&core, year, &isLeap);
    if (status != OFSN_OK) {
      return jl::errorResponse("time", isLeap == jl::kI32Sentinel ? status : OFSN_ERR_INTERNAL);
    }
    return jl::successJson(jl::JsonValue::booleanValue(isLeap != 0));
  }
  if (request.method == "calendarDaysInMonth") {
    const auto year = jl::asI32(request.arg("year"));
    const auto month = jl::asI32(request.arg("month"));
    std::int32_t days = jl::kI32Sentinel;
    const auto status = ofsl::time::calendarDaysInMonth(&core, year, month, &days);
    if (status != OFSN_OK) {
      return jl::errorResponse("time", days == jl::kI32Sentinel ? status : OFSN_ERR_INTERNAL);
    }
    return jl::successJson(jl::JsonValue::number(std::to_string(days)));
  }
  if (request.method == "calendarFromInstant") {
    const auto& instant = request.arg("instant");
    const auto timeZone = jl::asString(request.arg("timeZone"));
    ofsl::time::DateTime dt{};
    const auto status = ofsl::time::calendarFromInstant(
        &core,
        instantKind(instant), durationSeconds(instant), durationNanoseconds(instant),
        instantDomain(instant, "domainHi"), instantDomain(instant, "domainLo"),
        timeZone.data(), static_cast<std::uint64_t>(timeZone.size()), &dt);
    if (status != OFSN_OK) {
      return jl::errorResponse("time", status);
    }
    return jl::successJson(jl::object({
        {"year", jl::JsonValue::number(std::to_string(dt.year))},
        {"month", jl::JsonValue::number(std::to_string(dt.month))},
        {"day", jl::JsonValue::number(std::to_string(dt.day))},
        {"hour", jl::JsonValue::number(std::to_string(dt.hour))},
        {"minute", jl::JsonValue::number(std::to_string(dt.minute))},
        {"second", jl::JsonValue::number(std::to_string(dt.second))},
        {"nanosecond", jl::JsonValue::number(std::to_string(dt.nanosecond))},
        {"offsetSeconds", jl::JsonValue::number(std::to_string(dt.offsetSeconds))},
        {"weekday", jl::JsonValue::number(std::to_string(dt.weekday))},
        {"dayOfYear", jl::JsonValue::number(std::to_string(dt.dayOfYear))},
        {"isDst", jl::JsonValue::booleanValue(dt.isDst)},
        {"abbreviation", jl::JsonValue::string(dt.abbreviation)},
    }));
  }
  if (request.method == "calendarToInstant") {
    const auto year = jl::asI32(request.arg("year"));
    const auto month = jl::asI32(request.arg("month"));
    const auto day = jl::asI32(request.arg("day"));
    const auto hour = jl::asI32(request.arg("hour"));
    const auto minute = jl::asI32(request.arg("minute"));
    const auto second = jl::asI32(request.arg("second"));
    const auto nanosecond = jl::asI32(request.arg("nanosecond"));
    const auto timeZone = jl::asString(request.arg("timeZone"));
    const auto disambiguation = jl::asI32(request.arg("disambiguation"));
    std::int32_t kind = jl::kI32Sentinel;
    std::int64_t seconds = kI64Sentinel;
    std::int32_t nanoseconds = jl::kI32Sentinel;
    std::uint64_t domainHi = 1;
    std::uint64_t domainLo = 1;
    const auto status = ofsl::time::calendarToInstant(
        &core, year, month, day, hour, minute, second, nanosecond,
        timeZone.data(), static_cast<std::uint64_t>(timeZone.size()),
        disambiguation, &kind, &seconds, &nanoseconds, &domainHi, &domainLo);
    if (status != OFSN_OK) {
      const auto preserved = kind == jl::kI32Sentinel && seconds == kI64Sentinel
          && nanoseconds == jl::kI32Sentinel && domainHi == 1 && domainLo == 1;
      return jl::errorResponse("time", preserved ? status : OFSN_ERR_INTERNAL);
    }
    return jl::successJson(jl::object({
        {"kind", jl::JsonValue::number(std::to_string(kind))},
        {"seconds", jl::JsonValue::i64(seconds)},
        {"nanoseconds", jl::JsonValue::number(std::to_string(nanoseconds))},
        {"domainHi", jl::JsonValue::u64(domainHi)},
        {"domainLo", jl::JsonValue::u64(domainLo)},
    }));
  }
  if (request.method == "calendarFormatRfc3339") {
    const auto& instant = request.arg("instant");
    const auto timeZone = jl::asString(request.arg("timeZone"));
    std::uint64_t requiredLength = 0;
    auto status = ofsl::time::calendarFormatRfc3339(
        &core,
        instantKind(instant), durationSeconds(instant), durationNanoseconds(instant),
        instantDomain(instant, "domainHi"), instantDomain(instant, "domainLo"),
        timeZone.data(), static_cast<std::uint64_t>(timeZone.size()),
        nullptr, 0, &requiredLength);
    if (status != OFSN_OK) {
      return jl::errorResponse("time", status);
    }
    std::vector<std::uint8_t> buffer(static_cast<std::size_t>(requiredLength));
    status = ofsl::time::calendarFormatRfc3339(
        &core,
        instantKind(instant), durationSeconds(instant), durationNanoseconds(instant),
        instantDomain(instant, "domainHi"), instantDomain(instant, "domainLo"),
        timeZone.data(), static_cast<std::uint64_t>(timeZone.size()),
        buffer.data(), buffer.size(), &requiredLength);
    if (status != OFSN_OK) {
      return jl::errorResponse("time", status);
    }
    return jl::successJson(jl::JsonValue::string(std::string(
        reinterpret_cast<const char*>(buffer.data()), static_cast<std::size_t>(requiredLength))));
  }
  if (request.method == "calendarParseRfc3339") {
    const auto text = jl::asString(request.arg("text"));
    std::int32_t kind = jl::kI32Sentinel;
    std::int64_t seconds = kI64Sentinel;
    std::int32_t nanoseconds = jl::kI32Sentinel;
    std::uint64_t domainHi = 1;
    std::uint64_t domainLo = 1;
    const auto status = ofsl::time::calendarParseRfc3339(
        &core, text.data(), static_cast<std::uint64_t>(text.size()),
        &kind, &seconds, &nanoseconds, &domainHi, &domainLo);
    if (status != OFSN_OK) {
      const auto preserved = kind == jl::kI32Sentinel && seconds == kI64Sentinel
          && nanoseconds == jl::kI32Sentinel && domainHi == 1 && domainLo == 1;
      return jl::errorResponse("time", preserved ? status : OFSN_ERR_INTERNAL);
    }
    return jl::successJson(jl::object({
        {"kind", jl::JsonValue::number(std::to_string(kind))},
        {"seconds", jl::JsonValue::i64(seconds)},
        {"nanoseconds", jl::JsonValue::number(std::to_string(nanoseconds))},
        {"domainHi", jl::JsonValue::u64(domainHi)},
        {"domainLo", jl::JsonValue::u64(domainLo)},
    }));
  }
  if (request.method == "timeZoneInfo") {
    const auto timeZone = jl::asString(request.arg("timeZone"));
    const auto& instant = request.arg("instant");
    ofsl::time::TimeZoneInfo info{};
    const auto status = ofsl::time::timeZoneInfo(
        &core, timeZone.data(), static_cast<std::uint64_t>(timeZone.size()),
        instantKind(instant), durationSeconds(instant), durationNanoseconds(instant),
        instantDomain(instant, "domainHi"), instantDomain(instant, "domainLo"), &info);
    if (status != OFSN_OK) {
      return jl::errorResponse("time", status);
    }
    return jl::successJson(jl::object({
        {"name", jl::JsonValue::string(info.name)},
        {"offsetSeconds", jl::JsonValue::number(std::to_string(info.offsetSeconds))},
        {"isDst", jl::JsonValue::booleanValue(info.isDst)},
        {"abbreviation", jl::JsonValue::string(info.abbreviation)},
    }));
  }
  if (request.method == "timeZoneList") {
    std::uint64_t requiredLength = 0;
    auto status = ofsl::time::timeZoneList(&core, nullptr, 0, &requiredLength);
    if (status != OFSN_OK) {
      return jl::errorResponse("time", status);
    }
    std::vector<std::uint8_t> buffer(static_cast<std::size_t>(requiredLength));
    status = ofsl::time::timeZoneList(&core, buffer.data(), buffer.size(), &requiredLength);
    if (status != OFSN_OK) {
      return jl::errorResponse("time", status);
    }
    return "{\"ok\":true,\"json\":" + std::string(
        reinterpret_cast<const char*>(buffer.data()), static_cast<std::size_t>(requiredLength)) + "}";
  }
  if (request.method == "timeZoneExists") {
    const auto timeZone = jl::asString(request.arg("timeZone"));
    std::int32_t exists = jl::kI32Sentinel;
    const auto status = ofsl::time::timeZoneExists(
        &core, timeZone.data(), static_cast<std::uint64_t>(timeZone.size()), &exists);
    if (status != OFSN_OK) {
      return jl::errorResponse("time", exists == jl::kI32Sentinel ? status : OFSN_ERR_INTERNAL);
    }
    return jl::successJson(jl::JsonValue::booleanValue(exists != 0));
  }
  return jl::errorResponse("time", OFSN_ERR_INVALID_ARG, "unknown method");
}

int runMatrix() {
  ofsl::time::TimeCore core;
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;
    try {
      jl::emitLine(dispatch(core, jl::parseRequest(line)));
    } catch (...) {
      jl::emitLine(jl::errorFromCurrentException("time"));
    }
  }
  return 0;
}

}

int main(int argc, char** argv) {
  if (argc >= 2 && std::string_view(argv[1]) == "--matrix") return runMatrix();
  return 2;
}
